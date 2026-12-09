# Trusted referees: one referee, or two

**Question.** When a lift is decided by one or two third-party referees instead of the participants,
when can the participants end up split (one locks commit, another void), when do they hang pending,
and who is hurt? How does the one-referee case answer the four MyCHIPs single-referee issues?

**Setup.**
- One referee `R`, off the route, sole voter (1 vote settles either side). Corrected rule throughout.
  - Safety: ring `A–B–C` with `B`,`C` double-signing promises, lost messages and a live deadline;
    ring `A–B–C–D` with `B`,`D` double-signing (two honest participants); line `A→B→C` with a
    double-signing payee.
  - Liveness ("always eventually finishes", with fairness for honest parties): ring `A–B`, all honest;
    and ring `A–B` where `B` may never promise (modelled as byzantine, so it is owed no fairness).
  - Delivery: ring `A–B–C`, all honest, `R` may crash. Result travels one way round the ring; `R` is
    fed and read only through its contact point; `R` never pushes.
- Two referees `R1`,`R2`, off the route, ring `A–B–C`. Three rules (commit votes needed, void votes
  needed): (2,2), (2,1), (1,1). Faults: honest deadline/refusal race; one referee silent; one referee
  double-signs its vote.
- Left out: forged signatures (impossible by construction), chip balances, how keys bind to
  identities, retransmit loops, lost messages in the liveness and two-referee runs.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| One honest referee: double-signing participants cannot cause a split; void needs a signed void | holds | bounded + simulation | RefereeTwoByz, RefereeTwoByzN4, LinearReferee |
| …and honest participants really reach commit, and really reach void (so the pass is not empty) | witness found | simulation | RefereeTwoByz, RefereeTwoByzN4, LinearReferee |
| One honest referee, all honest: the lift always finishes (commit) | holds | complete | LiveReferee |
| One participant never promises: the honest one always finishes, to void, on the referee's signed deadline vote | holds | complete | LiveRefereeNoPromise |
| Referee silent before voting: every participant pending forever | holds (and witness found) | complete | RefereeSilent |
| Referee silent after its vote reaches one participant: all settle by relay round the ring | witness found | simulation | RefereeSilent |
| One referee that double-signs its vote splits the participants | fails — expected (cited) | simulation | CorrectedSoleRefereeEquiv (see [voting-rules](voting-rules.md)) |
| Two referees, (2,2), honest refusal race: no split | holds | bounded + simulation | TwoRefUnanimity |
| …a 1–1 referee split leaves everyone pending | witness found | simulation | TwoRefUnanimity |
| Two referees, (1,1), all honest, deadline race: no split | fails — expected | simulation | TwoRefWeakDeadline |
| Two referees, (2,1), one double-signing referee: no split | fails — expected | simulation | TwoRefAsymEquiv |
| The other six two-referee cells (silent or double-signing referee; (2,1) honest race) | argued | argued | — |
| MyCHIPs issues 3–6 under one honest referee (3, 5, 6 ruled out; 4 moved onto the referee) | argued (from the runs above) | argued | — |

**How it fails.**
- `TwoRefWeakDeadline` (1,1), nobody malicious: (1) all promise; `R1` sees every promise and signs
  commit. (2) `R2`'s clock passes the deadline before it has seen every promise; it signs void.
  (3) `C` holds `R1`'s commit and locks commit; `A` holds `R2`'s void and locks void. They share a tally.
- `TwoRefAsymEquiv` (2,1), `R2` double-signs: (1) `R1` signs commit; `R2` signs both commit and void,
  sent as separate messages. (2) `A` receives both commits and only those: 2 commits, locks commit.
  (3) `B` and `C` receive only `R2`'s void: 1 void is enough, they lock void.

**Lift-model statements.**
- C6, C7 — held: one honest referee is safe and live; silent before voting it stalls everyone;
  double-signing it splits the participants. C7's open question is answered for these sizes.
- C8, C5 — held with one honest referee and with (2,2); contradicted by (1,1) and (2,1) as above.
- C9 — held: a locked outcome never flips; void comes from the referee's signed deadline vote.
- C13 — held: stalls appear only where votes cannot reach either need. A double-signer counts for
  neither side only at a node holding both faces; a node holding one face counts it.
- R20, R22, R23 — held: void on a signed refusal or deadline vote; commit on the full promise set.
- R24 — held: two honest referees can disagree; the rule decides whether that splits or stalls.
- R27, R28, R31 — held: a vote held by one participant is relayed round the ring; the referee's
  answer is a second path.
- R5 — held (bounded): the line runs the same protocol.

**Caveats.**
- All hostile-participant safety results are bounded (depth 10–13). An attempt at a complete search
  (no clock, no loss) also stopped short. The complete runs are only the small liveness and delivery
  configs, which have honest or silent participants, not double-signers.
- In `RefereeTwoByz` only `A` is honest, so `Atomicity` cannot fail there at all. The body calls it
  "thin"; it is in fact empty. `RefereeTwoByzN4` carries the real "no split" result.
- In `RefereeTwoByzN4` the two honest participants share no tally, so `EdgeAtomicity` only touches
  edges next to a double-signer. `LinearReferee`'s containment checks cannot fail at this size.
- The never-promising participant is modelled as byzantine. A crashed honest participant would fail
  `Resolves` for a modelling reason (no retransmit), so that case was not run.
- Six of nine two-referee cells, the refusal-race version of the (1,1) split, and all MyCHIPs verdicts
  are argued, not run. The (2,2)-silent and (1,1)-silent cells point to configs of a different shape
  (`LiveBreakSilent`, participant voters; one-referee configs).
- The body says a second referee "buys nothing for safety", but its own table has (2,2) surviving one
  double-signing referee without a split, where one referee alone splits. The two statements disagree.
- tallynet's `settlesUnder` can express only (2,2) of the two-referee rules.
- Probe witnesses come from scratch `.cfg` files that are not in the repo.

