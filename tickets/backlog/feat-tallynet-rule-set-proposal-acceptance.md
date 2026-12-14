description: Carry a lift's rule set in its proposal (rule-set CID + parameter values), let each node decide by its own policy whether it accepts that rule set and those values, and have the tally schema check the facts on its chits against the rule set — the plumbing that lets several settlement algorithms run side by side on a live network.
prereq: tallynet-rule-set-evaluator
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
- Human actions an app can show without knowing the rule set: from a rule set, its values and the facts a member
  holds, list the licences that member could sign now (the `requires` that already hold), marked as needing a
  person or the stronger key, with the effect of each one (which tallies' values change and how) and a pointer
  into the prose contract for its wording. Plus, per member: whether the lift can still finish by itself, and
  whether its own values are final. Engine-side counterpart of app story
  `packages/taleus-app/design/stories/mobile/32-a-lift-needs-me.md`; must work for every candidate, including a
  rule set that offers no human step.
- Proving the once-for-the-language guarantees (convergence, computable finality, decidability) is the separate
  general-model follow-up in `feat-tallynet-lift-rule-sets`.

## Known gap to cover (found reviewing the evaluator core, 13.831)

- **Expression well-formedness is not yet checked anywhere.** `validateStructure`
  (`src/ruleset/canonicalize.ts`) validates only an expression node's *shape* (a known `k`, a string
  `op`, an array of `args`) — never operator arity or operand types. So a rule set can hash to a valid
  CID while carrying a malformed condition (e.g. `+` with one argument, `and` over a non-boolean). The
  lift evaluator (`src/ruleset/evaluator.ts`) throws on such a condition from `tallyValue`,
  `licenceValid` and `alarms` by design (only `liftOutcome` swallows, to stay a total convergence
  read-out). A node that accepted such a rule set would therefore crash on those read-outs. Today the
  default "unknown CID refused" policy gates this, but accepting a reviewed-yet-malformed CID would hit
  it. Acceptance should run a well-formedness pass (per-operator arity + operand kinds) and refuse a
  rule set that fails it, so no accepted rule set can throw at evaluation.
