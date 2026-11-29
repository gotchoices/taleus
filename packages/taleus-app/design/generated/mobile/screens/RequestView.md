---
provides: ["screen:RequestView"]
mocks: [requests, tally]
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
  - design/stories/mobile/21-ask-to-be-paid.md
  - design/stories/mobile/22-respond-to-a-request.md
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/generated/mobile/screens/RequestView.md
depHashes: {}
---

# Consolidation: RequestView

Built from stories 21 and 22 (with 15 for delivery marks); no screen spec. Reached from `Attention`
and `AttentionHistory` (items carry `requestId`) and from `EntryDetail`; `TallyHistory` lists
requests but does not open them.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/RequestView.tsx` | One request, from whichever side of it |
| `apps/mobile/src/data/requests.ts` | `readRequest`, `declineRequest`, `withdrawRequest` |
| `apps/mobile/src/data/tally.ts` | `readTally` for the unit and partner name |

## Decisions

- **It does not lapse.** Story 21 governs over 22's earlier wording: no expiry anywhere; the screen
  shows "Waiting N days" (`outstandingDays`) instead.
- **Layout:** lead ("{name} is asking you for" / "You are asking {name} for"); `stillAsked` at display
  size; `Marks` for this party's own act until the partner holds it; a **Request** card (For, Waiting,
  a direction `Chip`, and when part-answered "Paid against it so far" and "Still asked"); then the
  actions for this side; then **Who is asking** (on your tally with {name}, and See what you have
  traded → `TallyHistory`), which is path E's way to tell a forgotten obligation from a mistake.
- **Each side gets only its own choices.** Asked of me: **Answer** (Pay it, Pay part of it) and
  **Decline** (optional reason). Asked by me: **Withdraw** (Take it back). A settled request (refused,
  withdrawn, answered) shows its state line instead.
- **Behind ⓘ:** `request-standing` (Request card), `request-answer`, `request-decline` (costs nothing,
  moves nothing), `request-withdraw` (they see it withdrawn rather than vanishing).
- **Always visible:** what is still asked; "Nothing pretends the part settled the whole" with a part
  answer; the settled state lines ("Declined. They are told, and nothing moved.").
- **Icons:** Request `document-text-outline`, Answer and Pay it `arrow-up-circle-outline`, Pay part
  `pie-chart-outline`, Decline `close-circle-outline`, Withdraw `arrow-undo-outline`, Who is asking
  `person-outline`, history `time-outline`.
- **The amount is theirs** (story 22 step 3): Pay it hands `PayPartner` the still-asked figure and
  `answers: request.id`; Pay part hands only `answers`, since the part is the payer's figure.
- **The tie is made where value moves**: an entry carrying `answers` applies against the request in
  the model (`applyToRequest`), which recomputes applied and still asked.
- If the tally cannot be read, the unit falls back to dollars and the name to the request's requester.

## Not built here

- Requesting more room instead of paying past the limit (story 22 path C) is story 03 path C.

## Validation

`__tests__/answering.test.tsx`: a part-answered request shows applied and still asked; no expiry
anywhere, only how long it has waited; paying hands over the requester's amount; paying part opens
without one; an answering entry records what was applied; declining moves nothing and stops it
waiting; a request this party made can be taken back, not answered. `attention.test.tsx` and
`terms.test.tsx` reach it from other screens.
