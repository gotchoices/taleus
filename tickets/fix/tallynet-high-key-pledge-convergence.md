description: Two honest settlement nodes that receive the exact same lift facts can end up permanently disagreeing on which facts they hold, when a member names two conflicting high keys — breaking the rule that every node converges on the same answer.
files: packages/tallynet/src/settlement/node.ts, packages/tallynet/src/ruleset/chit-proof.ts, packages/tallynet/src/ruleset/facts.ts, packages/tallynet/src/settlement/store.ts, packages/tallynet/docs/design.md
difficulty: hard
----

## The guarantee this breaks

TallyNet's settlement rests on one invariant (`design.md` principle 5 "Containment" and § on the
settlement module): **a lift's facts form a set merged by union, and every value a node computes is
a pure function of that set.** Whatever order two cooperating nodes exchange facts in, they end up
with byte-identical stores and therefore identical outcomes. A byzantine member may hurt itself and
its direct tally partners, but must not split the outcome for remote parties.

The high-key wiring just landed (review ticket `tallynet-high-key-node-wiring`) violates this. When
a member publishes **two conflicting `high-key` pledges** (naming two different high public keys),
whether a node ends up holding that member's high-signed facts depends on the *arrival order* of the
pledges relative to those facts — and the disagreement is permanent, surviving any amount of further
fact exchange.

## Reproduction (confirmed during review)

Three facts, one lift under a `key: high` rule set (e.g. the escalation ladder):
- `pledge1` — member B's routine-signed `high-key` pledge naming key **K1**
- `pledge2` — member B's routine-signed `high-key` pledge naming a different key **K2** (the conflict)
- `H` — a high-signed fact by B (e.g. an `abandon`/`release`), its signature made with **K1**

Deliver all three to two honest relay nodes, differing only in order:

- **Node Y**: `pledge1`, then `H`, then `pledge2`.
  When `H` arrives only `pledge1` is known, so B's high key resolves to K1, `H` verifies and
  **merges**. `pledge2` arrives later; facts are never re-verified once stored, so **Y keeps `H`**.
- **Node Z**: `pledge1`, then `pledge2`, then `H`.
  When `H` arrives both pledges are known, so B's high key is a conflict → unresolved → **`H` is
  dropped**. **Z never holds `H`.**

Final stores: Y = `{pledge1, pledge2, H}`, Z = `{pledge1, pledge2}`. Now cross-deliver each node's
full store to the other and re-ingest both ways: Y's union keeps `H`; Z re-verifies `H` against the
now-conflicting pledge set, drops it again. **They never converge.** A fresh node receiving Y's whole
set also drops `H` (pass-2 verify against the conflicting pledges), so it too diverges from Y.

Empirically verified in review with a scratch test over the real harness (ed25519 signatures, the
real `ingest` path); the scratch test was removed, not committed.

## Why it happens (root cause)

`SettlementNode.ingest` (`node.ts`, the two-pass verify block ~line 372) decides a high fact's
admission **at arrival time** using the resolver's answer *then*. Admission is recorded by storing
(or not storing) the fact; `mergeProofFacts` only ever unions, and a stored fact is never
re-verified. But the resolver's answer for a high key is **not monotonic**: `keyResolver`
(`node.ts` ~line 1319) returns K1 when only `pledge1` is present and `undefined` (conflict) once
`pledge2` is also present. So the same fact `H` is admissible against one pledge set and inadmissible
against a larger one — and which set was in force when `H` first arrived is an arrival-order artifact
that the merge then freezes in.

In short: **high-fact membership is treated as a monotonic union, but it is actually a function of
the (pledge) sub-set that can flip from resolvable to unresolvable as more facts arrive.** Union
merge cannot express "this fact is in the set iff the pledges currently resolve to exactly one key".

The implementer flagged the symptom in the handoff ("a conflicting pledge arriving AFTER high facts
already verified … already-merged facts stay merged") but read it as a benign monotonicity property.
It is not benign: it is cross-node non-convergence.

## How it can be reached

- **Byzantine equivocation** — a member deliberately signs two conflicting `high-key` pledges with
  its routine key. This is exactly the equivocation the design wants *detected and contained* (the
  `highKey` field is in fact identity specifically so both pledges survive as evidence). Detection
  works (a `high-key-conflict` trace fires); containment does not — a remote party's outcome can
  split, which principle 5 says must not happen.
- **Honest self-equivocation** — a node whose `FactSigner.highPublicKey` answer *changes* mid-lift
  (key rotation, re-keying, a host bug) emits a second, different pledge on a later `advance` (the
  held-check only suppresses an identical pledge, `node.ts` ~line 808). So the split is reachable
  without any malicious actor.

## Impact

Under the escalation ladder, the diverging high fact can be a `convene`/`abandon` that contributes to
a majority-abandon void. If it counts on some nodes and not others, those nodes compute different lift
outcomes → some tallies release success while others release failure → **broken lift atomicity for
remote parties**, which is precisely the containment violation principle 5 forbids. Even setting the
specific rung aside, any divergence of the stored fact set contradicts the "values are a pure function
of the set" foundation the whole settlement module is built on.

## What a fix must achieve

High-fact membership must become a **pure function of the full fact set**, independent of arrival
order, so any two nodes holding the same routine facts hold the same high facts. Candidate directions
(for the implementer to evaluate — not a prescription):

- **Re-derive high facts on every ingest.** Keep the routine facts (pledges included) as the
  monotonic union; recompute the admitted high-fact set each ingest by verifying all high facts
  (prior ∪ incoming) against the *current* resolver, keeping exactly those that resolve. This makes
  membership a function of the set but means a previously-stored high fact can be **evicted** when a
  conflicting pledge later lands — which contradicts today's "facts are never retroactively evicted"
  statement and needs its own correctness argument (eviction must itself be convergent, and the raw
  high facts must be retained somewhere to re-admit if the conflict is ever resolved, which — given
  `highKey` is permanent fact identity — it never is, so a conflicted member's high facts stay out
  everywhere).
- **Store high facts unconditionally, decide validity at read time** (as `validlyPromisedBy` already
  does for the promise phase): let the evaluator treat a high fact as counting iff its signer's
  pledges resolve to one key, so the stored set is a plain union and all order-dependence moves into
  the pure read. This keeps "never evict" but breaks today's "a forged/unverifiable fact is never
  stored" principle, so the signature check and the resolvability check must be cleanly separated
  (a forged signature must still never be stored; only the *resolvability* verdict is deferred).

Either way: preserve that a genuinely forged signature is still dropped at ingest, keep the
equivocation evidence (both pledges) durable and attributable, and add a convergence test that
ingests the reproduction above in both orders (and via cross-delivery) and asserts byte-identical
stores and identical outcomes on every node. The `escalation-ladder` order-independence test should
be extended to include a conflicting-pledge permutation.

## Scope notes

- `docs/design.md` and `docs/lift-rules.md` are developer-owned; if the chosen fix changes the
  "never retroactively evicted" or "never stored unverified" wording, report the needed doc change
  rather than editing those files.
- This is independent of the rest of the high-key work, which is otherwise sound (routine resolution,
  the wrong-key `key-mismatch` guard, `start`/`advance` refusals, the status reading) — the defect is
  specifically the arrival-order dependence of high-fact admission under conflicting pledges.
