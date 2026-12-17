# Target STATUS (phase checklist)

This file tracks progress for a single app target (`<target>`). It is meant to be updated by the human (with agent assistance).

Phases are defined in `appeus/docs/DESIGN.md` (authoritative).

## Bootstrap / Discovery (shared)
- [x] `design/specs/project.md` is complete enough to proceed
- [x] (Mobile targets) App id applied in the native build trees — `org.sereus.taleus`

## Story Generation (this target)
- [x] Stories exist under `design/stories/mobile/` — 29 written and human-reviewed, three rounds of
  feedback processed; only `25-my-records-in-my-books` remains a stub, deferred until cross-app
  sharing on the platform is understood

## Navigation Planning (this target)
- [x] `design/specs/mobile/navigation.md` exists — derived from the stories, awaiting human review
- [x] `design/specs/mobile/screens/index.md` lists 30 screens/routes, with a suggested slice order

## Domain Contract (shared)
- [x] `design/specs/domain/` — `rules.md`, `interfaces.md`, `amounts.md`

## Screen/Component Slicing (this target)
- [x] Shared foundation recorded in [`foundation.md`](../../generated/mobile/foundation.md), a
  dependency of every slice; conventions settled in `global/ui.md`
- [x] Tallies: `TallyList`, `TallyView`, `TallyHistory`, `EntryDetail`, `TallyTerms`, `CloseTally`
- [x] Formation: `Welcome`, `ChooseName`, `CreateInvitation`, `ReviewInvitation`, `ReviewOffer`,
  `StandingInvitation`, `Agreement`, `TrustedPublishers`
- [x] Value: `PayPartner`, `CreateRequest`, `RequestView`, `Attention`, `AttentionHistory`
- [x] Position and settings: `Position`, `ExchangeRates`, `Settings`, `Profile`, `DisclosureView`,
  `Notifications`, `Cadre` (devices and nodes in one list), `RecoverySetup`
- [x] Every screen regenerated to the vocabulary and help rules (`global/ui.md` § Words and help,
  `domain/interfaces.md` § Vocabulary) and the revised stories 12, 13, 14, 42, 43, 50
- [x] The durability dial (`global/ui.md` § Where an act stands, as Sereus Chat draws it) on
  `TallyHistory` rows and requests, `TallyList`'s undelivered chip, `TallyView`'s pending rows, and
  at the head of the words on `EntryDetail`, `RequestView`, `CloseTally`
- [ ] The remaining 3 screens in `screens/index.md`: `PayChooser` and `PayThroughNetwork` wait on
  lifts; `TradingSettings` on engine decisions

## Mock mode (this target)
- [x] `mock/data/` fixtures, shaped to the domain contract
- [x] The data layer's single switch point exists — `apps/mobile/src/data/config.ts`
- [x] Mock fixtures are registered as slice dependencies, so editing one marks its screen stale

## Scenario / Peer Review (optional)
- [x] Scenario docs and screenshots under `design/generated/mobile/` (`preview-scenarios.sh`)

## Final wiring
- [x] Production data wiring — engine + cadre mode, run on phones (`docs/STATUS.md`)

Deliberate deferrals are recorded in [`design/STATUS.md`](../../STATUS.md), not here.


