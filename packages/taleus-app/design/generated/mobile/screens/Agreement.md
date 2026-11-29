---
provides: ["screen:Agreement"]
mocks: [terms]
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
  - design/stories/mobile/01-invite-a-partner.md
  - design/stories/mobile/02-respond-to-an-invitation.md
  - design/stories/mobile/07-review-the-agreement.md
  - design/stories/mobile/08-publishers-i-trust.md
  - design/generated/mobile/screens/Agreement.md
depHashes: {}
---

# Consolidation: Agreement

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/Agreement.tsx` | The screen; `Section`, `Paragraph` |
| `apps/mobile/src/components/PublisherNote.tsx` | Who stands behind an agreement, said the same way everywhere (foundation) |
| `apps/mobile/src/data/tally.ts` | `readAgreement(agreementId, tallyId?)` |
| `mock/data/terms.{happy,error}.json` | The mock documents in numbered sections; `error` has none readable |

Reached from `TallyTerms` and `ReviewOffer` (with the tally), and from `ReviewInvitation` and
`CreateInvitation` (without one). Deep link `taleus://screen/Agreement/<agreementId>/<tallyId?>`.

## Decisions

- **Layout.** A header block — the title (as an accessibility header), `PublisherNote`, the version
  and language, and with a tally the parameters its terms fill in — then any preamble, the numbered
  sections in one `Card`, and the exact-text line naming the CID.
- **Who stands behind it comes first** (story 08): few parties judge an agreement by reading it.
  `PublisherNote` states three facts side by side and never merges them: who published it (in full,
  so a look-alike reads as itself), whether the publisher stands behind it, and whether this party
  trusts it; then any recommendation and a withdrawn or superseded status. The strongest warning is
  for a claimed publisher that does not list the agreement.
- **No ⓘ on this screen.** It is the document itself; its standing is stated, not explained, because
  whether to be bound by it depends on those facts. `help.agreement` sits on the agreement cards where
  one is summarised (`TallyView`, `TallyTerms`, `ReviewInvitation`, `ReviewOffer`); `help.publisher`
  only on `TrustedPublishers`.
- **Rendered natively from the model's structure.** `AgreementDocument.sections` is a tree: number,
  title, a paragraph of styled runs, children, and `included` where a section is another published
  document. Runs nest inside one `Text` so a paragraph wraps as a block; references and filled-in
  parameters take the accent colour. An untitled section is a numbered paragraph with its number run
  in. No web view.
- **A tally's agreement is read from the tally** (story 07 step 5): `tallyId` goes to `readAgreement`,
  so it reads the same whether or not the publisher still serves it.
- **Unreadable is its own failure screen** ("This agreement cannot be read in full", with retry) when
  any part is missing or a copy does not match its CID. Agreeing is blocked where agreeing happens
  (`ReviewInvitation`, `ReviewOffer`), not here (story 02 path E).
- **The exact-text line** says one changed word would make it a different agreement.

## Not built here

Printing or exporting as PDF (`@stroc/pdf`); fonts for right-to-left and CJK scripts.

## Validation

- `__tests__/agreements.test.tsx`: an agreement read in full, numbered as published and joined to the
  tally's figures; one that cannot be read in full says so. The same file covers `PublisherNote`'s
  statements (built-in, untrusted with a recommendation, a claim that does not hold, unchecked,
  withdrawn).
- `yarn jest __tests__/agreements.test.tsx` passes.
