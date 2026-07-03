// Target adapter.
//
// Lightweight tier: Target product pages call the "redsky" JSON API for
// fulfillment status. We poll the same endpoint the page uses. The `key`
// below is Target's public web storefront key (visible in any browser's
// network tab on target.com) — it is not a secret or a personal credential.
// If the endpoint starts erroring, monitoring automatically falls back to
// the browser tier, so a redsky change degrades gracefully.
//
// Selector notes (2026): target.com uses stable-ish `data-test` attributes.
// See docs/WHEN-IT-BREAKS.md for how to refresh them.

import type { Adapter } from './types.js';
import type { ProductConfig, StockResult } from '../types.js';

const REDSKY_KEY = 'ff457966e64d5e877fdbad070f276d18ecec4a01';

/** Target product URLs look like .../-/A-93954435 — the digits are the TCIN. */
function tcinFromUrl(url: string): string | null {
  const m = url.match(/\/A-(\d+)/i);
  return m ? m[1] : null;
}

export const target: Adapter = {
  name: 'target',
  retailer: 'target',
  loginUrl: 'https://www.target.com/account',

  stockEndpoint: {
    buildUrl(product: ProductConfig) {
      const tcin = tcinFromUrl(product.url);
      if (!tcin) return null;
      const params = new URLSearchParams({
        key: REDSKY_KEY,
        tcin,
        // Generic store/zip so shipping availability resolves; shipping is
        // what we care about, not in-store pickup.
        store_id: '3991',
        zip: '10001',
        state: 'NY',
        latitude: '40.75',
        longitude: '-73.99',
        is_bot: 'false',
        channel: 'WEB',
        page: `/p/A-${tcin}`,
      });
      return `https://redsky.target.com/redsky_aggregations/v1/web/pdp_fulfillment_v1?${params}`;
    },
    parse(json: unknown, _product: ProductConfig): StockResult {
      // Expected shape: data.product.fulfillment.shipping_options.availability_status
      const fulfillment = (json as any)?.data?.product?.fulfillment;
      const status: string | undefined =
        fulfillment?.shipping_options?.availability_status;
      if (!status) throw new Error('redsky response missing shipping availability_status');
      const inStock = status === 'IN_STOCK' || status === 'PRE_ORDER_SELLABLE';
      // This endpoint doesn't return price; the browser tier / checkout
      // total re-check enforce maxPrice.
      return { inStock, reason: `redsky shipping status=${status}` };
    },
  },

  detection: {
    // "shippingButton" is the ship-it add-to-cart. Disabled/absent when OOS.
    inStockSelector: 'button[data-test="shippingButton"]:not([disabled])',
    outOfStockTexts: ['Out of stock', 'Sold out'],
    priceSelector: '[data-test="product-price"]',
  },

  challengeSelectors: ['iframe[src*="captcha"]', '#px-captcha', 'form[action*="captcha"]'],
  challengeTexts: ['verify you are a human', 'unusual activity', 'Access Denied'],

  addToCart: 'button[data-test="shippingButton"]',
  cartUrl: 'https://www.target.com/cart',
  checkoutSteps: [
    // Add-to-cart opens a side sheet; we navigate straight to /cart instead,
    // so the first step just confirms the cart loaded and clicks checkout.
    { name: 'cart', waitFor: 'button[data-test="checkout-button"]', click: 'button[data-test="checkout-button"]' },
    // Logged-in accounts with saved address + card usually land directly on
    // the review page. These interstitials only appear if Target wants a
    // confirmation, hence `optional`.
    { name: 'shipping', click: 'button[data-test="save-and-continue-button"]', optional: true },
    { name: 'payment', click: 'button[data-test="save-and-continue-button"]', optional: true },
    { name: 'review', waitFor: 'button[data-test="placeOrderButton"]' },
  ],
  placeOrder: 'button[data-test="placeOrderButton"]',
  orderTotal: '[data-test="order-summary-total"], [data-test="cart-summary-total"]',
  orderConfirmed: { text: 'Thanks for your order' },
  soldOutTexts: ['no longer available', 'sold out', 'out of stock'],

  async clearCart(page) {
    await page.goto('https://www.target.com/cart', { waitUntil: 'domcontentloaded' });
    // Remove every line item we can find. Best effort.
    for (let i = 0; i < 5; i++) {
      const remove = page.locator('button[data-test="cartItem-deleteBtn"]').first();
      if (!(await remove.isVisible().catch(() => false))) break;
      await remove.click().catch(() => {});
      await page.waitForTimeout(800);
    }
  },
};
