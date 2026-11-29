---
provides: ["screen:DisclosureView"]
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
  - design/generated/mobile/screens/DisclosureView.md
depHashes: {}
---

# Consolidation: DisclosureView

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/DisclosureView.tsx` | The screen, with local `SentField` and `RequestCard`; route param `tallyId` |
| `apps/mobile/src/data/profile.ts` | `readProfile`, `discloseMore`, `askFor`, `answerRequest` |
| `apps/mobile/src/util/fields.ts` | Field labels, inline forms and lists, shared with `Profile` |
| `mock/data/profile.{happy,empty,error}.json` | `Profile`'s fixtures; the screen picks one disclosure by `tallyId` |

## Decisions

- **Both directions on one screen**, as cards in order: Told to {name}, Tell them more, From {name},
  Not here, then one card per information request.
- **Told to {name}** (`arrow-up-circle-outline`): each sent field with when it was sent, "not yet
  agreed" when pending formation, or struck through and dated when a later statement superseded it.
  A correction does not erase what it replaced (path D step 4).
- **Tell them more** (`add-circle-outline`, ⓘ `disclosure-tell-more`): a multi-select of held fields
  not yet sent, and "Send". The ⓘ says it goes on the tally as it stands — no new tally, no new
  terms — and that they are told (step 7).
- **From {name}** (`arrow-down-circle-outline`): their fields, with a visible footnote that this is
  their claim and Taleus verified none of it (path E step 2). It stays visible because it bears on
  how much to rely on a partner.
- **Not here** (`help-circle-outline`, ⓘ `disclosure-missing`): the missing fields named, never
  called "withheld"; the ⓘ says the difference between withheld and never recorded does not reach
  here (path E step 3). "Ask" opens a field picker and an optional reason, then `askFor` (step 4).
- **Requests.** Mine show waiting, supplied or declined with dates. Theirs, when unanswered, offer
  "I would rather not" and "Send it" side by side, with a visible note on what they will see;
  "Send it" is disabled with a stated reason when the party holds nothing to send (path A, path B).
  A refusal is recorded as an answer.

## Not built here

What the counterparty's device shows when told (story 43): no notices exist yet.

## Validation

`__tests__/disclosure.test.tsx` (14 tests, shared with `Profile`): more disclosed on an existing
tally, their claim not verified, missing presented without saying which kind, asking, a refusal as
an answer from either side, supplying an answer, and pending disclosure at formation.
