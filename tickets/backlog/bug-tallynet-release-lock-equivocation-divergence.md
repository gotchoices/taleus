description: Two honest trading nodes given the same facts can still permanently disagree on whether one tally paid out or not, if a participant cheated by pledging two different keys and the facts arrived in a particular order.
prereq:
files: packages/tallynet/src/settlement/node.ts, packages/tallynet/src/settlement/settlement.e2e.test.ts
difficulty: hard
----

## What was found

Ticket `tallynet-high-key-pledge-convergence` made the **stored fact set** and the **read-time
interpretation** of those facts order-independent: two nodes fed the same facts in any order now hold
byte-identical facts and read the same lift outcome. That part is solid and tested.

While writing the convergence tests, a **separate, pre-existing** order-dependence surfaced — in a
different layer — that the convergence work does *not* touch and was never in its scope.

### Plain description

A lift can reach a point where each participant's node must decide, per tally, "does value move here,
or not?" Once a node makes that call it **locks it** (first-writer-wins — the "late-veto lock" from
ticket 13.862): a later-arriving fact can never flip an already-locked tally decision. That lock is
what stops a late message from un-doing a settled payout.

The problem: the decision can be locked off a **transient** reading that only existed because facts
arrived in a particular order. Concretely, under the escalation-ladder rule set:

- A participant **equivocates** — it signs two *different* "my high key is X" pledges (misbehaviour;
  only a cheating/compromised member does this). Because both pledges are kept as evidence, that
  member's high-signed facts are supposed to **never count** (its key does not resolve).
- But if that member's *real* pledge and its high-signed `abandon` arrive **before** its second,
  conflicting pledge, then for a brief window the member's key *does* resolve and its `abandon`
  **counts**. Combined with one honest `abandon`, that can momentarily reach the majority-abandon
  threshold, which selects "this tally does not pay out" — and the node **locks** that.
- A second honest node that happened to receive the conflicting pledge *first* never sees that
  transient majority, so it never locks anything and leaves the tally pending.

Result: the two honest nodes **permanently disagree** on the tally's release decision (one says
"did not pay out / void", the other says "still pending"), even though they end up holding the exact
same facts. This is the same class of split-brain the convergence ticket set out to kill, but at the
release-decision layer rather than the fact-admission layer.

### Why it is pre-existing, not introduced

The old code (drop-a-high-fact-at-ingest-if-its-pledge-does-not-resolve) diverged the *same* way: in
the orders where the real pledge arrived first, it admitted and counted the `abandon` and locked the
same release; in the orders where the conflicting pledge arrived first, it dropped the `abandon`. So
this ticket neither caused nor worsened the issue — it simply made the surrounding store/read converge,
which made the remaining release-lock divergence visible and isolable.

### Reachability and severity (for triage)

- **Requires a byzantine participant** (one that signs two conflicting key pledges). An all-honest
  lift never hits it.
- The divergent decision is in the **conservative** direction ("does not pay out" / void), and a node
  left pending would, in a live system, typically reach the same "void" via the deadline path — so the
  *eventual* money outcome may well agree. The divergence proven in-test is in the **release-decision
  state and its timing/lock**, under a frozen clock, not necessarily in the final settled value. Part
  of this ticket's job is to establish whether the end-states actually reconcile or can genuinely
  split a payout.
- Relates to the lift **containment principle** (a byzantine actor should harm only itself and its
  direct partners, detectably/attributably): here an equivocating A can cause two honest observers to
  disagree about A's own tally — worth checking against that principle's guarantees.

## What a fix/triage pass should establish

- Whether the release lock should refuse to lock off a reading that depends on a **not-yet-resolved /
  equivocating** member's high facts — e.g. defer locking a positive agreed rung whose condition
  counts high facts from any member currently in conflict, until that member's pledges resolve (or are
  known-conflicted, in which case its high facts are permanently excluded and the transient never
  recurs).
- Whether to treat an equivocation detected *after* a lock as grounds to re-open the specific locked
  decision it tainted (today a lock is irreversible by design — this would be a deliberate, narrow
  exception, and must not re-open locks tainted by legitimate late votes).
- Whether the eventual settled values actually reconcile (deadline void), in which case this may be
  downgraded to a timing/observability concern rather than a value-split bug.

## Reproduction

The convergence proof that store + read agree across all 120 orderings lives in
`packages/tallynet/src/settlement/settlement.e2e.test.ts` → "an equivocating ladder member converges:
byte-identical store and identical read in every order". That test **deliberately excludes** the
release decision from its signature (with a NOTE pointing here). To reproduce the divergence, add the
per-tally release decision (`getReleaseDecision(tx, 'n0' | 'n1')`) and `sortedReleases(b)` back into
that test's per-order signature: it fails, because the first ordering releases nothing while an
ordering that front-loads A's real pledge + abandons locks both tallies to `none`.