## Configurations

  The 13.485 **one-honest-referee safety configs** check the single-trusted-referee arrangement
  (`Voters = {R}`, one honest decider off the route, `CommitNeed = VoidNeed = 1`) with the
  participants hostile — the safety half of the trusted-referees work (see below):
  - `RefereeTwoByz` — ring `A–B–C`, `Byzantine = {B,C}` (two promise-equivocators), message loss
    on, deadline live: `VoidSafety`/`EdgeAtomicity` hold; `Atomicity` is near-vacuous here (one
    honest participant).
  - `RefereeTwoByzN4` — ring `A–B–C–D`, `Byzantine = {B,D}`, **two honest** participants `A,C`:
    the non-vacuous "honest participants never split" result.
  - `LinearReferee` — linear `⟨A,B,C⟩`, `Byzantine = {C}` (payee): the ordinary-payment case, all
    six invariants.

  The 13.485 **two-referee configs** compare three two-voter rules on a ring `A–B–C` with
  `Voters = {R1, R2}` (both off the route), corrected rule, to show which rule lets two referees
  split the participants, which only stall, and who is affected (see below):
  - `TwoRefUnanimity` — `(CommitNeed, VoidNeed) = (2,2)`, both referees honest, `Byzantine = {C}`
    (promise-equivocating participant): no split, a 1–1 referee split **stalls** everyone.
  - `TwoRefWeakDeadline` — `(1,1)`, `Byzantine = {}` (all honest), deadline live: an honest deadline
    race **splits** two honest participants with **no malice** (`Atomicity`/`EdgeAtomicity`).
  - `TwoRefAsymEquiv` — `(2,1)`, `Byzantine = {R2}` (one equivocating referee), `AllowVoteEquiv`:
    the equivocating referee **splits** the participants.

---

*The sections below are the detailed records written with each run.*

## 13.485 trusted referees — one honest referee, safety: NO VIOLATION (bounded)

