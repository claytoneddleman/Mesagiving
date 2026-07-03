# Restock Sentinel

Personal-use restock monitor + checkout assistant. Watches multiple product
pages at once with Playwright, alarms the moment one comes in stock, and (per
product, when you enable it) walks checkout through your logged-in retailer
account with saved shipping and payment. One item per product, then that
product locks until you re-arm it.

Runs headed by default with a persistent Chromium profile, so it behaves like
your real browser and you can physically grab the window whenever it needs
you. It never stores credentials or card numbers, and it never attempts to
solve or evade CAPTCHAs, waiting rooms, or bot challenges — when one appears
it freezes, brings the window forward, and alarms for you.

## File tree

```
restock-sentinel/
├── package.json
├── tsconfig.json
├── config.example.json      # copy to config.json and edit
├── docs/
│   ├── TEST-PLAN.md         # run this today, buys nothing
│   └── WHEN-IT-BREAKS.md    # fixing adapters when a site changes
└── src/
    ├── index.ts             # CLI entry
    ├── engine.ts            # wires everything for `start`
    ├── monitor.ts           # two-tier detection + per-product loops
    ├── checkout.ts          # queued checkout executor + safeguards
    ├── browser.ts           # persistent profile, login flow, settle/delays
    ├── control.ts           # kill switch, freeze/resume, keys, CLI inbox
    ├── stateStore.ts        # state machine persistence (data/state.json)
    ├── notifier.ts          # looping sound, desktop notification, Discord
    ├── config.ts            # config load + validation
    ├── logger.ts            # session log + screenshots
    ├── statusTable.ts       # the `status` table
    ├── dryrun.ts            # test-detect and dry-run commands
    └── adapters/
        ├── types.ts         # the Adapter contract
        ├── index.ts         # registry — add new adapters here
        ├── target.ts        # Target (endpoint tier + browser tier)
        ├── walmart.ts       # Walmart (browser tier)
        └── _template.ts     # copy me to add Best Buy, Pokemon Center, ...
```

## Setup

```bash
cd restock-sentinel
npm install
npx playwright install chromium
cp config.example.json config.json   # then edit it (see below)
```

### First-run login (once per retailer)

```bash
npx tsx src/index.ts login target
npx tsx src/index.ts login walmart
```

A headed window opens on the retailer's account page. Log in manually, and
while you're there make sure a shipping address and payment method are saved
on the account (checkout relies on them being pre-filled). Press Enter in the
terminal when done. The session lives in `data/profile/` and survives
restarts. Passwords and card numbers stay inside the retailer account — this
app never sees them.

### Config walkthrough

`config.json` has two parts.

**settings** (global):

| key | meaning |
|---|---|
| `defaultIntervalSeconds` | check cadence per product (±20% jitter is always added). 10s is aggressive — expect occasional bot challenges, especially from Walmart |
| `maxConcurrentCheckouts` | keep at 1; checkouts for the same retailer are serialized regardless (shared cart) |
| `maxOrdersPerSession` | hard cap — hitting it halts *everything* |
| `maxSpendPerSession` | optional dollar cap, same effect; also blocks any single checkout that would cross it |
| `cooldownSeconds` | wait before a product may monitor again after any checkout attempt |
| `discordWebhookUrl` | Discord → Server Settings → Integrations → Webhooks; alerts reach your phone via the Discord app |
| `headless` | `true` is for alert-only monitoring; keep `false` whenever auto-checkout is armed |
| `userDataDir`, `dataDir` | where the browser profile / state+logs+screenshots live |

**products** (array), per product:

| key | meaning |
|---|---|
| `id` | short handle used in CLI commands |
| `adapter` | `target` or `walmart` (or one you add) |
| `intervalSeconds` | overrides the default for this product |
| `maxPrice` | ceiling checked at detection AND re-checked against the real checkout total right before the final step |
| `mode` | `alert` = notify only; `auto` = notify + checkout |
| `finalStep` | `review` (default) stops on the Place Order page, summons you, and alarms — you click. `full-send` clicks it |
| `enabled` | `false` keeps it configured but idle |

## Running

```bash
npx tsx src/index.ts start              # headed (recommended)
npx tsx src/index.ts start --headless   # alert-only monitoring
```

While it runs, keys in that terminal: **k** kill · **r** resume after you
clear a challenge · **p** pause all · **x** silence alarm · **s** status table.

From any other terminal:

```bash
npx tsx src/index.ts status        # live table: state, last check, last result
npx tsx src/index.ts kill          # kill switch (halts a running engine <1s)
npx tsx src/index.ts arm <id>      # re-arm a LOCKED product
npx tsx src/index.ts disarm <id>   # lock a product manually
npx tsx src/index.ts pause [id]    # pause one / all
npx tsx src/index.ts resume [id]   # resume one / all
npx tsx src/index.ts test-detect <id>
npx tsx src/index.ts dry-run <id>
```

## How the safeguards behave

- **Quantity is always 1.** There is no config to raise it.
- **Purchase lock:** after a completed order, a full-send click (confirmed or
  not), or a review handoff, the product goes `LOCKED` and stays locked across
  restarts until you `arm` it again.
- **Review mode accounting:** after handing you the Place Order page, the app
  watches ~10 minutes for the retailer's confirmation; if it sees one, the
  order counts toward the session caps. If you order after it stops watching,
  the caps won't know — re-check `status` yourself on heavy days.
- **Price guard:** `maxPrice` is enforced at detection and re-verified against
  the *actual checkout total*. If the total can't be read, it will never
  full-send — it downgrades to a review handoff.
- **Global caps** halt the entire app (monitoring included) via the kill path.
- **Challenges:** any CAPTCHA/waiting room freezes everything, summons you,
  and alarms at max volume. Clear it in the browser, press **r**.
- **Sellout mid-checkout:** logged, alerted, cart cleared best-effort, product
  returns to monitoring after the cooldown.
- **Crash/restart:** state persists in `data/state.json`. Products that died
  mid-checkout resume as MONITORING; LOCKED and PAUSED are remembered.

Session counters (orders/spend) also persist; to intentionally start a fresh
session, delete `data/state.json` while the engine is stopped.

## A note on retailer terms

Automated purchasing can violate a retailer's terms of service and can get an
account or address flagged, especially at aggressive intervals. This tool
deliberately stays polite — real browser, jittered checks, no challenge
evasion, quantity 1 — but the risk calculus and the account are yours.

## Docs

- [docs/TEST-PLAN.md](docs/TEST-PLAN.md) — verify everything today without spending a cent
- [docs/WHEN-IT-BREAKS.md](docs/WHEN-IT-BREAKS.md) — which selectors rot first and how to re-derive them
