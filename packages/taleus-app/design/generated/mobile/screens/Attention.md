---
provides: ["screen:Attention"]
mocks: [attention]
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
  - design/stories/mobile/23-what-needs-my-attention.md
  - design/generated/mobile/screens/Attention.md
depHashes: {}
---

# Consolidation: Attention

Built from story 23; no screen spec. The root of the ATTENTION tab (tab label "Needs you").

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Attention.tsx` | Everything waiting, across every tally |
| `apps/mobile/src/data/attention.ts` | `listAttention`, `setAside`, `soonWithinDays` (7) |
| `apps/mobile/src/navigation/routes.ts` | `isTallyRoute`, which decides where an item lands |

## Decisions

- **Two lists, not one with a badge.** Items waiting on this party are the body; items waiting on
  somebody else sit in a footer under "Waiting on somebody else", chipped "Waiting on them" and never
  offered an action (path D).
- **Each row states what, who, what it costs and how long** (step 3): the summary is written from the
  item's `kind` through `t()` (`summary-offer`, `-request`, `-closing`, `-invitation`, `-unrecorded`,
  `-stalled`) with the partner's name; the amount, when there is one, through `Amount` with the
  item's own unit (`unitOf`, so a unit dividing by sixty keeps its divisor); "Waiting N days" from
  `waitingDays`, derived in the model. The fixture carries no English.
- **Urgency is derived, not read** (path B): `daysLeft` gives "Runs out today / tomorrow / in N days",
  coloured negative within `soonWithinDays`; no deadline reads "No deadline". Kinds that report
  rather than ask (`unrecorded`, `stalled`) show no deadline line at all.
- **Setting aside** ("Not now", `archive-outline`) stops an item asking without answering it; it is
  recorded in the attention layer alone and nothing reaches the partner. A session count ("N dealt
  with just now") lets a party work through a backlog (path C); it resets on leaving.
- **Items are reachable** (step 4): a request item carrying `requestId` opens `RequestView`; others
  open the route they name when `isTallyRoute` accepts it (`ReviewOffer`, `CloseTally`…), else
  `TallyView`.
- **Automated settling never appears.** Value moving under signed settings needs nothing; the fixture
  has no such item by design.
- **Nothing waiting is a good state**: "Nothing needs you", and a secondary action (`time-outline`)
  to `AttentionHistory`.
- **No ⓘ here.** Rows are self-describing names and figures; nothing on this screen needs a concept
  explained. Rows carry no leading icon; the `Chip` ("Needs you", urgent) marks whose move it is.

## Not built here

- Dealing with an item on one cadron settling it on every cadron (path G) needs the engine; arriving
  with an item already resolved reads correctly.
- `AttentionHistory` is reachable only from the empty state; with items waiting there is no way to it.

## Validation

- `__tests__/attention.test.tsx`: urgent vs open without date arithmetic; a request item lands on the
  request; setting aside answers nothing, is never presented as a refusal, and can be undone; the
  session count; items waiting on others are shown, not demanded; a unit dividing by sixty keeps its
  divisor; nothing waiting offers the way to history.
- `__tests__/screens.test.tsx`: items are reachable and say how long they have waited.
