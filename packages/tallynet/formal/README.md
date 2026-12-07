# TallyNet formal settlement model

A TLA+ model of the lift **settlement phase** at the level of signed facts — which signed
faces (`P` promise, `NP` refusal, `C` commit-vote, `NC` void-vote) each node holds, and what
each node has irrevocably finalised. No route discovery, no value arithmetic, no cryptography:
"unforgeable" is structural (no action can create a face bearing another node's signer id).
The settlement rule mirrors the **code as it runs today** (`src/consensus/participant.ts`
`getRecordState` :655-730; majority math `settlesUnder`, `src/discovery/types.ts`), and the
finalisation lock mirrors `releaseOnce` (:884-905): first finalisation wins, a later-arriving
refusal never flips a locked decision.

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
  `Voters = Participants = {A,B,C}`, `Byzantine = {C}`, threshold `1/2` strict majority, no
  crashes, no message loss, no byzantine vote equivocation, deadline beyond the tick horizon —
  and differ only in the rule and the honest-refusal toggle:
  - `SettlementRefusalSplit` — current rule, no honest refusal (13.1's witness; must fail).
  - `CorrectedRefusalSplit` — corrected rule, no honest refusal (must pass).
  - `CurrentHonestRefuse` — current rule, honest refusal on (report what trips).
  - `CorrectedHonestRefuse` — corrected rule, honest refusal on (must pass).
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
(resume an interrupted run with `-recover states/<id>`).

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
`Settles(0)` is false, so the lock has no deciding majority behind it. The current rule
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

## Notes for extension

Mechanisms already present but quiescent in the checked config: referee (non-participant)
voters (`Voters \ Participants`, reachable to/from every node), linear routes (`Polylines`,
whose closing link is a payee→payer message path, not a tally), crashed nodes (`Crashed` /
`Crash(n)`), message loss (`AllowLoss` / `Drop`), deadline voids (`Expire` / `DeadlineVote`),
byzantine vote equivocation (`AllowVoteEquiv` / `ByzVoteEquivocate` — with it enabled the same
config still violates Atomicity, via a hybrid witness whose commit majority includes the
equivocator's own `C`; 12.7 M states, 53 s).

Do **not** add TLC symmetry sets over `Participants`: the route ring is ordered and the
byzantine node is distinguished — a symmetry declaration here would be unsound. (Symmetry over
interchangeable referees is a later optimisation.)
