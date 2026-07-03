// Shared types for Restock Sentinel.

/** Per-product lifecycle. Persisted to disk so restarts resume cleanly. */
export type ProductState =
  | 'IDLE'        // configured but not enabled
  | 'MONITORING'  // actively checking stock
  | 'DETECTED'    // in stock, waiting for checkout slot (or alert-only fired)
  | 'CARTING'     // adding to cart
  | 'CHECKOUT'    // walking checkout stages
  | 'LOCKED'      // one order/attempt done — halted until manually re-armed
  | 'PAUSED';     // manually paused

export type ProductMode = 'alert' | 'auto';
export type FinalStepMode = 'review' | 'full-send';

export interface ProductConfig {
  /** Short unique id used in CLI commands, e.g. "tgt-151-etb". */
  id: string;
  /** Human-readable name used in alerts. */
  name: string;
  /** Full product page URL. */
  url: string;
  /** Adapter name, must match a registered adapter (e.g. "target", "walmart"). */
  adapter: string;
  /** Check interval in seconds. ±20% random jitter is applied on top. */
  intervalSeconds?: number;
  /** Hard price ceiling. Checked at detection AND against checkout total. */
  maxPrice: number;
  /** "alert" = notify only. "auto" = notify + run checkout. */
  mode: ProductMode;
  /** "review" (default) stops on the Place Order page for you. "full-send" clicks it. */
  finalStep?: FinalStepMode;
  enabled: boolean;
}

export interface Settings {
  /** Default check interval (seconds) for products that don't set their own. */
  defaultIntervalSeconds: number;
  /** How many checkouts may run at once across all retailers. Keep at 1. */
  maxConcurrentCheckouts: number;
  /** Session halts entirely when this many orders/attempts have happened. */
  maxOrdersPerSession: number;
  /** Optional: session halts when cumulative order totals exceed this. */
  maxSpendPerSession?: number;
  /** Cooldown (seconds) before a product may resume monitoring after any checkout attempt. */
  cooldownSeconds: number;
  /** Discord webhook URL for phone alerts. Leave empty to disable. */
  discordWebhookUrl?: string;
  /** Headless is for alert-only monitoring. Checkout wants a headed window. */
  headless: boolean;
  /** Persistent Chromium profile dir (logins, cookies, saved payment live here). */
  userDataDir: string;
  /** Where state, logs and screenshots go. */
  dataDir: string;
}

export interface AppConfig {
  settings: Settings;
  products: ProductConfig[];
}

/** Result of one stock check, from either tier. */
export interface StockResult {
  inStock: boolean;
  /** Parsed price if the tier could see one. undefined = unknown (guarded later at checkout). */
  price?: number;
  /** Human-readable explanation for the log. */
  reason: string;
}

export type AlertEvent =
  | 'stock-detected'
  | 'checkout-started'
  | 'order-placed'
  | 'checkout-failed'
  | 'human-needed'
  | 'session-halted';

/** Persisted per-product runtime state. */
export interface ProductRuntime {
  state: ProductState;
  /** Why LOCKED/PAUSED, or last error. */
  note?: string;
  lastCheckAt?: string;
  lastResult?: string;
  lastAlertAt?: string;
  /** Product may not re-enter MONITORING before this time. */
  cooldownUntil?: string;
  ordersPlaced: number;
  checkoutAttempts: number;
}

export interface PersistedState {
  session: {
    ordersPlaced: number;
    totalSpend: number;
    halted: boolean;
    haltReason?: string;
  };
  products: Record<string, ProductRuntime>;
}
