---
provides: ["screen:TallyView"]
mocks: [tally, requests]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/domain/rules.md
  - design/specs/domain/amounts.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/screens/tally-view.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/04-first-look-at-an-open-tally.md
  - design/stories/mobile/05-close-a-tally.md
  - design/stories/mobile/07-review-the-agreement.md
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/stories/mobile/20-pay-a-partner.md
  - design/generated/mobile/screens/TallyView.md
depHashes: {}
---

# Consolidation: TallyView

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/TallyView.tsx` | The screen; `actionsFor()` builds the action bar, `travellingCard()` picks the delivery card |
| `apps/mobile/src/data/tally.ts` | `readTally`, `listUnrecorded`, `acknowledgeUnrecorded` (re-exported from `taleus-model/tally`) |
| `apps/mobile/src/data/requests.ts` | `listRequests(tallyId)` — requests on this tally, each with its direction |
| `apps/mobile/src/data/tallies.ts` | `forgetTally` — the one way out of a tally this phone no longer holds |
| `apps/mobile/src/components/ActionBar.tsx` | The row of icon actions under the balance |
| `mock/data/tally.{happy,error,closing}.json`, `requests.*.json` | Fixtures; `error` is an unreachable partner plus refused acts, `closing` holds a closing and a closed tally |

## Decisions

- **Layout, top to bottom.** Balance block (display-size `Amount` with its perspective sentence, a
  "settled" note at zero, and what was given but is not yet with the partner); the `ActionBar`; the
  "Not recorded" card for refused acts; a state chip plus `Marks` when not `Open`; the delivery card
  (offline, unreachable, or stalled); then cards for Terms in force, Agreement, Who they are, and open
  Requests.
- **Action bar right under the balance** (story 04 step 7). Open or closing: Pay (primary,
  `arrow-up-circle-outline`), Request (`arrow-down-circle-outline`), Terms (`document-text-outline`),
  History (`time-outline`), Close (`close-circle-outline`). A closed tally gets only Terms and History
  (story 05 step 6). A closing tally keeps every action, because chits are still recorded while it
  winds down; its chip says "winding down until the balance settles".
- **Behind an ⓘ:** the Terms card (`help.terms`), the Agreement card (`help.agreement`), Who they are
  (`help.tally-who`, which carries the caveat that what is absent may be withheld or never held, and
  that Taleus checked none of it), and Requests (`help.request`).
- **Always visible, because money depends on them:** "Credit they extended you — not value you hold"
  under Room to spend (`rules.md` § Credit); the undelivered amount beside the balance; the
  "Not recorded" footnote that nothing changed on the tally; the delivery card bodies. These are
  statements on the figure, not help.
- **Terms from the reader's side, both directions, each with its own effective date** (tally-view
  spec override). `terms.mine` and `terms.theirs` arrive already oriented, and the dates are civil
  days read through `formatCivilDate`.
- **Room to spend is its own row** and is dropped on a closed tally, which has nothing to spend
  against.
- **Unreachable is not unreadable** (story 04 path C). `counterpartyReachable: false` leaves the
  whole tally readable and lists what is pending, each with its date and a stalled chip where it
  applies. Only `tally-missing` turns into the failure screen, and that screen offers removal.
- **Requests section** lists only requests that are neither answered nor withdrawn, each saying which
  way it runs (`request.direction`) and how long it has been outstanding.
- **Refused acts** (`listUnrecorded`) are shown apart from the record with a "Seen" action that
  acknowledges them and reloads.
- Card icons: `document-text-outline`, `reader-outline`, `person-outline`, `arrow-down-circle-outline`,
  `cloud-upload-outline`, `close-circle-outline`. Figures go through `Amount`; nothing is interpolated.

## Not built here

Changing one's own terms from here (story 04 step 7, "change their terms"; story 03) — Terms opens
the read-only `TallyTerms`. Paying through the network (story 30) is not offered.

## Validation

- `__tests__/screens.test.tsx`: the tally asked for is the one shown, and both directions of terms
  show their own effective dates.
- `__tests__/closing.test.tsx`: a closed tally offers no Pay or Close, keeps History, and drops Room
  to spend; a closing tally still offers Close and says it is winding down.
- `yarn jest __tests__/screens.test.tsx __tests__/closing.test.tsx` passes.
