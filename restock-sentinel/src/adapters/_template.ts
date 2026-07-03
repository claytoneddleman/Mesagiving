// ─────────────────────────────────────────────────────────────────────────────
// ADAPTER TEMPLATE — copy this file to <retailer>.ts, fill it in, then
// register it in adapters/index.ts. Every field is explained inline.
//
// How to find selectors: open the product page in Chrome, right-click the
// element → Inspect. Prefer stable attributes (data-test, data-testid,
// data-automation-id, id) over class names — classes are usually generated
// and change every deploy. You can OR several candidates in one selector
// with a comma: 'button[data-test="new"], button[data-test="old"]'.
//
// Test your work WITHOUT buying anything:
//   npx tsx src/index.ts test-detect <product-id>   → runs detection only
//   npx tsx src/index.ts dry-run <product-id>       → highlights the full
//                                                     checkout path, clicks nothing
// ─────────────────────────────────────────────────────────────────────────────

import type { Adapter } from './types.js';
import type { ProductConfig, StockResult } from '../types.js';

export const templateAdapter: Adapter = {
  // Registry key. Products reference this via "adapter": "example" in config.
  name: 'example',

  // Checkouts are serialized per retailer because carts are shared. If you
  // write two adapters for the same store (e.g. regular + lego sub-site),
  // give them the SAME retailer string.
  retailer: 'example',

  // Where `npx tsx src/index.ts login example` opens a window for you to
  // sign in manually. The session persists in the browser profile.
  loginUrl: 'https://www.example.com/login',

  // ── OPTIONAL lightweight tier ─────────────────────────────────────────────
  // Only fill this in if the product page itself fetches a JSON availability
  // API (watch the Network tab while the page loads). Delete the whole block
  // to use the browser tier only. On repeated endpoint failures the monitor
  // falls back to the browser tier automatically.
  stockEndpoint: {
    buildUrl(product: ProductConfig) {
      // Derive the API URL from the product URL, e.g. by extracting a SKU.
      const m = product.url.match(/\/product\/(\w+)/);
      return m ? `https://www.example.com/api/stock/${m[1]}` : null;
    },
    parse(json: unknown, _product: ProductConfig): StockResult {
      // Simple predicate on a JSON field. Throw if the shape is unexpected —
      // the monitor logs it and falls back rather than trusting bad data.
      const avail = (json as any)?.availability;
      if (typeof avail !== 'string') throw new Error('unexpected stock JSON shape');
      return {
        inStock: avail === 'InStock',
        price: (json as any)?.price?.value, // omit if the API has no price
        reason: `api availability=${avail}`,
      };
    },
  },

  // ── Browser-tier detection rules (AND-combined) ───────────────────────────
  detection: {
    // Rule 1: this selector must exist and not be disabled.
    inStockSelector: 'button#add-to-cart:not([disabled])',
    // Rule 2: page counts as OOS if ANY of these strings appear.
    outOfStockTexts: ['Out of stock', 'Sold out'],
    // Rule 3: price parsed from here must be <= product.maxPrice.
    priceSelector: '.product-price',
  },
  // Need custom logic instead? Implement checkStock(page, product) and the
  // rules above are ignored:
  // async checkStock(page, product) { ... return { inStock, price, reason }; },

  // ── Bot-challenge detection ───────────────────────────────────────────────
  // If any selector matches or any text appears, the app FREEZES, brings the
  // window to the front, and alarms for you. It never attempts a bypass.
  challengeSelectors: ['#captcha', 'iframe[src*="captcha"]'],
  challengeTexts: ['verify you are human', 'waiting room'],

  // ── Checkout flow ─────────────────────────────────────────────────────────
  // Quantity input if the page has one; it is set to "1" (hard cap). Delete
  // if the site defaults to quantity 1.
  quantityInput: 'input[name="quantity"]',
  addToCart: 'button#add-to-cart',
  cartUrl: 'https://www.example.com/cart',

  // Stages run in order. Each can navigate (goto), click, and/or wait for a
  // selector. A screenshot is saved after every stage. Mark stages that only
  // sometimes appear as optional — they're skipped when their target is
  // missing instead of failing the checkout.
  checkoutSteps: [
    { name: 'cart', waitFor: 'button#checkout', click: 'button#checkout' },
    { name: 'shipping', click: 'button#continue-shipping', optional: true },
    { name: 'payment', click: 'button#continue-payment', optional: true },
    { name: 'review', waitFor: 'button#place-order' },
  ],

  // The final button. In "review" mode (default) the app STOPS here, brings
  // the window forward and alarms — you click it. In "full-send" it clicks.
  placeOrder: 'button#place-order',

  // Where the final total is shown; re-checked against maxPrice right before
  // the final step. Make this as reliable as you can — it is a safety check.
  orderTotal: '#order-total',

  // How a completed order is recognized after full-send clicks Place Order.
  orderConfirmed: { text: 'Thank you for your order' },

  // Mid-checkout sellout indicators → abort, alert, clear cart, back to monitoring.
  soldOutTexts: ['no longer available', 'sold out'],

  // Best-effort cart cleanup after a mid-checkout sellout. Optional.
  async clearCart(page) {
    await page.goto('https://www.example.com/cart', { waitUntil: 'domcontentloaded' });
    for (let i = 0; i < 5; i++) {
      const remove = page.locator('button.remove-item').first();
      if (!(await remove.isVisible().catch(() => false))) break;
      await remove.click().catch(() => {});
      await page.waitForTimeout(800);
    }
  },
};
