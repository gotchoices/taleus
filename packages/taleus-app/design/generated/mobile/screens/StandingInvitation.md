---
provides: ["screen:StandingInvitation"]
mocks: [standing, agreements, profile]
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
  - design/stories/mobile/01-invite-a-partner.md
  - design/stories/mobile/10-first-run.md
  - design/stories/mobile/11-my-profile-and-disclosure.md
  - design/stories/mobile/21-ask-to-be-paid.md
  - design/generated/mobile/screens/StandingInvitation.md
depHashes: {}
---

# Consolidation: StandingInvitation

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/StandingInvitation.tsx` | The screen, with local `Published` and `Publisher` (the form) |
| `apps/mobile/src/data/standing.ts` | `readStanding`, `publishStanding`, `withdrawStanding` |
| `apps/mobile/src/data/invitations.ts` | `listAgreements`, for the agreement choice and the published agreement's title |
| `apps/mobile/src/data/profile.ts` | `readProfile`: what the party holds, which is what it can choose to disclose |
| `apps/mobile/src/util/fields.ts` | Field labels and lists for disclosure |
| `mock/data/standing.{happy,empty}.json` | One published with takers; and a party who has none |

## Decisions

- **Layout.** Two `Explain`s first, then one of: the form (publishing), the published invitation, or
  a "None published" card with "Publish" (`qr-code-outline`).
- **Behind ⓘ:** `standing-invitation` (one invitation, one set of terms, anyone may use it, each
  taker gets their own tally), `standing-findable` (no directory; findable only through what is
  handed out — story 10 path E), `standing-terms` on the Terms card (credit limit per newcomer,
  extending nothing still works — story 21 path A — and the terms bind only the publisher), and
  `standing-taken-up` on the takers card (each its own tally, not bound to what was published).
- **Visible, never folded:** the disclosure warning that whatever is chosen goes to everyone (story 11
  path C). It sits above the field picker on the form, nothing is pre-selected, and "Publish now"
  waits on the party ticking that they understand; it is repeated on the published invitation,
  where the party is deciding whether to leave it up.
- **Published invitation.** "Hand this out" (`share-outline`) shows the selectable link, when it
  went live, and a "Share" action through React Native's `Share`. Terms (`document-text-outline`):
  limit as an `Amount`, notice days, unit, agreement title. Disclosure (`eye-outline`). Tallies from it
  (`people-outline`): one `OpenableRow` per taker into `Tallies > TallyView`. Withdraw
  (`close-circle-outline`) with a footnote that tallies already opened are untouched; a withdrawn
  invitation offers "Publish again".
- **The form** defaults to a zero limit in US dollars, 14 days' notice and the recommended
  agreement. No expiry: it stands until withdrawn, which is what distinguishes it from an
  ordinary invitation.

## Not built here

Rendering the code for print or as a QR image: the screen shows the link and shares it as text. The
unit is fixed to US dollars on the form. The responder's side is `ReviewInvitation`.

## Validation

`__tests__/standing.test.tsx`, 9 tests: no directory stated, one set of terms with a separate tally
per taker, extending nothing presented as useful, the terms binding only the publisher, disclosure
shown as public on the published invitation and before publishing, publishing gated on the
acknowledgement, the published link, and withdrawing leaving tallies alone.
