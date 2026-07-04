// Storage keys, retailer registry, and default schemas.
// Full schema documentation lives in docs/README.md.

export const RETAILERS = Object.freeze({
  TARGET: "target",
  WALMART: "walmart",
  POKEMONCENTER: "pokemoncenter",
});

export const RETAILER_HOSTS = Object.freeze({
  "www.target.com": RETAILERS.TARGET,
  "www.walmart.com": RETAILERS.WALMART,
  "www.pokemoncenter.com": RETAILERS.POKEMONCENTER,
});

// chrome.storage.local keys
export const STORAGE_KEYS = Object.freeze({
  SETTINGS: "settings",
  PROFILES: "profiles",
  DEFAULT_PROFILE_ID: "defaultProfileId",
  WATCHLIST: "watchlist",
  RUN_LOG: "runLog",
  COMPLETED_ORDERS: "completedOrders",
  CRYPTO_META: "cryptoMeta",
});

export const RUN_LOG_MAX_EVENTS = 200;

export const DEFAULT_SETTINGS = Object.freeze({
  masterEnabled: false,
  dryRun: true,
  retailers: Object.freeze({
    [RETAILERS.TARGET]: false,
    [RETAILERS.WALMART]: false,
    [RETAILERS.POKEMONCENTER]: false,
  }),
  globalMaxPrice: null, // must be set before any auto purchase can run
  soldByWalmartOnly: true,
  actionDelayRange: Object.freeze({ minMs: 150, maxMs: 450 }),
  typingDelayRange: Object.freeze({ minMs: 30, maxMs: 80 }),
  stepTimeoutSeconds: 20,
  challengeTimeoutMinutes: 10,
  notifications: Object.freeze({
    sound: true,
    events: Object.freeze({
      challengePaused: true,
      queueDetected: true,
      dryRunComplete: true,
      orderPlaced: true,
      runFailed: true,
      priceOverCeiling: true,
      thirdPartySellerBlocked: true,
    }),
  }),
  devMode: false,
});

// Run state machine steps (engine lands in Phase 3; names fixed here so
// UI and logging can reference them from the start).
export const RUN_STATES = Object.freeze({
  IDLE: "IDLE",
  PRODUCT_DETECTED: "PRODUCT_DETECTED",
  ADDING_TO_CART: "ADDING_TO_CART",
  CART: "CART",
  CHECKOUT_START: "CHECKOUT_START",
  SHIPPING: "SHIPPING",
  PAYMENT: "PAYMENT",
  REVIEW: "REVIEW",
  PAUSED_CHALLENGE: "PAUSED_CHALLENGE",
  PAUSED_QUEUE: "PAUSED_QUEUE",
  ORDER_PLACED: "ORDER_PLACED",
  FAILED: "FAILED",
});

export const WATCHLIST_STATUS = Object.freeze({
  WATCHING: "watching",
  PURCHASED: "purchased",
  FAILED: "failed",
  DISABLED: "disabled",
});

export const BADGE = Object.freeze({
  ARMED_TEXT: "ON",
  ARMED_COLOR: "#1a7f37",
  OFF_TEXT: "OFF",
  OFF_COLOR: "#8b949e",
});
