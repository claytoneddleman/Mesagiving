// Checkout executor with a queue.
//
// Concurrency rules:
//   - Checkouts for the SAME retailer are strictly serialized (shared cart —
//     parallel checkouts would trample each other).
//   - A global semaphore additionally caps concurrent checkouts across all
//     retailers (default 1).
// Additional detections queue up; the owner is alerted while they wait.
//
// Safety order at the final step: sold-out check → total re-check vs
// maxPrice → global caps re-check → only then review-handoff or full-send.

import type { BrowserContext, Page } from 'playwright';
import type { Adapter, CheckoutStep } from './adapters/types.js';
import { parsePrice } from './adapters/types.js';
import type { AppConfig, ProductConfig, StockResult } from './types.js';
import { log, snap } from './logger.js';
import { humanDelay, summonHuman, waitForSettle } from './browser.js';
import { alert } from './notifier.js';
import { evaluateRules, pageHasChallenge } from './monitor.js';
import type { Control } from './control.js';
import type { StateStore } from './stateStore.js';

/** Tiny counting semaphore for the global concurrent-checkout cap. */
class Semaphore {
  private queue: Array<() => void> = [];
  constructor(private free: number) {}
  async acquire(): Promise<() => void> {
    if (this.free > 0) {
      this.free--;
    } else {
      await new Promise<void>((r) => this.queue.push(r));
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.queue.shift();
      if (next) next();
      else this.free++;
    };
  }
}

export class CheckoutExecutor {
  private globalSlots: Semaphore;
  /** Tail of the per-retailer promise chain = serialization per retailer. */
  private retailerTail = new Map<string, Promise<void>>();

  constructor(
    private cfg: AppConfig,
    private context: BrowserContext,
    private store: StateStore,
    private control: Control,
    private getAdapter: (name: string) => Adapter
  ) {
    this.globalSlots = new Semaphore(cfg.settings.maxConcurrentCheckouts);
  }

  /** Queue a checkout. Returns immediately; the run happens when a slot frees. */
  enqueue(product: ProductConfig, detected: StockResult): void {
    const adapter = this.getAdapter(product.adapter);
    const tail = this.retailerTail.get(adapter.retailer) ?? Promise.resolve();
    const queuedBehind = this.retailerTail.has(adapter.retailer);
    if (queuedBehind) {
      alert('stock-detected', {
        product: product.name,
        price: detected.price,
        url: product.url,
        detail: `checkout QUEUED behind another ${adapter.retailer} checkout`,
      });
    }
    const next = tail
      .then(async () => {
        const release = await this.globalSlots.acquire();
        try {
          await this.run(product, adapter, detected);
        } finally {
          release();
        }
      })
      .catch((e) => log('error', product.id, `Checkout runner crashed: ${(e as Error).message}`));
    this.retailerTail.set(adapter.retailer, next);
  }

  // -------------------------------------------------------------------------

