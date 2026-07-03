// Two-tier stock detection + the per-product monitoring loop.
//
// Tier 1 (lightweight): if the adapter defines a stock endpoint, poll it with
// plain HTTP using the browser profile's cookies. After 3 consecutive
// endpoint failures the product falls back to the browser tier.
//
// Tier 2 (browser): load the product page in a dedicated tab and evaluate the
// adapter's detection rules (AND-combined).
//
// One product's failure never touches another product's loop: every
// iteration is wrapped, logged, and continued.

import type { BrowserContext, Page } from 'playwright';
import type { Adapter, DetectionRules } from './adapters/types.js';
import { parsePrice } from './adapters/types.js';
import type { AppConfig, ProductConfig, StockResult } from './types.js';
import { jitteredIntervalMs } from './config.js';
import { log } from './logger.js';
import { waitForSettle, summonHuman } from './browser.js';
import { alert } from './notifier.js';
import type { Control } from './control.js';
import type { StateStore } from './stateStore.js';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

/** Kill-aware sleep: wakes early when the kill switch fires. */
export async function sleep(ms: number, control?: Control): Promise<void> {
  const step = 250;
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (control?.killed) return;
    await new Promise((r) => setTimeout(r, Math.min(step, end - Date.now())));
  }
}

// ---------------------------------------------------------------------------
// Tier 1: endpoint check (plain HTTP with the browser context's cookies)
// ---------------------------------------------------------------------------

export async function endpointCheck(
  context: BrowserContext,
  adapter: Adapter,
  product: ProductConfig
): Promise<StockResult | null> {
  const ep = adapter.stockEndpoint;
  if (!ep) return null;
  const url = ep.buildUrl(product);
  if (!url) {
    log('warn', product.id, `stockEndpoint.buildUrl could not derive an API URL from ${product.url}`);
    return null;
  }
  const cookies = await context.cookies(url);
  const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  const res = await fetch(url, {
    headers: {
      'user-agent': UA,
      accept: 'application/json',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
      ...(ep.headers?.(product) ?? {}),
    },
  });
  if (!res.ok) throw new Error(`stock endpoint HTTP ${res.status}`);
  const json = await res.json();
  return ep.parse(json, product);
}

// ---------------------------------------------------------------------------
// Tier 2: browser check (detection rules, AND-combined)
// ---------------------------------------------------------------------------

/** True if the page is showing a CAPTCHA / waiting room / bot challenge. */
export async function pageHasChallenge(page: Page, adapter: Adapter): Promise<boolean> {
  for (const sel of adapter.challengeSelectors) {
    if (await page.locator(sel).first().isVisible().catch(() => false)) return true;
  }
  if (adapter.challengeTexts.length) {
    const body = (await page.locator('body').innerText({ timeout: 3000 }).catch(() => '')) ?? '';
    const lower = body.toLowerCase();
    for (const t of adapter.challengeTexts) {
      if (lower.includes(t.toLowerCase())) return true;
    }
  }
  return false;
}

export async function evaluateRules(
  page: Page,
  rules: DetectionRules,
  product: ProductConfig
): Promise<StockResult> {
  const reasons: string[] = [];

  // Rule 1: in-stock selector exists and is visible (adapters bake
  // :not([disabled]) into the selector where relevant).
  if (rules.inStockSelector) {
    const visible = await page
      .locator(rules.inStockSelector)
      .first()
      .isVisible()
      .catch(() => false);
    if (!visible) return { inStock: false, reason: 'in-stock selector absent/disabled' };
    reasons.push('buy button present');
  }

  // Rule 2: none of the out-of-stock texts are on the page.
  if (rules.outOfStockTexts?.length) {
    const body = (await page.locator('body').innerText({ timeout: 5000 }).catch(() => '')) ?? '';
    const lower = body.toLowerCase();
    for (const t of rules.outOfStockTexts) {
      if (lower.includes(t.toLowerCase())) {
        return { inStock: false, reason: `page shows "${t}"` };
      }
    }
    reasons.push('no OOS text');
  }

  // Rule 3: parsed price at or under max. Unknown price passes here — the
  // checkout-total re-check is the hard guard.
  let price: number | undefined;
  if (rules.priceSelector) {
    const text = await page
      .locator(rules.priceSelector)
      .first()
      .textContent({ timeout: 5000 })
      .catch(() => null);
    price = parsePrice(text);
    if (price !== undefined && price > product.maxPrice) {
      return { inStock: false, price, reason: `price $${price} over max $${product.maxPrice}` };
    }
    reasons.push(price !== undefined ? `price $${price} ok` : 'price unreadable (checked later)');
  }

  return { inStock: true, price, reason: reasons.join(', ') || 'rules passed' };
}

