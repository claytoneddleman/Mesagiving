# TCG Auto-Checkout

A Manifest V3 Chrome extension that automates retail checkout for trading
card products on exactly three retailers: **Pokemon Center**, **Target**, and
**Walmart**. Personal-use only: it runs inside your own logged-in browser
profile, makes no external network requests, and **always pauses and notifies
you** when it encounters a human verification challenge or waiting room — it
never attempts to solve or bypass them.

## Install (unpacked)

1. Open `chrome://extensions`, enable **Developer mode**.
2. Click **Load unpacked** and select this project's root directory.
3. Pin the extension. The badge shows `OFF` (gray) until you arm the master
   switch in the popup, where it turns `ON` (green).

No build step is required.

## Build status

| Phase | Scope | Status |
| --- | --- | --- |
| 1 | Scaffold, master switch, badge, storage schemas | ✅ done |
| 2 | Profiles, encryption, CVV session memory | not started |
| 3 | Engine core on local fixtures | not started |
| 4 | Target adapter | not started |
| 5 | Pokemon Center adapter | not started |
| 6 | Walmart adapter | not started |
| 7 | Status UI and notifications | not started |
| 8 | Hardening and docs | not started |

## Data model

All persistent data lives in `chrome.storage.local`; in-flight run state
lives in `chrome.storage.session`. Defaults are defined in
`shared/constants.js`.

### `settings`

| Field | Type | Default | Notes |
| --- | --- | --- | --- |
| `masterEnabled` | boolean | `false` | Master switch; nothing runs while off |
| `dryRun` | boolean | `true` | Full flow but never clicks final place-order |
| `retailers.target` / `.walmart` / `.pokemoncenter` | boolean | `false` | Per-retailer enable |
| `globalMaxPrice` | number \| null | `null` | Required before any auto purchase can run |
| `soldByWalmartOnly` | boolean | `true` | Refuse third-party buy boxes on Walmart |
| `actionDelayRange` | `{minMs, maxMs}` | `150 / 450` | Jitter between actions |
| `typingDelayRange` | `{minMs, maxMs}` | `30 / 80` | Per-character typing delay |
| `stepTimeoutSeconds` | number | `20` | Per-step timeout |
| `challengeTimeoutMinutes` | number | `10` | Give up waiting on an unsolved challenge |
| `notifications.sound` | boolean | `true` | |
| `notifications.events.*` | boolean | `true` | Per-event notification toggles |
| `devMode` | boolean | `false` | Mirror logs to console (never logs field values) |

### `profiles` (array) + `defaultProfileId`

Each profile: `id`, `label`, `contact` (first/last name, email, phone),
`shipping` address (street, unit, city, state, zip), `billing` address plus
`sameAsShipping`, and optional `payment` (cardholder name, **encrypted** card
number, expiry month/year, last four, brand).

Security invariants (enforced from Phase 2):

- Card numbers are AES-GCM encrypted with a key derived from a user
  passphrase (PBKDF2, ≥300k iterations, random salt).
- **CVV is never written to storage in any form** — it is held in service
  worker memory for the browser session only.
- JSON export excludes card numbers and CVV entirely.
- Profile field *values* are never logged, only field names.

### `watchlist` (array)

Each item: `id`, `retailer`, `productUrl`, parsed product identifier (TCIN
for Target, item ID for Walmart, SKU/slug for Pokemon Center), `maxPrice`
(required), `desiredQty`, `maxQtyMode`, `autoBuy`, `status`
(`watching | purchased | failed | disabled`), `purchasedAt`.

### `runLog`

Ring buffer of the last **200** events:
`{timestamp, retailer, runId, step, level (info|warn|error), message}`.

### `completedOrders`

Array of `{watchlistId, confirmation, timestamp}`. Backs the purchase lock:
one purchase per watchlist item, ever, surviving reloads and restarts.

## Guardrails (non-negotiable)

- Never solves, automates, or bypasses CAPTCHAs, press-and-hold challenges,
  or any verification — pauses and notifies only.
- Never bypasses or manipulates waiting rooms/queues — waits like a normal
  visitor.
- Never exceeds retailer quantity limits, splits orders, or rotates accounts.
- `autoBuy` requires a per-item `maxPrice`.
- One purchase per watchlist item (purchase lock).
- Runs only in the user's real browser session: no proxies, no header/UA
  spoofing, no headless operation, no external network requests.
