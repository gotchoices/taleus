description: Add the remaining end-to-end tests for the "a silent partner never blocks a payment" feature — the headline cases are covered, these are the extra belt-and-braces graph scenarios that were left for later.
files: packages/taleus-core/src/lift/deadbeat.test.ts, packages/tallynet/src/testing/consensus.test.ts
difficulty: medium
----

When one party to a credit payment goes silent right after agreeing to it, the other party finalises the
payment so nobody is left blocked (the "deadbeat finalise" behaviour, docs/architecture.md § *Settlement model
and the commit seam*). The mechanism is built and proven: unit tests in
`packages/taleus-core/src/lift/commit.test.ts` cover the carried-pledge path exhaustively, and two headline
end-to-end acceptance tests in `packages/taleus-core/src/lift/deadbeat.test.ts` run a real consensus graph with
a silent member (a linear chain exercising both cooperating-partner capabilities, and a circular ring routing
around the silent node).

What is **not** yet written are several additional end-to-end graph scenarios. None is a mechanism gap — each
is extra coverage of behaviour already proven elsewhere — but they raise confidence that the containment and
liveness guarantees hold across graph shapes. The implement-stage handoff deferred them under a token budget.
Each maps to a proven pattern already in `packages/tallynet/src/testing/consensus.test.ts` (its *record
availability* describe block), so writing them means copying the `deadbeat.test.ts` setup helpers
(`resourceCarrying`, `ownedEdge`, `recordEdgeFor`, `signerFactory`, `VERIFIER`, `outcomes`) and varying the
graph plus the silent/refuse predicate.

The scenarios to add:

- **Both-ends-silent containment (full graph).** Two *adjacent* interior nodes both go silent after promising.
  The payment still commits at the voter level, but the one tally shared *between the two silent nodes* has no
  cooperating evidence-holder, so it stays pending — while every other tally in the graph still finalises.
  Asserts the harm is contained to exactly the one both-silent tally. (The unit-level version — "a partner
  holding no carried pledge cannot settle → skipped-error" — is already covered; this is the multi-hop
  graph-level assertion.)

- **Contact-points-required (negative half).** A linear chain with an interior node that refuses to relay and
  **no** published contact points: members beyond the refuser stay pending, so their tallies cannot finalise.
  With physical contact points present, all finalise. (The positive half is effectively covered by the linear
  acceptance test's physical voters.)

- **Voter-only referee reachable via a contact point** still delivers the settled record to cooperating
  partners who then finalise.

- **Dead voter vs. silent participant must differ.** Make the voter majority itself unreachable (drop links /
  no contact point, small `recoveryGiveupMs` so the virtual clock drains): the payment stays pending, nothing
  settles — distinct from the silent-participant case, where the payment commits and tallies settle. Assert the
  two outcomes genuinely differ.

- **Recovery loop drives settlement.** Confirm a cut-off cooperating partner reaches the evidence via the
  periodic recovery pull rather than a lucky direct push. The current acceptance tests call `serveRecord`
  directly and feed the result into the Taleus settle path; this would instead observe the tallynet recovery
  loop deliver it. (The tallynet-level recovery loop itself is already proven in tallynet's own
  `consensus.test.ts`.)

Reference landmarks in `packages/tallynet/src/testing/consensus.test.ts`: linear refuser with / without contact
points, circular-routes-around, originator-silent-after-promising, and the dead-link drain with
`recoveryGiveupMs`.
