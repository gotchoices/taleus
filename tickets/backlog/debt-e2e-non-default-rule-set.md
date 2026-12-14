description: Add an end-to-end test that runs a lift under a rule set other than the built-in default, so the full discovery-to-settlement path is proven for the rule sets people will actually choose.
prereq:
files: packages/taleus-core/src/lift/e2e.test.ts, packages/taleus-core/src/lift/e2e-scenarios.test.ts, packages/taleus-core/src/lift/test-harness.ts, packages/tallynet/src/ruleset/catalog.ts
difficulty: medium
----

## Why

Every lift now carries a **rule set** (a content-hash naming the machine rules + prose contract) plus the
concrete **parameter values** the proposer plugged in, and each node accepts or refuses that pair for
itself. That mechanism has good unit coverage at two layers:

- the acceptance policy (`contract-policy.test.ts`, `voter-policy.test.ts`) — accept, unknown CID,
  illegal values, garbage-never-throws, custom set, custom resolver;
- the signed digest (`digest-parity.test.ts`) — the rule-set CID and the values-commitment are bound
  into the record and reproduce byte-for-byte in the database.

But **no end-to-end test drives a non-default rule set through the whole stack** (discovery → consensus
→ settlement). Every e2e suite today (`e2e.test.ts`, `e2e-scenarios.test.ts`, `e2e-concurrent.test.ts`,
and the dispute / deadbeat suites) runs only the zero-config default pair: the `payee-decides` rule set
with an empty value map. A lift that proposes, say, the `leading-mix-final` (leading-candidate) or a
`local-lift-l0` rule set with real values has never been exercised past the unit layer.

That means a whole-stack regression specific to non-default rule sets — a node that silently refuses a
rule set it should accept, a value that fails to thread from the query onto the signed record, a
settlement gate that rejects a legitimately-proposed rule set — would not be caught until someone relies
on one in a live network.

## What to build

An e2e test (extend `e2e-scenarios.test.ts` or add a sibling) that:

- has the originator propose a **non-default catalog rule set** with **legal, non-empty values** —
  e.g. `leadingCandidateRuleSet` with `{ expiry, step, deliveryBound }` where `step > deliveryBound`
  (the rule set's own constraint), or `localLiftL0RuleSet` with `{ expiry }`;
- confirms every participant **accepts** it (the reference node policy already lists the three shortlist
  rule sets, so the default acceptance policy should accept it out of the box);
- drives the lift to a real **commit** and checks the settled strands finalize;
- asserts the settled record carries the proposed `ruleSet` CID and `ruleSetValues`, and that settlement
  check (c) passed rather than falling through to `skipped-rule-set`.

A companion negative case is cheap and worth adding: a node whose policy does **not** accept the proposed
rule set should decline cleanly (sign `NP`), and the lift should void — proving the refusal path works
end-to-end, not just as a unit predicate.

## Notes for the implementer

- The lift test harness (`test-harness.ts`) already accepts `ruleSet` / `ruleSetValues` overrides
  (defaults: `cidOf(payeeDecidesRuleSet)` / `{}`); the e2e harness is where they need to be threaded
  through to the proposed query.
- The default acceptance policy (`defaultLiftRuleSetPolicy`) accepts `chipnet`, `leadingCandidate` and
  `payeeDecides` by their computed CIDs — pick one of those so no custom policy wiring is needed for the
  positive case.
- Route-dependent value constraints (`position(e)`, `routeLength`, hop per-position length) are
  deliberately **not** checked at acceptance today (deferred — see `backlog/debt-acceptance-route-constraints`),
  so choose values whose legality does not depend on the route, or the acceptance gate will pass them
  regardless and the test will not prove what it looks like it proves.
