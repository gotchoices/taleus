---
provides: ["screen:AttentionHistory"]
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
  - design/generated/mobile/screens/AttentionHistory.md
depHashes: {}
---

# Consolidation: AttentionHistory

Built from story 23 paths E and F; no screen spec. In the ATTENTION stack, above `Attention`.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/AttentionHistory.tsx` | What has been through the list, and what became of each |
| `apps/mobile/src/data/attention.ts` | `listPast`, `bringBack` |
| `mock/data/attention.{happy,empty,error}.json` | `past` items with outcomes; items set aside this session join them |

## Decisions

- **Every entry names an outcome.** Nothing quietly disappears: an item leaving the list is an event.
  The intro says so. Outcomes: answered, refused ("You said no"), withdrawn ("{name} took it back"),
  lapsed ("Ran out unanswered"), set aside.
- **The two that are not answers say so, visibly.** Lapsed: it stopped asking because it stopped
  being answerable, not because it was handled. Set aside: still unanswered, and nothing about it
  reached the partner. These guard against reading either as "dealt with", so they are statements on
  the row, not help behind an ⓘ.
- **Row:** the same `kind` summary as `Attention`, the amount with its own unit, the outcome as a
  `Chip` (never urgent: everything here has stopped asking), and "Arrived {date} · {date}".
- **Bring it back** (path F step 4, `arrow-undo-outline`) on set-aside items only; it reloads the list.
- **A past item opens the thing it was about**, by the same routing as `Attention`: `RequestView`
  with `requestId`, else the named tally route or `TallyView`.
- **No ⓘ here**; the screen explains itself through outcomes.
- An empty history is its own `Empty` ("Nothing has been through yet").

## Not built here

- Outcomes reaching every cadron (path G) need the engine.
- No entry point except `Attention`'s empty state.

## Validation

`__tests__/attention.test.tsx` (shared with `Attention`): everything that left the list says what
became of it; lapsing is distinguishable from being dealt with; a set-aside item can be brought back;
a past item opens the thing it was about; a party with no history is told so plainly.