  private async run(
    product: ProductConfig,
    adapter: Adapter,
    detected: StockResult
  ): Promise<void> {
    const { id } = product;
    if (this.control.killed) return;

    // Global caps: never even start a checkout past the caps.
    const breach = this.store.capBreached(
      this.cfg.settings.maxOrdersPerSession,
      this.cfg.settings.maxSpendPerSession
    );
    if (breach || this.store.session.halted) {
      this.haltEverything(breach ?? this.store.session.haltReason ?? 'session halted');
      return;
    }
    // Product may have been disarmed/locked while waiting in the queue.
    if (this.store.product(id).state !== 'DETECTED') {
      log('info', id, `Skipping queued checkout — state is now ${this.store.product(id).state}.`);
      return;
    }

    this.store.recordAttempt(id);
    this.store.setState(id, 'CARTING');
    alert('checkout-started', { product: product.name, price: detected.price, url: product.url });

    const page = await this.context.newPage();
    let placeOrderClicked = false;
    try {
      // ---- re-verify on the live page (the detection may be seconds old) ----
      await this.step(page, id, { name: 'product-page', goto: product.url });
      const recheck = adapter.checkStock
        ? await adapter.checkStock(page, product)
        : await evaluateRules(page, adapter.detection, product);
      if (!recheck.inStock) {
        throw new SoldOutError(`re-check on product page: ${recheck.reason}`);
      }
      if (recheck.price !== undefined && recheck.price > product.maxPrice) {
        throw new AbortCheckout(`price $${recheck.price} over max $${product.maxPrice}`);
      }

      // ---- quantity (hard-capped at 1) + add to cart ----
      if (adapter.quantityInput) {
        const qty = page.locator(adapter.quantityInput).first();
        if (await qty.isVisible().catch(() => false)) {
          await humanDelay();
          await qty.fill('1');
        }
      }
      await humanDelay();
      this.control.assertAlive();
      await page.locator(adapter.addToCart).first().click({ timeout: 10_000 });
      await snap(page, `${id}-added-to-cart`);

      // ---- walk the checkout stages ----
      this.store.setState(id, 'CHECKOUT');
      await this.step(page, id, { name: 'cart-page', goto: adapter.cartUrl });
      for (const s of adapter.checkoutSteps) {
        await this.step(page, id, s);
        await this.guardMidCheckout(page, adapter, id);
      }

      // ---- final-step safeguards ----
      const totalText = await page
        .locator(adapter.orderTotal)
        .first()
        .textContent({ timeout: 10_000 })
        .catch(() => null);
      const total = parsePrice(totalText);
      await snap(page, `${id}-final-review`);

      if (total === undefined) {
        // Can't verify the total → NEVER auto-click. Hand off to the human.
        await this.reviewHandoff(page, product, 'could not read order total — verify and place manually');
        return;
      }
      if (total > product.maxPrice) {
        throw new AbortCheckout(`checkout total $${total} over max $${product.maxPrice}`);
      }
      const spendAfter = this.store.session.totalSpend + total;
      if (
        this.cfg.settings.maxSpendPerSession !== undefined &&
        spendAfter > this.cfg.settings.maxSpendPerSession
      ) {
        throw new AbortCheckout(
          `total $${total} would push session spend to $${spendAfter.toFixed(2)}, over cap`
        );
      }

      // ---- final step ----
      if ((product.finalStep ?? 'review') === 'review') {
        await this.reviewHandoff(page, product, `total $${total.toFixed(2)} — click Place Order yourself`, total);
        return;
      }

      // full-send
      this.control.assertAlive();
      await humanDelay();
      placeOrderClicked = true;
      await page.locator(adapter.placeOrder).first().click({ timeout: 10_000 });
      log('warn', id, 'FULL SEND: Place Order clicked.');

      const confirmed = await this.waitForConfirmation(page, adapter, 45_000);
      await snap(page, `${id}-after-place-order`);
      if (confirmed) {
        this.store.recordOrder(id, total);
        this.store.setState(id, 'LOCKED', `order placed ($${total.toFixed(2)}) — re-arm to buy again`);
        alert('order-placed', { product: product.name, price: total, url: product.url });
      } else {
        // Clicked but can't confirm — treat as an order for the caps
        // (conservative) and get the human's eyes on it.
        this.store.recordOrder(id, total);
        this.store.setState(id, 'LOCKED', 'full-send clicked, confirmation NOT detected — check the browser');
        await summonHuman(page);
        alert('human-needed', {
          product: product.name,
          url: page.url(),
          detail: 'Place Order was clicked but no confirmation appeared — verify manually',
        });
      }
      this.checkCapsAfterOrder();
    } catch (e) {
      await snap(page, `${id}-checkout-failure`);
      if (e instanceof SoldOutError) {
        log('warn', id, `Sold out mid-checkout: ${e.message}`);
        alert('checkout-failed', { product: product.name, detail: `sold out mid-checkout (${e.message})` });
        if (adapter.clearCart) {
          await adapter.clearCart(page).catch((err) =>
            log('warn', id, `clearCart failed (harmless): ${(err as Error).message}`)
          );
        }
        this.backToMonitoring(id, 'sold out mid-checkout');
      } else if (e instanceof AbortCheckout) {
        log('warn', id, `Checkout aborted: ${e.message}`);
        alert('checkout-failed', { product: product.name, detail: e.message });
        this.backToMonitoring(id, e.message);
      } else if (placeOrderClicked) {
        // Unknown error AFTER the click — the order may exist. Lock hard.
        this.store.setState(id, 'LOCKED', `error after Place Order click: ${(e as Error).message}`);
        await summonHuman(page);
        alert('human-needed', {
          product: product.name,
          detail: 'Error after Place Order was clicked — check whether the order exists!',
        });
      } else {
        log('error', id, `Checkout failed: ${(e as Error).stack ?? (e as Error).message}`);
        alert('checkout-failed', { product: product.name, detail: (e as Error).message });
        this.backToMonitoring(id, (e as Error).message);
      }
    } finally {
      // LOCKED means a human may need this window (review handoff, order
      // confirmation, post-click uncertainty) — keep it open. Close otherwise.
      if (this.store.product(id).state !== 'LOCKED') {
        await page.close().catch(() => {});
      }
    }
  }

