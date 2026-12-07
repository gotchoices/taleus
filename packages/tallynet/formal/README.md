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
every checked config below is wired (N=1→1, N=2→2, N=3→2, N=4→3), so the change is
behaviour-preserving and every recorded verdict — including the deferred exhaustive reruns under
§ Findings — stands unchanged. The counts can *also* express rules `settlesUnder` cannot:
**asymmetric** (`CommitNeed # VoidNeed`) or **sub-majority** (e.g. 2 of 4 voters) — the degrees
of freedom the voting-rules sweep (the follow-up ticket) needs to exhibit a rule that fails
`Atomicity`.

- `Settlement.tla` — the generic module: constants, actions, the settlement classifiers and
  invariants. **Both rules are parameterised**: the `RefusalRule` constant selects the
  classifier the actions use — `"current"` is `ClassifyCurrent` (the code as it runs today,
  any-`NP`→void checked first), `"corrected"` is `ClassifyCorrected` (`docs/lift-model.md`
  R20/R23/R24: a refusal is grounds for the voters to cancel, settlement only by a deciding
  majority). `AllowHonestRefuse` gates the `HonestRefuse` action (R21 / the originator abort).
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
- Checked configurations, each a companion `.tla` + `.cfg` (TLC configs cannot express tuples,
  so route constants are defined in the companion module and substituted via `<-`, the pattern
  of MyCHIPs DSR's `LiftsExample.tla`). All share the same topology — ring `A–B–C`,
  `Voters = Participants = {A,B,C}`, `Byzantine = {C}`, symmetric counts
  `CommitNeed = VoidNeed = 2` (the 1/2 strict majority over 3 voters), no
  crashes, no message loss, no byzantine vote equivocation, deadline beyond the tick horizon —
  and differ only in the rule and the honest-refusal toggle:
  - `SettlementRefusalSplit` — current rule, no honest refusal (13.1's witness; must fail).
  - `CorrectedRefusalSplit` — corrected rule, no honest refusal (must pass).
  - `CurrentHonestRefuse` — current rule, honest refusal on (report what trips).
  - `CorrectedHonestRefuse` — corrected rule, honest refusal on (must pass).
  - `CorrectedVoteEquiv` — corrected rule, byzantine **vote** equivocation on (splits; run
    with `-simulate` — see its Findings entry).

  The 13.22 **breadth sweep** adds six corrected-rule configs that vary the topology, the
  voter mix and the fault instead (all symmetric majority counts `= floor(V/2)+1`, all checking
  the same four invariants; see § Findings → *13.22 breadth sweep*):
  - `CorrectedSoleReferee` — ring `A–B–C`, `Voters = {R}`: one non-participant referee (V=1).
  - `CorrectedMixedVoters` — ring `A–B–C`, `Voters = {A, R}`: participant-voter + referee (V=2).
  - `CorrectedThreeReferees` — ring `A–B–C`, `Voters = {R1,R2,R3}`: three interchangeable
    referees (V=3), with `SYMMETRY Permutations({R1,R2,R3})` — the one sound symmetry set here.
  - `CorrectedN4` — ring `A–B–C–D`, all four participants vote (V=4).
  - `CorrectedCrash` — ring `A–B–C`, no byzantine node; `B` may crash at any point; deadline
    voting live (`TimeLimit = Expire = 1`).
  - `CorrectedLoss` — ring `A–B–C`, no byzantine node; any in-flight message may drop
    (`AllowLoss`); deadline voting live.

  Each breadth config also defines `Probe*` operators: deliberately FALSE "invariants" whose
  violation trace, checked from a scratch `.cfg` in `-simulate` mode, *witnesses* that an
  outcome is really reachable (vacuity check — a config in which nothing settles would pass
  the four invariants for the wrong reason). They are not referenced by the committed `.cfg`s.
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

### SettlementRefusalSplit — the refusal split under the current rule: Atomicity VIOLATED

Config: ring `A–B–C`, `Voters = Participants = {A,B,C}`, `Byzantine = {C}`, threshold `1/2`
(plain strict majority), equivocation rule `"neither"` (an equivocator counts in neither tally
but its weight stays in the total), no crashes, no message loss, no byzantine vote
equivocation, deadline beyond the tick horizon (deadline voids quiescent — the split is a
pre-deadline safety violation). `RefusalRule = "current"`, `AllowHonestRefuse = FALSE`; the
`.cfg` checks `TypeInvariant`, `Atomicity` only, so it reproduces 13.1's counterexample.

Result (TLC 2026.12.03, 4 workers): **invariant `Atomicity` violated** at depth 14.
~5.2–5.6 M states generated, ~1.44–1.54 M distinct, in 20–45 s across runs (13.1 recorded
5,115,088 / 1,432,003 / 19 s — the counts shift because the `edge` variable, a pure observer,
records which endpoint of each tally finalised first, and because TLC's workers race to the
violation, so counts at an early stop vary run to run; observed 5,171,031 / 1,439,404 and
5,570,425 / 1,540,388). The counterexample is the same canonical trace: `C` equivocates, the
honest pair sees the complete promise set and locks commit on one node before `C`'s `NP`
delivers, and the other node voids on the any-`NP` clause.

The counterexample, condensed (it is exactly the known refusal split):

1. `A` and `B` (honest) each sign `P`; `C` (byzantine) signs **both** `P` and `NP` and injects
   them as separate messages, so the two faces travel independently.
2. `C`'s `P` reaches both `A` and `B`; each now sees the complete promise set
   `{P_A, P_B, P_C}` and votes commit — `C_A` and `C_B` exist, a commit majority (2 of 3).
3. `A` holds `{P_A, P_B, P_C, C_A, C_B}` with **no `NP` yet** → classifier says commit → `A`
   **finalises commit** (the release lock).
4. `C`'s `NP` delivers *after* step 3. It reaches `B` first: any-`NP`-voids (checked first in
   `getRecordState` :657) → `B` **finalises void**. When the `NP` finally reaches `A`, `A`'s
   decision is already locked commit.
5. `decision[A] = "commit"`, `decision[B] = "void"` — one tally edge committed, another voided,
   from a single equivocating participant. No message loss needed; reorder alone.

Bearing on `docs/lift-model.md`:

- **R20** ("a participant that signs both a promise and a refusal can at worst stall the lift,
  not split it") — **contradicted** by the current code: the any-`NP`→void clause, checked
  before the majority tallies, lets a refusal alone void a node that has not yet locked, while
  a node that locked commit first keeps its commit.
- **C8** (a lift's outcome is fixed and consistent across the whole chain) — **violated** in
  the transient locked state above.

The model confirms the current `getRecordState` rule (any-`NP`→void, checked first) admits a
refusal split; it is the transient counterpart of the residual race noted at `releaseOnce`
(participant.ts :896-902). Whether and how to correct the rule is the follow-up ticket's
concern (a `RefusalRule` constant selecting a corrected classifier) — this model tests and
reports, it does not decide, and `docs/lift-model.md` is not edited.

### CurrentHonestRefuse — current rule + honest refusal: VoidSafety VIOLATED (and Atomicity still)

Config: same topology; `RefusalRule = "current"`, `AllowHonestRefuse = TRUE`; `.cfg` checks
`TypeInvariant`, `Atomicity`, `VoidSafety`, `EdgeAtomicity`.

Result (TLC 2026.12.03, 4 workers): **invariant `VoidSafety` violated** at depth 4 — the first
trip, found in 1 s (a few dozen states; exact counts at an early stop vary with worker
scheduling). The trace is three states: honest `A` signs `NP`
(`HonestRefuse`, R21 — the refuse/abort path, no byzantine action involved), the any-`NP`
clause classifies `A`'s own record void, and `A` locks void with **zero** `NC` votes cast —
`SettlesVoid(0)` is false, so the lock has no deciding majority behind it. The current rule
violates `VoidSafety` by construction: it settles void on a lone refusal, not on a vote.

The equivocation split also still exists under this config: re-running with the invariant list
reduced to `TypeInvariant`, `Atomicity` (`./bin/tlc -config SettlementRefusalSplit.cfg
CurrentHonestRefuse.tla` — same constant wiring, Atomicity-only invariants) reports
**`Atomicity` violated** at depth 14 (12,696,771 states generated, 3,477,147 distinct,
1 min 24 s), with the same equivocation-driven shape as `SettlementRefusalSplit` (no
`HonestRefuse` step in the trace).

Ambiguity the model surfaces: tallynet `docs/design.md` says "a node never concludes void from
silence alone — only on evidence, an `NP` or an `NC` majority", while `docs/lift-model.md` R20
makes an `NP` *grounds for voters to vote*, not a node-level void. The current code takes the
former reading (an `NP` alone settles a node void), and that reading is what splits; the
corrected rule takes R20's. Stated here as a finding — neither doc is edited.

Bearing: `VoidSafety` → R20/R24 + design.md "the voter model" / principle 3; `Atomicity` → C8.

### CorrectedRefusalSplit — the corrected rule on the splitting case: NO VIOLATION (exhaustive)

Config: identical topology to `SettlementRefusalSplit`; `RefusalRule = "corrected"`,
`AllowHonestRefuse = FALSE`, `NetGC = TRUE`, `CONSTRAINT ExploreFrontier`; `.cfg` checks
`TypeInvariant`, `Atomicity`, `VoidSafety`, `EdgeAtomicity`. This is the direct "the fix works"
counterpart of the failing config.

Result (TLC 2026.12.03, 8 workers, 5 GB heap, checkpointed): **no error found** — exhaustive
over the constrained graph (which, by the two written soundness arguments, covers every
reachable state where any of the four invariants could first fail). 1,818,040,919 states
generated, 184,660,755 distinct, complete depth 37, ~2.3 h wall. TLC's standard fingerprint-
collision estimate for the run: 0.0057 (the usual caveat for runs of this size). No spurious
deadlock was reported (`-deadlock` disables that check; the settled lift is the intended
quiescent terminal state).

Why it holds (the model confirms the design argument): the equivocator's `NP` no longer voids a
node. A voter that already saw the complete promise set — the equivocator's `P` counts — is
enabled for `Vote` (commit), not `RefuseVote`, so the late `NP` cannot stop it; a voter reaches
`NC` only via `RefuseVote` (saw the refusal before completion) or `DeadlineVote` (quiescent
here). With a 1/2 strict majority over 3 voters, a commit majority (2 `C`) and a void majority
(2 `NC`) cannot coexist, so every honest node converges on one outcome — and `edge` shows each
shared tally record settled once, consistently (`EdgeAtomicity` clean under the
first-finalise-wins race on an edge's two endpoints).

Bearing: `Atomicity`/`EdgeAtomicity` → C8 (and C5 at edge granularity); `VoidSafety` →
R20/R24, design.md "the voter model". R20's guarantee ("at worst stall, not split") **holds**
under the corrected rule on exactly the configuration where the current rule splits.

### CorrectedHonestRefuse — corrected rule + honest refusal: NO VIOLATION (bounded; exhaustive run deferred)

Config: same topology; `RefusalRule = "corrected"`, `AllowHonestRefuse = TRUE`, `NetGC = TRUE`,
`CONSTRAINT ExploreFrontier`; `.cfg` checks all four invariants.

Result (TLC 2026.12.03, 8 workers, 5 GB heap, `-fpmem 0.5`, local-disk `-metadir`): **no
violation found** in a deep bounded run: **424,200,525 distinct states** generated and
invariant-checked (TLC checks invariants on every state it generates), ~255 M of them fully
expanded, breadth-first through all of depth ≤ 20 and into depth 21, ~3.3 h wall. The run was
stopped at a clean checkpoint with ~169 M states still queued — honest refusal roughly triples
the state space over `CorrectedRefusalSplit` (184.7 M total), so the exhaustive finish is a
multi-hour batch job, not an agent-interactive one. Context for the bound: every violation the
current rule exhibits on this topology is shallow (`VoidSafety` at depth 4, `Atomicity` at
depth 14), and this run cleared the complete BFS frontier past both depths with margin.

**Deferred**: finishing the run to exhaustion, out-of-band. Either resume the kept checkpoint
(`/tmp/tlc-chr/26-12-07-02-58-43.329` on the dev box — note `/tmp` is volatile):

```
java -XX:+UseParallelGC -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock \
  -checkpoint 10 -fpmem 0.5 -metadir /tmp/tlc-chr \
  -seed -8093431771482638050 -fp 49 -recover /tmp/tlc-chr/26-12-07-02-58-43.329 \
  CorrectedHonestRefuse.tla
```

or rerun fresh with the same flags minus `-seed/-fp/-recover` (~3.3 h to re-reach this point;
total plausibly 6–10 h). **Use a local-disk `-metadir`**: TLC's disk-backed fingerprint set
and state queue collapse to a tenth of their throughput on an NFS home directory — that, plus
`-fpmem 0.5`, is the difference between hours and days here, and 13.22's sweep will need the
same setup.

Bearing: same ids as `CorrectedRefusalSplit` (C8/C5, R20/R21/R24); R21's honest refusal and the
originator abort are exercised under the corrected rule with a byzantine equivocator in play.

### 13.22 breadth sweep — corrected rule across sizes, voter mixes and faults: NO VIOLATION (all bounded)

Six configs vary what the four corrected-rule configs above hold fixed. All use
`RefusalRule = "corrected"`, threshold `1/2` strict majority, `NetGC = TRUE`, the
`ExploreFrontier` constraint (crash-refined in `CorrectedCrash` — see its module comment), and
check all four invariants `TypeInvariant`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`.
**None found any violation.** None ran to exhaustion: each config's state space is strictly
larger than `CorrectedRefusalSplit`'s 184.7 M distinct (≈ 2.3 h), so — as with
`CorrectedHonestRefuse` — the exhaustive finishes are multi-hour batch jobs deferred
out-of-band, and every result below is **bounded**: a breadth-first chunk (TLC 2026.12.03,
8 workers, 4 GB heap, `-fpmem 0.5`, local-disk `-metadir`, `-checkpoint 5`, stopped clean at
~8.5 min) plus a random-trace pass (`-simulate`, trace depth cap 100, 8 workers, ~3–4 min)
checking the same four invariants. Depth context: every violation the *current* rule exhibits
on this family is shallow (`VoidSafety` at depth 4, `Atomicity` at depth 14 on N = 3), and
each BFS chunk cleared frontier depth 12–19 while the simulations sampled on past depth 60.

| Config | Route / V | Fault | BFS chunk: generated / distinct / frontier depth | Simulate: states / traces |
|---|---|---|---|---|
| `CorrectedSoleReferee` | N=3, V=1 (referee) | byz `C` | 174,686,149 / 34,209,342 / 15 | 41.2 M / 297,985 |
| `CorrectedMixedVoters` | N=3, V=2 (A + referee) | byz `C` | 167,428,326 / 35,465,622 / 15 | 26.6 M / 166,491 |
| `CorrectedThreeReferees` (SYMMETRY) | N=3, V=3 (referees) | byz `C` | 78,634,199 / 15,859,937 / 13 | 15.6 M / 24,829 (no-symm cfg) |
| `CorrectedThreeReferees` (no symmetry) | N=3, V=3 (referees) | byz `C` | 161,513,618 / 35,099,024 / 12 | — |
| `CorrectedN4` | N=4, V=4 (participants) | byz `C` | 148,373,071 / 35,165,079 / 16 | 23.0 M / 155,309 |
| `CorrectedCrash` | N=3, V=3 (participants) | crash `B`, deadline live | 154,388,456 / 39,019,915 / 19 | 28.1 M / 1,075,566 |
| `CorrectedLoss` | N=3, V=3 (participants) | drop any msg, deadline live | 194,836,803 / 32,156,408 / 19 | 29.8 M / 433,432 |

Reachability witnesses (each a `Probe*` violation trace found by `-simulate` against a scratch
`.cfg`, seconds each — so no row above is vacuously safe):

- `CorrectedSoleReferee`: commit AND void both settle participants — the referee really
  receives the promises over `Peers` and its lone vote really reaches and settles the ring.
  `SettlesCommit(1)`/`SettlesVoid(1)` hold and `SettlesVoid(0)` does not with V = 1: a single `C` commits, a single `NC`
  voids, no "majority of zero" (the degenerate-majority check). Bears on C6/C7 (one voter is a
  single point of trust) — reported, not judged.
- `CorrectedMixedVoters`: commit, void AND a mixed 1-commit/1-void vote state are all
  reachable; with V = 2 a strict majority is unanimity, and the 1–1 split settles neither
  (stays pending) — present in the checked graph with no invariant violation, i.e. a stall,
  not a split.
- `CorrectedThreeReferees`: commit and void both reachable — the byzantine *participant*
  equivocates `P`/`NP` but holds no vote, and the referees settle the ring purely on pushed
  promise evidence (the containment-relevant shape for 13.3).
- `CorrectedN4`: commit and void both reachable on the four-party ring. The module `ASSUME`
  pins `TallyEdges = {{A,B},{B,C},{C,D},{D,A}}` (ring closes `D→A`); TLC evaluates it at
  startup, so the runs above also prove the enumeration and `EdgeAtomicity` ranges over all
  four edges.
- `CorrectedCrash`: commit reachable; void-with-`B`-down reachable (crash before promising
  strands no one — the surviving voters deadline-vote `NC` and settle void); and a
  crashed-after-locking state reachable (`B` down with its decision set) — invariants hold
  across all three, so no crash timing produces a commit/void split.
- `CorrectedLoss`: commit and void both reachable with `Drop` enabled — loss only adds
  pending end states (starvation), never a split, and a locked decision never flips
  (`Finalize` writes from `"pending"` only; `EdgeAtomicity`/`VoidSafety` clean throughout).
  The matrix row has no byzantine node, so no `NP` exists to lose; a supplementary
  simulate-only pass on the same module with `Byzantine = {C}` substituted (scratch `.cfg`)
  checked the four invariants over 35.5 M states / 411,852 traces with loss + equivocation —
  no violation, so a dropped `NP` or vote also never flipped a locked decision there.
  Loss+byzantine has **no committed exhaustive config** (state explosion with no added safety
  coverage — the equivocation case is `CorrectedRefusalSplit`'s subject); noted as a gap.

**Symmetry reduction** (`CorrectedThreeReferees`): with `SYMMETRY Permutations({R1,R2,R3})`
TLC reached the depth-12 frontier with 2,175,854 distinct states; without, 13,826,987 —
≈ 6.3×, essentially the theoretical 3! = 6. Canonicalisation roughly halves raw throughput
(9.6 M vs 20 M states generated/min), so the net win at equal wall time is ≈ 2.2× distinct
states and one extra frontier level (13 vs 12). Verdicts agree (no violation) in both runs,
consistent with the referees being genuinely interchangeable; the exhaustive
same-verdict comparison is deferred with the runs themselves. Symmetry stays **referee-only**:
the ring is ordered and the byzantine node distinguished (participant symmetry is unsound —
13.1 finding).

**Deferred**: the six exhaustive finishes, out-of-band — rerun fresh per config, e.g.
`java -XX:+UseParallelGC -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock
-checkpoint 10 -fpmem 0.5 -metadir /tmp/tlc-<config> <Config>.tla` (local-disk `-metadir`;
plausibly 3–10 h each, going by `CorrectedRefusalSplit`/`CorrectedHonestRefuse`). The 13.1
tripwire (`Push` sends whole-`held` snapshots, so message variety grows with node count) is
confirmed as the driver: adding even one node (a referee or `D`) or one clock tick puts every
breadth config past agent-interactive size.

Bearing on `docs/lift-model.md` (within the stated bounds): **C8** — `Atomicity` checked,
N ≤ 4, V ∈ {1,2,3,4}, participant/referee/mixed voter sets, under equivocation, crash and
loss; **C5** — `EdgeAtomicity` checked, N ≤ 4 (all four N = 4 ring edges enumerated by
`ASSUME`); **R20/R24** and design.md "the voter model" — `VoidSafety` checked, N ≤ 4: every
void lock carries an `NC` majority in every run, including the V = 1 degenerate case
(`SettlesVoid(0)` false) and deadline voids under crash/loss; **C6/C7** — the V = 1 row is the
single-point-of-trust shape, reported above; **C11** — `CorrectedCrash`/`CorrectedLoss` keep
`Vote` un-clock-guarded alongside live `DeadlineVote`, the bounded-skew window, with no split.

### CorrectedVoteEquiv — corrected rule + byzantine vote equivocation: Atomicity VIOLATED

Scope caveat for every corrected-rule result above: all of them run with
`AllowVoteEquiv = FALSE`. Where the byzantine node is in `Voters` (every config except
`CorrectedSoleReferee`/`CorrectedThreeReferees`/`CorrectedCrash`/`CorrectedLoss`), it is a
voter that **never votes** — a silent voter, not an equivocating one. Their green verdicts
cover promise equivocation only.

Config: `CorrectedRefusalSplit` with `AllowVoteEquiv = TRUE` (ring `A–B–C`,
`Voters = {A,B,C}`, `Byzantine = {C}`, strict majority 1/2). Result (TLC 2026.12.03,
`-simulate -depth 60`, 4 workers): **`Atomicity` violated** in under a second (a few thousand
states; a ~30-step trace). BFS does not reach it within ~5 min (frontier depth 14), so the
config is run in simulation mode (the `.cfg` header says so).

The trace, condensed:

1. `C` equivocates its promise (`P` and `NP` as separate messages); `A`, `B` promise.
2. `B` receives `C`'s `NP` before the complete promise set → `RefuseVote(B)`: `B` signs `NC`
   (R20's honest voter behaviour).
3. `C` equivocates its **vote**: signs both `C` and `NC`, sent as separate messages.
4. `B` receives `NC_C`: `{NC_B, NC_C}` is a void majority (2 of 3) → `B` finalises **void**.
5. `A` receives `C`'s `P` (complete promise set) and `C_C`, votes `C_A`: `{C_A, C_C}` is a
   commit majority → `A` finalises **commit**.

This is the quorum-intersection bound, not a modelling artefact: a strict majority of 3 makes
commit and void quorums of 2 that overlap in exactly one voter. When honest voters are split by
the refusal race (the honest-voter race the lift model describes), a single equivocating voter
in that overlap completes both quorums. In general a split is prevented only when every commit
quorum and every void quorum share more voters than can equivocate
(`CommitNeed + VoidNeed − V > f`). Strict majority gives an overlap of 1 for odd V, so it
tolerates **f = 0** equivocating voters.

Bearing on `docs/lift-model.md`:

- **R20** ("at worst stall, not split"): holds only while no *voter* equivocates its vote. It
  fails when the equivocating participant is also a voter.
- **R24 / C8**: a "deciding majority" defined as a strict majority does not fix the outcome
  against one equivocating voter of three. The threshold rule must meet the intersection bound
  for the number of equivocating voters it claims to tolerate (the voting-rules sweep's subject).
- **C6 / C7** (the voter-majority harm exception; the voter-set acceptance test): the harm here
  comes from **one voter, a minority**, not a voter majority. The split edge `A–B` is between
  two honest parties, so this is also a **containment** breach (principle 5 / 13.3). The
  equivocation is attributable: `B` (and later `A`) holds both of `C`'s vote signatures.

Found by the 13.2 audit (orchestrator), not by the 13.2x tickets.

## Notes for extension

Mechanisms exercised somewhere above: referee (non-participant) voters
(`CorrectedSoleReferee`/`CorrectedMixedVoters`/`CorrectedThreeReferees`), crashed nodes
(`CorrectedCrash`), message loss (`CorrectedLoss`), deadline voids (live in the crash and loss
configs). Still quiescent everywhere: linear routes (`Polylines`, whose closing link is a
payee→payer message path, not a tally). Byzantine vote equivocation (`AllowVoteEquiv` /
`ByzVoteEquivocate`) is live only in `CorrectedVoteEquiv` (it splits). With it enabled, the
current-rule config also violates Atomicity, via a hybrid witness whose commit majority
includes the equivocator's own `C` (12.7 M states, 53 s).
Asymmetric and sub-majority thresholds — now expressible via the `CommitNeed`/`VoidNeed` counts
(this ticket replaced the single symmetric `ThreshNum/ThreshDen` fraction) — are the
voting-rules sweep's subject (the follow-up ticket).

Do **not** add TLC symmetry sets over `Participants`: the route ring is ordered and the
byzantine node is distinguished — a symmetry declaration here would be unsound. Symmetry over
interchangeable referees is sound and measured (`CorrectedThreeReferees`, § Findings).
