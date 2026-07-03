# When it breaks — keeping adapters alive

Retailers redeploy their frontends constantly. When something stops working,
it is almost always one of the selectors below, and the fix is a 2-minute
edit to one adapter file. Symptoms → causes, in order of likelihood.

## Fragility ranking (what rots first)

1. **Checkout-stage selectors** (`checkoutSteps`, `placeOrder`, `orderTotal`)
   — checkout funnels are A/B-tested aggressively. `orderTotal` breaking is
   *safe* (the app refuses to full-send and hands off to you) but noisy.
2. **Add-to-cart / in-stock button** (`addToCart`,
   `detection.inStockSelector`) — breaks detection outright. Symptom: an item
   you can see is in stock reports `in-stock selector absent/disabled`.
3. **Target's redsky endpoint** (`stockEndpoint` in `target.ts`) — URL params
   or response shape drift. Harmless: after 3 failures the product
   automatically falls back to the browser tier; you'll see it in the log.
4. **Price selectors** — page still works, but price shows `n/a`. Detection
   passes price through; the checkout-total re-check still protects you.
5. **OOS / sold-out texts** — wording changes ("Out of stock" → "Sold out
   online"). Symptom: false in-stock detections on a sold-out page.

## The universal repair loop

1. Open the product page in regular Chrome, right-click the broken element →
   Inspect.
2. Find a stable attribute on or near it: `data-test` (Target),
   `data-automation-id` / `data-testid` (Walmart), or an `id`. **Never use
   generated class names** (`.sc-8df7f2a1-3`) — they change every deploy.
3. Verify it in the DevTools console:
   `document.querySelector('button[data-test="shippingButton"]')`
4. Edit the selector in `src/adapters/<retailer>.ts`. Keep the old one as a
   comma-fallback while you're unsure:
   `'button[data-test="newName"], button[data-test="shippingButton"]'`
5. Re-verify without buying:
   `npx tsx src/index.ts test-detect <id>` then `dry-run <id>`.

## Symptom → fix table

| Symptom in the log | Fix |
|---|---|
| `in-stock selector absent/disabled` on an in-stock page | re-derive `detection.inStockSelector` (step 2 above) |
| false positives on a sold-out page | add the page's new wording to `outOfStockTexts` / check the button selector isn't matching a "Notify me" button |
| `Endpoint check failed (3/3)` | redsky drifted — open the product page with DevTools Network tab, filter `redsky`, copy the new URL shape into `target.ts` (or delete `stockEndpoint` to just use the browser tier) |
| `stage "cart": click target not found` | re-derive the checkout button on the cart page |
| `could not read order total` + review handoff every time | re-derive `orderTotal` on the review page (add an item to cart manually to reach it) |
| full-send "confirmation NOT detected" but order email arrived | update `orderConfirmed` text to the retailer's current thank-you wording |
| constant bot challenges | your interval is too hot — raise `intervalSeconds` (Walmart especially), and keep clearing challenges manually; do **not** add stealth plugins |
| checkout stalls on shipping/payment page | the account lost its saved address/card, or the retailer added a confirmation step — add it to `checkoutSteps` as `optional: true` with the button's selector |
| `redirected to ...` on every check | the retailer is bouncing you to a region/queue page; open the same URL manually in the profile (`login` command) and satisfy whatever it wants |

## Debugging aids you already have

- Every failure saves a screenshot in `data/screenshots/<session>/` — look
  there first; it's usually instantly obvious what the page really showed.
- The session log (`data/logs/`) records every state transition, selector
  miss, and endpoint error with timestamps.
- `test-detect` prints both tiers' verdicts independently, so you can tell
  "endpoint broke" from "page changed".
- `dry-run` shows exactly which elements the checkout would target, live.

## Adding a whole new retailer

Copy `src/adapters/_template.ts` → `bestbuy.ts` (etc.), fill in every field
following its comments, register it in `src/adapters/index.ts`, add a product
with a cheap in-stock item, then run `test-detect` and `dry-run` until both
look right. Total effort is usually under an hour, most of it in DevTools.
