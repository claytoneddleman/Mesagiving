# Test plan — run today, buys nothing

Work through these in order. Every step is safe: nothing here clicks
Add to Cart or Place Order except where explicitly noted, and nothing ever
clicks Place Order unless a product is set to `full-send` (none are, in this
plan).

## 0. Prep (5 min)

```bash
cd restock-sentinel
npm install
npx playwright install chromium
cp config.example.json config.json
```

Edit `config.json`:

1. Replace both product URLs with **normal, currently in-stock** products
   (any cheap Target item and any cheap Walmart item). In-stock items are the
   point — they make detection observable today.
2. Set both products to `"mode": "alert"` for now.
3. Set a real `discordWebhookUrl` if you want to test phone alerts, else `""`.

Log in: `npx tsx src/index.ts login target` and `... login walmart`.

## 1. Detection, both tiers (per product)

```bash
npx tsx src/index.ts test-detect tgt-151-etb     # use your ids
npx tsx src/index.ts test-detect wm-prismatic
```

**Expect:** Target prints an ENDPOINT verdict (`inStock=true`, redsky status)
*and* a BROWSER verdict (`inStock=true`, `price $X ok`). Walmart prints
"adapter defines none" for the endpoint tier and a BROWSER verdict. A
screenshot lands in `data/screenshots/<session>/`.

**Negative test:** temporarily set that product's `maxPrice` to `1` and
re-run. Expect `inStock=false (price $X over max $1)`. Restore the price.

**OOS test:** point a product at something genuinely sold out and re-run.
Expect `inStock=false` with the reason (button absent / OOS text).

## 2. Dry-run the checkout path (per product)

```bash
npx tsx src/index.ts dry-run tgt-151-etb
npx tsx src/index.ts dry-run wm-prismatic
```

**Expect:** a headed window opens the product page and outlines, in red with
numbered labels: quantity (if any) → Add to Cart → then navigates to the cart
and highlights whatever is visible from there. Elements that only exist after
a real click (checkout/payment/review pages) are listed in the terminal as
"NOT VISIBLE from here" with the selector it would use — that's expected, not
a failure. Screenshots of each highlight are saved.

**Richer variant:** manually add any cheap item to your cart first, then
re-run dry-run — the cart stage highlights the real checkout button. Remove
the item afterwards.

## 3. Alert pipeline

Point one product at an **in-stock** item in `alert` mode and start:

```bash
npx tsx src/index.ts start
```

**Expect within ~15s:** looping Sosumi sound, a macOS notification, a Discord
message with name/price/URL/timestamp, and `stock-detected` in the log.
Press **x** — sound stops. It will not re-alert for 5 minutes while the item
stays in stock. Watch a few check cycles in the log: intervals should be
visibly jittered, and the two products' checks should not fire in lockstep.

## 4. Controls while running

In a second terminal, verify each of these against `status` output:

```bash
npx tsx src/index.ts status          # both products MONITORING, engine running
npx tsx src/index.ts pause wm-prismatic   # → PAUSED within ~1s
npx tsx src/index.ts resume wm-prismatic  # → MONITORING
npx tsx src/index.ts disarm tgt-151-etb   # → LOCKED
npx tsx src/index.ts arm tgt-151-etb      # → MONITORING
npx tsx src/index.ts kill                 # engine halts in <1s
```

Also test the in-terminal keys: **s** prints the table, **p** pauses all,
**k** kills. Restart after the kill and confirm the states you left behind
(e.g. a PAUSED product) survived the restart.

## 5. Carting flow WITHOUT the final step (the one semi-live test)

Pick ONE cheap in-stock product (a $5 Target item), set it to
`"mode": "auto"`, `"finalStep": "review"`, `maxPrice` comfortably above its
price. Start the engine.

**Expect:** detection → `checkout-started` alert → it adds 1 to cart, walks
to the review page, the window jumps to the front, max-volume alarm,
"HUMAN NEEDED ... click Place Order yourself". **Don't click it.** Verify:

- product shows `LOCKED (review handoff)` in `status`
- screenshots exist for every stage in `data/screenshots/`
- the checkout total was logged and is ≤ maxPrice

Then close the tab, remove the item from your cart on the site, and `arm` the
product again (or leave it locked).

**Price-guard variant:** same setup but `maxPrice: 1`. Expect the checkout to
abort at the product-page re-check or the total re-check with
`checkout-failed ... over max $1`, and the product back to MONITORING after
the cooldown.

## 6. Challenge freeze (opportunistic)

You can't summon a CAPTCHA on demand, but Walmart at a 10s interval will
usually show "Robot or human?" within an hour. **Expect:** everything
freezes, window comes forward, max-volume alarm, log says to press **r**.
Solve it in the browser like a person, press **r**, watch monitoring resume.

## 7. Restart resilience

While monitoring, `kill -9` the node process (simulate a crash). Restart.
**Expect:** log lines about resuming, LOCKED/PAUSED states intact, session
order/spend counters unchanged.
