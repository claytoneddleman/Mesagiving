// Content script entry point. Phase 1 scope: when the master switch is on,
// log the detected page URL and report to the service worker. When it is
// off, do nothing at all. The state machine and classifier land in Phase 3.
//
// Content scripts cannot be ES modules, so this file stays self-contained;
// values duplicated from shared/constants.js are marked below.

(() => {
  "use strict";

  const SETTINGS_KEY = "settings"; // mirrors STORAGE_KEYS.SETTINGS

  const RETAILER_BY_HOST = {
    // mirrors RETAILER_HOSTS in shared/constants.js
    "www.target.com": "target",
    "www.walmart.com": "walmart",
    "www.pokemoncenter.com": "pokemoncenter",
  };

  function detectContext() {
    const host = location.hostname;
    if (RETAILER_BY_HOST[host]) return { kind: "retailer", retailer: RETAILER_BY_HOST[host] };
    if (host.endsWith(".queue-it.net") || host === "queue-it.net") {
      return { kind: "queue", retailer: null };
    }
    return { kind: "unknown", retailer: null };
  }

  async function main() {
    const data = await chrome.storage.local.get(SETTINGS_KEY);
    const settings = data[SETTINGS_KEY];
    if (!settings || settings.masterEnabled !== true) {
      return; // master switch off: stay completely inert
    }

    const ctx = detectContext();
    console.log(
      `[tcg-checkout] detected page (${ctx.kind}${ctx.retailer ? ": " + ctx.retailer : ""}): ${location.href}`
    );

    try {
      await chrome.runtime.sendMessage({
        type: "PAGE_DETECTED", // mirrors MSG.PAGE_DETECTED
        url: location.href,
        context: ctx,
      });
    } catch {
      // Service worker may be restarting; Phase 1 has nothing to recover.
    }
  }

  main();
})();
