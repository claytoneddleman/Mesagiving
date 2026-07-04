// Service worker: storage init, master-switch badge, message routing.
// Phase 1 scope only — crypto key / CVV session memory and notifications
// arrive in later phases.

import { BADGE } from "../shared/constants.js";
import { MSG } from "../shared/messages.js";
import {
  ensureStorageInitialized,
  getSettings,
  patchSettings,
  onSettingsChanged,
} from "../shared/storage.js";

async function updateBadge(settings) {
  const s = settings ?? (await getSettings());
  const armed = s.masterEnabled === true;
  await chrome.action.setBadgeText({ text: armed ? BADGE.ARMED_TEXT : BADGE.OFF_TEXT });
  await chrome.action.setBadgeBackgroundColor({
    color: armed ? BADGE.ARMED_COLOR : BADGE.OFF_COLOR,
  });
}

async function boot() {
  await ensureStorageInitialized();
  await updateBadge();
}

chrome.runtime.onInstalled.addListener(() => {
  boot();
});
chrome.runtime.onStartup.addListener(() => {
  boot();
});
// Also run on every worker wake so the badge is correct after idle teardown.
boot();

onSettingsChanged((settings) => {
  updateBadge(settings);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case MSG.GET_STATE: {
        const settings = await getSettings();
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.SET_MASTER_ENABLED: {
        const settings = await patchSettings({ masterEnabled: message.value === true });
        await updateBadge(settings);
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.SET_DRY_RUN: {
        const settings = await patchSettings({ dryRun: message.value === true });
        sendResponse({ ok: true, settings });
        break;
      }
      case MSG.PAGE_DETECTED: {
        // Phase 1: acknowledge only. Engine/classifier take over in Phase 3+.
        console.log(
          `[tcg-checkout] content script active on tab ${sender.tab?.id}: ${message.url}`
        );
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false, error: "unknown message type" });
    }
  })();
  return true; // keep the channel open for the async response
});
