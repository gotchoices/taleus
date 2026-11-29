---
provides: ["screen:TallyTerms"]
mocks: [tally, terms]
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
  - design/stories/mobile/03-negotiate-terms.md
  - design/stories/mobile/07-review-the-agreement.md
  - design/stories/mobile/08-publishers-i-trust.md
  - design/generated/mobile/screens/Agreement.md
  - design/generated/mobile/screens/TallyTerms.md
depHashes: {}
---

# Consolidation: TallyTerms

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/TallyTerms.tsx` | The screen; `Proposal`, `Change`, `previousOnSameSide` |
| `apps/mobile/src/data/tally.ts` | `readTally`, `readTerms` — history of agreed changes and any proposal |
| `apps/mobile/src/components/PublisherNote.tsx` | Who stands behind the agreement (foundation) |
| `mock/data/terms.{happy,error}.json` | Terms history, proposals, and the agreement documents |

## Decisions

- **Three places a figure can be, kept apart** (story 07 paths A, B): In force today
  (`document-text-outline`), Agreed, not yet in force (`calendar-outline`, soonest first), and
  Proposed, not agreed (`chatbubble-ellipses-outline`). Collapsing any two would tell the reader they
  may do something they may not.
- **Layout after those:** How the terms got here (`time-outline`, newest first, each change against
  the previous one on the same side), The agreement (`reader-outline`), and Who {name} says they are
  (`person-outline`). A tally not `Open` leads with its state chip and "Everything about it stays
  readable" (path F).
- **Behind an ⓘ:** In force today (`help.terms`), Agreed, not yet in force (`help.terms-coming`: a
  reduction waits out notice and stacks on the future), The agreement (`help.agreement`), and Who they
  say they are (`help.tally-who`).
- **Always visible, because they decide what governs money:** under coming changes, either "What is
  already outstanding stays under the terms it was advanced under" or, with nothing outstanding, that
  the reduction applies at once (paths D, E); "Governs what happens from then on" on a change that
  governs new activity; the proposal footnote that nothing about it changes what either party may do
  today.
- **Both directions from the reader's side, each with its own effective date**, as on `TallyView`.
- **A tally nobody amended** derives its opening pair from the terms in force and says so ("These are
  the terms you opened with"), rather than a fixture repeating what `readTally` answers.
- **The contract is named here and read on `Agreement`.** The card shows the title and
  `PublisherNote`, and an `OpenableRow` (`book-outline`) opens `Agreement` with the tally. The terms
  never wait on the document, so a contract that cannot be read leaves the terms readable.
- **Disclosure opens across tabs**: an `OpenableRow` (`eye-outline`) navigates to `SettingsTab` →
  `DisclosureView` with the tally (path C).
- **Figures are rendered, never interpolated**; `amountText` would put a decimal point back.

## Not built here

Proposing or changing one's own terms, or calling the balance in (story 03 paths C, D, E). This
screen reads; nothing on it binds.

## Validation

- `__tests__/terms.test.tsx`, ten tests for this screen: both directions in force, a reduction's today
  and coming figures, stacking without reaching back, a proposal apart from what binds, previous terms,
  an unamended tally, the contract named and opened, terms readable when the contract is not, the
  disclosure opened, and a closing tally fully reviewable.
- `yarn jest __tests__/terms.test.tsx` passes.
