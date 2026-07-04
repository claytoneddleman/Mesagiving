// Message types passed between content scripts, popup, options, and the
// service worker. Every runtime message is { type, ...payload }.

export const MSG = Object.freeze({
  // content -> service worker
  PAGE_DETECTED: "PAGE_DETECTED",

  // popup/options -> service worker
  GET_STATE: "GET_STATE",
  SET_MASTER_ENABLED: "SET_MASTER_ENABLED",
  SET_DRY_RUN: "SET_DRY_RUN",
});