// ---------------------------------------------------------------------------
// Per-product monitor loop
// ---------------------------------------------------------------------------

export class ProductMonitor {
  private page: Page | null = null;
  private endpointFailures = 0;
  private endpointDisabled = false;

  constructor(
    private cfg: AppConfig,
    readonly product: ProductConfig,
    private adapter: Adapter,
    private context: BrowserContext,
    private store: StateStore,
    private control: Control,
    private onDetected: (product: ProductConfig, result: StockResult) => void
  ) {}

  /** Dedicated tab, recreated if closed. Created lazily (endpoint-tier
   *  products may never need one). */
  private async getPage(): Promise<Page> {
    if (this.page && !this.page.isClosed()) return this.page;
    this.page = await this.context.newPage();
    return this.page;
  }

  async run(initialDelayMs: number): Promise<void> {
    const { id } = this.product;
    log('info', id, `Monitor starting in ${Math.round(initialDelayMs / 1000)}s (staggered).`);
    await sleep(initialDelayMs, this.control);

    while (!this.control.killed) {
      await this.control.whileFrozen();
      if (this.control.killed) break;

      const rt = this.store.product(id);
      if (rt.state === 'MONITORING' && !this.store.inCooldown(id)) {
        try {
          const result = await this.checkOnce();
          this.store.recordCheck(id, result.reason);
          if (result.inStock) {
            this.onDetected(this.product, result);
          } else if (rt.lastAlertAt) {
            // Back out of stock — reset alert throttle so the NEXT restock
            // alerts immediately.
            rt.lastAlertAt = undefined;
            this.store.save();
          }
        } catch (e) {
          const msg = (e as Error).message;
          log('warn', id, `Check failed (loop continues): ${msg}`);
          this.store.recordCheck(id, `error: ${msg}`);
        }
      }
      await sleep(jitteredIntervalMs(this.cfg, this.product), this.control);
    }
    log('info', id, 'Monitor stopped.');
  }

  /** One stock check via the appropriate tier. Exported logic reused by test-detect. */
  async checkOnce(): Promise<StockResult> {
    const { id } = this.product;

    // Tier 1
    if (this.adapter.stockEndpoint && !this.endpointDisabled) {
      try {
        const result = await endpointCheck(this.context, this.adapter, this.product);
        if (result) {
          this.endpointFailures = 0;
          return result;
        }
        // buildUrl returned null — endpoint unusable for this product URL.
        this.endpointDisabled = true;
      } catch (e) {
        this.endpointFailures++;
        log(
          'warn',
          id,
          `Endpoint check failed (${this.endpointFailures}/3): ${(e as Error).message}`
        );
        if (this.endpointFailures >= 3) {
          this.endpointDisabled = true;
          log('warn', id, 'Endpoint tier disabled after 3 failures — using browser tier.');
        }
        // Fall through to the browser tier for THIS check too, so a broken
        // endpoint doesn't blind the product.
      }
    }

    // Tier 2
    const page = await this.getPage();
    await page.goto(this.product.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await waitForSettle(page);

    // Redirected off the product page? Queue pages, error pages, region
    // gates. Treat as "not in stock" unless it's a bot challenge.
    const landed = new URL(page.url());
    const wanted = new URL(this.product.url);
    const redirected = landed.hostname !== wanted.hostname || landed.pathname === '/';

    if (await pageHasChallenge(page, this.adapter)) {
      await summonHuman(page);
      alert('human-needed', {
        product: this.product.name,
        url: page.url(),
        detail: 'CAPTCHA / waiting room detected — clear it, then press "r"',
      });
      this.control.freeze(`${id}: bot challenge on ${page.url()}`);
      await this.control.whileFrozen();
      return { inStock: false, reason: 'bot challenge (waited for human)' };
    }
    if (redirected) {
      return { inStock: false, reason: `redirected to ${landed.href}` };
    }

    if (this.adapter.checkStock) return this.adapter.checkStock(page, this.product);
    return evaluateRules(page, this.adapter.detection, this.product);
  }

  async close(): Promise<void> {
    if (this.page && !this.page.isClosed()) await this.page.close().catch(() => {});
  }
}
