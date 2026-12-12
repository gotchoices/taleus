description: Implement the settlement candidates in code so a stuck lift's held pledges are resolved the way its rule set says — starting with the simplest measured candidates (final release; human stall / seal + escalation ladder) as selectable rule sets — replacing today's voter-majority classifier. Waits for the escalation-ladder results and the rule-set plumbing.
prereq: feat-tallynet-rule-set-evaluator, feat-tallynet-rule-set-proposal-acceptance
files: packages/tallynet/src/consensus, packages/taleus-core/schema/draft1.qsql, packages/tallynet/docs/design.md, contracts/
----

## Why (rewritten 2026-12-11)

This ticket used to accept "a silent voter majority" as an unfixable limit and record two remedies (a unilateral
unreserve, and a repair lift by which innocents secede). The settlement redesign superseded both premises:

- Settlement moved to the **single-decider family** (the payee alone votes), with the late-commit question
  answered by several measured rule sets rather than one global rule
  (`packages/tallynet/formal/findings/summary.md` § Where we stand: final release, repairable release,
  partition unwind, human stall; the seal and escalation ladder in 13.67/13.68).
- The repair lift became **secession** (`findings/untested-ideas.md` § Model D and § 13.66): measured, harm
  contained to the stuck party's two partners, but no validator can tell stuck from slow.
- The unreserve became the **release** and its overlift question (`findings/leading-mix.md`).

What remains is to make those rule sets real in code, so people can experiment with them on a live network.

## Scope (to be planned when promoted)

- The settlement classifier becomes rule-set driven: values, validity and finality come from the general
  evaluator (`feat-tallynet-rule-set-evaluator`); what is algorithm-specific is **behaviour** — when to sign,
  timers, `expects` checks, gossip/delivery — in one small **driver module per catalogued rule set**, keyed by
  CID. Adding an algorithm = a document + a driver.
- First drivers: the catalog's shortlist (`packages/tallynet/catalog`), simplest first — each layer a working
  algorithm on its own. High public keys named in `promise` (identity/key custody: `feat-master-key-custody`).
- The tally schema (`draft1.qsql`) settles a chit on the rule set's facts (the schema-side evaluator).
- The app-facing status API and integration guide are `feat-tallynet-app-integration`; the app wiring is
  `feat-lift-attention-wiring` (app story 32).
- Retire the interim corrected-count classifier from `13.665-bug-tallynet-refusal-voids-lift`.
