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
- [x] `design/specs/domain/` is sufficient for this target's early slices — `rules.md` and
  `interfaces.md`, the latter now carrying what the apps ask of the engine

## Screen/Component Slicing (this target)
- [x] Five screens sliced end to end — `TallyList`, `TallyView`, `TallyHistory`, `Attention`,
  `Position` — each with a spec, a consolidation, generated code, a registry entry, and hashed
  dependencies. All five read `false | hash` from `check-stale.sh`.
- [x] All five re-generated after a review of the first pass — correctness fixes, the shared UI
  foundation (`useLoad`, `useTokens`, `Amount`, `Card`/`Row`, `Chip`), hardware back, touch targets,
  and accessibility roles. The conventions it settled are in `global/ui.md`.
- [x] React Native upgraded 0.82.1 → 0.87.1, which unblocked React Navigation and Ionicons. The
  hand-rolled navigator is deleted; the tab bar has icons; back is the platform's own.
- [x] The shared layer every screen sits on is recorded in
  [`design/generated/mobile/foundation.md`](../../generated/mobile/foundation.md) and is a dependency
  of all five slices, so changing it marks them stale
- [x] `Welcome` and `ChooseName` — first run, built from story 10 with **no screen spec**: the story
  was enough, so nothing was written to override it
- [x] `CreateInvitation` and `ReviewInvitation` — a tally coming into existence, from both sides,
  built from stories 01 and 02 with no screen specs
- [x] `ReviewOffer` — countering, and the case where two offers end up signed at once. The invitation
  arc is complete: a tally can be offered, answered, negotiated and read
- [x] `PayPartner` and `CreateRequest` — value given and value asked for. `TallyView` now offers its
  next actions (story 04 step 7), absent through five slices because there was nowhere to send them
- [x] `RequestView` — answering in full, in part, or not at all, and taking one's own request back.
  The paying arc is complete
- [x] `CloseTally` — the one act neither party can refuse. The tally lifecycle is complete: offered,
  negotiated, opened, traded on, billed for, wound down
- [x] `Settings`, `Profile`, `DisclosureView` — the Settings arc, and the fourth tab. Three
  preferences already built into the foundation became reachable: the theme choice, the locale, and
  the mark-or-code choice `amounts.md` calls the reader's. Story 11 is the substantial half —
  disclosure per counterparty, asking rather than only refusing, and a correction that goes only
  where it is authorized
- [x] `TallyTerms` and `EntryDetail` — the two screens six earlier slices already pointed at and
  could not reach. Story 07's whole subject is *when* a figure governs: in force, agreed and waiting,
  or merely proposed, with a reduction that never reaches back. Story 24 path C is the entry nobody
  remembers
- [x] `ExchangeRates` — the app's last dead end. `Settings` path B described where rates live because
  no screen existed, and `Position`'s estimate named what it excluded with nothing to do about it.
  Story 41 is only half about setting a number: the other half is being told that a rate is the price
  value actually converts at through you, and how to limit that
- [x] `StandingInvitation` — one set of terms anyone may take up, each becoming its own tally. It
  closes the story 11 path C deferral: the disclosure a standing invitation carries is effectively
  public, and the party is told before publishing rather than after
- [x] `Notifications` — the thread running through everything already built. Six screens promise a
  counterparty is told something; this is where "told" is defined. The app classifies and the phone
  decides, which is why there are no quiet hours in it
- [x] `Devices` and `Cadre` — the pair story 43 pointed at in prose and could not link. Story 13's
  subject is a thing a party cannot work out from the app's behaviour: settling happens on its own,
  but only while something of theirs is awake. Story 14's is an honest split — tallies survive with
  the counterparty, but that safety is borrowed; the party's own records survive nowhere else
- [x] `AttentionHistory`, and the parts of `Attention` a history needs to be about: deadlines a party
  can read without doing arithmetic, setting something aside without it being a refusal, and routing
  to the request itself. Story 23's claim is that nothing quietly disappears — an item leaving the
  list is an event with an outcome
- [x] `Agreement` and `TrustedPublishers`, and contracts through `CreateInvitation`,
  `ReviewInvitation`, `ReviewOffer`, `TallyTerms` and `Settings` (stories 01, 02, 07, 08). Agreements
  are Stroc documents rendered natively from their numbered sections; every one shown says who
  stands behind it (`PublisherNote`); an agreement that cannot be read in full cannot be agreed to;
  trust is decided as the party accepts, and the list is kept for them. Importing by link is built;
  by scanning its code waits on `Scan`
- [ ] The remaining 5 screens in `screens/index.md`: `PayChooser` and `Scan` blocked on a platform
  API and on `PayThroughNetwork`; `TradingSettings` and `PayThroughNetwork` on engine decisions;
  `RecoverySetup` now unblocked (Sereus owner-key export and backup grants)
- [ ] Regenerate against the vocabulary and help rules (`global/ui.md` § Words and help, the
  glossary in `domain/interfaces.md`) and the revised stories 12, 13, 14, 42, 43, 50: `Settings`,
  `Cadre` (absorbing `Devices`), `RecoverySetup`, `Notifications`, `StandingInvitation`, then every
  screen to the icon-led, help-on-demand pattern

## Mock mode (this target)
- [x] `mock/data/` carries the first fixtures — party, tallies, tally, entries, requests, attention,
  position — shaped to the domain contract, standing in for an engine that does not exist yet
- [x] The data layer's single switch point exists — `apps/mobile/src/data/config.ts`
- [x] Mock fixtures are registered as slice dependencies, so editing one marks its screen stale

## Scenario / Peer Review (optional)
- [x] Screenshots for eight screen/variant pairs under `design/generated/mobile/images/`, captured
  from a release build by deep link — including story 04's own two scenes, a new tally and an
  unreachable counterparty
- [x] Scenario docs under `design/generated/mobile/scenarios/` — one per story, covering every story a
  coded screen serves (01, 02, 03, 04, 05, 06, 07, 10, 11, 20, 21, 22, 23, 24, 40, 42). Thirty-nine
  registered states, thirty-four photographed, each verified to land on the device through
  `preview-scenarios.sh`.

## Final wiring
- [ ] Production data wiring is implemented and tested

Deliberate deferrals are recorded in [`design/STATUS.md`](../../STATUS.md), not here.


