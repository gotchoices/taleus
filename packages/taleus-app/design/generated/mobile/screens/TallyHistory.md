---
provides: ["screen:TallyHistory"]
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
  - design/generated/mobile/screens/TallyHistory.md
depHashes: {}
---

# Consolidation: TallyHistory

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/TallyHistory.tsx` | The screen; `Asked` (list header), `EntryRow` |
| `apps/mobile/src/data/entries.ts` | `listEntries(tallyId)` — signed entries, most recent first, each with the balance after |
| `apps/mobile/src/data/requests.ts` | `listRequests(tallyId)` — outstanding and part-answered requests |
| `apps/mobile/src/data/tally.ts` | `readTally` — unit and partner name |
| `apps/mobile/src/util/marks.ts` | `actMarks` — delivery, may-fail, stalled, dated-ahead |
| `mock/data/entries.{happy,empty,error}.json` | Entries keyed by tally; `error` holds an unsettled routed entry |

## Decisions

- **Layout.** A `FlatList` of entries with outstanding requests as its header block, so requests sit
  beside the ledger rather than in it (story 24 step 7). Empty only when there are neither entries nor
  requests.
- **Behind an ⓘ:** `help.request`, as an `Explain` ("About requests") under the requests block — that a
  request moves nothing and only signed chits move the balance.
- **Always visible:** every entry's balance after, stated from this party's side ("Balance after:" +
  `Amount` + "owed to you" / "you owe", or "settled"). The figure is rendered, not interpolated, so
  it keeps its notation. An unsettled entry's urgent `hourglass-outline` chip ("Not yet settled",
  path A) and the delivery and dated-ahead marks (story 15, path F) are statements about value, not
  help.
- **Each entry shows** memo, `Amount` with its direction (word, sign and colour through
  `directionOf`), date, who recorded it ("You recorded this" / "They recorded this") or "Passed
  through" for a routed entry (step 5), and a `checkmark-done-outline` chip when it answered a
  request (step 6).
- **Requests say which way they run** ("Asked of you" / "Asked by you"); part-answered ones show what
  was applied and the days outstanding (`rules.md` § Requests). Each carries its `Marks`.
- **Rows keep their own layout** — a bare `Pressable`, not `OpenableRow` — because what a reader
  scans is the figure and the balance after, and a chevron column would push both. Each opens
  `EntryDetail`.

## Not built here

Narrowing by period, size, exact amount or purpose, and the running balance over time (path B);
export and books (path E, story 25). The prospective balance of an unsettled entry is shown only on
`EntryDetail`.

## Validation

- `__tests__/screens.test.tsx`: requests sit beside the ledger and say which way they run; the
  balance after an entry states its side.
- `yarn jest __tests__/screens.test.tsx` passes.
