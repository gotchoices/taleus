---
provides: ["screen:TrustedPublishers"]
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
  - design/stories/mobile/08-publishers-i-trust.md
  - design/stories/mobile/42-settings.md
  - design/generated/mobile/screens/TrustedPublishers.md
depHashes: {}
---

# Consolidation: TrustedPublishers

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/TrustedPublishers.tsx` | The screen, with a local `Publisher` row |
| `apps/mobile/src/data/publishers.ts` | `listTrusted`, `trustPublisher`, `untrustPublisher`, `trustAgreement` |
| `taleus-model` `publishers` area | The list kept in device state; `BUILT_IN_PUBLISHER` (sereus.org) always first |
| `taleus-model/src/mock/publishers.ts` | In-memory list over the built-in entry; no fixture |

Reached from the Settings row "Trusted publishers".

## Decisions

- **Saving to your other cadrons.** A `SavingLine` heads the screen: while a change to the party's
  records has yet to reach their other cadrons it says so, and nothing once it has
  (`global/ui.md` § The party's own records).
- **Layout.** An `Explain` (`publisher`: who stands behind an agreement, and that trusted
  publishers' agreements are offered without a warning), the list card, and an add card.
- **The list** (`ribbon-outline`, ⓘ `publishers-kept`): the ⓘ says the list is kept for the party as
  it decides on agreements (`ReviewInvitation`'s trust choice, `CreateInvitation`'s import), so
  nobody has to come here (story 08 step 5). Each publisher is a `Row` with its domain and either
  "Makes Taleus · always trusted" or the date it was added.
- **sereus.org is fixed**: no remove action, and the model refuses to remove it.
- **Removing confirms in place** and says, visibly, that tallies already agreed carry on unchanged
  (path E); "Stop trusting" (`close-circle-outline`) is pressed twice, with "Keep it" beside it. It
  stays visible because it answers the one worry removing raises.
- **Adding by name** (`add-circle-outline`): a domain field with a note, and "Trust this publisher".
  The model validates the name (Stroc's `isDomain`) and the error is shown in place.

## Not built here

Why a publisher was added (story 08 step 5 mentions it); only when.

## Validation

`__tests__/agreements.test.tsx`, the "publishers a party trusts" test: sereus.org built in, another
added by name, the removal confirmation, and removing it again. The rest of that file covers
`Agreement` and `ReviewInvitation`.
