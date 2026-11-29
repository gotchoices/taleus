---
provides: ["screen:TallyList"]
mocks: [tallies]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/domain/rules.md
  - design/specs/domain/amounts.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/screens/tally-list.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/04-first-look-at-an-open-tally.md
  - design/stories/mobile/06-find-a-tally.md
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/generated/mobile/screens/TallyList.md
depHashes: {}
---

# Consolidation: TallyList

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/TallyList.tsx` | The launch route once a party exists; `TallyRow`, `AddTally` |
| `apps/mobile/src/data/tallies.ts` | `listTallies()` (re-exported from `taleus-model/tallies`) |
| `mock/data/tallies.{happy,empty,error,unreadable}.json` | Fixtures; `unreadable` lists tallies as last read, each saying why |

## Decisions

- **Layout.** A flat list of `OpenableRow`s, one per tally: the name and balance on the first line;
  chips, the perspective word, and "Last activity" on the second. Each row opens `TallyView`.
- **No total** (tally-list spec override). Units are not combined; the cross-unit estimate belongs to
  `Position`.
- **A tally that has not begun trading gets no balance** (spec override, story 06 path C). Offered,
  Forming and Expired rows suppress the figure and show "Nothing traded yet" with their state chip.
- **An invitation nobody has taken up** has no partner to name, so the row shows the party's own note
  (or "An invitation") with the chip "Not yet accepted" (`TallySummary.invitation`).
- **Chips lead, with icons:** `warning-outline` for an unreadable tally (urgent unless it is merely
  starting or unreachable), `alert-circle` for "Needs you" (urgent), `cloud-upload-outline` for what
  is not yet with the partner (story 15 step 3), plus a plain state chip when not `Open`.
- **Perspective drives direction**, never sign arithmetic: `balance.perspective` sets the wording,
  sign and colour through `Amount`.
- **Starting another tally stays one tap away** (spec override): a large Ionicons `add` in the header
  right, set by the screen with `navigation.setOptions`, opens `CreateInvitation`. The empty state
  offers "Invite someone" (`person-add-outline`) and "I have an invitation" (`qr-code-outline`, to
  `Scan`).
- **No ⓘ here.** The list is names, figures and state. The empty state's body says in one sentence
  what a tally is, since a party with no tallies has nothing else on screen.
- The row keeps `alignItems: 'center'` rather than `'baseline'`: `Amount` is a View, and Yoga gives a
  baseline row with a non-text child zero height.

## Not built here

Sorting, filtering and search — by partner, unit, disclosed details, or state (story 06 sequence and
paths B, E, F). Closed tallies are listed among the rest rather than apart (path F). Outstanding
invitations appear as rows but cannot be filtered to.

## Validation

- `__tests__/screens.test.tsx`: an offered tally has no balance, every row says when it last moved,
  and the header `add` opens `CreateInvitation`.
- `__tests__/scan.test.tsx`: the empty state's "I have an invitation" opens `Scan`.
- The `unreadable` variant has no test; check it through `taleus://screen/TallyList?variant=unreadable`.
