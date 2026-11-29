---
provides: ["screen:ReviewInvitation"]
mocks: [invitation]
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
  - design/stories/mobile/02-respond-to-an-invitation.md
  - design/stories/mobile/08-publishers-i-trust.md
  - design/stories/mobile/11-my-profile-and-disclosure.md
  - design/generated/mobile/screens/ReviewInvitation.md
depHashes: {}
---

# Consolidation: ReviewInvitation

Built from story 02 (with 08 for trust and 11 for disclosure); no screen spec. It is also the
universal-link landing: `https://sereus.org/taleus/invite/#<token>`, the older path form, and
`taleus://invite/<token>` all route here (`navigation/linking.ts`).

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/ReviewInvitation.tsx` | The invitee's side of an invitation |
| `apps/mobile/src/data/invitations.ts` | `readInvitation`, `respondToInvitation`, `DEFAULT_NOTICE_DAYS` |
| `apps/mobile/src/data/publishers.ts` | `trustAgreement`, `trustPublisher`, applied after a successful accept |

## Decisions

- **Order is the design.** The lead ("{name} is inviting you to keep a tally"), **Their terms**
  (Credit limit, notice, Unit by its code, never `iso4217:USD`) and **Agreement** come first, read
  while nothing has been disclosed; only then **Disclosure** and **Your terms** ask anything.
- **Behind ⓘ:** `terms` (Their terms), `agreement`, `disclosure`, `review-your-terms` (zero is a
  normal answer; notice is how long before settlement can be required), `review-trust`.
- **Always visible:** "You have disclosed nothing so far" as the terms card's footnote, at exactly
  the point it is true; each disclosure field marked "needed" or "your choice" (from the inviter's
  `asks[].required`, not inferred); the expiry date; an unreadable agreement's refusal text; and the
  reason Accept is inert (a name is needed, the agreement cannot be read, or the inviter's side is
  being asked).
- **Icons:** Their terms `document-text-outline`, Agreement `reader-outline`, Disclosure
  `eye-outline`, Your terms `create-outline`, Trust `ribbon-outline`, Read row `book-outline`, Accept
  `checkmark`, Refuse `close`.
- **Your credit limit defaults to zero**, so the story's own answer does not look like a refusal;
  notice defaults to `DEFAULT_NOTICE_DAYS`.
- **The inviter's name comes only from what the inviter disclosed** (`inviterName`: `disclosed.name`,
  else the sid); nothing the invitee types affects it.
- **An unreadable agreement cannot be accepted** (path E): the model marks `agreement.readable`,
  Accept is disabled with the reason, refusing stays available, and the model refuses such an accept
  too.
- **Trust is asked as the party accepts** (story 08 step 3), only for an agreement nobody vouched for
  (`standing.trust === 'none'`) and never when the claimed publisher denies it; "Trust everything
  {publisher} publishes" only when the publisher confirmed it. The default is "Trust neither";
  accepting never requires trusting.
- **Outcomes are screens, not toasts:** accepted (the tally opens once they agree), waiting (this
  phone keeps asking the inviter's side and finishes on its own), refused (final for this offer; they
  can come back with different terms).
- **Expiry is a screen, not an error** (path C): an `Empty` saying it is no longer good and that they
  can ask for another. That happens between the two of them, so no button is offered.

## Not built here

- Countering from the invitation (path A, "accept, counter, refuse, or ignore"): only Accept and
  Refuse are here; countering an offer is `ReviewOffer`.
- A reason with a refusal (path B "can say why").
- The person without the app (step 2) is `web/invite/index.html`; the inviter being told what was
  disclosed (step 8) is `Attention`'s.

## Validation

- `__tests__/invitations.test.tsx`: terms and agreement before any disclosure; needed vs your choice;
  accept needs a name and zero credit is accepted untouched; refusal is final; the expired screen has
  no button.
- `__tests__/agreements.test.tsx`: an unreadable agreement cannot be accepted and says the inviter
  will learn why; the trust choice is asked and applied on accept.
- `__tests__/scan.test.tsx` and `sharing.test.tsx` reach it from a scanned or pasted link.
