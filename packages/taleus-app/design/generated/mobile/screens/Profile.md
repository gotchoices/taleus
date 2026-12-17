---
provides: ["screen:Profile"]
mocks: [profile]
dependsOn:
  - design/specs/project.md
  - design/specs/domain/interfaces.md
  - design/specs/domain/rules.md
  - design/specs/mobile/navigation.md
  - design/specs/mobile/screens/index.md
  - design/specs/mobile/global/ui.md
  - design/specs/mobile/global/i18n.md
  - design/specs/mobile/global/toolchain.md
  - design/generated/mobile/foundation.md
  - design/stories/mobile/11-my-profile-and-disclosure.md
  - design/generated/mobile/screens/Profile.md
depHashes: {}
---

# Consolidation: Profile

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Profile.tsx` | The screen, with local `Editor` and `CorrectionCard` |
| `apps/mobile/src/data/profile.ts` | `readProfile`, `setField`, `staleHolders`, `authorizeCorrection` (and the disclosure operations `DisclosureView` uses) |
| `taleus-model` `profile` area | `Profile` (`held`, `disclosures`), `Disclosure`, `Field`, `Delivery`, `InfoRequest` |
| `apps/mobile/src/util/fields.ts` | The fixed field vocabulary (`knownFields`), heading and inline forms, field lists |
| `mock/data/profile.{happy,empty,error}.json` | Jan's record and six counterparties; only a name told to one person; one counterparty unreachable |

## Decisions

- **Saving to your other cadrons.** A `SavingLine` heads the screen: while a change to the party's
  records has yet to reach their other cadrons it says so, and nothing once it has
  (`global/ui.md` § The party's own records).
- **Layout.** Three cards: Details (what the party holds), Add (fields it could add), and Disclosure (who it
  has told what).
- **Details** (`person-circle-outline`, ⓘ `profile-held`): each field an `OpenableRow` that
  opens an inline editor. That writing something down sends nothing is the explanation behind the
  ⓘ; the separation itself is structural — held and disclosed are separate lists in the model.
- **Add** (`add-circle-outline`): one `add-outline` row per known field not yet held.
- **Disclosure** (`eye-outline`, ⓘ `disclosure`): one `OpenableRow` per counterparty
  (`person-outline`) into `DisclosureView`, with a one-line summary of the fields sent, marked "Goes with the offer, if they sign it" when everything
  sent is still pending formation.
- **A correction is offered, never assumed** (path D). Saving a value others hold raises a
  correction card (`sync-outline`) naming each holder with the value they have, all picked by
  default; "Not now" sends nothing, "Send to the ones I picked" calls `authorizeCorrection`. The result reports per
  counterparty, and an undelivered correction is shown in the warning colour rather than counted as
  sent. These are visible statements, not help: they are about what a partner now holds.
- **The field vocabulary is fixed**, so "you have no address for them" is sayable, and each field
  has a heading form and an inline form because capitalisation mid-sentence is the language's
  business.

## Not built here

Choosing what to disclose at formation (story 11 steps 3-5) is not offered by `CreateInvitation` or
`ReviewInvitation`; the `rae-offer` fixture carries pending disclosure so the state reads correctly.
A standing invitation's public disclosure (path C) belongs to `StandingInvitation`.

## Validation

`__tests__/disclosure.test.tsx`, 14 tests covering this screen and `DisclosureView` together:
holding is not disclosing, who has what, corrections only where authorized, a correction as a new
statement, an undelivered correction, declining a correction, and the single-disclosure party.
