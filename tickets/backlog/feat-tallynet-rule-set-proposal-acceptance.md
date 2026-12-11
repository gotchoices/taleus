description: Carry a lift's rule set in its proposal (rule-set CID + parameter values), let each node decide by its own policy whether it accepts that rule set and those values, and have the tally schema check the facts on its chits against the rule set — the plumbing that lets several settlement algorithms run side by side on a live network.
prereq: tallynet-rule-set-encoding, tallynet-formal-escalation-ladder
files: packages/tallynet/src, packages/tallynet/docs/lift-rules.md, packages/taleus-core/schema/draft1.qsql
----

## Why

Follow-up of `feat-tallynet-lift-rule-sets` (backlog). With the encoding library in place, a proposal can name
its rule set by CID; each node accepts or refuses it (no global rules); and the tally schema can validate the
facts recorded on a chit against that rule set's `requires` conditions. Waits for the escalation-ladder study
because the ladder adds vocabulary (multi-signed facts, key classes, a cross-lift repair reference) the proposal
and schema must carry.

## Scope (to be planned when promoted)

- Proposal fields: replace `ConsensusMethod` / `liftContract` on the record and the `UniQuery` with the rule-set
  CID plus parameter values (`lift-rules.md` § Open lists the fields this replaces).
- Node acceptance policy: a host hook — known CIDs accepted, unknown refused by default, reviews (signed
  attestations against a CID) as an input.
- Schema checks: the tally schema evaluates `requires` conditions over the facts present (the single general
  evaluator `lift-rules.md` places in the tally schema).
- Proving the once-for-the-language guarantees (convergence, computable finality, decidability) is the separate
  general-model follow-up in `feat-tallynet-lift-rule-sets`.
