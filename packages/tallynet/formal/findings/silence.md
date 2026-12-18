# Silence: timing out a stuck lift, and what it costs

**Question.** When a mid-route party goes quiet, can the parties on its payer side free their stuck credit alone (a timeout
chit) and still agree on every tally if the commit turns up later? Who ends short, and how can it be abused?
Does a referee's receipt+expired double-sign let honest parties finish a frozen unwind?

**Setup.**
- The rule under test: past its own deadline, the giver on a not-yet-ratified tally may attach a reversing
  chit (a timeout), in payer-to-silence order. No referee needed. If a valid commit set arrives later, a
  re-asserting chit is added and value moves after all: commit outranks timeout. Chits are append-only.
- Linear routes only: `⟨A,B,C,D⟩`; `⟨A,B,X,C,D⟩` (one silent `X`); `⟨A,X1,B,X2,C,D⟩` (honest `B` between two).
- Voter bases: payee-decides (`D` sole voter, 1/1) and strict majority. Overlift/cut-off: payee-decides only.
- Misbehaviour: "silent" is any schedule in which a party has not acted yet; "permanently silent" is a crashed
  party that never acts again. A withholding payee is just a late vote/delivery; all nodes honest. The
  frozen-wave runs have a byzantine referee that signs both receipt and expired.
- Overlift layer: credit limit `Bound = 1`, an abstract second lift reusing freed room, a `Cap` on
  still-returnable reversed chits, an optional re-assertion cut-off.
- Left out: non-unit amounts; a hanging second lift; compensating lifts; who holds the referee's pair (read
  god's-eye); any signed-void-on-silence action.

**Results.**
| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Everyone computes the same tally values whatever order timeouts and commits arrive in | holds | bounded + simulation | SilenceConverge, SilenceConvergeMajority |
| An honest giver can time out alone: no promise, vote, referee or partner needed | witness found | bounded | scratch-SilenceTimeoutProbe, scratch-SilenceWaveProbe |
| A late commit can land on a timed-out tally and value still moves; "commit outranks timeout" changes the outcome | witness found | bounded / simulation | scratch-SilenceReassertProbe, scratch-SilenceMajorityReassertProbe, scratch-SilenceRankingProbe |
| Adding the ledger did not change the base actions | holds | bounded | scratch-SilencePinned, scratch-SilenceOverliftPinned |
| One permanent silence: its payee-side partner can be short, exactly one unit, nobody else | holds (shape witnessed) | bounded + simulation | SilenceStrand, SilenceStrandMajority, scratch-SilenceStrandShapeProbe, scratch-SilenceStrandMajorityProbe |
| One silence: the short partner can heal by ratifying the shared tally itself | witness found | simulation | scratch-SilenceStrandHealProbe |
| One silence: the shortfall always heals | argued | argued | — |
| Two silences: the honest party between them can be short one unit for good | fails — expected | simulation | scratch-SilenceTwoCutsWitness, scratch-SilenceTwoCutsMajorityWitness |
| Two silences: that loss is only via the silent partner's own ratification, at most one unit, never reaches past a silence | holds | bounded + simulation | SilenceTwoCuts, SilenceTwoCutsMajority |
| Nobody signs a timeout on a tally that already carries the commit set; every reverse chit is signed by its giver | holds | bounded + simulation | the four strand/two-cut configs |
| A timeout never proves the lift dead: a timed-out tally whose giver is gone for good still re-asserts | witness found | simulation | scratch-SilenceStrandReassertProbe |
| Withhold-then-reveal pushes an honest giver past its credit limit (owes 2 where `Bound` is 1) | fails — expected | simulation | scratch-SilenceOverliftWitness |
| Only a re-assert stacked on reused room can exceed `Bound`; never more than `Bound + 1` here | holds | bounded + simulation | SilenceOverlift |
| `Cap = 1` stops the overlift, without disabling the second lift | holds | bounded + simulation | SilenceOverliftCap, scratch-SilenceOverliftCapLift2 |
| Excess is at most `Cap − 1` in general; unbounded without a cap | argued | argued | — |
| With a cut-off armed, a refused tally stays refused | holds | bounded + simulation | SilenceOverliftCutoff |
| A re-assertion cut-off leaves an honest party short for good while holding the commit proof | fails — expected | simulation | scratch-SilenceOverliftCutoffStraddle |
| With the frozen-wave fix armed, a frozen unwind is never a dead end; finished unwind nets everyone 0 | holds | bounded + simulation | PayeeRefereeFrozenFix |
| The fix can finish a frozen wave under a standing receipt | witness found | bounded | scratch-PayeeRefereeWaveCompletionProbe |
| The fix never starts an unwind; is dead code when the referee is honest; switched off, old configs unchanged | holds | bounded + simulation | scratch-PayeeRefereeFrozenFixBothIntact, scratch-PayeeRefereeFrozenFixHonest, the seven switch-off regressions |

**How it fails.**
- *Two silences, B short for good.* Everyone promises. The commit set reaches X2 from the payee side; X2
  records it on `{B,X2}` (B now owes X2 one unit), then goes dark. X1 goes dark without ever passing it on,
  so `{X1,B}` stays unratified. B has no live peer left: −1 for good. The matching +1 sits with X1 once A
  commits, or against D before that.
- *Overlift.* Everyone promises. Payee D delays its vote past the deadline. A times out on `{A,B}`, freeing
  its room. A uses the room on a second lift, which commits. D's commit finally reaches A; A re-asserts
  `{A,B}`. A now owes B two units where the limit was one.
- *Cut-off straddle.* Both payer-side tallies time out. The commit set returns; C records the re-assert on
  B's give tally `{B,C}` just before the cut-off. The clock passes the cut-off before `{A,B}` ratifies, so it
  is refused forever. B paid, holds the full commit proof, and is short one unit for good.

**Lift-model statements.**
- H1 — held, with the cost H1 itself admits: the unreserve works alone; overlift past `Bound` is real; `Cap` bounds it by bringing stalls back.
- C9 — held: a timeout never proves death; the commit can still land, even with the giver gone.
- C11 — held: own-deadline timeouts with skew converge; both race orders reachable. A re-assertion cut-off would contradict it (straddle).
- C4/C5 — held: one break, short partner only, transient; two breaks, the enclosed party only, one unit. Restored for the referee+payee coalition by the frozen-wave fix.
- C2, C6 — held with the fix armed: the referee+payee coalition nets 0 instead of +1.
- C8, C13 — cited: commit outranks timeout; cut-off would create a C8/C13 split. "No new decision-layer stall" is argued only.
- R25/R26 — held: either partner records the self-proving commit set (the heal).
- R22, R27, R30, R31 — ambiguous: the body uses them for convergence, progress and append-only, which does not match their current text in `docs/lift-model.md`.
- C7, C12 — ambiguous: named only in the closing side-by-side, with no run or earlier analysis behind them.

**Caveats.**
- Nothing here is a complete search. Every green is a bounded BFS chunk (depths 12–19), most with a random
  simulation leg; the two majority strand/two-cut configs are bounded only. Sizes are small: 4–6 nodes,
  one-unit amounts, `Bound = 1`, one hangable lift.
- `SettledNoHonestShortS` only covers the fully-committed end state; it says nothing about mid-silence states,
  so it is not evidence that "nobody is short during silence" (the side-by-side cites it that way).
- `RemotePartyNeverShortTC` checks only that the payee is never below zero; the payee gives on no tally, so
  this can hardly fail. The real containment check is `EdgeContainmentTC`.
- `FrozenShortHealed` is close to vacuous: its theft-state antecedent was never reached in the runs; it leans
  on `FrozenWaveHealed` plus an argument. That the theft state is still reachable with the fix on is argued:
  `scratch-PayeeRefereeFrozenFixShortProbe` found none in ~2.2 M random runs. The fix is a licence, not an
  obligation: if no honest party acts, the shortfall persists.
- The side-by-side's "no coalition beats walk-away" counts only modelled byzantine coalitions. In the
  two-silence ending the payer-side silence X1 keeps a +1 windfall; crashes are not treated as collusion.
- The "timeout-and-recover rule" in the side-by-side combines pieces never run together: ledger and timeout
  (`Silence.tla`), cap and cut-off (`SilenceOverlift.tla`), frozen-wave fix (`PayeeReferee.tla`, no timeout
  ledger). The "evidence ladder" joining them is reasoning.
- Stated, not run: strict majority's "commit set unreachable if both silences crash early" stall; soundness
  of the two-cut witness modules (argued in their headers).

