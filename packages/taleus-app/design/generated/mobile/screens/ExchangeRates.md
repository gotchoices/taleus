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
| `apps/mobile/src/screens/ExchangeRates.tsx` | "My prices": `Prices`, `Editor`, `Converted` |
| `apps/mobile/src/data/rates.ts` | `readRates`, `setPrice`, `clearPrice`, `priceState` (re-exported from `taleus-model/rates`) |
| `mock/data/rates.{happy,error}.json` | CHIP priced both ways against dollars; an expired price; an unsigned Dave-hours price |

## Decisions

- **Saving to your other cadrons.** A `SavingLine` heads the screen: while a change to the party's
  records has yet to reach their other cadrons it says so, and nothing once it has
  (`global/ui.md` § The party's own records).
- **Layout.** An `Explain` (`help.price`) at the top; an "Not priced" card listing units no price
  names, each with "Set a price"; "Your prices", one block per price ("Give up <amount> for <amount>",
  both through `Amount`, exact), its state chip (Converts / Expired / Not signed) with a line saying
  what that means, and Change / Stop; "What has converted" last. The `Editor` replaces the list while
  a price is being set. A party holding one unit is told there is nothing to price (path A).
- **A price runs one way**, said on the form: the two units are chosen separately (what you give up,
  what you want for it), and the two amounts typed through `AmountInput`.
- **Every price has an expiry**, chosen from a day, a week, a month, a year, or "already expired: for
  my figures only" (path D), which is stored as an expiry at the epoch: it converts nothing and still
  counts in estimates.
- **What a price makes of the party** ("This can make you an exchange", with the ways to limit it,
  path G) is on the form before signing, and absent for a figures-only price.
- **Signing.** The model signs with an owner key when one is on this device; otherwise the price is
  kept and shows "Not signed": it converts nothing.

## Not built here

The ceiling on how much may accumulate through a price lives with trading settings (story 31, not yet
built). Prices that follow a published source are a later feature; on a cadre a machine of the
party's own (a CLI with a cron job) can set signed prices on a schedule. The overall estimate in the
engine (story 40) is not wired yet: `estimate` in `taleus-model/rates` implements the rule.

## Validation

- `__tests__/rates.test.tsx`: the party's own price; an unpriced unit and why; each price's direction
  and state; expired and unsigned prices; setting and stopping; two different units, both sides
  something; the one-way note and the market position (absent for figures only); conversions.
- `taleus-model` `rates.test.ts` (estimates) and `engine.test.ts` (signed, verified, refused).
