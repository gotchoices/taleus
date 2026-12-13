description: One general evaluator that, given a rule set and the set of signed facts a node holds, computes the lift outcome, each tally's value, whether a fact may be signed, whether each value is final, and which actions each member could take now — the same code for every rule set, used by the engine, the tally schema's checks and the app.
prereq: feat-tallynet-rule-set-vocabulary-complete
files: packages/tallynet/src/ruleset, packages/tallynet/docs/lift-rules.md
----

## Why

Values are a function of the facts held (`packages/tallynet/docs/lift-rules.md` § Facts form a set). `deciders`,
`rank` and each licence's `requires` are pure conditions over that set, so one evaluator serves every rule set:
adding an algorithm then needs a document and a small behaviour module (`feat-lift-timeout-release`), not an
engine rewrite. The app's lift view (story `packages/taleus-app/design/stories/mobile/32-a-lift-needs-me.md`)
reads its answers from here, so it works the same under every algorithm.

## Scope (to be planned when promoted)

- Fact-set model: signed facts with signer, key class and phase; set union merge; no arrival order anywhere.
- Evaluate: lift outcome (`deciders`), per-tally value (`rank`, first match), licence validity (`requires` only —
  never `expects`), `double(...)` and declared conflicting pairs.
- Finality: for each value, whether any outranking fact can still legally be signed; report the class
  ("final", "final unless a double signer is proven", "provisional").
- Per member: the licences it could sign now, with each one's human-action marker, key class and effect (which
  tallies' values change, to what); whether the lift can still finish by itself (some machine licence or
  decider can still fire).
- Platform-neutral, no I/O. Tests: every catalog rule set (`packages/tallynet/catalog`) against hand-built fact
  sets taken from the formal witnesses (each finding's named counterexample shape gives the expected values).
- Note for the tally schema: the same conditions must be checkable inside Quereus (`draft1.qsql`); report what
  the schema-side port needs (the port itself is in `feat-tallynet-rule-set-proposal-acceptance`).