## Configurations

  The 13.4895 **silence module** (`Silence.tla`, `EXTENDS Recovery`) models the
  timeout-and-recover rule for a lift that goes silent: a three-kind append-only per-tally
  chit `ledger` (`orig` / `reverse` / `reassert` — the `RecoveryDoubleReverse` shape, kind
  set widened), a **local, per-tally timeout licence** (`AttachTimeout`: the giver of a
  still-unratified tally, past its own deadline, attaches the reversing chit — no referee,
  no offender boundary; the repair boundary is *emergent*), re-assertion on late commit
  (`FinalizeS`/`RefinalizeS` append `reassert` when a commit lands on a reversed tally —
  commit outranks timeout), and the ledger-derived value layer
  (`RuleEffectS`/`BalS`/`ConvergesS`).  Configs (see below):
  - `SilenceConverge` — payee-decides base (`Voters = {D}`, 1/1), clock live
    (`Expire 1 < TimeLimit 2`): convergence + progress, the foundation verdicts.
  - `SilenceConvergeMajority` — the same holding set under strict majority
    (`Voters = {A,B,C}`, 2/2): the verdicts are voter-basis-independent.
  - `SilenceOverlift` / `SilenceOverliftCap` / `SilenceOverliftCutoff` — the abuse/limits
    study (13.48953, module `SilenceOverlift.tla` EXTENDS `Silence`): the **H1 capacity
    layer** made concrete — derived per-tally exposure against a per-partner credit limit
    `Bound`, plus one new variable `lift2`, an abstract second lift that reuses capacity a
    timeout reversal freed — with the withhold-then-reveal **overlift** witness, the
    per-party cap on still-returnable reversed chits, and the re-assertion **cut-off** race
    (see below).

  The frozen-wave fix config runs on the payee-decides module `PayeeReferee.tla` (listed in
  [payee-decides](payee-decides.md)); its findings are below:
  - `PayeeRefereeFrozenFix` — 13.48954, the frozen-wave fix on the same module: a
    receipt+expired pair from one referee is self-proving byzantine evidence and licenses
    honest parties to **finish** a frozen unwind (`FinishFrozenWave`, switch-gated,
    default off); § 13.4892's one theft collapses to walk-away (see below).

---

*The sections below are the detailed records written with each run.*

## 13.48951 silence — timeout-and-recover: convergence and progress

The foundation of the silence-recovery study (plan 13.4895). When a party in the middle of
a lift stops answering, ratification cannot propagate and parties on the payer side are left holding
pending chits that reserve capacity forever. The candidate rule: past its own deadline, a
party may attach a **timeout-reversal chit** to a pending tally where it gives value (the
**H1** unreserve), the wave running payer→silence; if contact returns and the valid commit
set finally arrives, it ratifies a **re-asserting chit** — value moves after all. Chits are
append-only and **evidence-ranked**: a commit ratification outranks a timeout, so a timeout
never reverses a ratified chit, and a late commit un-does a timeout's value effect (the
exact opposite of `RecoveryDoubleReverse`'s pure-recovery rule, whose ledger `NOTE:` pointed
here). This section checks the two promises every harder question rests on — **convergence**
(everyone agrees once reconnected, whatever order the evidence arrived in) and **progress**
(a stalled honest party can act without a trusted clock) — under both study voter bases.
Abuse, who-is-short enumeration, capacity/overlift accounting and the frozen-wave repair
are the sibling tickets (§ scope notes below).

