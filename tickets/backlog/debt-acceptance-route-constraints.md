description: When a node decides whether to join a lift, it should skip the rule checks that only make sense once a payment route is known — but today it instead rejects any rule set that has one, so a node would refuse a lift it is actually willing to join.
prereq:
files: packages/tallynet/src/ruleset/accept.ts, packages/tallynet/src/ruleset/values.ts, packages/tallynet/src/ruleset/eval.ts
difficulty: medium
----

## Background

A TallyNet rule set can carry **value constraints** — small expressions that must hold for the
proposer's parameter values to be legal (e.g. `step > deliveryBound`). Some of those constraints are
allowed to refer to the payment **route**: how many hops it is (`routeLength`) and which position a
given hop sits at (`position(e)`). The constraint language supports these on purpose.

A node runs an **acceptance** check at discovery/promise time to decide whether it will take part in a
lift under a named rule set (`defaultAcceptancePolicy` in `accept.ts`). At that moment the node does
**not** yet know the final route — route selection happens later. The intended design (recorded in the
implement handoff for the `tallynet-rule-set-acceptance` work, and in `docs/lift-rules.md`) is that
route-dependent constraints are simply **not checked at acceptance time**; the engine binding checks
them later, once it has a route.

## The problem

`defaultAcceptancePolicy.accepts` validates the proposer's values by calling
`validateValues(ruleSet, values)` with **no route argument**. But `validateValues` (via
`checkConstraint` in `eval.ts`) does not *defer* a route-dependent constraint when it has no route — it
**reports it as a violation** ("constraint … needs a route context but none was supplied"). The
acceptance policy turns any non-empty violation list into a refusal.

Net effect: a rule set whose value constraints use `routeLength` or `position(e)` is **always refused
at acceptance**, even when it is a perfectly legal rule set the node would otherwise join. The node
declines a lift it should be willing to take part in, with a misleading reason ("parameter values are
not legal").

## Why it is dormant (not yet biting)

No rule set currently ships route terms *inside its `constraints` array*. The catalog and example
fixtures use `routeLength`/`position(e)` only inside **lift-evaluator** expressions (licence `requires`,
`rank` conditions) — a different evaluator that acceptance does not run. So the defect is latent: it
fires the first time anyone authors a rule set with a route term in a value constraint. Because such a
rule set would be refused the moment it is acceptance-checked (definitely wrong behaviour, not a
"might-matter-later" concern), this is tracked as a ticket rather than a tripwire.

## Expected behaviour

At acceptance time, a value constraint that references a route term should be **deferred** (treated as
"cannot be decided here; the engine binding will check it with the route"), not counted as a value
violation. A rule set that is otherwise known, resolvable, in an evaluable language, well-formed, and
whose non-route value constraints all hold should be **accepted**, with its route-dependent constraints
left for the route-aware check downstream.

The seam is between `accept.ts` and `validateValues`. Options the implementer should weigh (not
prescriptive):

- Give `validateValues` an explicit "defer route-dependent constraints" mode so acceptance can ask for
  it, rather than relying on the absence of a `route` argument to mean "reject them".
- Or have `checkConstraint` distinguish a route-deferred result from a genuine violation, so the caller
  can choose to ignore the deferred ones.

Avoid string-matching the current "needs a route context" message to filter violations — that is
fragile. Prefer a structured signal.

## Acceptance

- A rule set with a `routeLength`/`position(e)` value constraint, otherwise legal, is **accepted** by
  `defaultAcceptancePolicy` (its route constraint deferred, not failed).
- A rule set with a non-route value constraint that genuinely fails is still refused.
- The route-aware check (engine binding, `tallynet-rule-set-proposal-fields` territory) still enforces
  the deferred constraints once a route is known.
