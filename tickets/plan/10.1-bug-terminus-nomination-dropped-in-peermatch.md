description: When the destination of a payment nominates a trusted voter, that nomination is silently thrown away instead of being counted, because the destination is folded into the route by its neighbour rather than by itself.
prereq:
files: packages/tallynet/src/testing/network.ts, packages/tallynet/src/discovery/participant.ts, packages/tallynet/src/testing/consensus.test.ts
----

## What is wrong

Route discovery builds each route's member list on the return trip. Most nodes add
*themselves* to the plan (and, at the same moment, fold in any voters they nominated via
their `dependsOn` list). The one exception is the **terminus** — the payment's destination.
A terminus is not added by itself; it is added by a *neighbour* that recognises it as the
target and emits a `peerMatch` for it. Discovery then keeps that neighbour's version of the
terminus (plans are de-duplicated by path, and the neighbour's plan wins) and drops the
terminus's own self-built plan.

The problem: the `peerMatch` a neighbour emits carries only the terminus's **member record**
(its address and its own `[P]`/`[P,V]` roles) — it does **not** carry the terminus's
`dependsOn` nominations. So any voter the terminus nominated never enters the plan. The
terminus's self-vote *is* conveyed (a neighbour knows its partner's self-vote policy and
stamps it into the member's roles), but its nominations of *other* parties are lost.

In the simulator this lives in `makeFindAddress` in
`packages/tallynet/src/testing/network.ts`: the `peerMatch` branch maps each adjacent edge
to the target into `{ match: { member: {...} }, link: {...} }` with no `dependsOn`.

## Why it has not bitten yet

Under the `well-known` voter policy every node nominates the **same** single busiest hub, so
the terminus's dropped nomination is redundant — the hub is already nominated by the other
route nodes and still folds in. The gap only produces a wrong result when the terminus is the
**sole** nominator of some voter (e.g. a hand-written `nomineesFor` that names a referee only
for the destination node). No current scenario does that, so it is dormant rather than
reachable today — but the moment such a scenario runs, that voter is silently missing from the
set, which can change a majority count and therefore the lift outcome.

## Scope note

This is independent of the `prependMatch` duplicate-member crash fixes
(`bug-well-known-on-route-voter-duplicate`, `bug-well-known-upstream-hub-voter-duplicate`),
which were about the protocol folding a member *twice*. This one is a *dropped* vote with no
crash, and it sits in how the test/sim harness constructs `peerMatch`, not in `prependMatch`
itself. Whoever picks this up should decide whether the real host contract intends a
`peerMatch` to be able to carry the target's nominations at all, or whether a terminus simply
cannot nominate third-party voters by design — and if the latter, document that limit rather
than "fix" it. A regression test with a terminus-only `nomineesFor` belongs with the fix
either way.
