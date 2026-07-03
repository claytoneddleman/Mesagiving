// Adapter contract. An adapter is a small bundle of selectors + steps for one
// retailer. See _template.ts for a fully commented example to copy.

import type { Page } from 'playwright';
import type { ProductConfig, StockResult } from '../types.js';

/**
 * Lightweight tier: the JSON availability API the product page itself calls.
 * When defined, monitoring polls this with plain HTTP (using the browser
 * profile's cookies) instead of loading the full page. Cheap and gentle.
 */
export interface StockEndpoint {
  /** Build the API URL from the product page URL. Return null if it can't be derived. */
  buildUrl(product: ProductConfig): string | null;
  /** Extra request headers (User-Agent etc. are added automatically). */
  headers?(product: ProductConfig): Record<string, string>;
  /** Turn the JSON response into a StockResult. Throw on unexpected shape. */
  parse(json: unknown, product: ProductConfig): StockResult;
}

/**
 * Browser tier: declarative detection rules, combined with AND.
 * All defined rules must pass for the product to count as in stock.
 */
export interface DetectionRules {
  /** Selector that must exist and NOT be disabled (e.g. the add-to-cart button). */
  inStockSelector?: string;
  /** Product is OUT of stock if any of these texts appear on the page. */
  outOfStockTexts?: string[];
  /** Selector for the price element; parsed price must be <= product.maxPrice. */
  priceSelector?: string;
}

/** One stage of the checkout walk. Executed in order; screenshot after each. */
export interface CheckoutStep {
  /** Short name used in logs/screenshots, e.g. "cart", "shipping", "payment". */
  name: string;
  /** Navigate to this URL first (optional). */
  goto?: string;
  /** Click this selector (optional). */
  click?: string;
  /** Wait for this selector to confirm the step loaded (optional). */
  waitFor?: string;
  /** If true, a missing `click`/`waitFor` target skips the step instead of failing.
   *  Use for steps that only appear sometimes (e.g. "continue" interstitials). */
  optional?: boolean;
}

export interface Adapter {
  /** Registry key, matches product.adapter in config. */
  name: string;
  /** Retailer label; checkouts are serialized per retailer (shared cart!). */
  retailer: string;
  /** Where the first-run `login` command opens a headed window. */
  loginUrl: string;

  /** Optional lightweight tier. Omit to always use the browser tier. */
  stockEndpoint?: StockEndpoint;

  /** Browser-tier detection rules (AND-combined). */
  detection: DetectionRules;
  /** Override for retailers needing custom logic; default evaluator uses `detection`. */
  checkStock?(page: Page, product: ProductConfig): Promise<StockResult>;

  /** CAPTCHA / waiting-room / bot-challenge indicators. If any match: freeze + alarm. */
  challengeSelectors: string[];
  challengeTexts: string[];

  // ---- checkout flow ----
  /** Quantity input, set to 1 if present. Omit if the site defaults to 1. */
  quantityInput?: string;
  /** Add-to-cart button on the product page. */
  addToCart: string;
  /** Cart page URL (navigated directly after add-to-cart). */
  cartUrl: string;
  /** Ordered stages from cart to the final review page. */
  checkoutSteps: CheckoutStep[];
  /** The final Place Order button. NEVER clicked except in full-send mode. */
  placeOrder: string;
  /** Selector for the order total on the final page — re-checked against maxPrice. */
  orderTotal: string;
  /** How we know a full-send order actually went through. */
  orderConfirmed: { selector?: string; text?: string };
  /** Texts/selectors meaning the item sold out mid-checkout. */
  soldOutTexts: string[];
  /** Best-effort cart cleanup after a mid-checkout sellout. */
  clearCart?(page: Page): Promise<void>;
}

/** Parse "$1,234.56", "1234.56", "USD 12.99" etc. Returns undefined if hopeless. */
export function parsePrice(text: string | null | undefined): number | undefined {
  if (!text) return undefined;
  const m = text.replace(/[, ]/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : undefined;
}
