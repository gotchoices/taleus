---
provides: ["screen:CreateInvitation"]
mocks: [invitations, agreements]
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
  - design/stories/mobile/08-publishers-i-trust.md
  - design/generated/mobile/screens/CreateInvitation.md
depHashes: {}
---

# Consolidation: CreateInvitation

Built from story 01 (with story 08 for the agreements offered); no screen spec.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/CreateInvitation.tsx` | The form, the outstanding list, and `ShareInvitation` (the made invitation, ready to hand over) |
| `apps/mobile/src/data/invitations.ts` | `listAgreements`, `importAgreement`, `createInvitation`, `listInvitations`, `DEFAULT_NOTICE_DAYS` |
| `apps/mobile/src/data/publishers.ts` | `trustAgreement`, `trustPublisher` for an agreement brought in from a link |
| `apps/mobile/src/data/inviteLink.ts` | `buildInviteLink`: the `https://sereus.org/taleus/invite/#<token>` link the code and share sheet carry |
| `web/invite/index.html` | What the link opens when the app is not installed |

## Decisions

- **There is no recipient field.** The inviter sets out terms, not a person; whoever accepts becomes
  the partner, and their identity arrives only from what they disclose (step 10). The private note
  ("Note (only you see it)") exists to tell outstanding invitations apart and makes no claim.
- **Layout, top to bottom:** `Explain` "About invitations" (`help.invitation`); the note; a **Terms**
  card (Credit limit, Notice (days)); **Unit** as a radio `Choices` (USD, CHIP); **Agreement** as
  `Choices` with the chosen one's `PublisherNote` and a "Read it" row to `Agreement`; **An agreement
  from elsewhere**; **Good for** (a day, a week, a month — coarse by nature, no date picker); Share;
  then **Still outstanding**.
- **Behind ⓘ:** `invitation` (standalone `Explain`), `invitation-terms` (the Terms card: these are
  the inviter's numbers only; the partner may extend nothing back), `agreement-elsewhere`, and
  `invite-in-person` on the share screen's code card.
- **Always visible, because value or security depends on them:** "This cannot be changed once the
  tally exists" under Unit; "Nothing is owed yet, and there is no tally until somebody responds" on
  the made card; the Apart note that whoever opens the link can take the seat (the token is a
  bearer credential); and, when no agreement can be offered, that the trusted publishers could not
  be reached.
- **Icons:** Terms `document-text-outline`, elsewhere `link-outline`, outstanding `hourglass-outline`,
  read rows `book-outline`, Share `share-social-outline`, Look it up `search-outline`, Use
  `checkmark`; on the share screen `checkmark-circle-outline`, `qr-code-outline`, `send-outline`.
- **Agreements offered are the trusted publishers' tally contracts** (`listAgreements`); the
  `recommended` flag picks the default so the common case is one tap. Nobody writes an agreement.
- **An agreement from elsewhere** (path F): a pasted link is looked up with `importAgreement`, which
  verifies but trusts nothing. The party may use it alone (`trustAgreement`), trust its publisher
  (offered only when the publisher confirmed it and is not yet trusted), or leave it. An unreadable
  agreement is refused by `createInvitation`, and the message shows in place.
- **Making says it is making.** Creating founds the tally's strand, which can take a minute on a
  phone: the button reads "Making the invitation…" with a note why.
- **Handing over** (step 8, path D): a QR code of the link (dark on white whatever the theme, quiet
  zone 12, error correction L, since the link is about 1,150 characters) and the platform share
  sheet, which offers Copy; the link also shows selectable. `react-native-qrcode-svg` is mocked in Jest.
- **The outstanding list loads separately** from the form, since reading whether each invitation was
  taken up costs seconds per tally. An outstanding one is an `OpenableRow` that reopens the share
  screen; expired, withdrawn or taken-up ones show their state as a `Chip`.
- Amounts are entered as a decimal and converted with the unit's divisor; shown with `Amount`.

## Not built here

- Re-issuing an expired invitation from the same setup (path A) and withdrawing one (path B).
- Scanning an agreement's code (path F) inside the app: only pasting the link works here; the
  navigation spec's modal `Scan` from the agreement choice is not wired.
- Being told that a response arrived (step 10) is `Attention`'s.

## Validation

- `__tests__/invitations.test.tsx`: a created invitation carries no counterparty or invitee field; the
  note is kept as a memo; the unit is chosen here with the permanence warning.
- `__tests__/sharing.test.tsx`: the link carries the token after `#`; once made it shows the code and
  sends the same link through the share sheet; an outstanding invitation can be shared again and an
  expired one cannot.
