description: When a payment simulation uses the "well-known hub" voting policy and that hub happens to sit on the payment's own route, the record-building step crashes instead of producing a valid lift.
prereq:
files: packages/tallysim/src/sim/well-known.ts, packages/tallysim/src/sim/consensus-runner.ts, packages/tallynet/src/testing/network.ts, packages/tallysim/src/sim/voter-harness.test.ts, packages/tallysim/src/sim/consensus-runner.test.ts, packages/tallysim/docs/design.md
difficulty: medium
----

## What's wrong

The payment simulator can pick who votes on a lift with the `voterNomination: 'well-known'` policy: **every**
node on the route nominates the single highest-degree hub as a shared trusted voter. When that hub is **off**
the route this works cleanly — the hub folds into the discovered plan once as a voter-only (`[V]`) referee.

When the hub instead sits **on** the route, it ends up nominating **itself** (it is one of the "every node"
that nominates the hub). Discovery folds an on-route nominee into its existing route-participant member, so the
hub's own `[P]` member correctly becomes `[P,V]` — but the hub's **self**-nomination additionally leaves a
second, stray `[V]`-only member with the same address key. The plan then carries the hub **twice**, and
`mintRecord` (tallynet) rejects it at runtime:

```
Error: Duplicate member entry in topology
```

This is a hard throw, not a silent wrong answer. It is thrown from inside `runLiftForOutcome`, which the sweep
runner (`runConsensusQueries`) does **not** wrap in try/catch — so a single such query aborts the **entire**
sweep run.

### Reproduced (on the current `tallynet` branch, after `yarn workspace tallynet build`)

A `line(3)` network `0—1—2`, originator node 0 self-voting, `voterNomination: 'well-known'` with a fraction
that makes node 1 (the on-route middle hop) the hub. Discovered plan members:

```
{P,V} key 0            (originator self-vote)
{P,V} key 1  dependsOn 1   (on-route hub: route [P] unioned with its [V] self-nomination — correct)
{P}   key 2
{V}   key 1  dependsOn 1   (STRAY duplicate — the hub's self-nomination, not deduped away)
```

`runLiftForOutcome` → `mintRecord` throws `Duplicate member entry in topology`.

## Why it is dormant today (but reachable)

No committed scenario or experiment runs a **linear** `well-known` sweep. The only `well-known` sweep test
(`consensus-runner.test.ts`, "replays byte-for-byte with circular route + well-known nomination …") uses
`routeShape: 'circular'`, where discovery-to-self returns **empty** plans, so nomination is a no-op and the bug
never fires. The per-query `self`-vote default and the off-route hub tests all avoid it too.

But `voterNomination: 'well-known'` is a **public, documented** `ConsensusSpec` knob (`scenario.ts`,
`docs/design.md` § Voter nomination). Any scenario that pairs it with a non-circular route and a hub that lands
on a taken route hits the crash with no new code — just a config value. The next feature ticket,
`tallysim-multivoter-and-vote-no` (currently in `implement/`), extends `well-known` to nominate the top-`k`
hubs and sweeps linear routes, so it is the likely first caller to trip this.

## History / relationship to the closed gap

This replaces the **old** "on-path composition gap" (the former
`debt-voter-nomination-on-path-composition`, now deleted and removed from `tallynet/docs/STATUS.md`). That gap
was: an on-path nominee's vote was **silently dropped** (stayed `[P]`). Ticket
`tallysim-voters-from-nominations-harness` **closed** that — an on-path nominee now folds to one `[P,V]`
member and the vote is kept (proven in `tallynet` `consensus.test` "an on-path nominee folds to ONE [P,V]" and
`tallysim` `voter-harness.test` "an ON-route nominee folds to ONE [P,V]", both with a **single external**
nominator). The **self**-nomination sub-case — a node nominating *itself* while already on the route, which is
exactly what `well-known` does for an on-route hub — was **not** fixed and now throws instead of dropping. So
the symptom changed from "silent drop" to "runtime crash"; the underlying composition handling for a
self-referential on-route nominee is still incomplete.

## What a fix needs to address

- Dedup an on-route node's **self**-nomination against its own route member so the `[V]` role unions into the
  existing `[P]`→`[P,V]` member instead of adding a second same-key member — the same union that already works
  for an *external* nominator's on-path nominee. The likely site is the nominee-fold / `prependMatch` dedup in
  `tallynet` (`src/testing/network.ts` for the sim helper, and whichever core discovery path it mirrors), or
  suppressing a node's self-nomination in `makeNomineesFor` (`well-known.ts`) when the policy would name the
  node itself. Decide which layer owns it.
- Add a **linear** `well-known`-on-route-hub test at both layers (tallysim `voter-harness.test.ts` and, if the
  fix is in tallynet, `consensus.test.ts`) that asserts one `[P,V]` member, `refereeCount === 0`, and a
  committing lift — the case `voter-harness.test` currently documents as a known-bad path in its comment.
- Consider whether the sweep runner should also guard `runLiftForOutcome` so one malformed plan cannot abort a
  whole sweep (defensive; secondary to the root-cause fold fix).
