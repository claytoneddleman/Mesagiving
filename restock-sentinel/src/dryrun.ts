// test-detect and dry-run: exercise an adapter WITHOUT buying anything.
//
// test-detect  → run both detection tiers once and print what they say.
// dry-run      → walk the checkout flow, visually highlighting each element
//                it WOULD click, in order, clicking nothing. Elements that
//                only exist after a click (e.g. the payment page) are
//                reported by selector instead.

import type { Page } from 'playwright';
import { loadConfig } from './config.js';
import { getAdapter } from './adapters/index.js';
import { getContext, closeContext, waitForSettle } from './browser.js';
import { endpointCheck, evaluateRules, pageHasChallenge } from './monitor.js';
import { initLogger, log, snap } from './logger.js';
import type { ProductConfig } from './types.js';

function findProduct(id: string): ProductConfig {
  const cfg = loadConfig();
  const p = cfg.products.find((x) => x.id === id);
  if (!p) {
    throw new Error(`No product "${id}" in config. Known: ${cfg.products.map((x) => x.id).join(', ')}`);
  }
  return p;
}

export async function testDetect(id: string): Promise<void> {
  const cfg = loadConfig();
  const product = findProduct(id);
  const adapter = getAdapter(product.adapter);
  initLogger(cfg.settings.dataDir);
  const context = await getContext(cfg.settings);

  // Tier 1
  if (adapter.stockEndpoint) {
    try {
      const r = await endpointCheck(context, adapter, product);
      log('info', id, r
        ? `ENDPOINT tier: inStock=${r.inStock} price=${r.price ?? 'n/a'} (${r.reason})`
        : 'ENDPOINT tier: could not derive API URL from product URL');
    } catch (e) {
      log('warn', id, `ENDPOINT tier failed: ${(e as Error).message}`);
    }
  } else {
    log('info', id, 'ENDPOINT tier: adapter defines none (browser tier only).');
  }

  // Tier 2
  const page = await context.newPage();
  await page.goto(product.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await waitForSettle(page);
  if (await pageHasChallenge(page, adapter)) {
    log('warn', id, 'BROWSER tier: bot challenge is showing — clear it manually and re-run.');
  } else {
    const r = adapter.checkStock
      ? await adapter.checkStock(page, product)
      : await evaluateRules(page, adapter.detection, product);
    log('info', id, `BROWSER tier: inStock=${r.inStock} price=${r.price ?? 'n/a'} (${r.reason})`);
  }
  await snap(page, `${id}-test-detect`);
  await closeContext();
}

/** Outline the element in red and float a numbered label next to it. */
async function highlight(page: Page, selector: string, label: string): Promise<boolean> {
  return page.evaluate(
    ([sel, lab]) => {
      const el = document.querySelector(sel as string) as HTMLElement | null;
      if (!el) return false;
      el.style.outline = '4px solid #ff2d55';
      el.style.outlineOffset = '2px';
      el.scrollIntoView({ block: 'center' });
      const tag = document.createElement('div');
      tag.textContent = lab as string;
      Object.assign(tag.style, {
        position: 'fixed', zIndex: '2147483647', background: '#ff2d55', color: '#fff',
        font: 'bold 14px -apple-system, sans-serif', padding: '4px 8px', borderRadius: '4px',
      });
      const r = el.getBoundingClientRect();
      tag.style.left = `${Math.max(4, r.left)}px`;
      tag.style.top = `${Math.max(4, r.top - 30)}px`;
      document.body.appendChild(tag);
      return true;
    },
    [selector, label]
  );
}

export async function dryRun(id: string): Promise<void> {
  const cfg = loadConfig();
  cfg.settings.headless = false; // dry-run is visual by definition
  const product = findProduct(id);
  const adapter = getAdapter(product.adapter);
  initLogger(cfg.settings.dataDir);
  const context = await getContext(cfg.settings);
  const page = await context.newPage();

  let n = 0;
  const found: string[] = [];
  const missing: string[] = [];
  const mark = async (selector: string | undefined, what: string): Promise<void> => {
    if (!selector) return;
    n++;
    const label = `${n}. ${what}`;
    if (await highlight(page, selector.split(',')[0].trim(), label) ||
        await highlight(page, selector, label)) {
      found.push(`${label}  [${selector}]`);
      log('info', id, `HIGHLIGHTED ${label}  →  ${selector}`);
      await snap(page, `${id}-dryrun-${n}-${what.replace(/\W+/g, '_')}`);
      await page.waitForTimeout(1500); // give the human a moment to see it
    } else {
      missing.push(`${label}  [${selector}]`);
      log('warn', id, `NOT VISIBLE from here: ${label}  →  ${selector} ` +
        '(normal for elements that only exist after a real click)');
    }
  };

  log('info', id, `DRY RUN for "${product.name}" — nothing will be clicked.`);
  await page.goto(product.url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await waitForSettle(page);
  await mark(adapter.quantityInput, 'set quantity to 1');
  await mark(adapter.addToCart, 'add to cart');

  // Navigating is allowed (it changes nothing); clicking is not.
  await page.goto(adapter.cartUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await waitForSettle(page);
  for (const s of adapter.checkoutSteps) {
    await mark(s.click, `stage "${s.name}" click`);
    if (!s.click && s.waitFor) await mark(s.waitFor, `stage "${s.name}" landmark`);
  }
  await mark(adapter.orderTotal, 'read order total (price re-check)');
  await mark(adapter.placeOrder, 'FINAL Place Order (review mode stops here)');

  log('info', id, `Dry run complete: ${found.length} element(s) highlighted, ` +
    `${missing.length} only reachable after real clicks.`);
  for (const f of found) log('info', id, `  ✓ ${f}`);
  for (const m of missing) log('info', id, `  … ${m}`);
  log('info', id, 'Window stays open 30s for inspection...');
  await page.waitForTimeout(30_000);
  await closeContext();
}
