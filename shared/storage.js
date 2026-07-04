// chrome.storage.local helpers. All persistent reads/writes go through here.

import { STORAGE_KEYS, DEFAULT_SETTINGS } from "./constants.js";

function deepMerge(base, override) {
  if (override === undefined || override === null) return structuredClone(base);
  if (typeof base !== "object" || base === null || Array.isArray(base)) {
    return structuredClone(override);
  }
  const out = structuredClone(base);
  for (const key of Object.keys(override)) {
    out[key] = key in base ? deepMerge(base[key], override[key]) : structuredClone(override[key]);
  }
  return out;
}

export async function getSettings() {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  return deepMerge(DEFAULT_SETTINGS, data[STORAGE_KEYS.SETTINGS]);
}

export async function patchSettings(patch) {
  const current = await getSettings();
  const next = deepMerge(current, patch);
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
  return next;
}

// Seed missing keys without clobbering existing data (safe to run on every
// service worker start).
export async function ensureStorageInitialized() {
  const all = await chrome.storage.local.get(null);
  const seed = {};
  if (!(STORAGE_KEYS.SETTINGS in all)) seed[STORAGE_KEYS.SETTINGS] = structuredClone(DEFAULT_SETTINGS);
  if (!(STORAGE_KEYS.PROFILES in all)) seed[STORAGE_KEYS.PROFILES] = [];
  if (!(STORAGE_KEYS.DEFAULT_PROFILE_ID in all)) seed[STORAGE_KEYS.DEFAULT_PROFILE_ID] = null;
  if (!(STORAGE_KEYS.WATCHLIST in all)) seed[STORAGE_KEYS.WATCHLIST] = [];
  if (!(STORAGE_KEYS.RUN_LOG in all)) seed[STORAGE_KEYS.RUN_LOG] = [];
  if (!(STORAGE_KEYS.COMPLETED_ORDERS in all)) seed[STORAGE_KEYS.COMPLETED_ORDERS] = [];
  if (Object.keys(seed).length > 0) await chrome.storage.local.set(seed);
}

export function onSettingsChanged(callback) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[STORAGE_KEYS.SETTINGS]) {
      callback(deepMerge(DEFAULT_SETTINGS, changes[STORAGE_KEYS.SETTINGS].newValue));
    }
  });
}
