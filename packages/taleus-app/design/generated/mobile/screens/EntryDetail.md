---
provides: ["screen:EntryDetail"]
mocks: [tally, entries, requests]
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
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/stories/mobile/24-tally-history.md
  - design/generated/mobile/screens/EntryDetail.md
depHashes: {}
---

# Consolidation: EntryDetail

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/EntryDetail.tsx` | The screen, titled "Chit" |
| `apps/mobile/src/data/entries.ts` | `readEntry(tallyId, entryId)` |
| `apps/mobile/src/data/requests.ts` | `listRequests` — filtered to the requests this entry answers |
| `apps/mobile/src/data/tally.ts` | `readTally` — unit and partner name |
| `mock/data/entries.error.json` | A routed entry that has not committed (story 24 path A) |

## Decisions

- **Built for the entry nobody recognises** (path C). It answers, in the order a reader asks: how
  much and which way (display-size `Amount` and a sentence: "{name} gave you this" / "You gave
  {name} this", or "Value reached you / left through this tally" for a routed entry), then what it was
  for, when (`formatInstantTime`, which already carries the date), and where the balance stood after.
- **Behind an ⓘ:** the Who signed it card (`create-outline`) carries `help.chit` — what a chit is and
  that the party who gives value signs it; the What it answered card (`checkmark-done-outline`)
  carries `help.request`; the closing `Explain` "Don't recognise it?" opens `help.entry-complete`,
  which says this is everything the record holds and nothing in the history is anonymous.
- **Always visible:** who signed, stated with the rule ("You did. The party who gives the value signs
  the entry."), or that neither party typed it; the unsettled note that the figure is what it would
  come to and is not done (path A); each delivery or dated-ahead mark with its longer note (story 15,
  path F).
- **Routed value is said differently** because nobody handed it over (step 5); "You gave Mara this"
  would be false for it.
- **What it answered** lists each request with its amount and an "Open the request" action
  (`open-outline`) to `RequestView`.

## Not built here

Nothing beyond `TallyHistory`'s own gaps (narrowing, running balance, export).

## Validation

- `__tests__/terms.test.tsx`, four tests: who signed and what it answered (opening `RequestView`), an
  entry neither party typed, an unsettled movement visibly unfinished, and the unrecognised entry told
  everything held about it.
- `yarn jest __tests__/terms.test.tsx` passes.
