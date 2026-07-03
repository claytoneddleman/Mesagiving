// Walmart adapter.
//
// Browser tier only: Walmart's availability APIs sit behind PerimeterX and
// polling them directly just earns you a "Robot or human?" page. Loading the
// product page in a real headed Chromium with your logged-in profile is the
// reliable path here.
//
// Walmart shows bot challenges more readily than most retailers. When one
// appears the app freezes, alarms, and waits for you — it will never try to
// solve or sneak past it. If you get challenged often, raise this product's
// interval in the config.

import type { Adapter } from './types.js';

export const walmart: Adapter = {
  name: 'walmart',
  retailer: 'walmart',
  loginUrl: 'https://www.walmart.com/account/login',

  // No stockEndpoint on purpose — see note above.

  detection: {
    // Walmart has shuffled this attribute between data-automation-id and
    // data-testid over the years; match either.
    inStockSelector:
      'button[data-automation-id="atc"]:not([disabled]), button[data-testid="add-to-cart-button"]:not([disabled])',
    outOfStockTexts: ['Out of stock', 'Currently unavailable', 'Not available'],
    priceSelector: '[data-testid="price-wrap"] [itemprop="price"], span[itemprop="price"]',
  },

  challengeSelectors: ['#px-captcha', 'iframe[title*="challenge"]'],
  challengeTexts: ['Robot or human', 'Verify your identity', 'Activate and hold the button'],

  addToCart: 'button[data-automation-id="atc"], button[data-testid="add-to-cart-button"]',
  cartUrl: 'https://www.walmart.com/cart',
  checkoutSteps: [
    { name: 'cart', waitFor: 'button[data-automation-id="checkout"], button[data-testid="checkout-button"]',
      click: 'button[data-automation-id="checkout"], button[data-testid="checkout-button"]' },
    // With saved address + card, Walmart lands on review; "Continue" buttons
    // appear only when it wants a shipping/payment confirmation.
    { name: 'shipping', click: 'button[data-automation-id="save-and-continue"]', optional: true },
    { name: 'payment', click: 'button[data-automation-id="submit-payment-cc"]', optional: true },
    { name: 'review', waitFor: 'button[data-automation-id="place-order"], button[data-testid="place-order-button"]' },
  ],
  placeOrder: 'button[data-automation-id="place-order"], button[data-testid="place-order-button"]',
  orderTotal: '[data-automation-id="order-total"], [data-testid="orderTotal"]',
  orderConfirmed: { text: 'Thanks, your order was placed' },
  soldOutTexts: ['no longer available', 'out of stock', 'sold out', 'unavailable item'],

  async clearCart(page) {
    await page.goto('https://www.walmart.com/cart', { waitUntil: 'domcontentloaded' });
    for (let i = 0; i < 5; i++) {
      const remove = page
        .locator('button[data-automation-id="cart-item-remove"], button[aria-label*="Remove"]')
        .first();
      if (!(await remove.isVisible().catch(() => false))) break;
      await remove.click().catch(() => {});
      await page.waitForTimeout(800);
    }
  },
};
