---
provides: ["screen:PayPartner"]
mocks: [tally, entries]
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
  - design/stories/mobile/20-pay-a-partner.md
  - design/stories/mobile/05-close-a-tally.md
  - design/stories/mobile/15-what-reaches-my-partner.md
  - design/stories/mobile/22-respond-to-a-request.md
  - design/generated/mobile/screens/PayPartner.md
depHashes: {}
---

# Consolidation: PayPartner

Built from story 20 (with 05 for a closing tally, 15 for delivery, 22 for answering a request); no
screen spec. Reached from `TallyView`'s Pay action, `RequestView` (pay it / pay part) and `CloseTally`.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/PayPartner.tsx` | Recording value this party gives, as a signed chit |
| `apps/mobile/src/data/tally.ts` | `readTally` for the unit and partner |
| `apps/mobile/src/data/entries.ts` | `previewEntry` (balance after, room after, `beyondLimit`, `growsClosing`), `recordEntry` |

## Decisions

- **It needs nobody's agreement** (step 4): no approval step, no pending-on-them state. That fact sits
  behind the ⓘ on the **Before you sign** card (`help.pay-own-act`, which also says a signed chit is
  never edited; a correction is a further chit).
- **The effect is shown before signing** (step 2): Before you sign shows "Where you would stand"
  (`Amount` with the resulting perspective) and "Room left of what they let you owe". `previewEntry`
  does the arithmetic once, in the model.
- **Which side of zero is arithmetic** (path F): a payment that crosses zero is the same act; the
  preview just reports the new perspective. No "settle up" flow.
- **Always visible, because money depends on them:** going past the partner's limit warns with how far
  (`beyond-title`, `warning-outline`) and does not block — a pledge is the party's own promise; on a
  closing tally an entry that moves the balance from zero warns (`hourglass-outline`) and still
  records; a failure (`close-circle-outline`) says nothing changed and that retrying will not record
  twice; the done screen says whether the chit is with the partner or only recorded on this side.
- **Delivery** (story 15): `Entry.delivery` other than `delivered` gives "Recorded on your side", with
  a body for on-its-way vs waiting for their side to be reachable.
- **One act, one id.** `actId` is minted once per tally visit, so retrying cannot record twice.
- **Answering a request** (story 22): `amount` prefills the requester's figure; `answers` ties the
  chit to the request. Paying part arrives with no prefill.
- **Layout:** lead "What are you giving {name}?"; Amount; "What is it for?" memo; the cards above;
  **Sign it** (`create-outline`), live whenever there is an amount, with "An amount is needed" otherwise.
- Amounts are typed as a decimal and converted with the unit's divisor; shown with `Amount`.

## Not built here

- Correcting a mistake as one affordance (path C): the further chit works, the asking half is
  `CreateRequest`, but nothing joins them.
- Paying with value someone else owes (path B) is `PayThroughNetwork`, a draft.
- In-screen confirmation for this binding route (`navigation.md` § Route options): signing is one tap
  after the preview.

## Validation

`__tests__/paying.test.tsx`: the preview shows balance after and room left; crossing zero is
arithmetic; past the limit warns with how far and still signs; a closing tally warns and still signs;
an entry lands in the history needing nobody; an unreachable partner leaves the history unchanged;
the same `actId` records once. `__tests__/answering.test.tsx`: paying hands over the requester's
amount, paying part opens empty, and an answering entry records what was applied.
