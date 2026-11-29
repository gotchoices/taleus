---
provides: ["screen:ReviewOffer"]
mocks: [offer]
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
  - design/stories/mobile/03-negotiate-terms.md
  - design/stories/mobile/02-respond-to-an-invitation.md
  - design/stories/mobile/08-publishers-i-trust.md
  - design/generated/mobile/screens/ReviewOffer.md
depHashes: {}
---

# Consolidation: ReviewOffer

Built from story 03 (and 02 for the agreement) against `docs/architecture.md` § Offer semantics; no
screen spec.

## What was built

| File | Role |
|------|------|
| `apps/mobile/src/screens/ReviewOffer.tsx` | The offer waiting on this party, and `Superseded` for two signed offers |
| `apps/mobile/src/data/offers.ts` | `readOffer(tallyId)`, `respondToOffer(tallyId, 'accept' \| 'counter', terms)` |

## Decisions

- **What changed comes first** (step 3): a **What changed** card lists each change as
  "field: from → to", with named fields (`field-mine-noticeDays` etc.), before the terms themselves,
  so nobody diffs two offers in their head.
- **A counter is a new offer, not an edit.** "Or propose different terms" is its own card below
  Accept; its fields start empty with the current values as placeholders, so typing nothing proposes
  nothing changed. Only this party's own limit and notice are countered; theirs pass through.
- **Layout:** lead "{name} proposed terms"; What changed; **Proposed** (You let them owe / {name}
  lets you owe, each with notice; Counted in); **Under the agreement** (title, `PublisherNote`, Read
  row to `Agreement` with the tally); the expiry; Accept; the counter card.
- **Behind ⓘ:** `terms` (Proposed), `agreement`, `offer-counter` (text given with the partner's name:
  countering replaces the offer and they must agree).
- **Always visible:** the Proposed footnote, which differs by the data (`inForce` null while forming:
  "this tally does not exist until you both sign the same offer"; otherwise "the tally keeps working
  on these while the offer is pending"); "The unit is not negotiable"; the expiry; an unreadable
  agreement's text, which also disables Accept.
- **Icons:** What changed `git-compare-outline`, Proposed `document-text-outline`, agreement
  `reader-outline`, counter `swap-horizontal-outline`, Read row `book-outline`, Accept `checkmark`,
  Send this back `send-outline`.
- **Two offers signed at once** (path A) is its own rendering, from `supersededBy`: both offers by
  drafting date, the later one in force, and a line that either may propose again or close. The app
  only displays which governs; precedence is the engine's (proposal version ordering), never derived
  from timestamps here.
- **Nothing pending** is an `Empty` ("Nothing to answer"), not an error.
- `isTallyRoute` includes `ReviewOffer`, so an attention item naming it lands here.

## Not built here

- Paths C, D, E (asking for terms only the partner can grant, changing one's own limit alone,
  calling a balance in) belong to `TallyTerms`, `TradingSettings` and `CloseTally`.
- Path B, an offer going stale and being re-proposed.
- A failed `respondToOffer` is not shown: the screen stays as it was.

## Validation

`__tests__/offers.test.tsx`: what changed precedes the terms; countering is presented as replacing;
a forming tally says no terms are in force; the unit is stated as not negotiable; accepting signs and
countering makes it this party's offer; the superseded case shows the later-drafted one in force;
nothing pending reads as nothing to answer; an attention item naming `ReviewOffer` routes here.
