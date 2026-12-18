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
| `apps/mobile/src/screens/Position.tsx` | The screen; `UnitCard` (with `OwedBy`, `InFlight`), `EstimateCard`, `WorkedOut`, `OverTime`, `SpendingCard`, `sideOf` |
| `apps/mobile/src/data/position.ts` | `readPosition()` — per unit, estimate, spending power; `readHistory()` — month by month (re-exported from `taleus-model/position`) |
| `mock/data/position.{happy,empty}.json` | Fixtures, per unit and spending power; happy mixes dollars, CHIP and an hours unit that divides by sixty, with $15.00 pledged in. The estimate is not a fixture: the mock makes it from its prices with `taleus-model` `estimatePosition`, as the engine does; who owes what and what is undelivered are read off the tally fixtures |
| `mock/data/position-history.happy.json` | Twelve months of dollars and Dave-hours, ending where `position.happy` stands |
| `apps/mobile/src/components/PriceLine.tsx` | "Give up 1 CHIP for $1.58", shared with `ExchangeRates` |

## Decisions

- **Layout.** One card per unit (`cash-outline`, titled with the unit's label), then the estimate
  card (`calculator-outline`), the card showing how it was worked out (`git-merge-outline`), a "My
  prices" action (`swap-horizontal-outline`) to `ExchangeRates`, then "Over time"
  (`trending-up-outline`), then the spending card (`wallet-outline`).
- **Owed and owing are separate rows, per unit and in the estimate too** (story 40 step 2). The
  estimate adds a third row, "Leaving you", rather than a bare "Net".
- **Behind an ⓘ:** the estimate card's `help.display-unit` — that overall figures are estimated in the
  display unit at the party's own prices while each tally counts in its own unit.
- **Always visible, because money depends on them:** the estimate note ("An estimate, at your own
  prices: where you have priced both directions, their average"), the line naming every unit it left
  out for want of a price (`rules.md` § Amounts), and the spending card's footnote that credit is
  somebody's willingness, not value held, and that spending it elsewhere depends on reach (story 40
  path C).
- **How it was worked out** (story 40 step 6): one block per unit valued -- what was owed and owing
  came to in the display unit, the price it was valued at, or both and "the average of your two
  prices", and, where a price has expired, that it counted as last set. Shown only where something
  was converted; units left out are named on the estimate card instead.
- **Who owes it** (path D): under a unit's figures, where two or more partners owe in it, the three
  owing most with each one's share of it ("81% of it"), and how many more. One partner holding most
  of it is then plain without a warning to say so. Partners are told apart by sid; several tallies
  with one partner are one line.
- **Movement not yet complete is said apart** (path E). The per-unit figures are settled. Open lift
  pledges show as "On its way", with the note that they are not counted until they land; the
  party's own entries not yet with the other side are counted (they are signed, settled from this
  side) and said so in a caption.
- **Over time** (step 7): the last six months, newest first, each month's settled net with how it
  moved from the month before (left unsaid where it did not move), per unit. It loads apart from
  the rest -- it reads every entry of every tally -- so the figures above never wait for it, and it
  says how many tallies could not be read just now and are not in it. The model answers twelve
  months; the screen shows six.
- **What could be spent, per unit** (path C): over the open tallies read just now, what others owe
  the party and the credit they extend it not yet drawn, two rows, with the unit named when there is
  more than one. A tally's room to send is the two together; the credit is what remains past what
  is owed.
- **No estimate where there is nothing to estimate** (path A): everything already in the display
  unit, or nothing that any price joins to it.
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

A chart of the months (a list of figures for now); a way to open a partner's tally from "Who owes
it".

## Validation

- `__tests__/screens.test.tsx`: the estimate separates owed from owing, says "Leaving you" and never
  "Net", marks its figures with `≈`, and writes the hours unit over sixty; how it was worked out shows
  both CHIP prices, averaged, and the estimate names Dave-hours as left out.
- `__tests__/rates.test.tsx`: pricing the left-out unit folds it in (path B).
- `taleus-model` `position.test.ts`: `estimatePosition` itself; `engine.test.ts`: who owes, what
  could be spent (credit apart from what is owed), and the month-end figures, a day's two entries
  ending on the newer.
- `__tests__/screens.test.tsx`: who owes it (81% of it), on its way and undelivered, over time,
  and spending per unit.
- `yarn jest __tests__/screens.test.tsx` passes.