**Mechanism** (`Silence.tla` EXTENDS `Recovery`; module-list entry above). One new
variable, the three-kind per-tally ledger
(`[TallyEdges → Seq([kind: {"orig","reverse","reassert"}, by: Nodes])]`, append-only;
`recov` stays alongside as the reverse-chit digest, `LedgerRecovConsistentS` pins the
correspondence). `AttachTimeout(n)` is the new action: **local, per-tally licence** — the
giver, past `now >= Expire`, on a tally with `edge # "commit"`, in `WaveReached` order —
no referee, no global `XStar` boundary; the repair boundary is **emergent** (tallies
ratified before their timeout stand; tallies that timed out first are reversed).
`FinalizeS`/`RefinalizeS` append `orig` (commit with no reverse present) or `reassert`
(commit onto a reversed tally). The value function is the ranking:
`RuleEffectS(e) == HasOrigS(e) ∨ HasReassertS(e)` — value moves iff **any** commit
ratification is attached, a reverse chit is **value-inert** (its payoff is the H1 capacity
layer, deliberately not represented here — the overlift sibling's). Every inherited action
is wrapped `UNCHANGED ledger` (the add-a-variable trap; `scratch-SilencePinned.cfg` is the
regression). "Silence" needs no constant: a silent party is any Push/Deliver/Tick schedule
in which it has not acted yet (BFS covers all schedules), and `Crashed`/`down` — kept `{}`
in both configs — only *disables* actions, adding no reachable chit-layer state. One
deliberate deviation from the ticket sketch, both tightenings: `Len(ledger[e]) <= 2`
replaces the sketch's `<= 3` (the reverse lands at most once by `~recov[e]`, and
orig/reassert together at most once because an edge commits at most once — checked, holds),
and the double-timeout race is resolved as the single-reverse `~recov[e]` guard (the
sketch's named simplest option; multiplicity itself was already settled by
`RecoveryDoubleReverse` — redundant reverse chits move nobody).

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on an 8-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
4-minute timer. **NO VIOLATION anywhere except the deliberate witnesses, each recorded as
expected.** Holding set (both base cfgs): INVARIANTS `TypeInvariantS` (incl. the
`Len <= 2` bound), `ConvergesS`, `LedgerCommitConsistentS`, `LedgerRecovConsistentS`,
`KindOnceS`, `ReassertAfterReverseS`, `SettledNoHonestShortS`, `GeometryInvSC`/`-SM`
(`ReversibleEdges = {}` — every reverse chit is a timeout chit), `WaveOrderedSC`/`-SM`,
`Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`,
`LedgerAppendOnlyS`.

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `SilenceConverge` | payee-decides base: `Voters = {D}`, 1/1, commit-wins, `Expire 1 < TimeLimit 2`, everyone honest | **no violation** of the full holding set | bounded (45.8 M gen / 10.0 M distinct, depth 17) + sim (6.6 M / 75.4 k traces) |
| `SilenceConvergeMajority` | strict-majority base: `Voters = {A,B,C}`, 2/2, same clock | **no violation** of the same holding set — the verdicts are voter-basis-independent | bounded (42.9 M / 10.5 M, depth 15) + sim (6.2 M / 52.8 k traces) |
| `scratch-SilenceTimeoutProbe` | `ProbeNoTimeout`, deliberately FALSE | **VIOLATED** — **the progress witness** (R30/H1): minimal 3-state trace `Tick` → `AttachTimeout(A)` — a reverse chit attaches with **no promise, vote, finalisation or referee** in the trace (every `held` set still empty). Parallel BFS may surface an equivalent longer trace (e.g. with an incidental `Promise(B)`), but the minimal witness needs only the Tick past `Expire`. | BFS, ~160 gen / ~105 distinct, <1 s |
| `scratch-SilenceWaveProbe` | `ProbeNoTimeoutWave`, deliberately FALSE | **VIOLATED** — the wave moves a hop with *nobody else acting at all*: `Tick` → `AttachTimeout(A)` → `AttachTimeout(B)` (B, made whole on `{A,B}`, frees its own give on `{B,C}`) | BFS, 794 gen / 405 distinct, <1 s |
| `scratch-SilenceReassertProbe` | `ProbeNoReassert`, deliberately FALSE | **VIOLATED** — a commit set lands on an already timed-out tally and value moves after all; shortest witness at depth 17 | BFS 44.7 M / 9.6 M, depth 17, 3 min 21 s; also `-simulate` at 2.9 k states / 33 traces, 1 s |
| `scratch-SilenceRankingProbe` | `ProbeCommitLosesToTimeout` (the naive "timeout wins" semantics — `RecoveryDoubleReverse`'s own `RuleEffect` — agrees with the rule), deliberately FALSE | **VIOLATED** — 32-state witness ends with `{A,B}` ledger `⟨reverse by A, reassert by A⟩`, edge committed: timeout-wins would zero the value the commit set ratified — **the ranking is load-bearing** | `-simulate` at 3.0 k states / 35 traces, 1 s |
| `scratch-SilenceMajorityReassertProbe` | `ProbeNoReassert` under the majority basis | **VIOLATED** — the reassert (and its prerequisite timeout chit) is reachable under the majority basis too, so that config's green is non-vacuous on its own basis | `-simulate` at 35.3 k states / 310 traces, 2 s |
| `scratch-SilencePinned` | add-a-variable regression: `RecoveryEnabled = FALSE` (both attaches dead) | **all HOLD** — `ProbeNoTimeout` positively (recov/ledger never gain a reverse), `TypeInvariantS` + both consistency invariants (`FinalizeS` still appends `orig`, only on real commit transitions), `KindOnceS`; PROPERTIES `RecoveryStable`, `LedgerAppendOnlyS` — every wrapped base action pins `recov` **and** `ledger` | bounded (83.9 M / 18.1 M, depth 19) |

**Convergence (R22/R27/R31) — green.** `ConvergesS` holds in every reachable state of both
bases: the net derived from the full chit ledger equals the net read straight off
"a commit set ratified this tally", so **no reverse chit and no evidence order ever changes
a tally's value**. This is what makes the rule reconnection-safe: whatever interleaving of
timeouts, late ratifications and gossip a partition produced, every party that replays the
(append-only, `LedgerAppendOnlyS`) ledger computes the same net — the R22/R27 "both
parties agree on the tally once they can talk again" claim at the value layer, and R31's
append-only discipline checked rather than assumed. The structure under it is pinned
separately: each kind lands at most once per tally (`KindOnceS` — orig and reassert
mutually exclusive), a reassert always sits after its reverse (`ReassertAfterReverseS`),
reversals are never removed (`RecoveryStable`), and the ranking being *load-bearing* — not
a no-op — is the `scratch-SilenceRankingProbe` witness: on the reasserted tally the
timeout-wins reading and this rule genuinely diverge. That witness state is the **same**
reverse-then-commit state `RecoveryDoubleReverse`'s `ProbeNoLateOrig` pinned, with the
opposite value verdict — the two modules agree on the reachable *state* and differ only in
`RuleEffect`, which is exactly the design choice the capstone ticket must weigh.

**Progress (R30/H1) — green, and clock-free.** The `scratch-SilenceTimeoutProbe` witness
is the R30 statement made concrete: an honest payer-side giver, past its own deadline,
frees its reserved credit by itself — the minimal 3-state trace contains **no promise,
voter, referee or partner action** (and the wave probe's trace none at all beyond the two
givers). No
trusted clock is needed: `Expire` is each party's *own* deadline under the model's
bounded-skew abstraction (**C11** — the global `now` plus nondeterministic action timing;
`Vote` is deliberately not clock-guarded, so a late commit can always race a timeout, and
both orders are reachable and checked). The guard set is the whole licence: giver-only,
unratified tally, wave order — nothing a silent counterparty must sign.

**What a party can and cannot do, keyed to C9/C13 (argument, grounded in the runs).** With
a valid commit set in hand, any holder ratifies — `FinalizeS`/`RefinalizeS` write the edge
and the `orig`/`reassert` entry no matter who delivered the set (R25/R26 carried over), so
the payee side's power is exactly "present the proof". *Without* one, a party can only
wait or time out: no action manufactures value (a reverse chit on a never-ratified tally
leaves every contribution 0 — the timeout-only ending is reachable and value-silent), and
a timed-out lift is never *known* finished — the reassert witness is precisely a lift that
"died" and then completed, so the model shows **C9's** limit honestly: a timeout frees
capacity (H1), it does not certify death, and the lift can still ratify later (**C13**'s
"cast votes may still decide" face). What is *never certain* after a timeout — and who
ends short when one side of a node ratifies while the other stays silent — is enumerated
by the containment sibling; no guard here forces both sides of a node to settle together
(checked by construction: `SettledNoHonestShortS` conditions on the fully-committed
quiescent state only, and reads the ledger-derived `BalS`, since Recovery's inherited
`Bal` digest — "commit and not reversed" — is reachably wrong here *by the rule's own
intent* on a reasserted tally).

**Scope notes (the siblings).** Deliberately not asked here: who is short in the mixed
endings and what stays uncertain (`tallynet-formal-silence-containment`); the capacity
freed by a reversal being re-used and then re-claimed by a reassert — the **overlift**
bound over `Bound` (`tallynet-formal-silence-overlift`, which owns the H1 capacity layer
this module leaves unrepresented); a wave frozen mid-route by returning evidence
(§ 13.48954, seeded by § 13.4892's frozen-wave theft finding — the pair-licensed
wave-completion fix, built on this section's evidence-ranking framing);
and the cross-rule side-by-side with pure recovery and the timekeeper
(`tallynet-formal-silence-recovery`, the capstone — including how the equivocation licence
and the timeout licence should rank against each other, flagged in `Silence.tla` at
`AttachRecoveryS`: under this module's ranking an equivocation reversal of a ratified chit
would be value-inert, which is faithful to *this* rule and an open question for that one).

## 13.48952 silence — containment & bearing: who is short, false timeouts, what is never certain

The who-is-short half of the silence study (plan 13.4895), built on § 13.48951's rule
unchanged. § 13.48951 proved the timeout-and-recover rule converges and makes progress; this
section asks the harder question the plan set aside — when a party goes **permanently**
silent (modelled as a `Crashed` node: once `down` it never pushes, votes, finalises or
attaches again), **who ends short, by how much, and for how long**, and whether the harm
stays contained near the silence. Two geometries, both the linear lift of § 13.48 (payer at
the head, payee at the tail), each under both study voter bases: one silence
(`SilenceStrand`/`-Majority`, route `⟨A,B,X,C,D⟩`, `X` the lone silence) and two silences
with an honest party strictly between them (`SilenceTwoCuts`/`-Majority`, route
`⟨A,X1,B,X2,C,D⟩`). The headline **overturns the ticket's own expectation**: the feared
*permanent* one-unit loss does **not** happen on a single break — it heals — and a permanent
loss needs the victim to lose message connectivity, which takes **two** silences.

**Mechanism.** No new action — the rule is § 13.48951's `Silence.tla` verbatim. What is new
is the geometry (`Crashed` now non-empty: `{X}`, resp. `{X1,X2}`) and two classes of
operator. (1) Shape-conditioned who-is-short invariants per module — `StrandedSS` /
`StrandOneUnitSS` / `StrandNoOtherShortSS` / `SilentEvenAtDoneSS` (one break);
`OneUnitFloorTC` / `RemotePartyNeverShortTC` / `EdgeContainmentTC` / `IsolatedShortShapeTC` /
`IsolatedShortByPartnerTC` / `CutPartnerShortShapeTC` / `SilentEvenAtDoneTC` (two breaks).
A `Crashed`-based config explores **both** schedules where the silence acts before going
dark and schedules where it never acts at all; the invariants quantify over all of them.
(2) Two operators added to the bottom of `Silence.tla` (additive; existing configs
untouched): `ProbeNoTimeoutAfterCommit` (the false-timeout claim — expected to HOLD) and
`ReverseByGiverS` (every reverse chit bears its giver's signature — HOLD; **FALSE by design
if equivocation is ever armed**, so checked only in these all-honest configs). The N≥5
non-vacuity trap is handled by a startup `ASSUME` pinning `RemoteEdgesTC = {{C,D}}` (the one
tally with no silent endpoint): without it the containment claims over silence-remote
tallies would pass vacuously.

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under `/var/tmp/tlc`
(deleted after recording); "bounded" is a BFS chunk stopped on an ~8-minute timer with the
frontier depth noted, "sim" a `-simulate -depth 80` sweep on a ~4-minute timer. **No
violation anywhere except the deliberate witnesses, each recorded as expected.** Holding set
(all four green cfgs): `TypeInvariantS`, `ConvergesS`, `LedgerCommitConsistentS`,
`LedgerRecovConsistentS`, `KindOnceS`, `ReassertAfterReverseS`, `SettledNoHonestShortS`, the
module's `GeometryInv*`/`WaveOrdered*`/who-is-short set, `ProbeNoTimeoutAfterCommit`,
`ReverseByGiverS`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`,
`CommitStable`, `LedgerAppendOnlyS`.

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `SilenceStrand` | one silence `X` mid-route, payee-decides (`Voters={D}`, 1/1, commit-wins, `Crashed={X}`, `Expire 1<TimeLimit 2`) | **no violation** of the full holding set — the stranding is transient (see below) | bounded (36.6 M gen / 8.1 M distinct, depth 15) + sim (4.7 M / 63.7 k traces, mean depth 34) |
| `SilenceStrandMajority` | same, strict-majority base (`Voters` = all five, 3/3) | **no violation** — single-break verdicts are voter-basis-independent | bounded (30.9 M / 7.4 M, depth 13) |
| `SilenceTwoCuts` | two silences `X1,X2` with honest `B` between, payee-decides (`Voters={D}`, 1/1, `Crashed={X1,X2}`) | **no violation** of the full holding set — `B` short only via its silent partner's one-sided ratification, by one unit, harm never leaps past a silence | bounded (22.8 M / 5.1 M, depth 14) + sim (3.1 M / 56.0 k traces, mean depth 26) |
| `SilenceTwoCutsMajority` | same, strict-majority base (`Voters` = all six, 4/4) | **no violation** — two-break who-is-short geometry is voter-basis-independent | bounded (21.3 M / 5.1 M, depth 12) |
| `scratch-SilenceStrandShapeProbe` | `ProbeNoStrandSS`, deliberately FALSE | **VIOLATED** — the stranded shape (`{C,D}` ratified, `{X,C}` not) is reachable | sim 22.5 k / 310 traces, <1 s |
| `scratch-SilenceStrandHealProbe` | `ProbeNoSilentRatifySS`, deliberately FALSE | **VIOLATED — the heal witness**: with `X` **down**, `C` itself signs the `orig`/`reassert` entry on the shared `{X,C}` tally (`by = C`); final state has every edge `commit` and everyone decided except the dark `X` | sim 509 k / 6 905 traces, 4 s |
| `scratch-SilenceStrandReassertProbe` | `ProbeNoSilentReassertSS`, deliberately FALSE | **VIOLATED — the never-certain witness (C9)**: a tally that timed out AND whose giver `X` has since gone permanently dark **still re-asserts** when the commit set returns through the live partner | sim 517 k / 7 028 traces, 4 s |
| `scratch-SilenceStrandMajorityProbe` | `ProbeNoStrandSSM`, deliberately FALSE | **VIOLATED** — stranded shape reachable under the majority base too (non-vacuity on that basis) | sim 646 k / 6 371 traces, 16 s |
| `scratch-SilenceTwoCutsWitness` (witness module) | `ProbeNoIsolatedShortW`, deliberately FALSE | **VIOLATED — the permanent who-is-short witness**: both silences down, `B` short exactly one unit, `{B,X2}` ratified `⟨orig by X2⟩` (one-sided), `{X1,B}` empty, and nothing `B` holds or can ever receive classifies commit | sim 37.2 k / 187 traces, <1 s |
| `scratch-SilenceTwoCutsMajorityWitness` (witness module) | `ProbeNoIsolatedShortWM`, deliberately FALSE | **VIOLATED** — the same permanent `B`-short ending is reachable under the strict-majority base | sim 7.08 M / 33.9 k traces, 27 s |

**(1) One permanent silence — the feared stranding HEALS (C4/C5).** The ticket expected the
silence's payee-side partner to be left short one unit *forever*. The model says otherwise.
The stranded shape — `{C,D}` ratified (D is paid), `{X,C}` (C's receiving tally, toward the
silence) not — **is** reachable (`ProbeNoStrandSS`), and while it lasts C is short *exactly*
one unit and no one else is short at all (`StrandOneUnitSS`, `StrandNoOtherShortSS`). But it
is **transient**: the commit set is self-proving and **either tally partner may record it**
(R25/R26 — `Finalize`/`Refinalize` write every incident edge), so **C ratifies the shared
`{X,C}` tally itself, with no signature from the dark X**. On a single break the honest
remainder stays message-connected — the payee→payer closing link `⟨D,A⟩` routes *around* the
silence, so both the A–B side and the C–D side still hear the payee — so the set can always
reach C. `ProbeNoSilentRatifySS` is that heal caught in the act: X `down`, the `{X,C}` ledger
carrying C's own `orig`/`reassert` entry, every edge committed. C's `-1` is therefore the
same transient the recovery study already admits (a payee-side tally committing before a
payer-side one), pinned to one unit while it lasts. **This contradicts the ticket's expected
trace.** The heal witness shows the stranding *can* clear with X dark; that it *always*
clears (never permanent on a single break) is the message-connectivity argument above — a
liveness claim, not a safety invariant checked here (`AllowLoss = FALSE` keeps the closing
link delivering, but a heal-liveness run is infeasible at N=5; see the liveness-budget note
in § Notes for extension). The safety floor that *is* checked is the magnitude and shape:
`StrandOneUnitSS` / `StrandNoOtherShortSS`.

**(2) Two silences — who is short for good, and the harm stays contained (C4/C5).** A
*permanent* one-unit loss needs the victim to also lose **message** connectivity, which takes
a second silence: honest `B` strictly between `X1` and `X2`, so once both are down B's only
peers are gone. There B *can* end `-1` forever (`ProbeNoIsolatedShortW`, witnessed) — but
only in a tightly forced shape. B is short **only** via the one-sided geometry — its give
`{B,X2}` ratified, its receive `{X1,B}` not (`IsolatedShortShapeTC`) — and that ratification
is its **silent partner X2's own legitimate `Finalize`** (`IsolatedShortByPartnerTC`: every
commit entry on `{B,X2}` in a B-short state is `by = X2`). B never signs itself short: its
own finalisation would write **both** its tallies atomically. Nobody ever loses more than one
unit (`OneUnitFloorTC` — each party gives on at most one tally of a one-unit lift; the
payer's `-1` *is* its committed intention). The displaced unit does not vanish — but where
its matching `+1` rests depends on how far the lift settles around the cut, and **no invariant
pins the location** (`OneUnitFloorTC` bounds only the magnitude). Once the intended payment
settles around the cut (A commits `{A,X1}`), it sits as a **windfall at the payer-side silence
X1** (+1, paid by A and never passed on across the dead `{X1,B}`) — B's loss and X1's gain are
then the two faces of the one stuck *unintended* unit. Earlier on that path — e.g. the
shortest sim witness, where `{A,X1}` is still pending and A has not yet paid — B's `-1` shows
instead against the payee D's `+1`, B momentarily subsidising the payment; the `+1` migrates
to X1 only when A finally commits. Crucially the harm **never leaps past a
silence**: D — the one party outside *every* silence's neighbourhood — is never below even in
any reachable state (`RemotePartyNeverShortTC`; note D is the payee and gives on no tally, so
this is a floor D cannot structurally breach — the sharper shared-record containment is
`EdgeContainmentTC`), and the silence-remote tally `{C,D}` (pinned
non-empty by the `ASSUME`) never ends inconsistent with an honest endpoint's lock
(`EdgeContainmentTC`). C's own stranding here is the single-break shape against X2 and heals
the same way (`CutPartnerShortShapeTC` — C's live peer D re-delivers the set). Both findings
are **voter-basis-independent**: the majority base changes which votes ratify (and can make
the commit set *unreachable* outright if both silences crash early — a **stall**, not a
short) but not *who* can end short (`SilenceTwoCutsMajority`, witnessed via the majority
witness module).

**(3) False timeouts — green (C9/C11).** `ProbeNoTimeoutAfterCommit` holds in every reachable
state of all four green cfgs: no reverse chit ever lands on a tally whose record already
carries the commit set, so a party **cannot sign a timeout while holding the proof** — a
violation here would be a bug report against the rule, not vacuity. An *early* or
clock-skewed timeout (the window `Expire < TimeLimit` opens, C11's own-deadline-under-bounded-
skew) is value-inert and converges: `ConvergesS` carries over unchanged, the reassert
restoring any value a late commit raced. `ReverseByGiverS` pins that **the wave cannot cross a
silent party** — every reverse chit bears its giver's own signature, so a reverse past a
silence exists only in schedules where that silence itself acted before going dark (which is
why `WaveOrdered*` reads as "the wave stops at each silence").

**(4) What is never certain — the price of the rule (C9).** `ProbeNoSilentReassertSS` is the
hardest honest admission: a tally that timed out AND whose giver has since gone **permanently
dark** still re-asserts when the commit set returns through the live partner. So a reverse
chit **never proves a lift dead**, even when the silence turns out to be forever — the timeout
frees reserved capacity (H1), it does not certify death. The only certainty the rule admits
is a **signed void**, exactly as in the payee-decides study (§ 13.489); this module has no
signed-void-on-silence action, which is that certainty's permanent absence stated as a
structural fact, not a gap to be closed here.

**H1 cross-reference (the overlift sibling).** Value-inert here but priced by the
overlift/capacity sibling: an isolated party cannot even run its own timeout on its give-tally
until its receive-tally is reversed (`WaveReached` gates `AttachTimeout`), and that receive
tally's giver is the payer-side silence — so an isolated party's **reserved capacity stays
locked** unless the wave arrived before the cut. Reverse chits move no value, so this costs
nothing at the chit layer in this module; it is the capacity layer the overlift ticket owns.

**Scope note.** The witness-module soundness (a restricted, crash-gated next-relation whose
every step still implies `SSpec`'s `SNext`) is argued in the headers of
`SilenceTwoCutsWitness.tla` / `SilenceTwoCutsMajorityWitness.tla`; those scratch modules are
witness generators only, never verdict carriers. The cross-rule side-by-side with pure
recovery and the timekeeper remains the capstone's (`tallynet-formal-silence-recovery`), not
reproduced here.

## 13.48953 silence — overlift: withhold-then-reveal, the per-party cap, the re-assertion cut-off

The abuse/limits study of the silence rule (plan 13.4895), built on § 13.48951's rule
unchanged. This is the module that finally **models the H1 capacity layer** every value-layer
sibling deliberately left unrepresented (`Silence.tla`'s `NOTE` at `AttachTimeout` pointed
here). The attack under test is the one real way the rule can be abused for gain: a silent
payee — or any colluding neighbour — **hangs** a lift by withholding the commit set past the
payer side's deadline; the payer-side giver times out and reverses (the **H1** unreserve —
its reserved capacity toward that partner is freed), **reuses** the freed room on another
lift, which commits; then the withheld commit set is **revealed** and the hung lift
re-asserts — correctly, per the rule (commit outranks timeout, no cut-off) — stacking the
re-taken value on top of the reused capacity. Two valid commitments now coexist where one
`Bound`'s worth of room was promised: the honest giver is **forced past its per-partner
credit limit**. Nothing is stolen at the value layer — every re-assertion is backed by a real
commit set, and `ConvergesS` stays green in every run below (the reveal-ordering regression:
the overlift is a *capacity* fact, not a value divergence). The withholder needs **no
byzantine action**: "withhold" is any schedule in which the payee's vote/`Push` lands after
`Expire` (`Vote` is deliberately not clock-guarded), and "reveal" is that delayed `Push`
finally firing — every node in every config here is honest.

**Mechanism** (`SilenceOverlift.tla` EXTENDS `Silence`; module-list entry above). Reservation
is **derived, not a variable**: tally `e` exposes its giver by one unit toward `Receiver(e)`
iff the lift's chit on `e` is live — pending (giver promised, not reversed, not voided) or
ratified (`orig`/`reassert`: committed debt occupies the credit it consumed); a reverse
releases the unit, a reassert re-takes it (`Exposure1O`). The capacity **reuser** is the one
new variable: `lift2 : [TallyEdges → {"none","pending","commit"}]`, an abstract second lift
(its own route/voters/consensus elided — `Promise2` reserves, `Commit2` ratifies; the
ticket's "two-lift witness" option, chosen over a `reserved` counter variable because the
counter is derivable and the second lift is not; a worst-case witness generator, not a second
protocol instance). `ReservedO(e)` is the sum; `Bound = 1` is the per-partner limit. Three
discipline points: (1) **honest capacity discipline** — both promise actions are guarded by
the live exposure at promise time (an honest party never signs past `Bound` against what it
can see), without which the "overlift" would be witnessable by plain honest over-promising;
(2) `AttachTimeoutO` narrows the base timeout to the **capacity-sound licence** the
`Silence.tla` `NOTE` demands (only a *pending* tally the giver *promised* on holds a
reservation to free); (3) every inherited action is wrapped `UNCHANGED lift2`
(`scratch-SilenceOverliftPinned.cfg` is the add-a-variable regression). The two knobs under
study: `Cap` — a party extends *new* credit toward a partner only while its
timed-out-but-still-returnable reversed chits there (`ReturnableO`: reversed, not ratified)
number below `Cap`; and `ReassertCutoff` — past that tick a reversed tally refuses to
(re-)ratify (`CommittableO` gates the commit writes in `FinalizeO`/`RefinalizeO`; void writes
untouched; disarmed by setting it past `TimeLimit`, which is the rule's own no-cut-off
reading).

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under `/var/tmp/tlc`
(deleted after recording); "bounded" is a BFS chunk stopped on an 8-minute timer with the
frontier depth noted, "sim" a `-simulate -depth 80` sweep on a ~4-minute timer. **No
violation anywhere except the deliberate witnesses, each recorded as expected.** Holding set
(all three committed cfgs; linear `⟨A,B,C,D⟩`, payee-decides `Voters = {D}` 1/1, commit-wins,
`Expire 1`, everyone honest): `TypeInvariantO` (incl. the carried `Len(ledger[e]) <= 2`
bound), `ConvergesS`, `LedgerCommitConsistentS`, `LedgerRecovConsistentS`, `KindOnceS`,
`ReassertAfterReverseS`, `SettledNoHonestShortS`, `GeometryInvO`/`WaveOrderedO`,
`ProbeNoTimeoutAfterCommit`, `ReverseByGiverS`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`;
PROPERTIES `RecoveryStable`, `CommitStable`, `LedgerAppendOnlyS`, `Lift2MonotoneO` — plus the
per-config operators named below.

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `SilenceOverlift` | no-cap: `Bound 1`, `lift2` on, `Cap 2` (never binds — one hangable lift), cut-off disarmed, `TimeLimit 2` | **no violation** of the holding set + `OverliftShapeO` (the only way past `Bound` is a reassert stacked on a reused slot) | bounded (29.7 M gen / 6.7 M distinct, depth 16) + sim (5.8 M / 98.3 k traces) |
| `scratch-SilenceOverliftWitness` | `NoOverliftO`, deliberately FALSE under no-cap | **VIOLATED — the overlift witness** (40-state trace): everyone promises; D's vote is delayed past `Expire` (the withhold); `AttachTimeoutO(A)` reverses `{A,B}` (capacity freed); `Promise2`/`Commit2` reuse the unit; D's `C` finally reaches A over the closing link (the reveal) and `FinalizeO(A)` re-asserts — final `{A,B}` ledger `⟨reverse by A, reassert by A⟩` **plus** `lift2 = commit`: `ReservedO = 2 > Bound = 1` at honest A | sim 23.1 k / 390 traces, 1 s |
| `SilenceOverliftCap` | `Cap 1`: new credit refused while any returnable chit is outstanding toward that partner | **no violation** — `NoOverliftO` **HOLDS** (the cap stops the attack) and `CapNoCoexistO` pins the mechanism (a reused slot and a returnable chit never coexist on one tally) | bounded (35.0 M / 7.8 M, depth 16) + sim (3.6 M / 62.3 k traces) |
| `scratch-SilenceOverliftCapLift2` | `ProbeNoLift2`, deliberately FALSE under `Cap 1` | **VIOLATED** — the second lift is still reachable under the cap (it refuses credit only *while* a returnable is outstanding), so the capped green is not "lift2 dead" | sim 88 states, <1 s |
| `SilenceOverliftCutoff` | cut-off armed (`ReassertCutoff 2 < TimeLimit 3`), `lift2` off | **no violation** — the holding set carries over (a refused edge simply never settles) + `CutoffRefusedStaysO` (the refusal is **permanent**: `now` is monotone) | bounded (40.9 M / 9.1 M, depth 17) + sim (6.1 M / 65.8 k traces) |
| `scratch-SilenceOverliftCutoffStraddle` | `ProbeNoCutoffShort`, deliberately FALSE under the armed cut-off | **VIOLATED — the straddle witness** (37-state trace): both payer-side tallies reversed; the returning set re-asserts B's **give** `{B,C}` at `now = 1 < 2` (entry `⟨reassert by C⟩` — B's partner records it, R25/R26) and the clock passes the cut-off before B's **receive** `{A,B}` ratifies — `{A,B}` stays `⟨reverse by A⟩`, pending forever; B holds the full commit proof and is short one unit for good | sim 1.0 M / 10.8 k traces, 22 s |
| `scratch-SilenceOverliftPinned` | add-a-variable regression: `AllowLift2 = FALSE`, cut-off disarmed | **all HOLD** — `ProbeNoLift2` positively (every wrapped action pins `lift2`), `TypeInvariantO`, both consistency invariants, `KindOnceS`; PROPERTIES `RecoveryStable`, `LedgerAppendOnlyS`, `Lift2MonotoneO` | bounded (63.2 M / 13.7 M, depth 17) |

**(1) The overlift is real, and it is the silence rule's genuine cost (H1, C4 — witnessed).**
The witness trace is exactly the plan's feared sequence, with nobody byzantine: the honest
giver A ends owing **two** units toward B on a tally where one was the agreed limit —
`Exposure1O = 1` (the re-asserted chit, backed by a real commit set) plus `Exposure2O = 1`
(the committed reuse, promised honestly when the room was free). Both of A's signatures were
legitimate when made (`OverliftShapeO`, green in the same config, pins this: **every**
over-`Bound` state carries a reassert stacked on a reused slot — honest over-promising alone
can never breach the limit); only the reveal's timing broke the limit, and the reveal is the
withholder's to choose. The harm is a **credit-limit breach at an honest party**, not theft:
`ConvergesS` and the whole value holding set stay green (reveal order never changes any
tally's net), and the breach is *recoverable in principle* — the re-asserted value is real,
so the overlifted pair can lift the excess back out through the network (**reasoning**, not
run: routing a compensating lift is outside this model's one-route scope).

**(2) How far past `Bound`? (run + argument.)** In-model: `ReservedO = Bound + 1`, the
ceiling for one hangable lift, hit exactly (the witness) and never exceeded (the bounded
sweep). In general the excess equals **the returnable chits that later re-assert**: uncapped,
that is one unit per lift the withholder can get hung against the same partner —
**unbounded in the number of hung lifts**, the attacker's knob. With the cap the bookkeeping
closes it (hand argument, unit amounts): at the last moment the victim extends new credit,
live exposure `≤ Bound` and returnables `< Cap`; every later reversal just moves a unit from
live to returnable, keeping the sum constant; so at reveal the stack is at most
`Bound + Cap − 1` — **excess ≤ Cap − 1**. The model's `Cap = 1` instance of that bound
(excess 0) is run, not argued: `NoOverliftO` holds in `SilenceOverliftCap`.

**(3) The cap works — by bringing the stall back (run + the key admission).** `Cap = 1`
stops the attack cold (`NoOverliftO` green), and `CapNoCoexistO` pins *how*: a reused slot
and a still-returnable reversed chit never coexist on one tally. Read from the other side,
that same invariant is the **price**: while the reversal could still return, the freed
capacity is unusable — the party is exactly back to holding a stuck chit, which is the stall
the timeout rule was built to escape. The cap **trades overlift risk for stall risk**; there
is no free lunch, and this is the rule's cost, not a defect (a party picks its own `Cap` per
partner: how much withhold-reveal exposure it tolerates to keep trading through a hang). The
non-vacuity scratch pins that the cap is a *conditional* refusal, not a dead feature. Two
interactions, both reasoning: a capped party under **permanent** silence holds returnable
chits that never resolve, so its new credit toward that partner is refused forever — the same
H1 capacity lock § 13.48952 already recorded for the isolated party (`WaveReached` gating),
extended from "cannot free" to "cannot reuse"; who ends *short* is unchanged from that
section's enumeration (the cap moves no value). And a cap guards only its owner's **give**
side — nothing in it protects the receiver `B` of the overlifted tally, whose exposure to A's
double debt is `Bound`-denominated risk it priced for one unit; the receiver's own remedy is
the compensating lift of finding (1).

**(4) A re-assertion cut-off reintroduces the deadline race (C9/C11/C13 — witnessed).** The
rule's precise reading — a re-assertion backed by a valid commit set cannot be refused and
has **no cut-off date** — is load-bearing. Arming `ReassertCutoff` produces the straddle in
one clock tick of skew: the commit set re-asserts B's give tally just *before* the cut-off
(recorded by B's partner, as R25/R26 allow) and B's receive tally refuses it just *after* —
B has paid, cannot be repaid, **holds the full commit proof**, and the refusal is permanent
(`CutoffRefusedStaysO`: `now` is monotone, so a reversed tally at the cut-off never ratifies).
This is the C8/C13 split shape the whole commit-wins line was built to avoid, landed on an
honest party by the cut-off alone — no byzantine action anywhere in the trace, just C11's
bounded skew (`Expire < ReassertCutoff < TimeLimit`). Note how it evades the settled
headline: `SettledNoHonestShortS` stays green because the refused edge **never settles** —
the straddle leaves a permanently half-ratified route, short *with* the proof in hand, which
is strictly worse evidence-wise than the no-cut-off rule's "never certain" (§ 13.48952
finding 4: there, at least, what timed out can still complete). Verdict: the no-cut-off
clause stays.

**(5) Ledger shape on the reversed-and-reused tally (checked).** The plan asked whether one
tally ever carries the full `orig`/`reverse`/`reassert` triple here. It cannot — `KindOnceS`
(green, carried over) makes `orig` and `reassert` mutually exclusive by construction (§
13.48951's `Len <= 2` tightening of the original sketch), and the witness tally's history is
the pending-promise → `reverse` → `reassert` *life cycle*, recorded as the two-entry ledger
`⟨reverse, reassert⟩` **plus** the committed `lift2` slot beside it. The `Len(ledger[e]) <= 2`
bound survives the capacity layer unchanged (`TypeInvariantO`, green in all three configs).

**Scope notes.** The capacity model is one-victim-deep by design: `lift2` never hangs or
reverses (a second withheld lift re-runs the same analysis one level up), amounts are unitary,
and `Bound = 1` — the `Cap − 1` general bound above is argument, not sweep. Two capacity
vectors are flagged in the module (`NOTE` at `Exposure1O`) but unreachable in these honest
payee-decides configs and deliberately not studied: releasing exposure on a **provisional**
void that commit-wins later flips back (a reuse vector needing a byzantine voter or the
voidwins mirror), and equivocation-licensed reversals (armed `AttachRecoveryS` breaks
`ReverseByGiverS` by design — § 13.48952's caveat). How the cap should be *set* (per partner,
per amount, against lift frequency) is a trading-variables question for the design docs, not
this model; the cross-rule side-by-side stays the capstone's
(`tallynet-formal-silence-recovery`).

## 13.48954 silence — frozen-wave fix: the double-sign pair licenses finishing the unwind

The fix for the one priced theft channel in the whole recovery/payee study — § 13.4892's
ordering finding, where a byzantine timekeeper signs a bogus **expired** early (the unwind
wave starts), then a late **receipt** (`TimekeeperReverses` goes FALSE forever, the wave
freezes mid-route), and the honest intermediary at the frozen front is short for good:
`Bal(C) = −1, Bal(D) = +1`, the referee + payee coalition netting +1 off an innocent party —
the study's only break of the walk-away pin and of C2/C4/C5 containment. The fix is the
evidence-ranking move § 13.4892 flagged but deliberately did not design: a **receipt and an
expired from the same referee** is a self-contradiction no honest referee can produce
(`ReceiptBlocksExpired` was the honest guarantee), so holding the pair is **self-proving
byzantine evidence** — the strongest rank of the silence study's evidence ladder
(§ 13.48951: chits are append-only and evidence-ranked). That proof outranks the receipt's
freeze and **licenses honest parties to finish the reversal wave to the payee boundary**,
completing the unwind the bogus expired started. The theft collapses to the study's standard
outcome: the route fully unwinds, every party ends at 0 (`FullUnwindEvenPR`,
`ColludePayerBal`), the payee — who chose this referee — forfeits its payment and nothing
more, and the coalition nets **0**, the walk-away default.

**Mechanism** (additive to `PayeeReferee.tla`; every pre-existing cfg byte-identical —
regressions below). `DoubleSignProof == receipt ∧ rexpired` (read god's-eye like the booleans
themselves — the § 13.4891 tripwire applies unchanged: a config where *who holds* the pair
matters must first move the facts into the signature layer). One new `PRNext` disjunct,
`FinishFrozenWave(n)`: `AttachExpired`'s exact shape — honest attacher, payee-fixed boundary
(`ExpiredReversibleEdges`), `WaveReached` order, idempotent, all other variables pinned —
with the licence swapped to `DoubleSignProof` and gated on a new per-config switch
`FinishFrozenWaveOn` (FALSE by default, flipped via `<- SwitchOn` like the `ByzRef*On`
switches), **plus one guard beyond the ticket sketch, recorded as a deviation**: an explicit
wave-started conjunct (`∃u : recov[u]`). The sketch assumed `WaveReached` alone requires an
payer-side reversal, but its base case (`RIdx = 2`) holds unconditionally — without the guard
the pair would license *starting* a fresh unwind of an unharmed lift from `{A,B}`. The guard
pins the licence to **finish**, never start (and keeps § 13.4892 finding 1 — the harmless
one-step double-sign — intact below).

**The healed claim is "no dead end", not "no short state" — a second recorded deviation.**
The ticket sketched the fix invariant as the bare negation of `ProbeNoFrozenShort`'s
witnessed state, but that state is still **reachable** with the fix on — the switch removes
no guard, so the recorded 50-state § 13.4892 witness replays verbatim; the fix adds a way
*out*, it does not remove the state, and TLC checks invariants at every state. What the fix
actually buys, and what is checked, is that a frozen wave is never a dead end, in two layers:
`FrozenWaveHealed` (the strong, mid-wave form: pair signed ∧ a wave started ∧ a reversible
tally unreversed ⇒ some honest party's `FinishFrozenWave` is `ENABLED` — its antecedent is
depth-~4 shallow, so the bounded BFS leg exercises it and the `ENABLED` consequent
massively) and `FrozenShortHealed` (the ticket's exact theft-state shape, pair + all-commit +
honest non-payee short ⇒ exit enabled; it follows from the strong form, since a short honest
intermediary *means* its payer-side tally is reversed and its give-side tally is not — named
separately so the theft state itself carries a verdict). Permanence was the theft; with the
exit always enabled, the shortfall is transient and the completed unwind is the walk-away
default.

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under `/var/tmp/tlc`
(deleted after recording); "bounded" is a BFS chunk stopped on a timer (duration noted) with
the frontier depth noted, "sim" a `-simulate` sweep (depth 80 unless noted). **NO VIOLATION
anywhere except the deliberate witness, recorded as expected.**

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `PayeeRefereeFrozenFix` | both byz switches **and** `FinishFrozenWaveOn`, `Byzantine = {R}` — the theft geometry with the fix armed | **no violation**: `TypeInvariantPR`, `FrozenWaveHealed`, `FrozenShortHealed`, `ColludePayerBal`, `SettledNoHonestShortPR`, `FullUnwindEvenPR`, `RecoStaysExpiredReversible`, `RefSignsNothing`, `GeometryInvPR`, `WaveOrderedPR`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `MonotonePR` (`ReceiptNoReversal` / `RecovOnlyByExpired` deliberately absent — completion attaches **under** a standing receipt: that is the fix; the BothOrder precedent) | bounded 8 min (78.9 M gen / 15.5 M distinct, depth 15) + sim 4 min (10.2 M / 53.3 k traces) |
| `scratch-PayeeRefereeWaveCompletionProbe` | `ProbeNoWaveCompletion` (action property), deliberately FALSE | **VIOLATED** — the completion witness: the violating **step** attaches the reversal on `{C,D}` (the recorded theft's frozen front) with the receipt already standing, a step only `FinishFrozenWave` can take (`AttachExpired` dies with the receipt) — the trace is bogus expired → wave `{A,B}`, `{B,C}` → late receipt (`ByzRefBoth`) → `FinishFrozenWave(C)`, depth 6; its pre-state is a concrete `FrozenWaveHealed` antecedent state | BFS, 28.8 k gen / 8.6 k distinct, 1 s |
| `scratch-PayeeRefereeFrozenFixShortProbe` | `ProbeNoFrozenShort` re-run under the fix constants, deliberately FALSE in principle | **no violation in ~2.2 M sim traces — the suppression note below**; reachability of the frozen-short state under the fix stands on the recorded § 13.4892 witness + the transition-superset argument (a long run is expected to violate eventually — human/CI budget) | sim, three legs (depths 80/80/60), ~360 M states / ~2.2 M traces, 22 min total |
| `scratch-PayeeRefereeFrozenFixBothIntact` | `ByzRefBothOn` + `FinishFrozenWaveOn` (pair lands in one step, no expired-first window) | **no violation**, with `ProbeNoExpiredReversal` held **positively** — the pair alone, with no started wave, completes nothing (the wave-started guard): finding 1's verdict (`PayeeNeverShortOnGoodLift`, `ReceiptBranchPaid` — commit stands, everyone paid) reproduced with the fix present and armed | bounded 6 min (52.4 M / 11.1 M, depth 14) + sim 2 min (3.3 M / 15.9 k traces) |
| `scratch-PayeeRefereeFrozenFixHonest` | the honest `PayeeReferee.cfg` constants with `FinishFrozenWaveOn` armed | **no violation** of the full honest holding set, with `ProbeNoWaveCompletion` held **positively** as a PROPERTY — the licence is dead code in every honest world (`ReceiptBlocksExpired` makes `DoubleSignProof` unreachable) | bounded 6 min (52.0 M / 11.2 M, depth 14) + sim 2 min (3.5 M / 19.3 k traces) |
| switch-off regressions | all seven pre-existing cfgs re-run with the new action present, its switch FALSE: `PayeeReferee`, `PayeeRefereeAbuse`, `PayeeRefereeBoth`, `PayeeRefereeColludePayer`, `PayeeRefereeSilent`, `scratch-PayeeRefereeBothOrder`, `scratch-PayeeRefereePinned` | **no violation** in any — each cfg's § 13.4891/13.4892 invariant set is unchanged and holds (BFS chunk boundaries differ run to run, as always) | bounded 3–4 min each: 31.0 M/6.9 M d14; 32.7 M/7.0 M d14; 33.3 M/7.3 M d14; 44.9 M/9.3 M d14; 22.3 M/5.2 M d14; 23.7 M/4.9 M d13; 39.1 M/8.2 M d15 |

**The healed theft, and the licence-not-obligation reading.** With the fix armed in the
theft geometry, the quiescent outcomes are exactly the study's standard set: the receipt
branch pays everyone, the expired branch unwinds everyone to 0, and the *frozen* branch is
no longer an outcome at all — any party at the frozen front may finish the wave
(`FrozenWaveHealed`), and the completed unwind is pinned at walk-away (`FullUnwindEvenPR`,
`ColludePayerBal`: payer 0, payee 0, intermediaries even — the coalition nets 0, not +1).
The licence is a **may**, never a must: no invariant forces completion (a frozen-short
state is legal while it lasts; only its *permanence* is gone), and the wave-started guard
means a pair with no wave licenses nothing — § 13.4892 finding 1 (the one-step double-sign
harms nobody, so there is nothing to finish) is re-verified with the fix armed
(`FrozenFixBothIntact`). Order-independence collapses to one real case: the wave requires
`TimekeeperReverses`, so an expired always precedes any wave — "receipt first" exists only
as the one-step pair, which the wave-started guard keeps inert.

**The suppression note (recorded, and itself evidence the fix acts).** Random simulation of
the fix cfg produced **zero** frozen-short states in ~2.2 M traces, where the identical
geometry without the fix switch yields one per ~2–3 k traces (re-confirmed in 4 s during
this work): once the late receipt lands mid-wave, the walk keeps picking the newly-enabled
completion action and unfreezes before the commits finish — the healing out-competes the
freeze by orders of magnitude even under *uniformly random* scheduling, never mind a party
that is actually short and motivated. The cost is honesty about `FrozenShortHealed`'s
vacuity: in the recorded runs its deep antecedent is never visited, so its green rides on
the strong form (`FrozenWaveHealed`, exercised massively in BFS) plus the implication
argument above.

**Bearing, by id.** **C2** — restored for the referee + payee coalition, *because* the
evidence is self-proving and attributable: the honest completer holds the
receipt+expired pair and can show exactly why it finished the wave (the § 13.48951 ranking's
strongest rank — proof of double-signing — doing its job; the one C2 break in the
candidate-2 study is closed). **C4/C5** — containment holds again for every coalition: the
loss lands on the payee that chose the referee, never on an intermediary. **C6** — the
third-party power is re-priced: the referee's worst *coalition* act now nets the coalition
0 (was +1), and its worst solo act still only forfeits its chooser's payment (§ 13.4892
finding 2, unchanged). **C9** — the pair is evidence usable by *anyone* holding it, not
just the victim; what it licenses is bounded (finish, never start — the wave-started
guard). **C12** — unchanged: the payee's defence against its own referee remains "get the
receipt *and* deliver only after it". Caveat carried over from § 13.4891: both facts are
god's-eye; a delivery-schedule treatment (who holds the pair when, forged or withheld
copies) needs the signature layer first — flagged at `DoubleSignProof` in the module.

## 13.4895 silence — the side-by-side

The capstone of the silence-recovery study (plan 13.4895): the **timeout-and-recover** rule —
commit-wins plus the § 13.488 recovery wave, plus a local per-tally timeout licence (the H1
unreserve), re-assertion on a late commit (commit outranks timeout), a per-partner capacity
**cap**, and the frozen-wave **completion licence** — set beside the rules already compared
(§ 13.487: current / corrected / commit-wins / void-wins mirror; § 13.4883: recovery;
§§ 13.489–13.4892: the two "payee decides" candidates). It is read under **both study voter
bases**: *payee-decides* (the payee the only voter, `Voters = {D}`, `CommitNeed = VoidNeed = 1`)
and *strict majority* (`Voters` = all participants, `floor(V/2)+1`). **No new runs**: every cell
cites a recorded verdict — tagged `witnessed | bounded + sim | argued | reasoning` — and the
subsection (§§ 13.48951–13.48954) that owns the analysis. This is the index and the cross-rule
contrasts, not a re-derivation; link, don't restate. The model tests and reports; adopting any
rule is the doc owners' call.

| Question | payee-decides base | strict-majority base |
|---|---|---|
| **Who can be left short, and for how long?** | **During silence — nobody**: the silent giver's reserved capacity is held, pending, nothing lost yet (H1; no value on an unratified tally — `SettledNoHonestShortS`, `SilenceConverge`, bounded + sim, § 13.48951). **One permanent silence — its payee-side partner, one unit, but only transiently.** The stranded shape (that partner's receive tally unratified while the payee is paid) is reachable and isolates to it at exactly −1 (`ProbeNoStrandSS` witnessed; `StrandOneUnitSS` / `StrandNoOtherShortSS`), then **heals** — either tally partner may record the self-proving commit set, so the short party ratifies the shared tally itself with the silence dark (`ProbeNoSilentRatifySS` witnessed, § 13.48952). *This overturns the plan's expected permanent single-break loss.* "Never permanent on one break" rests on message-connectivity (the payee→payer closing link routes around the silence) — **argued / liveness, infeasible at N = 5**, not a checked property. **Two permanent silences — the honest party cut off between them, one unit, for good** (`ProbeNoIsolatedShortW` witnessed): short only via its silent partner's own one-sided `Finalize` (`IsolatedShortByPartnerTC`), magnitude capped at 1 (`OneUnitFloorTC`), harm never leaping past a silence (the payee never short — `RemotePartyNeverShortTC` / `EdgeContainmentTC`). Where the matching +1 rests is **not pinned** by any invariant (windfall at the payer-side silence once the payer commits, or against the payee earlier — argued). C4/C5. | **Same who-is-short geometry, voter-basis-independent** (`SilenceStrandMajority` / `SilenceTwoCutsMajority`, bounded; `ProbeNoStrandSSM` / `ProbeNoIsolatedShortWM` witnessed on this base, § 13.48952). One extra outcome on this base: both silences crashing early can make the commit set **unreachable** outright — a **stall**, not a short — which changes *whether* the lift settles, not *who* ends short. |
| **The worst overlift?** | **`ReservedO = Bound + 1`**, witnessed at an **honest** giver: with `Bound = 1` it owes two units toward one partner where one was the agreed limit (`scratch-SilenceOverliftWitness`, `NoOverliftO` violated, § 13.48953). Both of its signatures were legitimate when made; only the withholder's **reveal timing** breaks the limit (`OverliftShapeO` held — every over-`Bound` state is a reassert stacked on a reused slot). The **per-party cap** bounds it: `Cap = 1` stops the attack cold (`SilenceOverliftCap`, `NoOverliftO` holds, bounded + sim). The general ceiling **excess ≤ Cap − 1** is **argued** (unit amounts, one hangable lift); **uncapped the excess is unbounded in the number of hung lifts** — the attacker's knob (argued). The cap's price: while a reversed chit can still return, its freed room is unusable (`CapNoCoexistO`) — the cap **trades overlift risk for stall risk**, the rule's cost, not a defect. Nothing is stolen (`ConvergesS` green); the overlifted pair recovers the excess through a compensating lift — **reasoning**, one-route scope. H1 / C4. | **Not modelled on this base.** The overlift study ran **payee-decides only** — all its configs are the linear route `⟨A,B,C,D⟩` with `Voters = {D}` (§ 13.48953). The accounting is a capacity-layer fact (derived exposure against `Bound`) orthogonal to the voter base, so a strict-majority rerun is expected to agree — but it is **not run**; flagged here as the study's scope, not implied. |
| **What proof remains?** | **A reverse chit never proves a lift dead.** A tally that timed out *and* whose giver then went permanently dark still **re-asserts** when the commit set returns through the live partner (`ProbeNoSilentReassertSS` witnessed, § 13.48952) — silence is indistinguishable from an outage. Only a **signed void** settles death (C9), and the rule keeps **no signed-void-on-silence action**: that certainty's permanent absence, by design. **The re-assertion is self-proving** — a late commit set is a deciding block any holder records (R25/R26); commit **outranks** timeout, so value a timeout zeroed returns (`ConvergesS` green; `scratch-SilenceRankingProbe` shows the ranking is load-bearing, § 13.48951). That is the **opposite value verdict to pure recovery's timeout-wins reading** (`RecoveryDoubleReverse`) on the *identical* reachable state — the one cross-rule divergence the capstone weighs (C8). Chits are append-only, evidence-ranked (R31); the **strongest rank is a self-proving double-sign** — a receipt+expired pair from one referee, byzantine evidence no honest referee can produce (`DoubleSignProof`), which licenses any honest party to **finish** a frozen unwind (`FinishFrozenWave`, § 13.48954; C2). Both referee facts are god's-eye — delivery-schedule questions need the signature layer first (the § 13.4891 caveat). | **Convergence and the commit-over-timeout ranking carry over**, voter-basis-independent (`SilenceConvergeMajority`, bounded + sim; `scratch-SilenceMajorityReassertProbe` witnesses the reassert is reachable on this base too, so the green is non-vacuous — § 13.48951). The **double-sign rank lives only in the candidate-2 (payee + referee timekeeper) geometry** — the payee-decides base with a referee, § 13.48954 — and has no bare strict-majority analogue in the study. |
| **What still gets stuck?** | Two permanent prices, both by design. **A timed-out lift is never *known* finished** without a signed void (C9) — the reassert witness is precisely a lift that "died" and completed anyway (§§ 13.48951–13.48952); the rule pays this to avoid a clock-void. **A re-assertion cut-off would reintroduce the deadline race, so the rule has none**: arming `ReassertCutoff` produces the straddle in one tick of skew — the give tally re-asserts just before the cut-off, the receive tally refuses just after, so the party has paid, cannot be repaid, **holds the full commit proof, and is short one unit for good** (`scratch-SilenceOverliftCutoffStraddle` witnessed; refusal permanent via monotone `now`, `CutoffRefusedStaysO`, § 13.48953) — a C8/C13 split landed on an honest party by the cut-off alone, no byzantine action, just C11 skew. *Verdict: the no-cut-off clause stays.* Under permanent silence the cap also locks new credit toward the silent partner **forever** (H1 — the isolated-party lock extended from "cannot free" to "cannot reuse", reasoning, § 13.48953). The **decision layer is unchanged** — the rule adds no new stall there. | Decision-layer stalls carry over unchanged (silent deciding voters, honest vote ties — C13, the study's standing set), plus the two-silences-crash **unreachable commit set** (a stall, § 13.48952). The **cut-off straddle ran payee-decides only** (§ 13.48953); the race is a clock / value-layer phenomenon, **argued basis-independent, not run** on this base. |

**Where the silence rule leaves the whole study: no coalition beats walk-away.** Across
§§ 13.488–13.4892 every checked coalition netted at most the walk-away default, with **one**
exception — the § 13.4892 referee + payee **ordering finding**, where a bogus `expired` starts
an unwind, a late `receipt` freezes it mid-route, and an honest intermediary is pinned
`Bal = −1` for good while the coalition nets **+1** (the one break of the walk-away pin, and of
C2 / C4 / C5 containment, in the entire study). The silence study's evidence ranking **closes
it** (§ 13.48954): the self-proving receipt+expired pair licenses honest parties to finish the
frozen wave, the route unwinds fully (`FullUnwindEvenPR`, `ColludePayerBal`: payer 0, payee 0,
intermediaries even), and the coalition nets **0**. With the fix armed, **no coalition anywhere
in the study beats walking away** — the standing the recovery / payee line (§ 13.4892) could not
reach on its own.

**Bearing, by id.** **R22 / R27** — convergence: both parties agree on a tally's value once
reconnected, whatever order the evidence arrived (`ConvergesS`, both bases). **R30** — progress:
a stalled honest giver frees its own reserved credit with no promise, vote or referee in the
trace and **no trusted clock** (`scratch-SilenceTimeoutProbe`, the minimal 3-state witness; the
guard set is giver-only, unratified tally, wave order). **R31** — the ledger is append-only
(`LedgerAppendOnlyS`); the evidence ranking rides on it. **C4 / C5** — containment holds: harm
stays on the silence's own and its partners' edges (single break heals, two breaks pin one
honest unit, the payee-remote tally never inconsistent — § 13.48952), and is **restored for the
one coalition that broke it** (§ 13.48954). **C6** — the referee's worst *coalition* act now
nets the coalition 0 (was +1); its worst *solo* act still only forfeits its chooser's payment.
**C7** — the prudence that prices the one loss: under candidate 2 the payee accepts a referee
it must trust, so when that trust is misplaced the loss lands on the party that chose the voter
set (the payee is its own nominator). **C8** — a
committed outcome is fixed in signatures: commit outranks timeout, so a re-assertion restores
value a timeout zeroed — the rule's convergence face, and the exact point where it diverges from
pure recovery's timeout-wins reading. **C9** — silence and a passed deadline never prove death;
only a signed void does, and the rule keeps none on silence (its permanent price). **C11** —
`Expire` is each party's own deadline under bounded skew; a late commit always races a timeout,
both orders reachable and checked. **C12** — a party that stalls the wave itself is short by its
own hand. **C13** — a fully-promised lift still breaks only when the votes cast cannot decide;
the silence rule adds no decision-layer stall. **C2** — the one break in the study (§ 13.4892)
is closed (§ 13.48954), and the self-proving pair makes the fix **attributable**. **H1** — the
capacity layer the value-layer siblings left off-model, priced by § 13.48953: reserve,
unreserve, reuse, re-claim — bounded per partner by `Cap`.

**Argued vs run, and the base coverage.** Convergence, progress, who-is-short and containment
ran under **both** voter bases (payee-decides `Voters = {D}`, 1/1; strict majority `Voters` =
all participants, `floor(V/2)+1`), and their verdicts are voter-basis-independent
(§§ 13.48951–13.48952). The **overlift / cap / cut-off** study ran **payee-decides only**
(§ 13.48953). The **frozen-wave fix** is specific to the **candidate-2 (payee + referee)**
geometry (§ 13.48954) and has no bare strict-majority analogue. Every verdict above is a
**bounded BFS + `-simulate`** leg or a **witnessed** probe, never exhaustive (the study
convention; an exhaustive finish is a human/CI batch job, not agent-runnable). The "single break
always heals" claim is **liveness, argued** (message-connectivity, infeasible at N = 5); the
`excess ≤ Cap − 1` ceiling and the compensating-lift recovery are **argued / reasoning** (one
hangable lift, one-route scope). No run was invented for a cell without evidence — where a base
or a layer was not modelled, the cell says so.
