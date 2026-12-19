# TallyNet formal settlement model

A TLA+ model of the lift **settlement phase** at the level of signed facts — which signed
faces (`P` promise, `NP` refusal, `C` commit-vote, `NC` void-vote) each node holds, and what
each node has irrevocably finalised. No route discovery, no value arithmetic, no cryptography:
"unforgeable" is structural (no action can create a face bearing another node's signer id).
The settlement rule mirrors the **code as it runs today** (`src/consensus/participant.ts`
`getRecordState` :655-730), and the
finalisation lock mirrors `releaseOnce` (:884-905): first finalisation wins, a later-arriving
refusal never flips a locked decision.

The **settle threshold is two absolute vote counts**, one per side: `CommitNeed` distinct commit
votes settle a commit, `VoidNeed` distinct void votes settle a void — `SettlesCommit(count)` /
`SettlesVoid(count)`, each simply `count >= need`, with `1 <= need <= Cardinality(Voters)` and
**no strict-majority floor**. Symmetric counts `CommitNeed = VoidNeed = floor(V/2)+1` reproduce
the code's `settlesUnder` 1/2 strict majority (`src/discovery/types.ts`) *exactly*: that is how
every checked config is wired (N=1→1, N=2→2, N=3→2, N=4→3), so the change is
behaviour-preserving and every recorded verdict — including the deferred exhaustive reruns under
[`findings/`](findings/) — stands unchanged. The counts can *also* express rules `settlesUnder` cannot:
**asymmetric** (`CommitNeed # VoidNeed`) or **sub-majority** (e.g. 2 of 4 voters) — the degrees
of freedom the 13.41 voting-rules sweep uses to exhibit a rule that fails `Atomicity`
(`CorrectedSubMajority`, [voting rules](findings/voting-rules.md)).

- `Settlement.tla` — the generic module: constants, actions, the settlement classifiers and
  invariants. **The rules are parameterised**: the `RefusalRule` constant selects the
  classifier the actions use — `"current"` is `ClassifyCurrent` (the code as it runs today,
  any-`NP`→void checked first), `"corrected"` is `ClassifyCorrected` (`docs/lift-model.md`
  R20/R23/R24: a refusal is grounds for the voters to cancel, settlement only by a deciding
  majority), `"commitwins"` is `ClassifyCommitWins` (13.486, plan 13.487's candidate
  trial-settlement rule: commit checked first, a voter's `C` counts even beside its `NC`, and
  void is **provisional** — the `Refinalize` action, enabled only under this rule, re-locks a
  void-decided node to commit when a commit proof reaches it), and `"voidwins"` is
  `ClassifyVoidWins` (13.487, the commit-wins **mirror** used as a duality check: void checked
  first and permanent, commit provisional via the `RefinalizeVoid` action — enabled only under
  this rule — which re-locks a commit-decided node to void when a deciding void count reaches it;
  the duality is not total, as `PromiseComplete` stays on the commit side in both rules).
  `AllowHonestRefuse` gates the `HonestRefuse` action (R21 / the originator abort).
  The `edge` variable tracks each shared tally record (one record either partner may finalise,
  design.md principle 3), settled once by whichever endpoint finalises first — a pure observer,
  written only in `Finalize`, gating nothing.
  Two state-space reductions exist for the exhaustive (must-pass) runs, both with written
  soundness arguments: the `NetGC` constant (FALSE by default — `Deliver` drops in-flight
  messages whose signatures the target already holds; see the `GCed` comment in
  `Settlement.tla`), and an `ExploreFrontier` `CONSTRAINT` in the corrected configs (TLC stops
  *expanding* — but still invariant-checks — states where every honest node has decided; see
  the comment in `CorrectedRefusalSplit.tla`). The current-rule configs use neither
  (`NetGC = FALSE`, no constraint), so they keep 13.1's exact semantics.
- Other modules (each topic file under [`findings/`](findings/) lists its configurations and what each varies):
  - `SettlementDelivery.tla` (`EXTENDS Settlement`) — one-way, tiered delivery of the result (push along the route,
    pull from a referee or contact point). [delivery](findings/delivery.md), [linear lifts](findings/linear-lifts.md).
  - `Recovery.tla` (`EXTENDS Settlement`) — commit-wins plus append-only recovery chits licensed by a proven double
    vote. [recovery](findings/recovery.md), [payee decides](findings/payee-decides.md).
  - `PayeeReferee.tla` (`EXTENDS Recovery`) — "payee decides" candidate 2: the payee is the sole commit voter and a
    referee acts as timekeeper only (receipt before the deadline / expired after it; expired-without-receipt
    licenses the full payee-boundary unwind). Switch-gated, FALSE-by-default layers on the honest module: the
    byzantine timekeeper (`ByzRefBothOn` / `ByzRefExpiredOnlyOn`, 13.4892), the frozen-wave completion licence
    (`FinishFrozenWaveOn`, 13.48954), A5's order-free reverse (`OrderFreeReverseOn`, 13.61), and the untimed
    single-answer referee standing in for a quorum of timekeepers (`UntimedRefOn`, 13.93 — the group-of-timekeepers
    study's Half 2). [payee decides](findings/payee-decides.md),
    [ballot voting § group of timekeepers](findings/ballot-voting.md).
  - `Silence.tla` (`EXTENDS Recovery`), `SilenceOverlift.tla` (`EXTENDS Silence`) — timeout reversal, re-assertion, the credit-limit
    layer. [silence](findings/silence.md).
  - `Local.tla` (`EXTENDS Recovery`) — the local lift: payee-only decider, two-party and carried release, confirmation;
    the 13.6 leading-mix layer (the `LateRanking` release-vs-late-commit switch, the commit-proof reassert, the
    `FinalValueL` finality predicate — checked by the `LocalMix3*` configs). [local lift](findings/local-lift.md).
  - `SeqSign.tla`, `ClosedStep.tla` (`EXTENDS Settlement`), `Secession.tla` (`EXTENDS Recovery`) — the three A10
    untested-idea models: chain signing, the optional "closed" step, and the seceding innocent arc (the `sup`
    mutual-supersession layer + the abstract healing lift). [untested ideas](findings/untested-ideas.md).
  - `Ballot.tla` — **standalone** (does not extend `Settlement`): voting in numbered ballots (13.91), the
    logical-clock replacement for the wall-clock deadline. Voters only, one global grow-only fact set; a voter
    whose deadline passes gives up on the current ballot instead of casting a final void; later votes cite the
    quorum that licenses them, and a decision certificate is Q counted confirms. Constants of note: `ByzFlood`
    (the flooded maximal adversary — sound for safety only, argument in the module header) and
    `CountUnjustified` (the control that disables the citation check). The big configs check `SafetyAll` (the
    LET-factored conjunction of the nine named invariants — same semantics, far cheaper; diagnose a violation
    by re-running with the named list). `LiveBallot.tla` (`EXTENDS Ballot`) is the 13.92 liveness layer:
    each live action is its base action plus a timeliness guard (`SyncFrom` — ballots from that number on are
    timely; `EvidenceMay = FALSE` removes the promise set entirely), so `LiveSpec` refines `Spec` and the
    13.91 safety verdicts carry over; checked with `PROPERTY Terminates` under weak fairness on honest actions
    only (none on `ByzSign`), or — on carriers whose graph defeats TLC's SCC search — as the equivalent plain
    invariant `QuiescentDecided` (the live graph is a DAG, so fair behaviours end at honest-quiescent states;
    argument in the module). The live guards test the absence of unseen quorums, so `ByzFlood` is **unsound**
    in live configs — liars reveal by staged `ByzSign`, usually a small named-strategy menu.
    The 13.93 `Timekeeper*` / `LiveTimekeeper*` configs re-read the same two modules (untouched) as a GROUP OF
    TIMEKEEPERS for the payee-decides design — yes = receipt, no = expired, evidence = the payee's commit — so a
    quorum, not one referee, produces the receipt/expired certificate; joined (argued) to `PayeeReferee.tla`'s
    untimed referee (`UntimedRefOn`).
    [ballot voting](findings/ballot-voting.md) (§ liveness, incl. a correction to the 13.91
    `HonestNeverBreaksLock` record; § group of timekeepers).
  - `GatedBalance.tla` (`EXTENDS Recovery`) — the balance layer for design (c), "payee decides,
    certificate-gated" (13.98): nothing settles without the group's **received** certificate, nothing is
    released without its **expired** certificate.  The certificate is an ABSTRACT ORACLE — two monotone
    god's-eye booleans (`received`/`expired`, the `PayeeReferee` `receipt`/`rexpired` idiom) whose guards
    assume `Ballot.tla`'s checked guarantees (`Validity`, `Agreement`, `ConfirmsImplyQuorum`) rather than
    re-derive them.  `RecoveryEnabled = FALSE` keeps the recovery layer dead (design (c) has no reversal),
    and `edge` is written **only** by the certificate-gated `GatedCommit`/`GatedRelease` — base
    `Finalize`/`Refinalize` are not `GBNext` disjuncts (settling on the payee's commit alone is design (b)).
    The `OverBudget` switch (FALSE by default) models two lying timekeepers of four
    (`TimekeeperTwoLiars`): both certificates can form and one honest party ends one unit short.
    Run `./bin/tlc -fpmem 0.5 -metadir <local> -config GatedWithinBudget.cfg GatedBalance.tla` (every
    `Gated*.cfg` / `scratch-Gated*.cfg` runs the same way).  No `ExploreFrontier` in any config (none is
    needed — `edge` writes stop and nothing re-opens — and the discipline is kept anyway).
    [ballot-voting § certificate-gated balance](findings/ballot-voting.md#certificate-gated-balance-1398-does-design-c-keep-every-honest-party-whole).
  - Each checked configuration is a companion `<Name>.tla` + `<Name>.cfg` (TLC configs cannot express tuples, so
    route constants are defined in the companion module). `scratch-*.cfg` files are probes. Every configuration,
    with its result, is listed in [`findings/runs.md`](findings/runs.md).
  - [`audit/`](audit/) — a small independent model used to cross-check the recovery and payee-decides results.
  - Most configs also define `Probe*` operators: deliberately false invariants, checked from a `scratch-*.cfg`
    (usually `-simulate`), whose violation shows that an outcome really happens, so a pass is not for the wrong
    reason. The earliest studies did not keep their scratch configs; `runs.md` marks those `(no .cfg)`.
- `bin/tlc`, `bin/sany` — wrappers over `tla2tools.jar`. Set `TLA2TOOLS=/path/to/tla2tools.jar`
  or place the jar at `~/bin/tla2tools.jar`
  ([download](https://github.com/tlaplus/tlaplus/releases)). Dev-only; not wired into
  `yarn test`. `bin/tlc` always passes `-deadlock` (which *disables* TLC's deadlock check): a
  settled lift is a quiescent terminal state, not an error.

Run (one command per config, from this directory):

```
./bin/sany Settlement.tla SettlementRefusalSplit.tla   # fast syntax/level check
./bin/tlc SettlementRefusalSplit.tla                   # model check (picks up the .cfg)
./bin/tlc CorrectedRefusalSplit.tla                    # corrected rule: must pass (long run —
./bin/tlc CurrentHonestRefuse.tla                      #   see its Findings entry for duration)
./bin/tlc CorrectedHonestRefuse.tla
```

The two corrected (must-pass, exhaustive) runs are long; for them prefer more workers, a bigger
heap and periodic checkpoints, e.g.
`java -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock -checkpoint 3 <Config>.tla`
(resume an interrupted run with `-recover states/<id>`). The same goes for every 13.22 breadth
config (`CorrectedSoleReferee`, `CorrectedMixedVoters`, `CorrectedThreeReferees`,
`CorrectedN4`, `CorrectedCrash`, `CorrectedLoss`) — each adds a node, an action or a clock
tick over `CorrectedRefusalSplit` and is strictly larger than its 184.7 M distinct states, so
an exhaustive finish is a multi-hour batch job; use a **local-disk** `-metadir` and
`-fpmem 0.5` (see the `CorrectedHonestRefuse` finding for why).

## Findings

**Start here: [`findings/summary.md`](findings/summary.md)** — one standalone report, written for a developer
who has *not* run TLC, that gathers what every study found, states each result at its true strength (complete
vs bounded vs simulation vs argued), corrects the per-file overclaims, and says what each result implies for
`docs/lift-model.md` and for the settlement code. Read it first; the per-topic files below are the detail
behind it.

Each file opens with the question, the setup, a results table (holds / fails / witness found / argued, and whether
the search was complete, bounded or simulated), the lift-model statements it bears on, and caveats. The detailed
records follow. [`findings/runs.md`](findings/runs.md) lists every configuration.

| Topic | In one line |
|---|---|
| [Refusal rule](findings/refusal-rule.md) | Today's "any refusal voids" lets one participant split a lift; the corrected rule (settle only on a deciding count) found no split in any run. |
| [Voting rules](findings/voting-rules.md) | No split with `f` double-voting voters iff `CommitNeed + VoidNeed − N > f`; no honest stalemate iff `CommitNeed + VoidNeed ≤ N + 1`. One double-voter splits a 3-voter majority. |
| [Containment](findings/containment.md) | On a 5-ring one double-voting voter's split reaches remote parties under strict majority; 4-to-commit / 3-to-void restores containment but can stall. |
| [Liveness](findings/liveness.md) | With everyone honest, a lift finishes (tiny cases, complete); a silent needed voter or an honest unanimity race can stall it forever. |
| [Delivery](findings/delivery.md) | A silent relay strands parties beyond it unless they can pull from a referee or a published contact point. |
| [Linear lifts](findings/linear-lifts.md) | Payment routes match rings for safety; with a silent relay and no contact point the payer never learns the outcome. |
| [Trusted referees](findings/trusted-referees.md) | One honest referee: no split even with hostile participants (bounded). Two referees: the rule binding them decides whether they stall or split. |
| [Commit wins](findings/commit-wins.md) | A proven commit stands and a split heals for everyone the proof reaches; cheaters can time a late flip. |
| [Recovery](findings/recovery.md) | A proven double vote lets payer-side tallies be reversed back to the cheat; no honest party short in any checked case, except a cheating referee's nominator. Independent audit included. |
| [Payee decides](findings/payee-decides.md) | Payee as sole voter: no split, a cheating payee forfeits, a silent payee strands everyone. With a timekeeper referee, referee + payee can take one unit. |
| [Silence](findings/silence.md) | Timeout reversal with re-assertion converges; one silence costs its partner at most one unit; withhold-then-reveal overlifts by one unless capped. |
| [Leading mix, R-final](findings/leading-mix.md) | The mix as one piece — payee decides, release as written, recovery armed; no honest party short under the kept assumptions; a late message alone makes a permanent one-unit short under the final ranking; the cheat's harm is repairable, the schedule's is not. |
| [Partition unwind](findings/partition-unwind.md) | The leading mix, R-final, plus a release-triggered reversal that unwinds the half-done payment toward the payee. At 3 parties a late message now costs a failed sale, never a lost unit (complete proof), the old permanent short becomes self-fixable with one signature, and value overlift stays zero; on longer routes a mid-route release still makes the payer pay for a dead sale and defeats the ship-on-confirmation signal — the confirmation is a real proof only on the 3-party route. |
| [Human stall](findings/human-stall.md) | The leading mix, R-final, with the deadline release replaced by a two-signed stall to humans: at the deadline both partners co-sign a stall that suspends the tally (no value moves) until it self-heals from the record or a person signs a distinct high-key override (commit or void), untimed. Byte-identity off and all eight reachability witnesses hold; no honest party short at a decided rest (bounded carrier, exhaustive search deferred), but nothing below an undecided override is ever final — the cure trades R-final's permanent short for suspended finality, and a dark partner can block the stall. Model ticket; the side-by-side risk/performance profile is the companion runs study. |
| [Local lift](findings/local-lift.md) | No voters or referees. Two-party release can leave a relay short when receivers release freely; carried release moves the loss to the payee or a dark party; the payer's confirmation gives a ship signal at one unit of overlift. |
| [Ballot voting](findings/ballot-voting.md) | Votes bound to numbered ballots — give up on a ballot, not on the lift. **Safety (13.91):** with Q = 3 of 4 one lying voter cannot split the lift even with honest voters divided by the deadline race (complete); thin quorums and two liars still split; over budget every split stays provable from signatures, but only while each vote's cited justification is checked. **Liveness (13.92):** with ballots timely from some point a divided ballot always re-converges (complete); a lone liar only delays (one wasted ballot under a proposer, unbounded leaderless); two silent voters, or one silent + one liar, stall. **Group of timekeepers (13.93):** read as a quorum producing the receipt/expired certificate for payee-decides, one lying timekeeper of four can no longer forge an expired or freeze an unwind, a silent payee's lift ends expired with no person, and the remaining price is the payee that commits before a quorum of deadlines. **Beside the candidates (13.94):** the first several-voter design here that one liar cannot split — but, unlike the single-decider family, it needs every participant to trust that fewer than a third of the voters lie, and whether such a voter set exists for a real route is unmeasured (`tallysim-voter-set-acceptance`). |
| [Untested ideas (A10)](findings/untested-ideas.md) | Model B (sequential chain signing): an honest successor blocks a mid-chain double, but the LAST signer can mint two conflicting commits or stall forever; adding a deadline referee bounds the wait at the price of a split (first-wins) or a timed flip (chain-wins). Model C (optional "closed" step): a full closed set makes a void final, but one withheld signature keeps it provisional forever, and closure-wins can permanently split honest parties while proof-wins lets a double-signer undo the closure. Model D (secession of an innocent arc): a seceded arc is square; if the deadbeats later commit, exactly the arc's two end nodes end one unit apart, equal and opposite, and no remote party is touched — but one silent arc member blocks the whole secession. A closing cross-design comparison places all three beside the leading candidate on the same five questions, and flags the one finality-vs-fraud-proof decision Model C and secession share. A follow-up runs that decision on secession's own carrier with a double-signing stuck party: if the supersession outranks the fraud proof every 13.633 verdict stands and the recovery wave hands the boundary loss to the cheat, while if the proof outranks it the agreement un-finalises (a seceded edge reads value again, a short party can have nothing left to attach) — though with the wave armed, either ranking ends with no honest party short and the cheat bearing the unit. |

## Notes for extension

**Direction words.** Say "toward the payer" / "toward the payee" or "payer side" / "payee side". Do not use
"upstream"/"downstream": readers take them in opposite senses (value flows payer → payee; the developer's notes
call the payee end "upstream").

Mechanisms exercised across the findings: referee (non-participant) voters
(`CorrectedSoleReferee`/`CorrectedMixedVoters`/`CorrectedThreeReferees`), crashed nodes
(`CorrectedCrash`), message loss (`CorrectedLoss`), deadline voids (live in the crash and loss
configs), and — since 13.48 — **linear (payment) routes** (`Polylines`, whose closing link is a
payee→payer message path, not a tally: `LinearBasic` checks the corrected rule on
`<<A,B,C>>`, `LinearSilent` the R5/R31 closing-path delivery with a silent interior). `Polylines`
is **no longer quiescent**; `TallyEdges` excludes the closing link, so `EdgeAtomicity`/
`EdgeContainment` range over one fewer edge than a ring of the same length (each linear module
pins its edge set with a startup `ASSUME`). Byzantine vote equivocation (`AllowVoteEquiv` /
`ByzVoteEquivocate`) is live in `CorrectedVoteEquiv` (it splits),
`CorrectedAsymmetric`/`CorrectedSoleRefereeEquiv` (13.41) and
`ContainN5Equiv`/`ContainN5Tolerant` (13.45). With it enabled, the
current-rule config also violates Atomicity, via a hybrid witness whose commit majority
includes the equivocator's own `C` (12.7 M states, 53 s).
The **N = 5 ring** (`ContainN5*`) is the smallest topology carrying a tally edge remote from a
single byzantine node (`{E,A}` with `Byzantine = {C}`) — the shape any future containment check
needs; on N ≤ 4 the `Containment`/`EdgeContainment` invariants pass **vacuously**
(`RemoteEdges = {}`), so reusing them on a smaller ring proves nothing (each ContainN5 module
pins the topology with a startup `ASSUME` as a guard). N = 5 is also "state-space heavy": all
ContainN5 verdicts are bounded BFS + `-simulate`, and the NFS `-metadir` the 13.45 disk rule
forces costs BFS roughly two orders of magnitude of throughput versus local disk — budget for
that or a local disk when extending.
Asymmetric and sub-majority thresholds — expressible via the `CommitNeed`/`VoidNeed` counts
(13.40 replaced the single symmetric `ThreshNum/ThreshDen` fraction) — are swept in the 13.41
voting-rules findings ([voting rules](findings/voting-rules.md)) (`CorrectedAsymmetric`, `CorrectedSubMajority`,
`CorrectedSoleRefereeEquiv`), with the three closed-form bounds that govern exclusivity,
equivocation tolerance and honest stalemate. Open from there: whether `settlesUnder` /
`ConsensusMethod` should be widened to accept asymmetric or sub-majority rules at all (a developer
decision — the `tallynet-formal-findings-to-code` follow-up), and exhaustive confirmation of the
closed-form-only table cells (N=5 and the higher-symmetric rules), deferred with the 13.22 and
`CorrectedHonestRefuse` exhaustive runs.

**Liveness configs must stay small and constraint-free.** A temporal `PROPERTY` needs TLC's SCC
search over the *entire* reachable graph: `-simulate` cannot check it, a `CONSTRAINT`
(`ExploreFrontier`) under it is unsound (can both miss and fabricate counterexamples), and
checkpoint-resume is not a safety net. Budget from the 13.46 measurements: 2 nodes ≈ 10³ states,
the quiescent-deadline triangle ≈ 1.5 × 10⁵, and **any** 3-node config with a live vote race
(deadline or equivocation) ≈ 10⁷–10⁸ — past what a liveness run finishes. Extend liveness only on
2-node carriers or quiescent-race topologies; shrink, never constrain. `NetGC = TRUE` is safe with
liveness (it collapses only protocol-irrelevant lingering messages); `AllowLoss` is not meaningful
under `LiveSpec` until a retransmit action exists (see the 13.46 scope limits).

**`ExploreFrontier` is unsound under `RefusalRule = "commitwins"` — even for safety runs.** The
frontier prunes expansion once every honest node has decided, on the argument that decisions and
edges are then frozen; `Refinalize` (13.486) keeps a void-decided node live, so the flip — and
anything downstream of it — lies beyond the pruned frontier. Commit-wins configs bound the state
space by the finite signature set + `TimeLimit` alone (the three committed ones do), and any new
commit-wins config must not reuse a corrected-rule module's `ExploreFrontier`. The commit-wins
analogue of `Atomicity` is the pair `CommitStable` (action property, simulate-safe) +
`ConvergesCommit` (leads-to, exhaustible only on 2-node carriers — same budget as 13.46).

**Broadcast `Push` is an over-approximation; `SettlementDelivery` is the directional
refinement.** `Settlement`'s `Push` lets any node send to any peer (`Peers`), which is sound for
the safety invariants (more reachable deliveries, never fewer) but says nothing about *who gets
the result* — for that, extend `SettlementDelivery.tla` (13.47): `DPush` over the directed
`ResultEdges` + contact points, `Pull` from referees/contact points, `DSpec`. Its three
constants deliberately live outside `Settlement.tla` so the ~15 existing `.cfg`s never assign
them. Two cautions for extenders: a bare referee has **no inbound channel** under the tiered
model (put it in `ContactPoints`, as design.md requires of every voter — see the 13.47 findings);
and `ByzEquivocate`/`ByzVoteEquivocate` still inject over the broadcast `Peers`, so a
byzantine-under-tiered-delivery config must first decide what injection reach a byzantine node
gets (the DeliverSilent* configs keep `Byzantine = {}`). The directional model is also far
smaller than the broadcast one (`DeliverSilentNoHelp` is exhaustive in seconds), so it is the
cheaper carrier for delivery-shaped questions.

Do **not** add TLC symmetry sets over `Participants`: the route ring is ordered and the
byzantine node is distinguished — a symmetry declaration here would be unsound. Symmetry over
interchangeable referees is sound and measured (`CorrectedThreeReferees`, [refusal rule](findings/refusal-rule.md)).
