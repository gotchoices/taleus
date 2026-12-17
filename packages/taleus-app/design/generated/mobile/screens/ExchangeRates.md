---
provides: ["screen:ExchangeRates"]
mocks: [rates]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/domain/rules.md
  - design/specs/domain/amounts.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/40-my-position.md
  - design/stories/mobile/41-my-exchange-rates.md
  - design/generated/mobile/screens/ExchangeRates.md
depHashes: {}
---

# Consolidation: ExchangeRates

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/ExchangeRates.tsx` | The screen; `Unpriced`, `Priced`, `Editor`, `Converted` |
| `apps/mobile/src/data/rates.ts` | `readRates`, `setRate`, `clearRate`, `isStale` (re-exported from `taleus-model/rates`) |
| `mock/data/rates.{happy,error}.json` | CHIP following a source; a stale flat rate for an hours unit; unpriced Goldbacks |

## Decisions

- **Saving to your other cadrons.** A `SavingLine` heads the screen: while a change to the party's
  records has yet to reach their other cadrons it says so, and nothing once it has
  (`global/ui.md` § The party's own records).
- **Layout.** An `Explain` line at the top, then one card per unpriced unit, one per priced unit (each
  replaced in place by the `Editor` while being changed), and "What has converted" last. A party
  holding everything in one unit is told there is nothing to price (path A).
- **Behind an ⓘ:** `help.exchange-rate` at the top (a rate is the party's own valuation, Taleus has no
  opinion — path C); `help.rates-unpriced` on an unpriced card (that this is a coherent state, path E,
  so the card does not nag); `help.rates-directions` on each priced card and the editor (taking and
  parting differ by the party's own reluctance, not a fee, and the estimate uses the worse one);
  `help.rates-enables` as an `Explain` under the routing row and in the editor (what pricing permits).
- **Always visible, because they are exposure:** "Not counted in your overall figures, and no payment
  routes through it" on an unpriced unit; an unreachable source still converting at its last figure;
  the stale chip (`time-outline`, urgent) on a rate not looked at since (path B); and, for a
  `widelyTraded` unit, "This makes you an exchange" with the three ways to limit it (path G).
  `circleOnly` says the opposite plainly: the low-risk case (path F).
- **Both directions are asked about and shown** (`accept`, `part`); the editor rejects parting below
  taking (`inverted`).
- **Routing is one row**, Allowed or Not allowed, separate from the valuation (path D). The editor
  asks the two questions separately.
- **What was signed is the instruction.** Following a source keeps `signed` where it was while
  `updated` moves, and the card says which date is which (step 9).
- **Stopping is offered as a limit, not a failure:** "Stop pricing it" (`close-circle-outline`) sits
  beside "Change it" (`create-outline`). "Say what it is worth" uses `pricetag-outline`; signing uses
  `create-outline`. Card icons: `help-circle-outline`, `swap-horizontal-outline`, `repeat-outline`.
- **A rate is written plainly, not through `Amount`** (`formatRate`): it is a ratio between two
  units, and `Amount` would give it a unit it does not have. The two directions on a priced card are
  drawn through `Amount` in the unit they are quoted against.
- One set of rates serves trading and the party's own figures; there is no display rate to keep in
  step (`rules.md` § Amounts).

## Not built here

The ceiling on how much may accumulate through a rate, and the movement permission itself, both of
which live with trading settings (story 31, not yet built); the screen names where they live. Choosing
among sources: the fixture carries one and the editor keeps it.

## Validation

- `__tests__/rates.test.tsx`, fourteen tests: own valuation, the unpriced unit and why, both
  directions and the worse one, one rate for every tally in a unit, signing the instruction, the market
  position and its limits, what a rate enables, an unreachable source, a stale fixed rate, the
  one-circle unit, the inverted rate refused, pricing and clearing, choosing basis and margin, and the
  conversions list.
- `yarn jest __tests__/rates.test.tsx` passes.
