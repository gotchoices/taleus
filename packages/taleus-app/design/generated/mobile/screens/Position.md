---
provides: ["screen:Position"]
mocks: [position]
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
  - design/generated/mobile/screens/Position.md
depHashes: {}
---

# Consolidation: Position

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Position.tsx` | The screen; `UnitCard`, `EstimateCard`, `sideOf` |
| `apps/mobile/src/data/position.ts` | `readPosition()` — per unit, estimate, spending power (re-exported from `taleus-model/position`) |
| `mock/data/position.{happy,empty}.json` | Fixtures; happy mixes dollars, CHIP and an hours unit that divides by sixty |

## Decisions

- **Layout.** One card per unit (`cash-outline`, titled with the unit's label), then the estimate
  card (`calculator-outline`), an "Exchange rates" action (`swap-horizontal-outline`) to
  `ExchangeRates`, then the spending card (`wallet-outline`).
- **Owed and owing are separate rows, per unit and in the estimate too** (story 40 step 2). The
  estimate adds a third row, "Leaving you", rather than a bare "Net".
- **Behind an ⓘ:** the estimate card's `help.display-unit` — that overall figures are estimated in the
  display unit at the party's own rates while each tally counts in its own unit.
- **Always visible, because money depends on them:** the estimate note ("An estimate, at your own
  rates, taking the less favourable direction"), the line naming every unit it left out for want of a
  rate (`rules.md` § Amounts), and the spending card's footnote that credit is somebody's willingness,
  not value held, and that spending it elsewhere depends on reach (story 40 path C).
- **An estimate looks like one.** Each estimate figure passes `estimate` to `Amount`, which draws the
  leading `≈` in the secondary colour.
- **Zero has no side.** `sideOf` gives a zero figure the `level` perspective so it takes no colour.
- **Spending power carries its own unit** (`unitOf` on each `UnitAmount`); there is no dollar
  fallback, because `rules.md` privileges no unit.
- **Path B, a unit never priced,** is served by the exclusion line plus the action to
  `ExchangeRates`, where the unit can be priced and folded in.
- **First time** (path F): with no per-unit figures the screen is an `Empty` state saying what it
  will show, not a row of zeros.

## Not built here

How the estimate was arrived at, holding by holding and rate by rate (story 40 step 6); position over
time (step 7); concentration by partner (path D); settled versus in-flight movement (path E).

## Validation

- `__tests__/screens.test.tsx`: the estimate separates owed from owing, says "Leaving you" and never
  "Net", marks all three figures with `≈`, and writes the hours unit over sixty.
- `yarn jest __tests__/screens.test.tsx` passes.
