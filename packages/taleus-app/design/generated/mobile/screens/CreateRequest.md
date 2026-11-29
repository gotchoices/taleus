---
provides: ["screen:CreateRequest"]
mocks: [tally, requests]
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
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/generated/mobile/screens/CreateRequest.md
depHashes: {}
---

# Consolidation: CreateRequest

Built from story 21 (with 15 for delivery); no screen spec. Reached from `TallyView`'s Ask action.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/CreateRequest.tsx` | Asking a partner to be paid |
| `apps/mobile/src/data/tally.ts` | `readTally` for the unit and partner |
| `apps/mobile/src/data/requests.ts` | `createRequest(tallyId, { amount, memo })` |

## Decisions

- **There is no expiry field, and its absence is the point** (step 3). A request stands until the
  payer answers it or the requester takes it back; a "valid until" control would contradict the
  model, not just the wording.
- **Layout:** lead "What are you asking {name} for?"; Amount; "What is it for?" memo; an `Explain`
  "About requests"; **Ask for it** (`send-outline`), live only with an amount.
- **Behind ⓘ:** `request-standing` — a request is a statement of what is owed, obliges nobody by
  itself, only signed chits move the balance, and it does not tick. It opens the first time it is met,
  which is normally here, where a party first meets a request.
- **Delivery** (story 15): on success an `Empty` "Asked" says the partner is asked to answer it; when
  `delivery` is not `delivered`, the body says it is on its way, or goes when their side can be
  reached, and that the request is marked until they hold it.
- A failed `createRequest` shows the error in place, in the negative colour.
- Amounts are typed as a decimal and converted with the unit's divisor.

## Not built here

- From the "Asked" screen there is no way on to the request itself; it is followed in `RequestView`,
  reached from `Attention` or `EntryDetail`.
- A newcomer with no tally (path A) gets an invitation rather than a request; nothing here routes to
  `CreateInvitation` or `StandingInvitation`.
- Asking for more room rather than paying past the limit is story 03 path C.

## Validation

`__tests__/paying.test.tsx`: the screen says a request obliges nobody and does not tick; no expiry
control exists; asking shows "They are asked to answer it"; a new request is `asked-by-me`,
`waiting`, with nothing applied.