The safety half of the 13.485 trusted-referees work. A lift whose originator names **one
referee** and adds no other voter reduces to the old MyCHIPs single-referee arrangement: one
trusted third party, off the route, is the sole decider (`docs/lift-model.md` **C6/C7** — "simple
and fast, but a single point of trust"). These runs check that arrangement's **safety** — that no
two honest parties end up disagreeing about whether the lift happened — with the referee **honest**
and the participants hostile, on both a ring and a linear (payment) route, under the corrected
rule, `Voters = {R}`, `CommitNeed = VoidNeed = 1`. (The *byzantine*-referee case is
`CorrectedSoleRefereeEquiv`, 13.41; the silent/stalling failure modes are the sibling ticket
`tallynet-formal-sole-referee-live-delivery`.)

**Headline: a lone honest referee cannot be made to split anyone.** Promise equivocation by two of
three (or two of four) participants, with message loss and a live deadline, produces at most a
**stall** — never a commit/void split — on a ring and on a linear payment route. The structural
reason (the 13.41 quorum-intersection bound at `f = 0` byzantine voters): a split needs *a voter*
to supply opposite votes to two nodes, and the only voter here is honest and signs **one** vote
face. Promise equivocation by any number of *participants* changes which promises arrive and in
what order, but cannot manufacture a vote split (`CommitNeed + VoidNeed − V = 1 > 0 = f`).

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir`. Each committed config is
**bounded BFS + `-simulate`**, exhaustive deferred out-of-band (same shape as every other N≥3
broadcast corrected config in this suite — the 13.1 whole-`held`-snapshot `Push` tripwire puts
them past agent-interactive size; two promise-equivocators only enlarge it). The **exhaustive**
verdict for the one-referee family does *not* live here: it lives on the small directional
carriers of the sibling liveness/delivery ticket (those graphs are tiny — `LinearSilent` is
exhaustive in seconds). An exhaustive-finish *attempt* here — the `RefereeTwoByz` topology with the
clock and loss off (deadline quiescent, `AllowLoss = FALSE`) — also did **not** finish in-run
(bounded through depth 11 into depth 12, 46,862,226 states generated, 11,020,532 distinct, ~3 min,
no violation); non-finish is expected. Rerun it fresh out-of-band:
`java -XX:+UseParallelGC -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock -checkpoint 10 -fpmem 0.5 -metadir /var/tmp/tlc/RTB-exhaust <scratch .cfg = RefereeTwoByz.cfg with TimeLimit = 0, AllowLoss = FALSE> RefereeTwoByz.tla`.

| Config | Route / byzantine | Invariants | Run | Outcome |
|---|---|---|---|---|
| `RefereeTwoByz` | ring `A–B–C`, `Byzantine = {B,C}`, loss on, **deadline live** (`TimeLimit = Expire = 1`) | `TypeInvariant`, `Atomicity`†, `EdgeAtomicity`, `VoidSafety` | BFS complete thru depth 10, into 11 (65.9 M gen, 12.7 M distinct); `-simulate -depth 80` 14.1 M states / 43 k traces (mean len 49) | **no violation** |
| `RefereeTwoByzN4` | ring `A–B–C–D`, `Byzantine = {B,D}`, **two honest** `A,C`, deadline quiescent, no loss | `TypeInvariant`, `Atomicity`, `EdgeAtomicity`, `VoidSafety` | BFS complete thru depth 10, into 11 (32.3 M gen, 7.9 M distinct); `-simulate -depth 80` 7.7 M states / 19 k traces (mean len 50) | **no violation** |
| `LinearReferee` | linear `⟨A,B,C⟩`, `Byzantine = {C}` (payee), deadline beyond horizon, no loss | all six (`…`, `Containment`, `EdgeContainment`) | BFS complete thru depth 13, into 14 (36.5 M gen, 7.9 M distinct); `-simulate -depth 80` 12.3 M states / 89 k traces (mean len 27) | **no violation** |

Reachability witnesses (each a `Probe*` violation from a scratch `.cfg` under `-simulate`, found in
≤ 1 s — so no green verdict is vacuous):

| Config / probe | Witnesses (plain words) |
|---|---|
| `RefereeTwoByz` · `ProbeNoCommit` (35,655 states) | the honest participant `A` really **commits** — R's single `C` vote completes a commit (V=1) |
| `RefereeTwoByz` · `ProbeNoVoid` (7,016 states) | `A` really **voids** — on R's signed `NC` in `A`'s held set (not on silence: `SettlesVoid(0)` is false) |
| `RefereeTwoByzN4` · `ProbeNoBothCommit` (34,854 states) | **both** honest participants commit — trace ends `Finalize(A)→commit`, `Finalize(C)→commit` |
| `RefereeTwoByzN4` · `ProbeNoBothVoid` (5,378 states) | **both** honest participants void — so `Atomicity` genuinely ranges over two settleable honest participants |
| `LinearReferee` · `ProbeNoCommit` (3,994 states) | the honest participants `A,B` **commit** on the linear route |
| `LinearReferee` · `ProbeNoVoid` (2,475 states) | the honest participants `A,B` **void** on the linear route |

† **Atomicity-vacuity caveat for `RefereeTwoByz` — stated, not hidden.** With two of three
participants byzantine, only `A` is an honest participant, so `Atomicity`'s "two honest
participants disagree" clause is **thin** here (it needs two honest participants even to be
falsifiable). What `RefereeTwoByz` substantively carries is (1) `VoidSafety` and `EdgeAtomicity`
hold under *two* promise-equivocators **+ message loss + a live deadline**, and (2) a vote split is
structurally impossible with a lone honest voter. The non-vacuous honest-split result is
**`RefereeTwoByzN4`**: there `Byzantine = {B,D}` leaves **two** honest participants `A` and `C`,
each of which the `ProbeNoBoth*` witnesses show can settle either way, so `Atomicity` genuinely
ranges over two participants that *could* split and still never do. (On the ring `A–B–C–D` the
honest pair is non-adjacent, so they share no single tally edge and `EdgeAtomicity`'s per-edge
clause is still only exercised on byz-adjacent edges; `Atomicity` is the global claim that carries
the result.) A reviewer should confirm `RefereeTwoByzN4` has two honest participants each shown
settleable by the probes — that is what makes its passing `Atomicity` meaningful.

Degenerate counts (as in `CorrectedSoleReferee`): at `V = 1`, `CommitNeed = VoidNeed = 1` is forced,
`SettlesVoid(0)` is **false** (no "majority of zero" void), and an honest referee signs at most one
vote face, so commit and void cannot coexist from it. Loss + live deadline (`RefereeTwoByz`): R's
single vote may drop in flight and R may instead deadline-vote `NC`, but `Finalize` writes from
`"pending"` only, so no dropped-then-redelivered message ever flips a locked decision — the witness
of **C9** (a locked outcome is final). The linear closing link `{C,A}` is **not** a tally
(`TallyEdges = {{A,B},{B,C}}`, `⟨C,A⟩ ∈ MsgEdges`, pinned by startup `ASSUME` — the run is the
confirmation); `LinearReferee`'s `Containment`/`EdgeContainment` are **vacuous-safe** at this size
(`RemoteEdges = {}`, by `ASSUME`) and listed for completeness.

Bearing on `docs/lift-model.md`: **C8/C5** (`Atomicity`/`EdgeAtomicity` — honest parties never
split); **R20/R24 + C9** (`VoidSafety` — a void lock requires a signed `NC`, never silence, and is
final); **C6/C7** (this is the single-well-trusted-referee arrangement — **safe while the referee
is honest**; the silent/equivocating failure modes are `CorrectedSoleRefereeEquiv` and the sibling
ticket); **R5** (a linear lift runs the same protocol as a circular one). `docs/lift-model.md` and
tallynet `design.md` are not edited.

## 13.485 trusted referees — one honest referee, liveness & silence

The liveness + delivery complement of the safety section above, same arrangement (one trusted
third party, off the route, is the sole decider: `Voters = {R}`, `CommitNeed = VoidNeed = 1`,
corrected rule, `AllowLoss = FALSE`). It answers two questions safety does not: does the lift still
**finish** when a *participant* goes quiet (liveness, under `LiveSpec` + `PROPERTY Resolves`,
`Settlement.tla`), and what the parties **learn** when the *referee* — the lone decider — goes
quiet, before vs. after it has decided (delivery, under `DSpec`, `SettlementDelivery.tla`). All
runs TLC 2026-12-07, 4 workers (8 for the one 7-minute run), 5 GB heap, `-fpmem 0.5`, local-disk
`-metadir`.

### Liveness — a single honest referee keeps the lift live even when a participant goes silent

**Headline: the lift never hangs. When every participant promises it commits; when a participant
goes silent it voids — and the void rests on the referee's *signed deadline vote* (C9/R22),
never on the silence itself.** The referee's `NC` is the evidence that lets every honest
participant resolve, so a non-promising or absent participant causes a void, not a stall. Both
halves checked exhaustively under `LiveSpec` (no `CONSTRAINT` — a state constraint is unsound under
a temporal property, 13.46 rule; `-simulate` cannot check liveness, so these are true
model-checking runs). Both carriers were shrunk from the ticket's nominal topologies per the
13.46 shrink-don't-constrain rule (measured, not constrained — see each module header).

| Config | Topology / faults | `Resolves` | Run (complete, exhaustive) |
|---|---|---|---|
| `LiveReferee` | ring `A–B` + off-route referee `R`, **all participants honest**, deadline quiescent (`TimeLimit = 0 < Expire = 1`) | **HOLDS** (to commit) | 2,046 generated / 508 distinct, depth 15, 0 on queue, 1 s |
| `LiveRefereeNoPromise` | ring `A–B` + `R`, `Byzantine = {B}` (the **non-promiser**, so `HonestParticipants = {A}`), deadline **live** (`TimeLimit = Expire = 1`) | **HOLDS** (to void) | 20,627,129 generated / **2,040,764 distinct**, depth 27, 0 on queue, **7 min 02 s** |

- **`LiveReferee` — the positive half.** All honest: fairness drives `Promise(A)`, `Promise(B)` →
  propagation → `R` sees the complete promise set `{P_A, P_B}` → `Vote(R)` (a single `C_R`, which
  settles commit at `V = 1`) → fair delivery + `Finalize` carry `C_R` to both participants. Commit
  is the only reachable outcome (no byzantine node, no refusal, deadline quiescent, so no `NP` or
  `NC` face ever exists). `ProbeNoAllCommit` violated in a scratch `Spec` run (508 distinct) —
  trace ends `decision = (A ↦ commit, B ↦ commit)` — witnesses all-commit really reached, so the
  verdict is not vacuous. This is the liveness complement of the safety configs (`RefereeTwoByz` /
  `LinearReferee`): the C6/C7 single-well-trusted-referee arrangement is not merely safe but
  **live** when the referee is honest and everyone promises (R23/R27/R28).
- **`LiveRefereeNoPromise` — the substantive new fact (never promises → void, not hang).** `A`
  promises; `B` is byzantine, gets **no fairness** (`Settlement.Fairness`), and is free to never
  promise, so the promise set `{P_A, P_B}` need never complete and `R` can never `Vote` commit.
  But `R` is honest and fair: past `Expire`, `DeadlineVote(R)` is enabled and stays enabled (`R` is
  the only voter, so `Classify(held[R])` stays pending until `R` itself votes), so weak fairness
  forces `R` to sign a deadline `NC_R` — **a signed vote, not mere silence (C9)**. `SettlesVoid(1)`
  holds at `V = 1`, so void settles; fair delivery + `Finalize(A)` carry `NC_R` to `A` and `A`
  finalises void. (If `B` instead *equivocates* its promise, `R` may complete the set and commit,
  or `RefuseVote` on the `NP` and void — every branch still ends with `R` casting exactly one vote
  face that reaches `A`, so `A` resolves in all fair behaviours; this is why the exhaustive graph
  is ~2 M states rather than tiny.) `ProbeNoDeadlineVoid` violated in a scratch `Spec` run (743
  distinct) — reachable state with `NC_R ∈ held[R]`, no `NP` held by `R`, `R` never saw `B`'s
  promise, `now ≥ Expire`, `decision[A] = void` — witnesses that the resolution really runs through
  the referee's **deadline** vote with the non-promiser absent, not vacuously.
- **Why the non-promiser must be byzantine, not a crashed honest node** (a reviewer check): `Resolves`
  ranges over `HonestParticipants = Participants \ Byzantine`. A byzantine `B` is *outside* that
  set, so `Resolves` does not demand `B` resolve (here it demands only `A` finish) — and a
  byzantine node gets no fairness, so it is free to stay silent. A *crashed honest* participant
  would instead leave its **own** `decision` pending forever (no retransmit is modelled, and
  `Finalize` needs `n ∉ down`), failing `Resolves` for a modelling reason, not a protocol one. So
  "the silent participant" is modelled as byzantine; the `ASSUME HonestParticipants = {A}` in the
  module pins this, and TLC evaluates it at startup (a false `ASSUME` aborts the run).

**On the 7-minute run (honest flag).** `LiveRefereeNoPromise` is a genuine exhaustive liveness
verification (0 states left on queue, complete state graph depth 27) but **not** a tiny one:
byzantine promise-equivocation broadcast + a live deadline is exactly the "3-node config with a
live vote race" 13.46 measured at 10⁷–10⁸, and even on the 2-participant carrier it is ~2 M
distinct states over ~7 min. It is agent-runnable **only because its output was streamed** (no
idle-timeout) and it finishes under 10 min; a reviewer re-running it should expect ~7 min and
budget ≥ 5 GB heap. Had it exceeded the window it would have had to move out-of-band — it did not.

### Delivery — what the parties learn when the sole referee goes silent

`RefereeSilent` (`DSpec`): ring `A–B–C`, `Voters = {R}` the sole voter, `Crashed = {R}` (the
referee may go silent at any point), `Byzantine = {}`, deadline quiescent (so the only vote is the
referee's commit — the focus is delivery). `ResultEdges` orients the result flow **around the
participant ring** `A→B→C→A` (R27 self-interest), `R ∈ ContactPoints` with `AllowPull = TRUE` (the
standard bare-referee-needs-a-contact-point handling — under `DSpec` a referee has no inbound
channel otherwise, so this is how `R` is fed promises and serves while up), and `DPushTargets(R) =
{}` is pinned by `ASSUME` so `R` never pushes — its single vote escapes only via a participant's
`Pull` while `R` is up, after which the R27 relay carries it. **No split is possible** (one honest
voter signs at most one vote face), so `Atomicity`/`EdgeAtomicity`/`VoidSafety` cannot fail; they
are checked so the delivery run meets the full safety set. A fifth invariant `StallPermanent`
(`(R ∈ down ∧ ~HoldsOutcome(R)) ⇒ ∀p ∈ Participants : ~HoldsOutcome(p)`) is checked alongside them,
machine-confirming that the silent-before-vote stall below is **terminal**, not merely reachable.
**Result: no violation, exhaustive** —
5,515,228 generated / **797,004 distinct**, complete state graph depth 32, 0 on queue, 24 s (the
directional model with a sole voter stays small even on a triangle).

The two silence **timings** are reachability witnesses (`Probe*` violations from scratch `.cfg`s
under `-simulate -depth 100`, each found in well under a second — so the green verdict is not
vacuous):

| Timing | Probe (witness) | Who stays pending | Can a holder pass it on? |
|---|---|---|---|
| Silent **before** voting | `ProbeAllPendingNoVote` violated (62 states): `A` promises, `R` crashes with `held[R] = {}` (`~HoldsOutcome(R)`), every participant pending with no deciding block | **everyone** | n/a — no vote ever existed to pass on |
| Silent **after** voting, partial delivery | `ProbeRelayReachesAll` violated (6,589 states): `R` casts `C_R`, it reaches one participant, `R` crashes (`down = {R}`), and every participant settles — final state `decision = (A ↦ commit, B ↦ commit, C ↦ commit)` with `R` down | **no one** | **yes** — by the R27 self-interest relay around the ring, with no further help from `R` |

- **Silent before voting strands everyone — the C6/C7 single-point-of-trust stall.** With `R` the
  only voter, the deadline quiescent (no `DeadlineVote`) and `Byzantine = {}` (no equivocation), if
  `R` never signs a vote face then no `C_R` or `NC_R` ever exists, so no participant can ever
  assemble a deciding block — `~HoldsOutcome` everywhere, permanently (this permanence is now
  machine-checked by the `StallPermanent` invariant above, not just argued in prose). The lone
  referee takes no value (C6) but holds everyone's credit pending. This is the one-referee **break
  mode C13 names**, witnessed: the silent deciding voter.
- **Silent after voting strands no one — a holder relays it.** Once `R`'s single vote reaches one
  party on the self-interest circuit, that party's R27 `DPush` carries it one step at a time all
  the way around, and every participant settles **with no referee availability at all**. Soundness
  that the post-crash spread is the R27 relay (not more pulls): with `R ∈ down`, `Pull` from `R` is
  disabled (`Pull`'s `a ∉ down` guard, and `R` is the only answerer in `Referees ∪ ContactPoints`),
  so nothing new can be obtained by pull once `R` is silent; and since `R` itself cannot `DPush`
  (`DPushTargets(R) = {}`), the vote must first have escaped `R` via a `Pull` while `R` was up — so
  the trace is pull-then-relay, and every participant that had not pulled before the crash obtained
  the vote by the relay. **The referee's R28 obligation to answer is a second path, but unnecessary
  once one party holds the vote.**
- **Soundness of the `~HoldsOutcome` discriminator** (same argument as `DeliverSilentNoHelp`'s
  `RemoteStranded` / `LinearSilent`'s `PayerStranded`): messages carry whole `held` snapshots and
  `Byzantine = {}`, so with `R` down and never having voted, nothing it ever sent can contain a
  deciding block — which is what makes the silent-before-vote stall total rather than a race that a
  late message could rescue. This is exactly what `StallPermanent` discharges on the exhaustive
  `DSpec` graph.

**Headline: the referee silent *before* voting stalls everyone (the C6/C7 single-point-of-trust
stall); silent *after* voting strands no one, because any participant holding the vote relays it
around the self-interest circuit (R27), with the referee's R28 obligation as a backup path.**

Bearing on `docs/lift-model.md`: **C6/C7** (single point of trust, and the stall it causes before
deciding — witnessed); **C9** (void only on evidence — the referee's signed deadline `NC`, never
silence); **C13** (the one-referee break mode is exactly the silent deciding voter, witnessed as
the all-pending stall); **R23/R22** (an honest voter votes commit on the complete promise set /
void at expiration — the two liveness halves); **R24** (no single voter decides *unless it is the
only voter* — here it is, so `V = 1` is legitimate); **R27/R28/R31** (result propagation: the R27
self-interest relay carries the vote around the ring, the R28 referee answer is the backup, and
R31's silent-member question is answered for the referee as member). `docs/lift-model.md` and
tallynet `design.md` are not edited.

## 13.485 trusted referees — two referees: the rule binding them decides who they can split

The two-referee case of the trusted-referees work. Two trusted third parties, **both off the
route** (pure *referees* — they vote but hold no credit in the lift), decide a lift on a ring of
three participants `A–B–C`, under the corrected rule. The question is which of three two-voter rules
— the pair `(CommitNeed, VoidNeed)` = **(2,2)** unanimity, **(2,1)** asymmetric, **(1,1)**
sub-majority — lets the two referees **split** the participants (two honest participants end up
locking opposite outcomes, so one thinks the lift happened and the other thinks it did not), which
only **stall** them (every participant hangs pending forever), and who is affected, across three
fault scenarios: both referees honest but split by the refusal/deadline race, one referee silent,
one referee equivocating (signing both `C` and `NC`). `CommitNeed`/`VoidNeed` are the two absolute
vote counts a side needs to settle (commit / void); `N = |Voters| = 2`; `f` is the number of
equivocating voters.

**The arithmetic is the 13.41 sweep at N = 2 — this section instantiates and confirms it, it does
not re-derive it.** The three closed-form bounds (§ Findings → *13.41 voting-rules sweep*) give the
whole answer for `N = 2`; the TLC runs below confirm the three headline cells (the honest-race cell
of each rule) and the remaining six cells are cited from the bounds with a one-line argument each
(the 13.41 pattern — an enumerated set of runs, not a config per cell).

| Rule `(CommitNeed, VoidNeed)` · sum · exclusive? | both honest, **refusal/deadline race** | **one silent** referee | **one equivocating** referee (`f = 1`) |
|---|---|---|---|
| **(2,2)** unanimity · 4 · yes (bound 1: 4 > 2) | **no split, STALLS** (a 1-commit/1-void referee split reaches neither need of 2); who: **everyone** pending. `TwoRefUnanimity` — bounded BFS + `-simulate`, **confirmed** | **no split, STALLS**; who: **everyone**. A silent voter sits in every quorum at N = 2 unanimity (one live vote ≤ 1 < 2 on both sides). Closed-form; the `LiveBreakSilent` shape | **no split**, commit or stall. Bound 2 tolerates `f = 1`, but this is a **pure stall**: void needs 2 clean `NC` and only the equivocator supplies `NC` (≤ 1), so void can never settle — commit settles or the lift hangs. Closed-form |
| **(2,1)** asymmetric · 3 · yes (bound 1: 3 > 2) | **no split**, decides **void** (one `NC` meets `VoidNeed = 1`; one `C` never meets `CommitNeed = 2`); no stall. Closed-form | **no split**, decides **void or stalls**: the silent voter blocks commit (needs both), the live one voids on one `NC` or, if it votes `C`, hangs. Closed-form | **SPLIT**. `TwoRefAsymEquiv` — `-simulate`, `Atomicity` + `EdgeAtomicity` VIOLATED, **confirmed**. Bound 2: `2+1−2−1 = 0` tolerates `f = 0`, splits at `f = 1` |
| **(1,1)** sub-majority · 2 · **no** (bound 1: 2 **not** > 2) | **SPLIT**, on an **honest deadline race alone — no malice**. `TwoRefWeakDeadline` — `-simulate`, `Atomicity` + `EdgeAtomicity` VIOLATED, **confirmed**. The refusal-race variant gives the same 1 `C`/1 `NC` split (argued below) | **no split, decides** (no stall): the live referee's single vote meets the need of 1, the silent one is irrelevant — effectively a one-referee lift. Closed-form; cross-ref the one-honest-referee configs `LiveReferee` / `RefereeTwoByz` | **SPLIT** (splits already with honest votes; equivocation only makes it easier). Cite `CorrectedSoleRefereeEquiv` (N = 1) + `TwoRefWeakDeadline` |

**Headline.** *Two trusted referees are only as safe as the rule binding them.* Unanimity **(2,2)**
never splits but can **hang on an honest 1–1 race**; the asymmetric **(2,1)** decides cleanly when
both referees are honest but **splits under one equivocating referee**; the sub-majority **(1,1)**
**splits on an honest deadline race alone, with no malice at all**. A participant choosing who to
trust as referees is also choosing the rule that binds them — and a rule weaker than unanimity can
turn two honest-but-racing referees, or one dishonest one, into a split.

**`settlesUnder` expresses only (2,2).** tallynet's configurable voting rule
(`settlesUnder`, `packages/tallynet/src/discovery/types.ts`) imposes a strict-majority floor, which
over two voters forces `CommitNeed = VoidNeed = 2` — so **only the (2,2) unanimity row is
expressible through tallynet as built**. The (2,1) asymmetric row and the (1,1) sub-majority row are
well-defined in the model but **outside tallynet's current configurable space** (asymmetric and
sub-majority rules both need the model's floor-free counts even to state — the existing 13.41
`settlesUnder` finding, not re-derived here). Whether to widen `settlesUnder` to asymmetric /
sub-majority rules is **not decided here** — it is a developer decision scoped by the
`tallynet-formal-findings-to-code` follow-up ticket; this section records it as a finding only.

All runs TLC 2026.12.03, 2026-12-07, 4 workers, `-fpmem 0.5`, local-disk `-metadir`.

### TwoRefUnanimity — (2,2), both honest referees, refusal race: NO VIOLATION (bounded) + 1–1 stall reachable

Config: ring `A–B–C`, `Voters = {R1, R2}` (both referees, off the route), `Byzantine = {C}` (the
participant `C` equivocates its promise — `P`/`NP` as separate messages — to create the refusal
race), `CommitNeed = VoidNeed = 2`, `AllowVoteEquiv = FALSE`, deadline quiescent
(`TimeLimit = 0 < Expire = 1`), no loss. `.cfg` checks all four invariants. This is
`CorrectedMixedVoters` (the 13.22 V = 2 stall) with **both** voters moved off the route.

Result: **no violation.** Bounded BFS cleared depth 11 and into depth 12 — 37.3 M states generated,
8.37 M distinct, no violation (stopped by the agent time cap; an exhaustive finish is deferred
out-of-band exactly as for every other N ≥ 3 corrected config — the 13.1 whole-`held`-snapshot
`Push` tripwire puts it past agent-interactive size). A `-simulate -depth 60` random-trace pass ran
90 s clean (0 violations). This is bound 1 holding: `2 + 2 = 4 > N = 2`, so no single view and no two
views hold opposite majorities — a 1-commit/1-void referee split reaches neither need of 2 and the
lift stays pending (a **stall**, who: everyone).

Reachability witnesses (each a `Probe*` violation from a scratch `.cfg` under `-simulate`, ≤ 1 s — so
the green verdict is not vacuous):

- `ProbeNoCommit` violated (33,667 states) → **commit reachable** (both referees see the complete
  promise set and vote `C`; `CommitCount = 2`).
- `ProbeNoVoid` violated (5,315 states) → **void reachable** (both referees `RefuseVote` `NC` on
  `C`'s `NP` before the complete set; `VoidCount = 2`).
- `ProbeNoMixedVotes` violated (5,569 states) → **the 1–1 stall reachable**: a node holds `R1`'s `NC`
  **and** `R2`'s `C`, every tally edge pending, no decision locked — `CommitCount = 1 < 2` and
  `VoidCount = 1 < 2`, the lift hangs. With two honest voters each signing at most one vote face, a
  node holding both a `C` and an `NC` is exactly the split-but-undecided state.

### TwoRefWeakDeadline — (1,1), all honest, honest deadline race: Atomicity VIOLATED (no malice)

Config: ring `A–B–C`, **all participants and both referees honest** (`Byzantine = {}`),
`Voters = {R1, R2}` (off the route), `CommitNeed = VoidNeed = 1`, deadline **live**
(`TimeLimit = Expire = 1`), `AllowVoteEquiv = FALSE`, no loss. `.cfg` checks all four invariants.
This is the N = 2 analogue of `CorrectedSubMajority` (bound 1 failing, `1 + 1 = 2 = N`, **not**
`> N`) — but with **no byzantine node at all**.

Result (`-simulate -depth 80`): **`Atomicity` violated** in ~1 s (101,090 states, trace length
mean 48). The trace is the honest deadline race: `R1` sees the complete promise set and `Vote`s `C`;
`R2`, its own view still short of the complete set past the deadline (`now ≥ Expire`),
`DeadlineVote`s `NC` (R22's expired path). With `CommitNeed = 1` the participant holding `R1`'s `C`
locks **commit**; with `VoidNeed = 1` the participant holding `R2`'s `NC` locks **void** — the
witnessed final state is `decision[A] = void`, `decision[C] = commit` (two honest participants
disagree). `EdgeAtomicity` fails in the same split (confirmed separately, violated in 13,467 states):
the honest tally edge the two locking participants share is settled one way while an endpoint locks
the other. **No malice, no byzantine node, no message loss — an honest clock-skew race splits a
sub-majority rule.**

The **refusal-race variant** gives the identical 1 `C`/1 `NC` honest split through a different
mechanism: `Byzantine = {C}` (a promise-equivocating participant), deadline quiescent, one referee
`RefuseVote`s `NC` (it holds `C`'s `NP` and has not yet seen the complete promise set — R20) while
the other `Vote`s `C`. One `-simulate` config is committed (the deadline race); the refusal race is
argued — both need only a 1-commit/1-void referee split, which a non-exclusive rule turns into a
lock split.

Reachability witnesses: `ProbeNoCommit` violated (93,089 states) → commit reachable;
`ProbeNoVoid` violated (324 states) → void reachable. Both locks reachable, so the `Atomicity`
violation is a real split, not a one-sided artefact.

### TwoRefAsymEquiv — (2,1), one equivocating referee: Atomicity VIOLATED

Config: ring `A–B–C`, **all three participants honest**, `Voters = {R1, R2}` (off the route),
`Byzantine = {R2}` (the equivocating referee), `AllowVoteEquiv = TRUE` (`f = 1`), `CommitNeed = 2`,
`VoidNeed = 1`, deadline quiescent (`TimeLimit = 0 < Expire = 1`), no loss. `.cfg` checks all four
invariants. Participants honest means `Atomicity` is **non-vacuous** — two honest participants
genuinely can (and here do) lock opposite outcomes.

Result (`-simulate -depth 60`): **`Atomicity` violated** in ~1 s (32,181 states, trace length
mean 45). `R1` votes `C`; `R2` equivocates (signs both `C` and `NC`, injected as separate messages).
The node holding `C_R1` **and** `C_R2` (but **not** `NC_R2`) reaches `CommitCount = 2` and locks
**commit** — `R2` counts toward commit at that node because the node holds only its `C` face, so the
per-node `Equiv` set is empty; the node holding only `NC_R2` reaches `VoidCount = 1` and locks
**void**. Witnessed final state: `decision[A] = commit`, `decision[B] = decision[C] = void` — the
honest participants split. `EdgeAtomicity` fails on the honest edges `A` shares (confirmed
separately, violated in 92,955 states). This matches bound 2: `2 + 1 − 2 − 1 = 0`, tolerance
`f = 0`, splits at `f = 1`. **Contrast the (2,2) unanimity cell, which does *not* split under one
equivocating voter** (bound 2 tolerates `f = 1` there — the pure-stall tolerance above): asymmetric
(2,1) is exclusive while honest but gives away all equivocation tolerance.

Reachability witnesses: `ProbeNoCommit` violated (19,877 states) → commit reachable;
`ProbeNoVoid` violated (379 states) → void reachable. Both locks reachable.

### The six cells cited from the bounds (one-line arguments)

The honest-race cell of each rule is confirmed by a run above; the other six follow from the three
bounds and the per-node equivocation accounting (`Equiv(H)` is computed per node — an equivocating
referee's `C` counts at a node that does **not** also hold its `NC`):

- **(2,2), one silent → STALL, everyone.** The silent referee sits in every deciding quorum at N = 2
  unanimity (any quorum of 2 over 2 voters needs both); the one live vote leaves both sides at
  ≤ 1 < 2, forever. The `LiveBreakSilent` shape (N = 2 unanimity, one voter silent).
- **(2,2), one equivocating → NO split (pure stall).** Bound 2 tolerates `f = 1`, so no split. But
  void needs 2 clean `NC` and only the equivocator ever supplies `NC` (≤ 1 clean), so void can never
  settle; commit may settle (honest `C` + the equivocator's `C` at a node holding only its `C`) or
  the lift stalls. Safety without progress — the N = 2 footnote from the 13.41 table.
- **(2,1), both honest, race → decides VOID, no split, no stall.** One `NC` meets `VoidNeed = 1`; one
  `C` never meets `CommitNeed = 2`. The race can only produce void or (both voting `C`, needing both)
  commit — never opposite locks.
- **(2,1), one silent → decides VOID or stalls.** The silent referee blocks commit (`CommitNeed = 2`
  needs both); the live referee voids on one `NC` (`VoidNeed = 1`) or, if it votes `C`, the lift
  stalls (`CommitCount = 1 < 2`, `VoidCount = 0`).
- **(1,1), one silent → decides, no split.** The live referee alone meets either need of 1; the
  silent one is irrelevant. Effectively a one-referee lift — cross-ref the one-honest-referee
  configs (`LiveReferee` liveness, `RefereeTwoByz` safety).
- **(1,1), one equivocating → SPLIT.** It already splits with honest votes alone (the honest race,
  `TwoRefWeakDeadline`); an equivocating referee only makes a 1 `C`/1 `NC` split easier. Cite
  `CorrectedSoleRefereeEquiv` (the N = 1 single equivocating referee) and `TwoRefWeakDeadline`.

### Notes on the mechanics (for a reviewer)

- **Per-node equivocation accounting is what makes `TwoRefAsymEquiv` split.** The split needs `R2`'s
  two faces to reach **different** nodes as separate messages: the commit-locking node holds only
  `C_R2`, the void-locking node only `NC_R2`, so `R2` counts toward one side at each. A single node
  holding both faces would move `R2` into `Equiv` and count it in **neither** — removing the
  equivocator from both tallies. The witnessed trace shows the two faces at different nodes.
- **The (2,2) "f = 1 tolerance" is a pure stall, not progress.** Bound 2 says (2,2) tolerates one
  equivocator without a *split*, but with one of two voters equivocating only one honest voter
  remains, which can never reach a need of 2 — the lift stalls. A clean illustration that "no split"
  (safety, `Atomicity`) and "makes progress" (liveness, `Resolves`) are different guarantees — the
  N = 2 footnote of the 13.41 table, here across the whole two-referee comparison.
- **A silent referee is just a voter that never votes** — no new action: `Vote`/`DeadlineVote`/
  `RefuseVote` for that voter simply never fires (reachable in any config), so the silent-referee
  cells are witnessed by the same `Probe*` discipline (and by the existing `LiveBreakSilent` /
  one-honest-referee configs) rather than a separate module.
- **Deadline race ≡ refusal race** for producing the 1 `C`/1 `NC` honest split: the deadline race
  needs the clock live (`TimeLimit = Expire = 1`) and no byzantine node; the refusal race needs a
  byzantine participant's promise equivocation and can be deadline-quiescent. One is run per split
  rule; the other is argued.
- **`Atomicity` is non-vacuous in the split configs.** `TwoRefWeakDeadline` (all honest) and
  `TwoRefAsymEquiv` (participants honest, only a referee byzantine) both keep `A`, `B`, `C` honest,
  so two honest participants genuinely can lock opposite outcomes — the split findings are real, not
  thin.

Bearing on `docs/lift-model.md`: **R24** (two honest voters may disagree; deciding-majority rules;
this is R24's two-referee answer — asymmetric and small-voter-set rules, and the honest stalemate);
**C6/C7** (the referee set is the trust the participants accept — a prudent participant refuses a
rule that lets an untrusted or racing referee split or stall them); **C8/C5**
(`Atomicity`/`EdgeAtomicity` — the splits); **C13** (the honest deadline-race stalemate at (2,2), and
the equivocation break at (2,1)/(1,1)). `docs/lift-model.md` and tallynet `design.md` are not edited.

## 13.485 trusted referees — summary & MyCHIPs

The synthesis of the three 13.485 sibling sections above (one honest referee — safety; one honest
referee — liveness & silence; two referees). It assembles the single summary table across **one
referee** and **two referees** × **referee honest / silent / equivocating**, then reads the old
MyCHIPs single-referee analysis against it. **No new runs** — every cell cites a config recorded
above (marked **exhaustive** | **bounded** | **simulate**) or a **closed-form** argument from the
13.41 quorum-intersection bounds. Terms: a **split** = two honest participants lock opposite
outcomes (one believes the lift happened, the other that it did not — a C8/C5 safety break); a
**stall** = participants hang pending forever (a liveness break, C13); the **rule** is the voter pair
`(CommitNeed, VoidNeed)` — how many distinct commit / void votes settle each side — over `N = |Voters|`.

### The summary table

Each cell: **can it split**, **can it stall**, **who is affected**, and the backing run or argument.

| Voters | Rule | Referee **honest** | Referee **silent** | Referee **equivocating** |
|---|---|---|---|---|
| **one referee** | (1,1) | **no split, no stall — resolves**: commit when every participant promises (`LiveReferee`, exhaustive), void when a participant stays quiet — on the referee's *signed deadline `NC`*, not on silence (`LiveRefereeNoPromise`, exhaustive); safety confirmed with hostile participants (`RefereeTwoByz`/`RefereeTwoByzN4`/`LinearReferee`, bounded). Affects: **none** | **no split**; **stalls everyone** if silent *before* voting (no vote face ever exists → no deciding block anywhere — the C6/C7 single-point-of-trust stall, `StallPermanent`), strands **no one** if silent *after* voting (one holder relays the vote around the self-interest ring, R27). `RefereeSilent`, exhaustive + simulate probes. Affects: **everyone / none** | **SPLIT** — the lone byzantine voter signs both `C` and `NC`, each reaching a different honest participant. `CorrectedSoleRefereeEquiv`, simulate (13.41). Affects: **honest participants** |
| **two referees** | (2,2) unanimity · sum 4 · exclusive | **no split**; **can STALL** on a 1-commit/1-void referee race (neither side reaches need 2). `TwoRefUnanimity`, bounded + simulate. Affects: **everyone** | **no split**; **STALLS** — the silent voter sits in every quorum of 2, one live vote ≤ 1 < 2. Closed-form (the `LiveBreakSilent` shape). Affects: **everyone** | **no split** (bound 2 tolerates `f = 1`) but a **pure stall** — void needs 2 clean `NC`, only the equivocator supplies `NC` (≤ 1), so void never settles; commit settles or hangs. Closed-form. Affects: **everyone** (when it stalls) |
| **two referees** | (2,1) asymmetric · sum 3 · exclusive | **no split**, decides **void** (one `NC` meets `VoidNeed = 1`; one `C` never meets `CommitNeed = 2`); no stall. Closed-form. Affects: **none** | **no split**, decides **void or stalls** (silent voter blocks commit — needs both; live one voids on one `NC`, or hangs if it votes `C`). Closed-form. Affects: **none / everyone** | **SPLIT** — one equivocating referee completes commit at one node and void at another. `TwoRefAsymEquiv`, simulate. Bound 2: `2+1−2−1 = 0`, tolerates `f = 0`, splits at `f = 1`. Affects: **honest participants** |
| **two referees** | (1,1) sub-majority · sum 2 · **not** exclusive | **SPLIT** on an **honest deadline (or refusal) race alone — no malice**. `TwoRefWeakDeadline`, simulate. Affects: **honest participants** | **no split, decides** (no stall) — the live referee's single vote meets either need of 1; the silent one is irrelevant (effectively a one-referee lift). Closed-form; cross-ref `LiveReferee` / `RefereeTwoByz`. Affects: **none** | **SPLIT** — splits already on honest votes (left cell); equivocation only makes a 1 `C`/1 `NC` split easier. Cite `CorrectedSoleRefereeEquiv` (N=1) + `TwoRefWeakDeadline`. Affects: **honest participants** |

Every cell above agrees with the sibling section that produced it (no verdict is asserted that a run
or bound does not back). **`settlesUnder` reach:** tallynet's configurable rule
(`packages/tallynet/src/discovery/types.ts`) imposes a strict-majority floor, so of the two-referee
rules it can express **only (2,2)** — the (2,1) asymmetric and (1,1) sub-majority rows are
well-defined in the model but outside tallynet's current configurable space (the existing 13.41
`settlesUnder` finding). The one-referee (1,1) is the forced sole-voter rule and *is* expressible.

**Reading the table.** A single **honest** referee is the safe-and-live corner: it never splits
anyone, never stalls while it is up and voting, and resolves to commit (everyone promised) or void
(the referee's signed deadline `NC`). Its only failure modes are *its own*: silent before voting it
stalls everyone (C6/C7), byzantine it splits everyone (`CorrectedSoleRefereeEquiv`). Adding a second
referee buys nothing for safety and can *cost* it: **two referees are only as safe as the rule
binding them** — unanimity (2,2) never splits but can hang on an honest 1–1 race; asymmetric (2,1)
decides cleanly while both are honest but splits under one equivocating referee; sub-majority (1,1)
splits on an honest deadline race with no malice at all. This closes **C7**'s open question (*"a
single well-trusted referee is simple and fast, but is a single point of trust — which voter sets
are safe, and for whom, is a question for the formal model"*): honest ⇒ safe **and** live;
silent-before-vote ⇒ stalls everyone; byzantine ⇒ splits everyone — and **R24**'s two-referee
question with the rule comparison above.

### The four MyCHIPs issues under one honest referee

The TLA+ analysis at `~/share/devel/mc/mychips/test/analysis/dsr/phase-1/results.md` lists four
issues that arise when its stated assumptions are violated (its numbering 3–6, kept). For each, the
verdict is whether the one-honest-referee lift **rules it out**, **still allows it**, or is **outside
what this model checks**.

- **Issue 3 — overlift when a non-originator node cancels a timed-out lift on its own, then obeys a
  belated commit. Ruled out** (for the decision inconsistency that causes it). In this model there is
  *no participant-cancel action*: only a **voter** settles, and the lone voter is the referee. A
  participant never unilaterally voids a timed-out lift — it waits for the referee's vote (or the
  referee's own deadline `NC`), and `Finalize` writes a decision **once, from `"pending"` only** (the
  `releaseOnce` lock, participant.ts :884-905), so a locked void can never be flipped to commit by a
  belated message. This is exactly MyCHIPs *Option 1* (one authority cancels; everyone else waits)
  with the referee as that authority — the C9 "a locked outcome is final" witness runs through the
  safety configs (`RefereeTwoByz`'s loss + live deadline keeps a dropped-then-redelivered message
  from flipping a lock). **Outside this model:** the balance/overlift *arithmetic* itself — the model
  checks decision consistency, not chip balances; the overlift is the follow-on consequence of the
  flip the model shows cannot happen.

- **Issue 4 — liveness: a crashed node hangs the lift. Ruled out for crashed participants, relocated
  to the referee.** A participant that crashes or never promises does not hang the lift: the honest
  referee deadline-votes `NC`, void settles, and every honest participant resolves
  (`LiveRefereeNoPromise`, exhaustive — the non-promiser is byzantine, gets no fairness, stays silent;
  `A` still finishes to void on the referee's signed `NC`). A participant stranded from the *result*
  obtains it by the R27 relay or an R28 pull (`RefereeSilent`, silent-after-voting timing). **But if
  the referee itself goes silent *before* voting, every participant stalls** (`RefereeSilent`,
  `ProbeAllPendingNoVote` + `StallPermanent`) — the single-point-of-trust stall C6/C7 name. So the
  one-referee lift removes the crashed-*participant* liveness failure (the referee is the
  always-available authority — MyCHIPs Option 1's "ask the originator" becomes "ask the referee") but
  concentrates the remaining liveness risk in the one referee.

- **Issue 5 — liveness: a malicious originator never commits or times out. Ruled out.** Settlement
  authority is the referee, not the originator. A malicious or silent originator is just a
  participant: it can refuse to promise or go quiet, but cannot block settlement — the referee
  deadline-votes and void settles (`LiveRefereeNoPromise`). The worst a malicious originator achieves
  is a **void** (denying its own service), never a hang or a split. This realises MyCHIPs *Option 2*'s
  benefit (removing the originator-trust assumption) via the referee rather than via messaging only toward the
  payee.

- **Issue 6 — safety: two colluding nodes split a remote victim. Ruled out under one honest referee;
  reintroduced only if the trusted party is byzantine.** MyCHIPs issue 6 relies on key substitution
  (forgery) and on each node being its own settlement authority. This model forbids forgery
  *structurally* — no action creates a face bearing another node's signer id (the "unforgeable is
  structural" assumption, README top) — and makes the lone honest referee the only settler: promise
  equivocation and collusion by two (or more) byzantine *participants* cannot manufacture a vote split
  (`RefereeTwoByz`, two promise-equivocators + loss + live deadline; `RefereeTwoByzN4`, the
  non-vacuous two-honest-participants result — both no split). The split re-appears *exactly* when the
  **trusted party** is the attacker — a byzantine referee (`CorrectedSoleRefereeEquiv`) or, with two
  referees, a rule weaker than the trust warrants (`TwoRefAsymEquiv`, `TwoRefWeakDeadline`). So the
  one-referee lift converts MyCHIPs' "colluding participants" safety risk into the explicit, accepted
  "trust the referee" assumption (C6/C7). **Partly outside this model:** the specific key-substitution
  mechanism (cryptographic identity binding) is abstracted away — the model assumes unforgeable
  signatures and reasons about *who can settle*, not about how keys are bound to identities.

**Framing.** Taken together, the four answers make MyCHIPs' own recommended **Arbiter** direction
precise (`results.md` → *Ideas for further research*, Option A: "arbiter nodes establishing trust for
the lift … we have to assume that Arbiter is never malicious and 24/7 available"). The
one-honest-referee arrangement removes the crashed-node liveness failure (issue 4, for participants),
the malicious-originator liveness failure (issue 5), and the colluding-participant safety failure
(issue 6) — at the single stated cost MyCHIPs names for an arbiter: trusting one party that is honest
and available (C6/C7). The formal findings now **bound that cost precisely**: honest ⇒ safe and live;
silent before voting ⇒ stalls everyone; byzantine ⇒ splits everyone. The model tests and reports;
the MyCHIPs repo is read-only and unchanged, and `docs/lift-model.md` / tallynet `design.md` are not
edited. Bears on **C6**, **C7**, **C9**, **C13**, **R24**, **R28** (and R22/R27/R31 via the sibling
sections).