  /** Execute one checkout stage: goto / click / waitFor (+ freeze handling). */
  private async step(page: Page, id: string, s: CheckoutStep): Promise<void> {
    this.control.assertAlive();
    await this.control.whileFrozen();
    log('info', id, `Checkout stage: ${s.name}`);
    if (s.goto) {
      await page.goto(s.goto, { waitUntil: 'domcontentloaded', timeout: 30_000 });
      await waitForSettle(page);
    }
    if (s.click) {
      const btn = page.locator(s.click).first();
      const visible = await btn.isVisible().catch(() => false);
      if (!visible) {
        if (s.optional) {
          log('info', id, `Stage ${s.name}: target absent, optional — skipped.`);
        } else {
          throw new Error(`stage "${s.name}": click target not found: ${s.click}`);
        }
      } else {
        await humanDelay();
        this.control.assertAlive();
        await btn.click({ timeout: 10_000 });
        await waitForSettle(page);
      }
    }
    if (s.waitFor) {
      try {
        await page.locator(s.waitFor).first().waitFor({ state: 'visible', timeout: 20_000 });
      } catch {
        if (!s.optional) throw new Error(`stage "${s.name}": never saw ${s.waitFor}`);
        log('info', id, `Stage ${s.name}: waitFor absent, optional — skipped.`);
      }
    }
    await snap(page, `${id}-stage-${s.name}`);
  }

  /** Between stages: bot challenge → freeze for the human; sellout → abort. */
  private async guardMidCheckout(page: Page, adapter: Adapter, id: string): Promise<void> {
    if (await pageHasChallenge(page, adapter)) {
      await summonHuman(page);
      alert('human-needed', {
        detail: `bot challenge during ${id} checkout — clear it, then press "r"`,
        url: page.url(),
      });
      this.control.freeze(`${id}: challenge mid-checkout`);
      await this.control.whileFrozen();
      this.control.assertAlive();
    }
    const body = (await page.locator('body').innerText({ timeout: 5000 }).catch(() => '')) ?? '';
    const lower = body.toLowerCase();
    for (const t of adapter.soldOutTexts) {
      if (lower.includes(t.toLowerCase())) throw new SoldOutError(`page shows "${t}"`);
    }
  }

  /** Review mode: summon the human at the Place Order page, then watch for a
   *  manual order confirmation for up to 10 minutes so the caps stay honest. */
  private async reviewHandoff(
    page: Page,
    product: ProductConfig,
    detail: string,
    total?: number
  ): Promise<void> {
    const { id } = product;
    await summonHuman(page);
    alert('human-needed', { product: product.name, price: total, url: page.url(), detail });
    // Lock immediately — one attempt per product until manually re-armed.
    this.store.setState(id, 'LOCKED', 'review handoff — re-arm after you decide');
    const adapter = this.getAdapter(product.adapter);
    const confirmed = await this.waitForConfirmation(page, adapter, 10 * 60_000);
    if (confirmed) {
      this.store.recordOrder(id, total ?? 0);
      this.store.setState(id, 'LOCKED', `order placed manually${total ? ` ($${total.toFixed(2)})` : ''}`);
      alert('order-placed', { product: product.name, price: total, url: product.url });
      this.checkCapsAfterOrder();
    } else {
      log('info', id, 'No manual order confirmation observed within 10 min (that may be fine).');
    }
  }

  private async waitForConfirmation(page: Page, adapter: Adapter, timeout: number): Promise<boolean> {
    const { selector, text } = adapter.orderConfirmed;
    try {
      if (selector) {
        await page.locator(selector).first().waitFor({ state: 'visible', timeout });
      } else if (text) {
        await page.getByText(text, { exact: false }).first().waitFor({ state: 'visible', timeout });
      } else {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private backToMonitoring(id: string, why: string): void {
    this.store.startCooldown(id, this.cfg.settings.cooldownSeconds);
    this.store.setState(id, 'MONITORING', `cooldown after: ${why}`);
    log(
      'info',
      id,
      `Back to monitoring after ${this.cfg.settings.cooldownSeconds}s cooldown (${why}).`
    );
  }

  private checkCapsAfterOrder(): void {
    const breach = this.store.capBreached(
      this.cfg.settings.maxOrdersPerSession,
      this.cfg.settings.maxSpendPerSession
    );
    if (breach) this.haltEverything(breach);
  }

  private haltEverything(reason: string): void {
    if (!this.store.session.halted) this.store.haltSession(reason);
    alert('session-halted', { detail: reason });
    // Global caps halt EVERYTHING — monitoring included — via the kill switch.
    this.control.kill(`global cap: ${reason}`);
  }
}

/** Item sold out mid-checkout → back to monitoring after cooldown. */
class SoldOutError extends Error {}
/** Deliberate abort (price guard, spend cap) → back to monitoring after cooldown. */
class AbortCheckout extends Error {}
