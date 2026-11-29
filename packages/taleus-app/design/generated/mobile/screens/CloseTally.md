---
provides: ["screen:CloseTally"]
mocks: [tally]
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
  - design/stories/mobile/04-first-look-at-an-open-tally.md
  - design/stories/mobile/05-close-a-tally.md
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/generated/mobile/screens/CloseTally.md
depHashes: {}
---

# Consolidation: CloseTally

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/CloseTally.tsx` | The screen: before a close, and while closing |
| `apps/mobile/src/data/tally.ts` | `readTally`, `requestClose` |
| `mock/data/tally.{happy,closing}.json` | An open tally to close; closing tallies, one owed to this party, one with a trivial remainder |

## Decisions

- **Two states.** Without `tally.closing` the screen is the warning card "Before you ask"
  (`warning-outline`) and the "Ask to close it" action (`close-circle-outline`). With it, the heading
  "This tally is closing", who asked and when (or that both did), the close request's `Marks`, and
  the Settling card.
- **Warned before the act** (step 2): "A request to close cannot be taken back" and "You do not need
  their agreement, and they cannot refuse it. They keep everything they are owed." These stay
  visible — they are the act's consequences, not help.
- **Behind an ⓘ:** the Settling card (`hourglass-outline`) carries `help.closing` — that lifts only move
  the balance toward zero now, and that a closing tally waits on settlement, not finished and not
  broken (step 4, path C). The Give the balance back card (`arrow-undo-outline`) carries
  `help.close-return`: handing back what one is owed is an ordinary act of giving value.
- **Always visible in Settling:** the outstanding balance (or that nothing is owed, path B), any agreed
  settle-by date, and, past it, that nothing has been added to the balance for it (path C step 5).
- **Settled two ways** (step 5). The party owing gets "Settle it" (`arrow-up-circle-outline`) to
  `PayPartner` with the balance; the party owed may give the balance back through `PayPartner`. Both
  are ordinary chits that land in the history.
- **Nothing is written off automatically** (path A). Whether a remainder is trivial enough to offer
  that for is the engine's `closing.offerWriteOff`, never a threshold this app invents; the offer goes
  only to the party owed, names the remainder through `amountText` so it reads in its unit, and once
  declined says it will not be asked again.
- **Unreachable partner** (path F): a `cloud-offline-outline` card says there may be nothing to add,
  including the settling that would close it, and that everything stays readable.
- **No way back** (path E): a request is not reversible, so the screen offers none. A second request
  changes nothing; `requestClose` moves `requestedBy` between `me`, `them` and `both`.
- Closing gates lifts, not chits: a chit that grows a closing tally's balance is recorded with a
  warning on `PayPartner` (`growsClosing`), per `rules.md` § Credit.

## Not built here

Path D — a payment in flight holding a close open — is not reflected here. Notifying the partner
(step 3) belongs to notifications.

## Validation

- `__tests__/closing.test.tsx`: the irreversibility warning; a second request changing nothing; a
  closing tally recording an entry that grows its balance; a closed tally refusing entries; nothing to
  settle at zero; awaiting settlement rather than broken; the write-off offered only to the party owed
  and not nagging; a missed date with nothing added; a remainder in its unit. Its last two tests cover
  `TallyView` on closing and closed tallies. `paying.test.tsx` covers the `PayPartner` warning.
- `yarn jest __tests__/closing.test.tsx` passes.
