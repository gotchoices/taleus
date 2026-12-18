# Recovery: reversing value after a proven double vote

**Question.** If a lift commits and a voter is later proven to have signed both commit and no-commit, can
honest parties claw the value back on the payer's side of the cheat so that the cheat, not an honest party,
ends up short? And can the cheat (or a referee, or colluders) abuse that reversal for profit?

**Setup.**
- Base rule commit-wins (a chit is good once a valid commit set attaches), plus an append-only "recovery
  chit" per tally that reverses the chit's value without the partner's signature.
- Licence: a holder who has seen both of a voter's signed votes (the "proof") may reverse tallies on the
  payer's side of that voter, payer first, one tally at a time; the cheat's payee side is never reversible.
  Proof-strength knob: `equiv-any` (default), `equiv-submajority` (double vote pivotal in the holder's view),
  `void-set` (also needs a deciding no-commit count).
- Routes: linear `A–B–C–D` (most configs), 4-node ring, 5-node ring; 3 voters at 2/3, or 4 voters at 2/2 and 3/3.
- Misbehaviour: one double-signer in every seat (intermediary, payer, payee, ring member, ring originator,
  referee with no tally); two double-signers; payer + voter colluding over a private channel; late reveal of a
  withheld vote; out-of-order reversal by a cheat (collusion config only; elsewhere only honest parties attach).
- Left out: goods off-ledger and reserved capacity (H1) are reasoning only; balances are ±1 per tally. No
  config crashes a party mid-wave. Delivery is the broadcast gossip over-approximation.

**Results.**
| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Intermediary cheat: once the wave runs, no honest party is short and the cheat ends at −1 | holds | bounded + simulation | RecoveryVoteEquiv |
| The wave runs in order, stops at the cheat, never touches the payee side | holds | bounded + simulation | RecoveryVoteEquiv and every position/abuse config |
| A reversal, a two-tally wave, the full recovered state, and both two-cheat discovery orders are reachable | witness found | simulation | scratch-ProbeNo{Recovery,Wave,FullRecovery}, scratch-RecoveryTwo{Far,Jump,Near,Full}Probe, per-position probes |
| With recovery switched off, no recovery chit ever appears (the new variable is pinned) | holds | bounded + simulation | scratch-RecoveryPinned |
| Adding recovery changes nothing in the base settlement model | holds (same verdicts as before) | complete (CommitWinsConverge); others re-found their known failures | CommitWinsConverge, CorrectedVoteEquiv, ContainN5Equiv, SettlementRefusalSplit |
| Payer cheat: nothing is reversible; payer pays what it owed | holds | bounded + simulation | RecoveryPayer |
| Payee cheat: whole chain unwinds, everyone even, payee forfeits | holds | bounded + simulation | RecoveryPayee |
| Ring member cheat: arc originator→cheat reverses, no honest member short | holds | bounded + simulation | RecoveryCircular |
| Ring originator cheat: whole ring unwinds, everyone at 0 | holds | bounded + simulation | RecoveryCircularOrig |
| 5-node ring: no honest party, remote ones included, left short | holds | simulation only | RecoveryContainN5 |
| Two cheats: the payee-most cheat bears −1, the other ends even; same final ledger whichever is found first; the boundary only moves payee-ward | holds | bounded + simulation | RecoveryTwoEquiv |
| Payer + voter collusion nets no more than walking away; honest B never stranded; −1 moves to the co-conspirator | holds | bounded + simulation | RecoveryCollude, RecoveryColludeOff |
| Withhold-then-reveal: cheat bears −1; its payee-side partner is at most 1 short transiently; remote payee never short | holds | bounded + simulation | RecoveryWithhold |
| A lift the honest votes voided stays void (2/2 counts) | fails | simulation | scratch-RecoveryDeadLiftRevive, scratch-RecoveryDeadLiftHonestRevive |
| Same, at strict majority 3/3 | holds | bounded + simulation | RecoveryDeadLiftMajority |
| A revived dead lift is billed to the cheat (−1) | holds | bounded + simulation | RecoveryDeadLift |
| All three proof-knob values keep the value-layer invariants | holds | bounded + simulation | RecoveryDeadLift, RecoveryDeadLiftSubmaj, RecoveryDeadLiftVoidSet |
| The proof knob cannot change whether a dead lift revives | argued | argued | — |
| Under `equiv-submajority` a late honest vote can withdraw the proof and strand a half-run wave | witness found | simulation | scratch-RecoveryDeadLiftStrandProbe |
| Reversing a tally twice, or a commit arriving after a reversal, changes no balance | holds | bounded + simulation | RecoveryDoubleReverse |
| Referee cheat: everyone except its nominator ends whole; the nominator bears −1; the referee's balance stays 0 | holds | bounded + simulation | RecoveryReferee |
| Referee cheat: no honest party is short after recovery | fails — expected | simulation | scratch-RecoveryRefereeShort |
| Under `equiv-any`, one late double vote licenses unwinding a lift whose honest votes alone committed it | witness found | simulation | scratch-RecoverySoundUndo |
| `equiv-submajority` and `void-set` (at exclusive counts) block that sound-lift undo | argued | argued (closed-form) | — |
| A cut-off time for recovery chits would reintroduce the deadline race and let the cheat time its reveal | argued | argued | — |
| Recovery repairs nothing after silence or an honest tie (no proof ever forms) | argued | argued | — |
| Restricting receiver-side attach to "giver is a proven cheat or unresponsive" costs nothing in every checked topology | argued | argued | — |
| Recovery inherits commit-wins' crash / two-cuts residue (parties the proof cannot reach) | argued | argued | — |

**How it fails.**
- *Dead lift revives (2/2, cheat C).* C shows B and D its no-promise; they vote no-commit, deciding void;
  honest nodes lock void. A votes commit. C's withheld commit vote arrives: {A,C} completes the commit set and
  commit-wins re-locks to commit. Recovery reverses {A,B},{B,C}: A 0, B 0, C −1, D +1.
- *Same, no cheat.* Deadline 1. B and D deadline-vote no-commit (void decided); A and C vote commit late and
  complete the commit set; the lift commits. No proof exists, nothing is reversed.
- *Referee cheat.* Referee R (nominated by C) signs both votes; {B,R} commits; every chit good. The proof
  spreads, {A,B} then {B,C} reverse, the wave stops at C. Final: A 0, B 0, **C −1 (honest)**, D +1, R 0.

**Lift-model statements.**
- C2 — under recovery, consequences land on the cheat at the chit layer in every checked case except the referee (nominator pays); summary, no new run.
- C3 — collusion moves the −1 between conspirators only; honest partner B never left holding it: held (bounded).
- C4 — held for every participant-cheat seat; referee case the honest nominator is short, read as accepted risk: ambiguous.
- C5 — held, remote parties included (`RemoteBalances`, `RemoteNeverShort`); referee case: nobody past the nominator short.
- C6 — two double-signers cannot push the settled loss onto an honest party: held (bounded); referee: the nominator answers for it.
- C8 — decision converges; final ledger same in either discovery order: held (bounded). Sharp edge: a voided lift can still commit at non-exclusive counts.
- C12 — a party that stalls the wave harms only itself: transient checked, permanence argued (deferred to silence topic).
- C13 — recovery adds no decision-layer stall and fixes none; adds one value-layer stall (`equiv-submajority` stranded wave).
- R20 — extended: the payer side claws back a late flip's value.
- R24 — vote count still settles the chit; recovery licensed by proof, not a new count: held.
- R25 / R26 — load-bearing: the self-proving commit block is why payee-side chits stand.
- R27 — proof travels like any signature set; the wave runs payer→payee, opposite the commit's spread.
- H1 — reasoning only (reserved capacity under withhold and in the cut-off argument).

**Caveats.**
- "Holds" means bounded BFS (stopped on a timer, depth 10–14) plus simulation, on 4–5 nodes. Only `CommitWinsConverge` is complete; `RecoveryContainN5` is simulation only.
- The headline `SettledNoHonestShort` is conditioned on "the wave has fully run". In states where it never finishes (stalls, the `equiv-submajority` strand) it is vacuously true. Probes show the finished state is reached. The unconditioned form fails by design in transients (payee before its tally commits; a giver mid-wave).
- At N = 5, decision-layer `Atomicity`/`Containment` are not checked, only balances. All "gains" are chit-layer balances; goods and reserved capacity are outside the model.
- Referee: `XBearsAmount` cannot apply (no tally); `RecoveryReferee.cfg` checks `NominatorBears`/`OthersWholeRef` and omits `SettledNoHonestShort`.
- The 13.4882 probe table is "recorded from the modelling runs, not re-run here" (body line 362). The sound-undo rows for the other knobs, the cut-off, the silence non-fix, the attach restriction and the crash residue are argued only; the threshold middle (`CommitNeed + VoidNeed = V + 1`) is untested.
- `RecoveryVoteEquiv.cfg` does not check `BoundaryMonotone` or `ReversedStaysReversible`, though body line 653 says `BoundaryMonotone` holds in "every config".
- Body disagreements: `RecoveryPayer` is "bounded + sim" (line 180) vs "bounded" (line 604); line 301 says "two rare-state sims noted" but only one is marked rare.
- The side-by-side tables (lines 708–776) add no runs; the companion table is payee-decides material.


## Independent audit (2026-12-08)

A second, much smaller model written from the rule's wording, not from `Recovery.tla`, to check the recovery and
payee-decides results with a stricter test. Model: [`../audit/AuditRecovery.tla`](../audit/AuditRecovery.tla);
runs: [`../audit/run.sh`](../audit/run.sh) (one `.cfg` per run, written by the script).

**What it assumes.** Nodes `1..N` in value order (1 = payer, N = payee; a ring adds the tally N→1). Every promise
is given. Any signature may reach anyone at any time, or never. Nobody is ever obliged to act, so every reachable
state is also a place where some parties have stopped for good. A cheater knows every signature and may record or
reverse a chit on either end of its tallies, selectively. An honest party acts only on signatures it holds, and
reverses only a tally where it is the giver. A recorded chit shows the partner the signatures behind it
(`Carry`). Value of chits only: no goods, no credit limits, no later default.

**The test.** `NeverStuckShort`: in every reachable state, each honest party is at or above where it started
(payer −1, others 0) **or can fix that alone, now, with evidence it holds**. This is stronger than
`SettledNoHonestShort` above, which looks only at states where the wave has finished. `PaidArrives`: an honest
payer that has paid implies an honest payee that is paid or can collect alone.

| Run | Case | Result | Search |
|---|---|---|---|
| `base4` | payment, 4 parties, voters 1–3 need 2, relay 3 double-votes | holds | complete, 18,239 states |
| `ring4` | ring of 4, member 3 double-votes | holds | complete, 22,585 |
| `ringorig4` | ring of 4, originator double-votes | holds | complete, 34,265 |
| `collude4` | payer and relay 3 both cheat | holds | complete, 14,410 |
| `two5` | 5 parties, two double-voting relays | holds | complete, 618,640 |
| `two5global` | as `two5`, boundary from double votes anywhere (tess's rule) | holds | complete, 781,504 |
| `two6`, `two6global` | as above, 6 parties | nothing found | stopped at 15 min, 11.7 M / 13.0 M states |
| `payee4` | payee sole voter, payee cheats | holds | complete, 354 |
| `payee5col` | payee and a relay cheat | holds | complete, 1,193 |
| `payeepaid5` | payee honest, two cheating relays; also `PaidArrives` | holds | complete, 35 |
| `payeering4` | ring, originator decides and cheats with a member | holds | complete, 514 |
| `nocarry4` | as `base4`, but a chit does not show its proof | **fails** | counterexample, 39 states |
| `pivotal4` | as `base4`, but a double vote counts only if decisive in the holder's view | **fails** | counterexample |
| `paid4` | `PaidArrives` under voting | **fails** | counterexample |
| `probe-*` | must fail: two good chits really reversed; someone really short for a while | witness found (all 7) | |

**What it adds.**
1. **A chit must carry its proof.** Without that (`nocarry4`), an honest party's partner records or reverses
   against it and the party cannot answer: stuck short. R27 says this for commits; a reversing chit needs it too.
2. **Any double vote must count as proof, not only a decisive one** (`pivotal4`). The payer holds votes 1 and 3,
   sees 3 double-signed and reverses against relay 2. Relay 2 also holds its own commit vote, so 3 was not
   decisive in its view, and it may not reverse its own give: stuck short. This is the same shape as the
   `equiv-submajority` stranded wave above.
3. **Only the giver needs to reverse.** The runs pass with honest parties reversing only where they gave value.
   Either-endpoint attach (left open above) is not needed for this guarantee.
4. **Under voting, a paid payer does not mean a payee that can collect** (`paid4`): the payer may hold a deciding
   set the payee lacks until someone forwards it. Temporary if signatures keep moving, but the payee cannot act
   alone. Under payee-decides it holds (`payeepaid5`): the payee holds its own commit.
5. **The network-wide view made no difference** at 5 parties (`two5` vs `two5global`).

**Not covered.** Referees as voters, the timekeeper receipt (only tess's theft witness was re-run), silence and
timeouts, overlift and credit limits, goods, and a cheater who later defaults.

**Tess's witnesses re-run (5 of 5 reproduce):** the referee-plus-payee frozen-wave theft (`ProbeNoFrozenShort`),
the honest nominator left paying (`RecoveryRefereeShort`), and full recovery reached in `PayeeEquiv`,
`RecoveryVoteEquiv` and `RecoveryTwoEquiv`.

## Configurations

  The 13.488 **recovery module** (`Recovery.tla`, `EXTENDS Settlement`) adds the fourth
  settlement candidate as a *layer*, not a classifier arm: commit-wins chits plus an
  append-only recovery chit (one new variable, `recov`; every inherited action wrapped
  with `UNCHANGED recov`) that lets a holder with proof of equivocation reverse the value
  of the tallies on the **payer's side of the equivocator**, payer-first, stopping at the
  cheater. Derived value layer (`Giver`/`Receiver`/`Bal`/`Intended`), proof knob
  (`RecoveryProof`), positional reversible set (`XStar`/`ReversibleEdges`/`WaveReached`),
  and `RSpec` over `varsR`. Configs (see below):
  - `RecoveryVoteEquiv` — the headline: linear lift `⟨A,B,C,D⟩`, one equivocating
    intermediary `C`: `SettledNoHonestShort` (nobody honest ends short once the wave has
    run) and `XBearsAmount` (the cheater bears the amount) hold (bounded BFS + simulation),
    with geometry/wave-order guards and vacuity probes (`scratch-*.cfg`, kept in-tree).
  - the 13.4881 **position configs** (`RecoveryPayer`/`RecoveryPayee`/`RecoveryCircular`(+
    `Orig`)/`RecoveryContainN5`/`RecoveryTwoEquiv`) — every seat the cheater can hold, plus
    the boundary-monotonicity convergence claim.
  - the 13.4882 **abuse configs** (`RecoveryCollude`/`RecoveryWithhold`/`RecoveryDeadLift`
    (+ proof-knob cfgs)/`RecoveryDoubleReverse`) — byzantine uses of the recovery chit.
  - the 13.4883 **referee config** (`RecoveryReferee`) — the cheater is a referee with no
    route position, anchored at its nominator's seat via the `Nominator` map (a defaulted

---

*The sections below are the detailed records written with each run.*

## 13.488 recovery — the offender's position decides

The fourth settlement candidate: **commit-wins at the chit layer plus an append-only
recovery chit**. A lift chit is good the moment a valid commit set attaches (no recovery
window); the ledger on a tally is append-only; and a holder with **proof of equivocation**
(some voter signed both `C` and `NC`) may attach a recovery chit that *reverses the value*
of the original — without its partner's signature — on the tallies that lie on the
**payer's side of the equivocator**, in a wave that starts at the payer and stops at the
cheater. Modelled additively in `Recovery.tla` (`EXTENDS Settlement`, one new variable
`recov : [TallyEdges → BOOLEAN]`, monotone `FALSE → TRUE`; every inherited action wrapped
with `UNCHANGED recov`); the base chit rule is `RefusalRule = "commitwins"` — recovery is
the extra `recov` layer, **not** a fifth `Classify` arm. (Recorded choice: the alternative
base is `"corrected"`, and whether the equivocator's own `C` should count toward the chit
it later proves false is revisited with the proof-strength sweep in the abuse/write-up
tickets.) The value layer is derived, not stored: on polyline `p` the giver of edge
`{p[i], p[i+1]}` is `p[i]`; `Bal(n)` sums ±1 per incident tally whose chit is good
(`edge = "commit"`) *and* not reversed; `Intended` is −1 payer / +1 payee / 0 else;
`NoHonestShort == ∀ honest n : Bal(n) ≥ Intended(n)`.

**`NoHonestShort` is deliberately checked as `SettledNoHonestShort == WaveDone ⇒
NoHonestShort`** (`WaveDone`: every chit good and every reversible tally reversed), not as
a bare state invariant — three reachable transients break the bare form by design, none of
them damage: the payee sits at `0 < +1` until its own tally commits (including the clean
all-void outcome); a party's payee-side tally can commit before its payer-side one
(settlement is per-tally); and **mid-wave, the honest giver whose payer-side tally was just
reversed is short until it reverses its own payee-side tally** — which is exactly the
wave-order gate `WaveReached`, and the partial-recovery boundary: a party that stalls
there (offline or by choice) harms only itself; the payer and payee of this config are
structurally floored at their intended outcomes (one incident tally each), so no *remote*
honest party is ever the one left off-balance. The fuller silence analysis is the sibling
ticket `tallynet-formal-silence-recovery`.

### RecoveryVoteEquiv — one equivocating intermediary: NO VIOLATION (bounded + simulate), damage lands on X

Linear lift `⟨A, B, C, D⟩` (payer `A`, payee `D`), `Voters = {A, B, C}` (every voter a
participant), strict majority 2/3, `Byzantine = {C}` with `AllowVoteEquiv = TRUE`,
deadline quiescent, `RecoveryProof = "equiv-any"`, `RecoveryEnabled = TRUE`. **Geometry
note (a deviation from the ticket sketch, argued in the module comment):** the equivocator
is `C` at route position 3, *not* `B` — with `X = B` the payer side holds a single tally,
so the mandated "wave passed on at least once" witness (`ProbeNoWave`, two tallies
reversed) could never fire. With `X = C` the payer side is `{A,B}, {B,C}` (two reversible
tallies — the wave runs and is passed on by the honest intermediary `B`) and the payee
side is `{C,D}` (never reversible — the wave stops at `X`).

Verdicts (TLC 2026.12.03, 4 workers, 2.7 GB heap, `-fpmem 0.5`, local-disk `-metadir`
under `/var/tmp/tlc`; **no `ExploreFrontier`** — `AttachRecovery` stays live after every
decision locks, so "all decided" is not a frontier, the `Refinalize` hazard again):

- **`SettledNoHonestShort` (the headline) and `XBearsAmount` (`WaveDone ⇒ Bal(X) = −1`):
  NO VIOLATION** — bounded BFS chunk, 62.9 M states generated / 16.7 M distinct, frontier
  depth 14 when stopped (9.3 min), plus simulation `-depth 80`, 9.9 M states / 47.8 k
  traces (5 min). Alongside: `TypeInvariantR`, `VoidSafety`, and the three wiring guards
  `GeometryInv` (`ReversibleEdges` is exactly the payer side once the double vote exists,
  empty before), `WaveOrdered` (`{B,C}` reversed only after `{A,B}`),
  `PayeeSideNeverReversed` (`{C,D}` never reversed — the stop at `X`, which a geometry bug
  would convert into `X` made even and the payee short). Action properties
  `RecoveryStable` (reversal is append-only) and `CommitStable` (the recov layer never
  un-commits a decision) hold over the same runs.
- **Non-vacuity — all three probes VIOLATED in under a second each** (scratch
  `scratch-Probe*.cfg` under `RSpec`/`-simulate`): `ProbeNoRecovery` (a recovery chit
  really attaches; 5.1 k states), `ProbeNoWave` (two tallies reversed — the wave moved;
  2.3 k states), `ProbeNoFullRecovery` (the full headline state — equivocation produced,
  every chit good, wave fully run — is reached; 3.6 k states). The green verdicts above
  are conditioned on exactly that antecedent, so without these witnesses they would be
  vacuous.
- **The add-a-variable pin check: recov is pinned by every inherited action** — with
  `RecoveryEnabled = FALSE` (`scratch-RecoveryPinned.cfg`), `ProbeNoRecovery` **HOLDS**
  (recov never moves) and `RecoveryStable` holds: BFS chunk 68.2 M generated / 17.9 M
  distinct, frontier depth 13 (4.8 min), plus 31.7 M simulated states / 155 k traces.

The wave, in plain words (the 48-state `ProbeNoFullRecovery` witness): all four parties'
promises circulate (`C`, byzantine, promise-equivocates to deliver its `P`); `C` signs
**both** `C` and `NC` vote faces; `B` — holding `C`'s refusal face before the promise set
completed — refuse-votes `NC`; `A` votes `C`. The commit quorum `{A, C}` forms **with the
equivocator's `C` pivotal**, every chit goes good (`A`, `B`, `D` lock commit; all three
tally records read commit — the payee is paid on evidence, R25/R26). Both of `X`'s vote
faces reach `A`: `A` now *holds proof* that `X` signed both ways, and attaches a recovery
chit to `{A,B}` — the tally where `A` gave value. The proof and the reversal reach `B`,
now short on its payer side; `B` attaches the recovery chit to `{B,C}` — the wave passed
on. It stops there: `{C,D}` is on the payee's side of `X` and is never reversible. Final
balances: `Bal(A) = 0` (its payment came back), `Bal(B) = 0` (reversed on both sides —
even), **`Bal(C) = −1` — the equivocator gave value on `{C,D}` and never receives it
back: X bears the amount**, `Bal(D) = +1` — the payee keeps the payment.

Boundary facts carried by the model's structure and checked guards: a holder with only
one of `X`'s faces has no proof (`HasProof` reads `held[n]`, so the wave cannot outrun
delivery); a recovery chit attached before the chit is good is harmless (`Contribution`
is already 0 for a non-commit edge — the "reviving a dead lift" boundary the abuse ticket
builds on); a second attach on the same tally is a no-op (`recov` monotone + the
`¬recov[e]` guard); and `X` itself never attaches here both because its giving tally
`{C,D}` is not reversible (the protocol claim, checked by `GeometryInv` /
`PayeeSideNeverReversed`) and because `AttachRecovery` is restricted to honest nodes in
this ticket — byzantine *use* of recovery chits is `tallynet-formal-recovery-abuse`.

**Additivity regression — Settlement untouched in behaviour** (its only edit is two
pointer comments): `CommitWinsConverge` **exhaustive with the exact 13.486 counts**
(13,925 generated / 3,646 distinct / complete depth 17, all properties hold);
`CorrectedVoteEquiv` and `ContainN5Equiv`: `Atomicity` **still VIOLATED** (`-simulate`,
seconds); `SettlementRefusalSplit`: `Atomicity` **still VIOLATED at depth 14** (BFS,
14 s). All four match their recorded verdicts.

**Bearing, by id.** **C4/C5** — `SettledNoHonestShort` is their statement at the value
layer: once the chits stand and the wave has run, no honest party ends with less than it
bargained for, and the harm lands on the cheater's own balance (`XBearsAmount`) — on this
topology even the *transient* short (mid-wave `B`) is the cheat's direct partner. **C8** —
sharpened beyond commit-wins: the *decision* layer still converges to commit, and the
*value* layer adds that the committed outcome's damage is repositioned onto `X`; the
payee-side chits stand (a complete valid commit set prevails — the double vote alone never
manufactures a chit). **C13** — untouched: recovery adds no new stall (where no proof and
no commit form, everything pends as before). **R20** — extended above the equivocator
budget: where corrected splits permanently and commit-wins heals to a late uniform commit
*at the cheat's chosen time*, recovery lets the payer side claw the late flip's value
back — the overlift exposure 13.487 flagged is bounded by reversal instead of borne.
**R24** — the vote-count rule still settles the chit; the recovery chit is licensed by
*evidence of its violation* (a double vote), not by a new count. **R25** — unchanged and
load-bearing: the self-proving commit block is what makes the payee-side chits stand.
**R27** — the proof propagates exactly like any signature set (the wave moves at gossip
speed, `HasProof` over `held`); who the proof reaches remains the delivery-tier question.

Open here, resolved in later tickets: byzantine recovery abuse (double reversal, reviving a
dead lift, `X` attaching chits) is § 13.4882; referee equivocators, the proof-strength
sweep (`"equiv-submajority"`/`"void-set"`), and **the side-by-side comparison** are
§ 13.4883 below. Cycles and multi-equivocator placement were owned by
`tallynet-formal-recovery-positions` and are § 13.4881 below.

### 13.4881 recovery positions — payer, payee, rings, and two cheats

Every other position the offender can sit in, plus multiple offenders, plus the
convergence claim: **new evidence only ever moves the repair boundary toward the payee,
so no reversal ever has to be undone, whatever order the offenders are discovered in.**
Five new configs over a generalised `Recovery.tla`; the 13.488 headline above was re-run
after the operator changes and its verdict is unchanged (regression row below).

**The operator generalisation** (all in `Recovery.tla`; no new variable):

- **`RIdx(e) == Pos(Giver(e)) + 1`** — a tally's *receiver index*: where along the value
  flow it delivers (2…Len on a polyline, 2…Len+1 on a ring — the wrap edge delivers at
  the END of the flow, Len+1). This replaces the old `Pos(Receiver(e))` comparison, which
  is the **ring-wrap bug**: the wrap edge's receiver is the originator at sequence
  position 1, so the naive form scores it *below every boundary* and would wrongly
  reverse it on any ring. Each ring config pins its expected `ReversibleEdges` in the
  module comment (the `RemoteEdges` discipline), so a wrong wrap is caught by inspection
  too.
- **`BoundaryPos(x)`** — an equivocator's dividing point. One special case: a **cycle's
  originator is both payer and payee**, and when *it* equivocates the boundary is its
  payee identity, `Len + 1` — everything is on the payer's side (the plan's explicit
  case). `XStarPos` is the **max** of `BoundaryPos` over the proven-equivocator set
  (sentinel `0`, below the payer, while the set is empty), and
  `ReversibleEdges == { e : RIdx(e) <= XStarPos }`.
- **`BoundaryMonotone == [][XStarPos' >= XStarPos]_varsR`** — the convergence claim as an
  action property. Faces are never removed and `held` only grows, so the equivocator set
  only grows and its max only moves payee-ward; a model that took the min, or recomputed
  off a shrinking set, would have to *undo* reversals when a nearer-to-payee offender
  surfaced late. Checked in every 13.4881 config. Its state-invariant companion
  **`ReversedStaysReversible`** (`recov[e] => e ∈ ReversibleEdges`) holds because the
  reversible set only grows; together with `RecoveryStable` (append-only `recov`) these
  three are the "no repair is ever rolled back" guarantee.
- **`AttachRecovery` widened to either honest endpoint** (`n ∈ e`, was `n = Giver(e)`),
  and `WaveReached` restated per edge (first edge of the flow, or the edge one step
  payer side already reversed — the same relation as before, no longer giver-centric). The
  tally is one shared record either partner may write (the `Finalize`/`Refinalize`
  precedent), and the giver is not always available: the first edge of a ring whose
  **originator** equivocates is given by X itself, and an edge **between two
  equivocators'** positions can have a byzantine giver — in both, the honest *receiver*
  attaches, against its own balance, because the protocol says the payer's side unwinds.
- **Cycle value semantics**: on a ring every member pays one unit and receives one, so
  `Intended` is 0 for everyone and `Payee` is the originator.

**The position table.** All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk
`-metadir` under `/var/tmp/tlc`, **no `ExploreFrontier`** (commit-wins base); "bounded"
is a BFS chunk stopped on a timer with the frontier depth noted, "+ sim" a
`-simulate -depth 80` sweep. Every config checks `TypeInvariantR`,
`SettledNoHonestShort`, `ReversedStaysReversible`, `VoidSafety` and the properties
`RecoveryStable`, `CommitStable`, `BoundaryMonotone`, plus the per-config geometry/wave
guards and balance pins named below. **NO VIOLATION anywhere; every wave probe VIOLATED
(= witnessed) in seconds.**

| Config | X sits as | Does the wave run? | Who bears the amount | Verdict |
|---|---|---|---|---|
| `RecoveryPayer` | the payer (pos 1) | **no — correctly**: no tally lies on the payer's side of the payer, `ReversibleEdges = {}` always (`GeometryInvPayer`), `ProbeNoRecovery` *holds* | X pays what it always owed: `Bal = −1 = Intended(payer)`, no reversal (`XBearsAmount`, trivially) | bounded (10.5 M gen / 2.9 M distinct, depth 12, 4 min) + sim (2.5 M / 12.2 k traces) |
| `RecoveryPayee` | the payee (pos 4), a voter | **full chain** — all three tallies reverse, the lift unwinds | X forfeits its receipt: `Bal(X) = 0` against intended +1; *everyone* ends even (`FullUnwindEven`), the payer gets its money back | bounded (6.9 M / 2.0 M, depth 12) + sim (1.3 M / 6.4 k); probe 1.7 k states |
| `RecoveryCircular` | ordinary ring member (pos 3 of ⟨A,B,C,D⟩) | the **arc** originator→X (`{A,B},{B,C}`); `{C,D}` and the wrap `{D,A}` stand | X at −1; the **originator ends +1** (outgoing reversed, incoming wrap stands) — `RingMemberBalances`; `NoHonestShort` holds (ring `Intended` = 0) | bounded (6.5 M / 1.9 M, depth 12) + sim (1.1 M / 5.3 k); probe 2.0 k states |
| `RecoveryCircularOrig` | the **ring originator** (boundary Len+1 = 5) | **the full ring**, wrap included — receiver `B` starts the wave on `{A,B}` (its giver is X itself); start and stop coincide at X with no deadlock | nobody: the lift fully unwinds, every party at 0 (`FullUnwindEvenOrig`) — X paid itself, every honest member even | bounded (9.5 M / 2.7 M, depth 12) + sim (1.2 M / 5.6 k); probe 2.8 k states |
| `RecoveryContainN5` | ring member on the **containment topology** (N = 5, `RemoteEdges = {{E,A}}` non-empty, pinned) | the arc `{A,B},{B,C}`; the three payee-side tallies incl. the wrap stand | X at −1; **neither remote endpoint is left short** (`RemoteBalances`: E = 0, A = +1) — where the corrected rule *split* a remote party (§ 13.45), recovery leaves every honest party whole | simulate (1.4 M states / 4.1 k traces, 5 min; BFS impractical at N = 5, the 13.45 note); probe 15 k states |
| `RecoveryTwoEquiv` | **two equivocators**: payer-side B (pos 2) + nearest-to-payee D (pos 4), non-adjacent | up to the **payee-most** boundary (`{A,B},{B,C},{C,D}`; `{B,C}` attached by its honest receiver — its giver is the other cheat) | the nearest-to-payee equivocator D (−1); **the payer-side equivocator B ends even** (`UpstreamEquivEven`) — its own double vote adds nothing once D is produced (`GeometryInvTwo` pins the boundary per produced-set) | bounded (7.3 M / 2.1 M, depth 11, 4.5 min) + sim (0.9 M / 1.9 k traces) |

A note on the decision layer at N = 5: like `CommitWinsContainN5` (§ 13.486),
`RecoveryContainN5` does **not** check `Atomicity`/`Containment`/`EdgeContainment` as
state invariants — the commit-wins base *admits* the transient remote decision split and
heals it (`CommitStable` + the recorded `ProbeNoFlip` witness); the `recov` layer never
touches `decision`. Recovery's containment claim lives at the **value** layer, and that
is what `SettledNoHonestShort`/`RemoteBalances` check: once the chits stand and the wave
has run, no honest party — remote parties included — is left short. The ticket asked for
the inherited decision-layer invariants; this deviation is deliberate and inherited from
the 13.486 treatment, not a weakening introduced here.

**The two-equivocator both-orders trace, in plain words.** The adversarial order first
(each stage is a checked reachability witness, violated from its own scratch config in
seconds): *farthest first* — B signs both vote faces; its proof reaches A; the boundary
is position 2, only `{A,B}` is reversible, and A attaches the recovery chit there
(`ProbeNoFarFirst`, 24 k states). Then D signs both faces: **the boundary jumps to
position 4** — `{A,B}` *stays reversed* (it is still inside the grown reversible set) and
`{B,C}`, `{C,D}` become newly reversible with nothing rolled back
(`ProbeNoBoundaryJump`, 3.2 k states). C — holding D's two faces — attaches on `{B,C}`
(receiver side; the giver is the other cheat) and then on `{C,D}`, and the wave is done.
*Nearest first* — D's faces land before B ever double-votes: all three tallies are
reversible at once, the wave runs `{A,B}`, `{B,C}`, `{C,D}` in order and completes with
`ProducedEquivs = {D}` (`ProbeNoNearFirstDone`, 880 k states); B's later double vote
moves nothing (the max is unchanged). **Either way the quiescent state is the same**,
pinned exactly by the invariant `FinalPinnedTwo` over every path that reaches it
(`ProbeNoBothFull` witnesses reachability): `recov` = exactly the three payer-side
tallies, balances A 0, B 0, C 0, **D −1**, E +1. `BoundaryMonotone` held as an action
property over all bounded + simulated runs — the boundary never moved payer-ward.

**Regression** (mandatory after the operator changes): `RecoveryVoteEquiv` — **NO
VIOLATION**, bounded BFS 23.9 M generated / 6.6 M distinct, frontier depth 13 (5 min),
plus sim 4.7 M states / 22.9 k traces; all three probes re-VIOLATED (0.9 k / 2.9 k /
1.6 k states); the pinned run (`RecoveryEnabled = FALSE`) re-HOLDS `ProbeNoRecovery`
(34.8 M / 9.3 M, depth 13). `Settlement.tla` was not touched by this ticket, so the base
configs stand on the 13.488 additivity regression.

**Bearing, by id.** **C4/C5** — extended to every position: whichever seat the cheater
holds, the recovered steady state leaves no honest party short of its intention, and the
damage lands on the cheater's own balance (intermediary/ring member/nearest-of-two: −1;
payee: forfeited receipt; payer: it pays what it owed). **C6** — unchanged: two colluding
voter-equivocators can still *stall* or *steer* the vote, but `RecoveryTwoEquiv` shows
they cannot shift the settled loss onto an honest party — the payee-most cheat absorbs
it. **C8** — the outcome stays fixed and consistent: the decision layer converges to
commit as in 13.486, and `FinalPinnedTwo` adds that the *value* endpoint is unique — the
same final ledger whatever the discovery order. **C12** — the stalling shape at the recov
layer: a party that refuses to pass the wave on harms only itself (the mid-wave transient
is the stalled party's own short, `WaveReached`'s gate; the silence ticket owns the full
analysis). **C13** — still untouched: recovery adds no new stall; `RecoveryPayer` shows
the degenerate case where there is nothing to repair and nothing pends on it. **R20** —
the reversal wave is the voters'-evidence rule carried past settlement: the payer side
claws back exactly the value a proven double vote moved, bounded by the cheat's position.
**R24** — honest voters may still disagree en route (refuse-votes and provisional voids
appear in these runs); the boundary is set by *proof*, not by the disagreement. **R25** —
load-bearing in every config: the self-proving commit block is why the payee-side chits
stand, including the whole route when X is the payer (nothing reverses) and nothing at
all when X is the payee (everything reverses *despite* the valid commit set — the chits
are good; their *value* is what the recovery chit reverses). **R27** — self-interest
still propagates: the giver of each reversible tally gains by attaching; the two spots
where the *receiver* must act against its narrow interest (first ring edge under a
cheating originator; the edge between two cheats) are now explicit in `AttachRecovery`'s
either-endpoint rule — a party that declines there harms only itself (C12 again).

### 13.4882 recovery — can it be abused?

The recovery chit (§ 13.488) reverses value on evidence of a double vote. **Can a cheat
turn that reversal into a profit, or push the loss onto an honest party?** Four byzantine
*uses* of recovery, each a module over the generalised `Recovery.tla` from § 13.4881, each
judged against one ground rule the ticket fixes: **a trick is an *attack* only if the
cheat nets MORE than it would by simply walking away** — taking whatever it got and
letting the lift void. Walk-away is the baseline; "no better than plain default" is a
pass, not a finding. Two things stay **outside the model and are flagged *reasoning*
wherever the prose leans on them: goods** (whether the payer actually received value worth
+1 off-ledger — the collusion and dead-lift cases) and **reserved capacity** (**H1** — what
a partner releases when a lift merely *looks* committed — the withhold case). TLC pins the
chit-layer ledger balances only; the value-layer story is argued, not checked.

**The colluders' reach** (the ticket's "a collusion config must say what the cheats can
send where") is stated in full in `RecoveryCollude.tla` and is the widest any abuse case
gets:

- the **inherited** byzantine broadcast — `ByzEquivocate`/`ByzVoteEquivocate` push both
  signature faces to route-adjacent peers, and `Push` offers a byzantine held set to any
  peer (nothing new);
- **`ColludeShare`** (new) — the conspiracy's side channel: either colluder merges the
  other's held set directly, with no message and no honest relay, because the payer `A`
  and the equivocator `C` are *not* route-adjacent and a real conspiracy is not forced
  through honest gossip (monotone `held` growth, so every inherited monotonicity argument
  survives);
- **`ByzAttachRecovery`** (new) — a byzantine endpoint attaches a reversal to a tally it
  is party to, **out of wave order** (a cheat does not queue). Its guards are *what the
  partner can verify*, not byzantine politeness: the chit must carry a double-vote proof
  of some participant `x`, and the tally must lie on the payer's side of `x`
  (`RIdx(e) <= BoundaryPos(x) <= XStarPos`, which is what keeps
  `ReversedStaysReversible` — a byzantine attach can jump the queue but never cross the
  boundary). Because the chit carries the proof, accepting it **delivers `x`'s two vote
  faces into the partner's held set** — validating the chit *is* seeing the proof.

**The four modules** (all `EXTENDS Recovery`, linear `⟨A,B,C,D⟩` unless noted,
commit-wins base, `RecoveryProof = "equiv-any"` unless swept, `RecoveryEnabled = TRUE`;
**no `ExploreFrontier`** — `AttachRecovery` stays live after every decision locks):
`RecoveryCollude` (`CSpec = RSpec` + `ColludeShare` + `ByzAttachRecovery`,
`Byzantine = {A, C}`); `RecoveryWithhold` (`RSpec`, **no new action** — the late reveal is
`ByzVoteEquivocate` injecting each face as its own message plus nondeterministic delivery,
`Byzantine = {B}`); `RecoveryDeadLift` (`RSpec`, `Voters = {A,B,C,D}` — all four,
`Byzantine = {C}`, counts deliberately non-exclusive 2/2); `RecoveryDoubleReverse`
(`LSpec`, which adds a per-tally append-only `ledger` variable **in this module only** —
the base configs keep the boolean `recov`).

**The abuse table.** All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk
`-metadir` under `/var/tmp/tlc` (since deleted), **no `ExploreFrontier`**; "bounded" is a
BFS chunk stopped on a timer with the frontier depth noted, "+ sim" a `-simulate -depth 80`
sweep. Every config checks `TypeInvariantR`, `SettledNoHonestShort`, `XBearsAmount`,
`ReversedStaysReversible`, `VoidSafety` and the properties `RecoveryStable`,
`CommitStable`, `BoundaryMonotone`, plus the per-config geometry/wave guards and balance
pins named below. **NO VIOLATION anywhere; every witness probe VIOLATED (= reached) in
seconds, bar the two rare-state sims noted.**

| Case | The attack | Cheat's gain vs plain default | Honest party exposed, and by how much | Verdict |
|---|---|---|---|---|
| **Collude** (`RecoveryCollude`, `Byzantine = {A,C}`) | the payer `A` and voter `C` collude: `C` equivocates, the lift commits (goods to `A` — *reasoning*), `A` reverses its own payer-side tally `{A,B}` to claw the value back | **none**: coalition pinned at exactly **−1** once settled (`ColludePinned`); `ColludeGainBounded` = `≤ 0` the walk-away baseline. Value layer (*reasoning*): with goods worth +1 to `A`, net 0 = plain take-the-goods-and-default | **none at steady state**: `B` ends even; recovery shifts the −1 **from `A` onto the co-conspirator `C`**, never onto honest `B` (`ColludeNoStrand`: `B` holds the proof the instant any reversal touches its tallies) | bounded (5.99 M gen / 1.86 M distinct, depth 11) + sim (370 k checked / 1.7 k traces). Contrast `RecoveryColludeOff` (`RecoveryEnabled = FALSE`): bounded (26.9 M / 7.6 M, depth 11) + sim (6.5 M / 28.3 k) |
| **Withhold-then-reveal** (`RecoveryWithhold`, `Byzantine = {B}` = `X` at pos 2) | `X` signs both vote faces, lets the lift *look* committed (partners release capacity — **H1**, *reasoning*), then reveals the second face long afterward (a late delivery of an old signature) | **none**: `X` bears **−1** (`XBearsAmount`, `WithholdFinalPinned`); the late proof only licenses reversal on `X`'s payer side (`{A,B}` alone — `GeometryInvWithhold`) | `Y = C` (the payee-side direct partner) is at most **one unit** below intention in *any* reachable state (`YLossBounded`, a bare state invariant), whole at quiescence; the remote payee `D` is **never short** (`RemoteNeverShort`: `Bal(D) ≥ 0`) — no cascade past `Y` | bounded (4.55 M / 1.35 M, depth 11) + sim (440 k / 2.1 k traces) |
| **Revive a dead lift** (`RecoveryDeadLift`, `Voters = {A,B,C,D}`, `Byzantine = {C}`, 2/2) | honest `B` and `D` refuse-vote `NC` (the honest votes killed it), then `X = C`'s withheld `C` completes `Cset = {A,C} = CommitNeed`; commit-wins checks commit first and `Refinalize` re-locks void → commit | **none**: the revived lift repairs to `X` at **−1** (`ReviveRepairPinned`), strictly less than walking away (0) | **none at steady state**: `A` and `B` end whole; the revival's cost lands on `X` | bounded (7.74 M / ~1.6 M, depth 12) + sim (676 k / 3.0 k traces). `DeadStaysDead` is **VIOLATED at 2/2** (the finding, below) and **HOLDS at 3/3** (`RecoveryDeadLiftMajority`: bounded 3.99 M / 1.19 M, depth 11 + sim 336 k / 1.5 k) |
| **Double reversal / late commit** (`RecoveryDoubleReverse`, `ledger` layer) | a tally reversed **twice** (two payer-side holders race), and a **commit arriving at an already-reversed tally** (orig entry lands after a reverse entry) | **none**: both are **no-ops**. `ReverseIdempotent` (ledger-derived balance = recov-derived balance in every state); `RedundantReverseNoBalChange` (the redundant attach moves nobody); a late orig does not un-reverse | **none**: reversal is idempotent and permanent, so neither multiplicity nor late commit changes any balance | bounded (3.46 M / 1.02 M, depth 11) + sim (332 k / 1.6 k traces) |

**The dead-lift proof-knob sweep.** The ticket expected the proof-strength knob
(`RecoveryProof`) to govern whether a dead lift can be revived. It does **not** — see the
first analytic finding below. The sweep runs the full value-layer invariant set under each
knob value; all three legs **HOLD** (`DeadStaysDead` is not in this list — it is a
decision-layer property the knob cannot touch), and the knob's only observable effect is at
the value layer, on proof monotonicity:

| Knob (`RecoveryProof`) | Value-layer invariants | Proof behaviour | Run |
|---|---|---|---|
| `"equiv-any"` (`RecoveryDeadLift`) | NO VIOLATION | monotone — proof, once held, stays (`Equivs` only grows); the wave always finishes | bounded (7.74 M / ~1.6 M, depth 12) + sim (676 k / 3.0 k) |
| `"equiv-submajority"` (`RecoveryDeadLiftSubmaj`) | NO VIOLATION | **NON-monotone** — a late honest `C` vote (`D`'s) can make `X` non-pivotal and retract everyone's licence mid-wave, stranding `{A,B}` reversed and `{B,C}` not (`ProbeNoStrandedWave`, below); quiescence-conditioned invariants stay vacuously true in stranded states | bounded (3.96 M / 1.20 M, depth 12) + sim (348 k / 1.6 k) |
| `"void-set"` (`RecoveryDeadLiftVoidSet`) | NO VIOLATION | monotone — a deciding `NC` count in the holder's own set licenses the chit; `NCset` only grows | bounded (4.23 M / 1.27 M, depth 12) + sim (346 k / 1.5 k) |

**The collusion trace, in plain words** (`ProbeNoColludeFull`, VIOLATED = reached): all
four promises circulate; `C` (byzantine) signs **both** vote faces; the commit quorum
`{A,C}` forms with `C`'s `C` pivotal and every chit goes good — the lift commits (`A`
receives the goods, off-model). `C` hands its whole held set, proof included, straight to
its co-conspirator `A` through `ColludeShare` — `A` and `C` share no tally, so honest
gossip would never carry it. `A`, now holding `C`'s double vote and being a byzantine
endpoint of `{A,B}`, uses `ByzAttachRecovery` to reverse `{A,B}` — the tally where it gave
value — **out of wave order**, and the chit delivers the proof into honest `B`'s held set.
`B` now holds the proof (`ColludeNoStrand`) and its own `{A,B}` is reversed on its payer side, so
`B` attaches the recovery chit to `{B,C}`. The wave stops: `{C,D}` is on `C`'s payee side
and is never reversible (`PayeeSideNeverReversedCollude`). Final balances `Bal(A) = 0` (the
payment came back), `Bal(B) = 0` (reversed on both sides — even), **`Bal(C) = −1` — the
co-conspirator eats the price**, `Bal(D) = +1` (the payee keeps the payment). Combined
coalition **−1** (`ColludeFinalPinned`). The contrast run makes the one-line reading exact:
with `RecoveryEnabled = FALSE` the same collusion leaves `A` at −1 and `C` at 0 — combined
−1, the *same* coalition price (`ColludePinnedOff`) — so **recovery moves the −1 from `A`
onto `C` but never shrinks it**, and it is always a co-conspirator, never the honest
partner `B`, left holding it (recovery converts C3/C4's "`A` defaults, `B` eats it" into
"`A` defaults, `C` eats it").

**The dead-lift revival trace, in plain words** (the 43-state `scratch-RecoveryDeadLiftRevive`
witness). `C` (byzantine) promise-equivocates — it delivers its *no-promise* (`NP`) face to
`B` and `D`; both honest voters, seeing `C` refuse, refuse-vote `NC`, so the honest votes
**decide void** (`HonestVoidDecided`: two honest `NC`s). `A` votes `C`. Then `C`'s withheld
`C` face arrives: `Cset = {A, C} = CommitNeed = 2`. Under commit-wins the classifier checks
commit *first* and `Refinalize` re-locks the void edges to commit — **the dead lift
revives**. At the value layer the proof now exists, the payer side `{A,B}`,`{B,C}` reverses,
and the revived lift repairs to `A` 0, `B` 0, `C` −1, `D` +1 — `X` pays for its own
revival. **Crucially, the revival is not an equivocation attack at all.** A zero-cheat
variant (`scratch-RecoveryDeadLiftHonestRevive`, `Byzantine = {}`, `AllowVoteEquiv = FALSE`,
`TimeLimit = 1`) reaches the same revival with **no cheater**: honest `B` and `D`
deadline-vote a deciding `NC` set, then honest `A` and `C` vote `C` late and complete the
commit set — `Refinalize` commits. With nobody cheating there is no proof to claw anything
back, and nothing *to* claw back: the revival is a pure **threshold artifact** of the
non-exclusive counts (it needs `CommitNeed + VoidNeed <= V`), the exclusivity bound of
§ 13.41 wearing its recovery hat. (sim 78,283 states.)

**Non-vacuity — the witness probes** (each a scratch `.cfg`; a violation is the reachability
witness; TLC 2026.12.08, `-simulate -depth 100` unless the first row's BFS). These are
recorded from the modelling runs, not re-run here:

| Scratch probe (invariant) | Result | States |
|---|---|---|
| `ColludeOrderProbe` (`ProbeNoByzOutOfOrder`) | VIOLATED — `C` equivocates, then byz-attaches `{B,C}` **before** `{A,B}`, proof merged to `B` | BFS, 237 gen / 196 distinct, witness depth 5 |
| `ColludeFullProbe` (`ProbeNoColludeFull`) | VIOLATED — full collusion + recovered quiescent state reached | sim, 2,066 |
| `WithholdCommitProbe` (`ProbeNoWithheldCommit`) | VIOLATED — every chit good, double vote signed, **no honest holder has the proof yet** (the lift "looks committed") | sim, 3,958,870 (34 s — rare state) |
| `WithholdRepairProbe` (`ProbeNoLateRepair`) | VIOLATED — a reversal lands while every chit stands good | sim, 2,270 |
| `DeadLiftRevive` (`DeadStaysDead`, 2/2, `Byz={C}`) | **VIOLATED — the finding** (43-state revival trace above) | sim, 3,017 |
| `DeadLiftHonestRevive` (`DeadStaysDead`, `Byz={}`) | **VIOLATED — zero-cheat revival**: a threshold artifact, not an attack | sim, 78,283 |
| `DeadLiftFlipProbe` (`ProbeNoDeadRevive`) | VIOLATED — a void-locked node bound to flip (the revival moment) | sim, 2,413 |
| `DeadLiftRepairProbe` (`ProbeNoRevivedRepair`) | VIOLATED — the repaired revival is reached | sim, 2,834 |
| `DeadLiftStrandProbe` (`ProbeNoStrandedWave`, `"equiv-submajority"`) | **VIOLATED — the knob finding**: proof retracted by late honest evidence, `{A,B}` stranded reversed, `{B,C}` not, nobody holding proof | sim, 3,756 |
| `DeadLiftMajorityDeadProbe` (`ProbeNoHonestDead`, 3/3) | VIOLATED — three honest `NC`s reachable (the Majority `DeadStaysDead` verdict is non-vacuous) | sim, 1,516 |
| `DoubleReverseTwoProbe` (`ProbeNoDoubleReverse`) | VIOLATED — two different holders' reverse chits on one tally | sim, 1,731 |
| `DoubleReverseLateOrigProbe` (`ProbeNoLateOrig`) | VIOLATED — orig entry lands after a reverse entry | sim, 1,822 |
| `DoubleReverseParityProbe` (`ProbeParityFaithful`) | VIOLATED — parity semantics would *restore* a double-reversed chit | sim, 2,220 |
| `DoubleReverseLastWinsProbe` (`ProbeLastWinsFaithful`) | VIOLATED — last-wins semantics would *un-reverse* on the late orig | sim, 2,395 |

**Three analytic findings** (argued in the module headers):

1. **`DeadStaysDead` is knob-independent — and the plan's expectation is refuted by
   construction.** `RecoveryProof` gates only `AttachRecovery` (the `recov` layer), never
   `Classify`/`Finalize`/`Refinalize`, so it cannot change any decision-layer verdict; the
   original expectation that `"equiv-submajority"`/`"void-set"` would block decision-layer
   revival is therefore false. What actually blocks revival is the **counting rule**: one
   double voter can revive a dead lift iff `CommitNeed + VoidNeed <= V` (and at the
   non-exclusive 2/2 counts even a *slow honest voter* revives it — the zero-cheat trace).
   Strict majority (3/3, `CommitNeed + VoidNeed = 6 > V + 1 = 5`) makes `DeadStaysDead`
   hold. The other lever is the recorded choice in `Recovery.tla`'s header — whether a
   *proven* equivocator's `C` should keep counting toward `CommitNeed` (`CommitCountCW`
   counts `Cset` whole) — which the write-up ticket owns, not this rule.
2. **The knob *does* differ at the value layer.** `"equiv-any"` and `"void-set"` proofs are
   monotone (the wave always finishes); **`"equiv-submajority"` proof can be retracted by
   later honest evidence**, stranding a half-run wave (the `DeadLiftStrandProbe` witness).
   The stall analysis belongs to the silence sibling ticket; the comparison is named here.
3. **The collusion yardstick.** The coalition's combined balance is pinned at exactly **−1**
   in every recovered quiescent state (`ColludePinned`) — the committed lift's price,
   wherever they shuffle it between themselves — against a walk-away default of 0
   combined. So the trick nets the cheats **no more than plain default**. Goods and reserved
   capacity (**H1**) are outside the model and marked *reasoning*.

**Regression — `Recovery.tla` took comment-only edits, so verdicts are unchanged.**
`RecoveryVoteEquiv` (the § 13.488 headline): **NO VIOLATION**, bounded BFS 6.35 M generated
/ 1.84 M distinct, depth 12, + sim 787 k checked / 3.8 k traces; the three probes re-VIOLATED
(`ProbeNoRecovery` 1.8 k, `ProbeNoWave` 1.0 k, `ProbeNoFullRecovery` 1.9 k states); the
pinned run (`RecoveryEnabled = FALSE`) re-HOLDS `ProbeNoRecovery` (34.5 M / 9.3 M, depth 13).
The five § 13.4881 position configs re-checked, all **NO VIOLATION**: `RecoveryPayer`
(3.59 M / 1.06 M, depth 11 + sim 609 k / 3.0 k), `RecoveryPayee` (2.44 M / 734 k, depth 11
+ sim 310 k / 1.5 k), `RecoveryCircular` (2.28 M / 688 k, depth 11 + sim 289 k / 1.4 k) and
`RecoveryCircularOrig` (3.29 M / 980 k, depth 12 + sim 285 k / 1.4 k), `RecoveryContainN5`
(sim-only per the § 13.45 note, 356 k / 1.1 k traces), `RecoveryTwoEquiv` (2.0 M / 603 k,
depth 10 + sim 144 k / 307 traces).

**Bearing, by id.** **C3/C4** — recovery *re-targets* the by-design short-term harm:
§ 13.488 already lands it on the cheat or its direct partner; the collusion case shows a
cheat cannot slide it off itself onto an honest partner — `ColludeNoStrand` keeps honest
`B` un-strandable, and the −1 moves only between co-conspirators. **C5** — holds through
every abuse: `SettledNoHonestShort` everywhere, and the withhold case checks the no-cascade
claim directly (`RemoteNeverShort`: the remote payee `D` is never short even transiently).
**C8** — the outcome stays fixed at the decision layer; the dead-lift case is the sharp
edge — a lift the honest votes voided can still *legitimately* commit when the counts are
non-exclusive (`CommitNeed + VoidNeed <= V`), with or without a cheat, so "dead" is a
property of the counting rule, not of recovery. **C13** — untouched: recovery adds no new
stall; the one new stall shape (the `"equiv-submajority"` stranded wave) is a *value*-layer
retraction owned by the silence ticket, not a decision-layer break. **R24** — the vote
count still settles the chit; the recovery chit is licensed by *proof of a double vote*,
not by a new count — which is exactly why the knob cannot move `DeadStaysDead`. **R25** —
load-bearing: the self-proving commit block is what makes the payee-side chits stand in the
collude and withhold cases (the double vote alone never manufactures a chit). **R27** — the
proof propagates like any signature set; `ByzAttachRecovery` models the adversarial edge of
this — a cheat need not wait for honest gossip, and the proof rides the chit into the
partner's hands. **H1** — named only as *reasoning*: reserved-capacity release is the
value-layer harm the withhold case leans on, and is outside the chit-layer model.

The silence sibling ticket (`tallynet-formal-silence-recovery`) owns the stall analysis of
the `"equiv-submajority"` stranded wave and the **re-assertion** question (un-reversing a
chit on later commit evidence) — deliberately *not* in the pure recovery rule; the
`ledger` in `RecoveryDoubleReverse.tla` carries a `NOTE:` at its declaration marking that
boundary.

### 13.4883 recovery — the referee equivocator: the nominator pays

The one seat 13.4881 could not cover: the cheater is a **referee** — a voter with no
position on the route (`Referees == Voters \ Participants`), so `XStar`/`ReversibleEdges`
have nothing to anchor on. The rule under test (the plan's instruction): **anchor the
referee at the route position of the participant that nominated it.** Mechanism (in
`Recovery.tla`): a `Nominator` map from nominated referees to their nominating
participants, **defaulted to the empty map** as a definition a referee config overrides
from its `.cfg` (`Nominator <- NominatorValue`) — no earlier config, scratch cfgs
included, ever mentions it (regression row below). `ProducedEquivs` now admits nominated
referees, and `BoundaryPos` reads a referee's anchor; an **un-nominated** referee
equivocator anchors nowhere: under `"equiv-any"` its double vote still satisfies
`HasProof`, but it sets no boundary, so alone it licenses no reversal
(`ReversibleEdges` stays empty — structural, by the `ProducedEquivs` definition).

`RecoveryReferee`: linear lift `⟨A,B,C,D⟩`, `Voters = {A, B, R}` with `R` a referee,
`Byzantine = {R}`, 2/3, commit-wins base, `"equiv-any"`, `Nominator = (R :> C)` —
participant `C` at position 3 named `R`. The anchoring puts the boundary exactly where
`RecoveryVoteEquiv`'s own equivocating `C` put it (payer side `{A,B}`, `{B,C}`; payee
side `{C,D}`), so the two configs reach the same reversible set and the same final
balances — with one decisive difference in who the −1 lands on.

**Who pays: the nominator — and the nominator is honest.** TLC 2026.12.08, 4 workers,
`-fpmem 0.5`, local-disk `-metadir` under `/var/tmp/tlc` (since deleted), no
`ExploreFrontier`:

- **Main config NO VIOLATION** — bounded BFS chunk 6.33 M generated / 1.62 M distinct,
  frontier depth 11 (4.5 min), + sim `-depth 80` 1.07 M states / 2.8 k traces.
  `GeometryInvRef` (the reversible set is exactly the **nominator's** payer side, both
  ways), `NominatorBears` (`WaveDone ⇒ Bal(C) = −1`), `RefereeNoBalance` (`Bal(R) = 0` —
  the phantom-tally guard: `R` never enters the value layer), `OthersWholeRef` (every
  honest party *except* the nominator ends whole), `WaveOrderedRef`,
  `PayeeSideNeverReversedRef`, `ReversedStaysReversible`, `VoidSafety`, `TypeInvariantR`;
  properties `RecoveryStable`, `CommitStable`, `BoundaryMonotone`.
- **The finding, TLC-witnessed: `SettledNoHonestShort` VIOLATED**
  (`scratch-RecoveryRefereeShort.cfg`, sim, 4,051 states, 72-step trace) — the one
  recovery config where an **honest** party ends short at the recovered quiescent state.
  Non-vacuity: `ProbeNoFullRecovery` VIOLATED (`scratch-RecoveryRefereeProbe.cfg`, sim,
  2,786 states).

The witness, in plain words: all four participants (honest) promise; referee `R` signs
**both** vote faces; a commit quorum forms **with `R`'s `C` in it** (`{B, R}` in the
recorded trace — `R` pivotal; the honest-only quorum `{A,B}` is also reachable and
changes nothing below); every chit goes good. `R`'s two faces spread; the payer side
holds proof, `{A,B}` and then `{B,C}` reverse in wave order, and the wave stops at the
**nominator's** boundary — `{C,D}` stands. Final balances: `A` 0, `B` 0, **`C` −1 — the
honest nominator bears the amount**, `D` +1, `R` **0**.

The expected framing is **confirmed, with its sting stated plainly**: a referee has no
tally, so nothing of its own can be made short — `Bal(R) = 0` structurally
(`RefereeNoBalance`), `AttachRecovery`'s `n ∈ e` guard never selects it, and
`XBearsAmount` is *uncheckable* here (`XStar = R`, `Bal(R) = 0 ≠ −1` — deliberately not
in the `.cfg`; see its comment in `Recovery.tla`). The cost lands on the nominator's
position: **a nominator answers for the referee it chose.** That is lift-model **C6**
read back at the value layer — a referee "has neither [stake nor tallies], and answers
only to its reputation and to whoever nominated it"; under this anchoring rule the
answering runs the other way, the nominator answering *for* it — and **C4** names the
risk honestly: the nominator accepted this exposure when it named the referee, the way a
partner accepts a credit limit. **C5 holds**: the −1 never leaves the nominator; every
other honest party is whole (`OthersWholeRef`). The payee-decides plan ticket
(`tallynet-formal-payee-decides`, 13.489) has the same shape in its "payee nominated the
referee" case — cross-reference, not duplication. Whether a real deployment softens this
(a referee bond, splitting the bill among all nominators of a multi-referee set) is a
design question the model only prices: *somebody* on the route must absorb a referee's
double vote, and every other candidate is further from the party that chose it.

**Regression (the `Nominator`/`ProducedEquivs`/`BoundaryPos` edits are
default-preserving):** `RecoveryVoteEquiv` **NO VIOLATION** — bounded BFS 17.37 M
generated / 4.87 M distinct, frontier depth 13 (4 min), + sim 1.53 M / 7.4 k traces; its
three probes re-VIOLATED (0.7 k / 1.3 k / 2.3 k states); the pinned run
(`RecoveryEnabled = FALSE`) re-HOLDS `ProbeNoRecovery` (51.7 M / 13.7 M, depth 13).
The two configs that exercise the changed operators hardest both re-clean in sim:
`RecoveryCircularOrig` (the cycle-originator `BoundaryPos` arm; 551 k / 2.7 k traces)
and `RecoveryTwoEquiv` (multi-equivocator `XStar`; 225 k / 474 traces). Non-recovery
regression: `CommitWinsConverge` **exhaustive with the exact 13.486 counts** (13,925
generated / 3,646 distinct / complete depth 17, no error).

### 13.4883 proof strength — what evidence should license a reversal?

The `RecoveryProof` knob, swept across its three values and pulled into one answer. The
knob gates **only** `AttachRecovery` (the value layer) — it cannot touch any
decision-layer verdict (§ 13.4882 finding 1), and under every value the *boundary* still
needs a positioned equivocator (`ReversibleEdges` reads `ProducedEquivs`). The
discriminating hazard is new here: **can one voter undo an otherwise-sound lift** — a
lift whose commit quorum stands on honest votes alone?

| Knob (`RecoveryProof`) | Equivocators to enable reversal | One voter undoes a sound lift? | Residual hazard | Verdict |
|---|---|---|---|---|
| `"equiv-any"` | **1** — any double vote (participant, or nominated referee) | **YES** — `ProbeNoSoundUndoLicence` VIOLATED (`scratch-RecoverySoundUndo.cfg`, sim, 7.6 k states): an honest holder whose own view shows an honest-only commit quorum `{A,B}` is still licensed by `X`'s late double vote | harmless at the chit layer when the offender is a **participant** (the unwind re-lands the amount on `X` — `XBearsAmount`, bounded + sim everywhere); **harmful when it is a nominated referee** — the honest nominator eats a sound lift's amount (the § 13.4883 referee finding) | witnessed + bounded |
| `"equiv-submajority"` | 1 — and it must be **pivotal in the attacher's own view** (`¬SettlesCommit(\|Cset \ {x}\|)`) | **no, closed-form**: a view holding an honest quorum keeps `SettlesCommit` after removing `x`, so it carries no proof — the licence and the honest quorum cannot coexist in one view | proof is **non-monotone**: a late honest `C` vote retracts everyone's licence mid-wave and strands it — `{A,B}` reversed, `{B,C}` not, nobody holding proof (`DeadLiftStrandProbe` VIOLATED, § 13.4882; stall analysis owned by the silence ticket) | closed-form + witnessed strand |
| `"void-set"` | 1 positioned equivocator (the boundary) **plus** `VoidNeed` distinct `NC` votes (the licence — which alone, with no equivocator, reverses nothing: `ReversibleEdges` stays empty) | **no at exclusive counts, closed-form**: honest voters sign one face, so a wholly-honest commit quorum leaves at most `V − CommitNeed` possible `NC` signers — coexistence in one view needs `CommitNeed + VoidNeed ≤ V`, the non-exclusive regime | at non-exclusive counts the licence coexists with a commit — but there the lift was never unambiguously sound: the honest votes themselves decided void (the § 13.4882 zero-cheat revival, `CommitNeed + VoidNeed ≤ V` again) | closed-form + § 13.4882 runs |

All three knob legs HOLD the full value-layer invariant set (the § 13.4882 dead-lift
sweep: bounded + sim per leg); the rows above add only the one new witness run — the
`"equiv-any"` violation — and arguments.

**Two hazards, not one (do not conflate).** Under commit-wins counting a lone
equivocator's `C` counts toward `CommitNeed` (`CommitCountCW` counts `Cset` whole), so
one voter can **complete** a commit set the honest votes alone would not — that is
**payee-side completion**, a *decision-layer* fact of the counting rule, knob-independent
(the dead-lift revival; blocked only by exclusive counts, `CommitNeed + VoidNeed > V`).
The table's hazard is **payer-side reversal** — a *value-layer* licence the knob does
govern. The dead-lift case composes both: `X`'s withheld `C` completes the commit *and*
hands every holder the reversal licence; the repair then bills `X` itself
(`ReviveRepairPinned`). Same cheat, two different levers.

**The threshold, unified** (§ 13.4882 recorded two phrasings; they agree at both tested
counts and differ in the middle). With one double voter, a **wholly-honest** deciding
void set can coexist with a completable commit set iff `CommitNeed + VoidNeed ≤ V`
(the honest void voters and honest commit voters are disjoint, and `X` donates one `C`):
that is `DeadStaysDead`'s boundary — VIOLATED at 2/2 over 4 (`4 ≤ 4`), HOLDS at 3/3
(`6 > 4`), both TLC-checked. The looser `f ≥ CommitNeed + VoidNeed − V` (13.41 bound 2,
the "`> V + 1`" phrasing at `f = 1`) governs **mixed** splits, where the equivocator's
`NC` also counts toward void. In the untested middle — `CommitNeed + VoidNeed = V + 1` —
an honest-decided void therefore cannot revive, while a mixed transient split is still
possible: closed-form, no run.

**The model's finding, stated as a finding** (the plan: test and report, not decide):
`"equiv-any"` maximises repair — the licence is monotone (`Equivs` only grows: the wave,
once started, always finishes) and one proof repairs everything on the payer side — at
the price of the sound-undo licence, which is self-punishing for a participant cheat and
**honest-nominator-punishing for a referee cheat**. `"equiv-submajority"` blocks the
sound-undo exactly, but its licence is view-local and retractable: the stranded half-wave
is a new stall shape recovery otherwise does not have. `"void-set"` is monotone and
blocks the sound-undo at exclusive counts, but it is the weakest repair: it licenses
nothing without a positioned equivocator *and* a deciding void count, so the plain
withheld-vote cheats (`RecoveryWithhold`, where no honest `NC` quorum ever forms) go
un-repaired under it. No single value dominates; `"equiv-any"` + exclusive counts is the
only combination in which every checked attack lands its bill on the cheat — except the
referee, whose bill the anchoring rule hands to its nominator under every knob.

### 13.4883 the wave's law — direction, stops, and who is short (consolidated)

No new runs — every claim cites a recorded § 13.488/1/2/3 verdict.

**Direction.** The committed result spreads payee-ward → payer-ward: each party records
the commit on the tally where it *receives* value, disclosing the block to the partner
that gave it (**R27**). The recovery wave runs the **opposite** way: it starts at the
route's first tally (`WaveReached`: `RIdx = 2`) and travels payer-ward → payee-ward,
stopping at the boundary. Who has reason to start it: the **payer** (the party the
committed lift bills — it attaches on the tally where it gave value: the § 13.488 trace),
and after each reversal the next **giver left short** regains its balance by passing the
wave on — R27's self-interest argument, mirrored (recorded in § 13.4881's bearing). The
order is checked, not assumed: `WaveOrdered*` holds in every linear config; the
two-equivocator both-orders traces (§ 13.4881) and the byzantine out-of-order attach
(§ 13.4882 — a cheat can *skip the queue* but never cross the boundary:
`ReversedStaysReversible`) pin the payer-ward → payee-ward direction in every recorded
config. *bounded + sim throughout.*

**Where it stops, and who is short there** (each against **C4**, **C5**, **C12**):

- **Circular lift, member cheat** — the arc originator → `X` reverses; the wrap stands.
  `X` −1; every honest member even or better (`RingMemberBalances`; ring `Intended` = 0).
  C4/C5 hold. *bounded + sim (`RecoveryCircular`).*
- **Circular lift, originator cheat** — all the way around, wrap included (boundary
  `Len + 1`); the lift fully unwinds, **everyone** at 0 — `X` paid itself. C4/C5 hold
  trivially. *bounded + sim (`RecoveryCircularOrig`).*
- **Linear lift, payee cheat** — the full chain unwinds; the payer gets its money back,
  everyone even, `X` forfeits its receipt (`FullUnwindEven`). *bounded + sim
  (`RecoveryPayee`).*
- **Linear lift, payer cheat** — nothing reverses (`ReversibleEdges = {}` always); `X`
  pays what it owed. *bounded (`RecoveryPayer`).*
- **A silent / offline / refusing party** — the wave halts at the first edge whose
  honest endpoints won't or can't attach; the stalled party is the one left short
  (mid-wave transient #3, `WaveReached`'s gate) — **C12** verbatim: a party that fails to
  record harms only itself. Whether that boundary is transient or permanent is the
  silence ticket's subject (`tallynet-formal-silence-recovery`) — cross-referenced, not
  duplicated here. *recorded transient analysis (§ 13.488) + argued.*
- **A tally that never recorded the commit** — reversing it is a harmless no-op
  (`Contribution` already 0; a late-arriving commit does not un-reverse —
  `RecoveryDoubleReverse`'s late-orig witness). *bounded + sim.*
- **A referee cheat** — the boundary falls at the **nominator**, who is short
  (§ 13.4883 above); **C5 holds** (nobody past the nominator), **C4** reads the
  nominator's exposure as accepted risk. *bounded + sim + witnessed.*

**C12**, cited precisely: "a party that fails to record the signature block should harm
only itself and/or its partners" (`docs/lift-model.md`) — at the recovery layer the
"block" is the equivocation proof riding the chit, and the checked statement is exactly
that shape: every stall boundary leaves only the staller (and no one remote) short.

**Honest parties even.** Once recovery has run as far as it can
(`WaveDone`), every honest intermediary's two tallies agree — `Bal = 0`
(`SettledNoHonestShort` in every participant-cheat config; `OthersWholeRef` in the
referee config). Two distinct "not even yet" states must not be conflated: **not yet
passed on** — the pending-wave transient, a giver short until it attaches toward the payee
(reachable and non-damaging, § 13.488's transient #3) — and **can never be passed on** —
a permanent silence/refusal boundary, or the `"equiv-submajority"` licence retraction
(`DeadLiftStrandProbe`), where quiescence never arrives; the conditioned invariants are
then vacuously green, and the stall itself is the silence ticket's. *bounded + sim +
witnessed strand.*

### 13.4883 a recovery time limit — argued, against

Should recovery chits stop being accepted after some cut-off? **Argued (no run): a
cut-off does not retire the risk, it relocates the deadline race into the repair layer
and hands the cheat a clock.** Three recorded results compose into the answer:

- **The race reappears one layer up.** A mid-chain party whose payer-side tally is
  reversed just before its cut-off cannot pass the reversal toward the payee after it: an
  honest intermediary permanently short — precisely the C4/C5 break recovery exists to
  close, now created by the rule itself. This is the honest deadline-race stalemate shape
  of § 13.46 `LiveStalemate` (exhaustive; C13's "stalemate among honest voters split by
  the deadline race") transplanted from votes to attaches: the race between evidence
  arriving and a clock expiring does not disappear when the evidence changes kind.
- **The cheat times the reveal.** Byzantine actions carry no fairness, and
  `ProbeNoWithheldCommit` (§ 13.4882, witnessed) reaches "every chit good, double vote
  signed, **no honest holder has the proof yet**" — the reveal can wait arbitrarily.
  Under a cut-off, revealing the second face after the victims' deadlines converts the
  withhold case's recorded verdict (`X` bears −1) into its negation: the one lever that
  turns § 13.4882's "no attack profits" table back into attacks.
- **The boundary freezes mid-move.** `BoundaryMonotone` (bounded + sim, every config) is
  what makes discovery order irrelevant (§ 13.4881's both-orders traces); a cut-off
  re-introduces order dependence — an offender surfacing after `T` moves the boundary
  payee-ward onto edges that may no longer be attached.

A `RecoveryDeadline` config was therefore **not** added: the claim composes three
recorded verdicts and would need a new mechanism (a time-gated `AttachRecovery`) built
only to re-derive them. What a deployment *can* bound safely is outside the chit layer:
how long a party **reserves capacity** against a possibly-reversible chit is an **H1**
unreserve decision (*reasoning* — the model carries no capacity), not a validity window
on the chit itself.

### 13.4883 what recovery does not fix

**Recovery cannot repair what leaves no signed proof.** Stalls from **silence** and from
an **honest tie** produce no double vote and no deciding void count, so `HasProof` is
false for every holder under every knob and `AttachRecovery` never fires — the recov
layer is inert there by construction. The recorded findings stand unchanged under
recovery: `LiveBreakSilent` (a silent deciding voter set — one cast `NC`, neither side
can ever reach its need; exhaustive) and `LiveStalemate` (the honest deadline-race
stalemate under a hardened rule; exhaustive), both `Resolves`-violating lassos
(§ 13.46), and every recovery config's own recorded "recovery adds no new stall" bearing
(**C13** untouched, §§ 13.488–13.4882). Recovery is a rule about **misallocated value
after a decided outcome built on provable misbehaviour**; a lift that merely *pends* has
moved no value to reverse and names no offender to bill. The capacity such stalls tie up
is **H1**'s unreserve territory (*reasoning*), and the one stall recovery *adds* — the
`"equiv-submajority"` stranded wave — plus crashed-party self-repair are the silence
ticket's (`tallynet-formal-silence-recovery`).

### 13.4883 either-endpoint attach — reported as a design seam, not decided

`AttachRecovery` lets **either** honest endpoint attach the reversing chit (`n ∈ e`),
not only the giver. The model's position and its grounds (recorded in § 13.4881 and the
operator comment): the tally is one shared record either partner may write — the
`Finalize`/`Refinalize` precedent — and the widening is **load-bearing in exactly two
checked places**, both of which have no honest giver: the first edge of a ring whose
originator equivocates (`RecoveryCircularOrig` — the giver *is* `X`) and the edge
between two equivocators (`RecoveryTwoEquiv` — the giver is the other cheat). In both,
the honest **receiver** attaches against its own balance — it reverses a receipt it was
entitled to, goes transiently short, and comes even when it passes the wave on — because
the protocol says the payer's side unwinds.

Whether a real protocol should let an honest party reverse *its own receipt* without its
partner's signature is a **design** question this model only frames. The finding, for
the doc owners: the restriction a deployment would plausibly want — *the receiver may
attach alone only when the tally's giver is itself a proven equivocator (the chit's own
carried proof establishes this — § 13.4882's carriage argument) or unresponsive;
otherwise the giver attaches* — is satisfied by **every checked topology**: both
load-bearing receiver-attach edges have a proven-equivocator giver, and every other
reversible edge has an honest giver who is the party the reversal makes whole (R27
self-interest, no altruism needed). Requiring the giver's *cooperation* outright, by
contrast, deadlocks both named cases. Cost of the restriction in-model: none observed;
what it buys outside the model: an honest holder's receipt cannot be reversed by its
honest partner's unilateral act. *argued over the recorded configs; not decided here.*

## 13.4883 recovery — the side-by-side

The study's deliverable: **today's rule** (`"current"` — the code as it runs),
**commit-wins** (13.486/13.487's candidate), and **recovery** (commit-wins + the
append-only recovery chit), compared on the plan's four questions. The corrected rule's
cells are in § 13.487's table (today's rule is weaker than corrected on every row);
**void-wins stays the recorded duality check** (§ 13.487 — vote-layer-exact mirror, not
a candidate). **No new runs**: every cell cites a recorded verdict, tagged
`exhaustive | bounded | simulate | witnessed | closed-form | argued` (bounded + sim
abbreviates the standard two-leg treatment; *witnessed* = a deliberately-false probe's
violation trace).

| Question | today (`"current"`) | commit-wins | recovery |
|---|---|---|---|
| **Who can be left short for good?** | Any honest party, with **zero** byzantine voters: one promise-equivocating participant splits the route permanently (`SettlementRefusalSplit`, `Atomicity` violated at depth 14 — witnessed), and an honest refusal voids a node with **no vote behind it** (`CurrentHonestRefuse`, `VoidSafety` violated at depth 4 — witnessed); every lock is final, so whoever gave value on the wrong side stays short | Honest parties **the commit proof cannot reach**: a crashed party (`CommitWinsCrashHeal` — exhaustive kernel) and a segment behind two cuts (`CommitWinsTwoCuts` — bounded); everyone the proof reaches heals (`CommitWinsConverge` — exhaustive). Plus the **overlift exposure**: a lift long treated as cancelled turns committed at the cheat's chosen time (witnessed flip; H1 damage is *reasoning*) | **Nobody honest, at recovered quiescence** — `SettledNoHonestShort` in every participant-cheat config (bounded + sim, §§ 13.488–13.4882) — with three edges: the honest **nominator** of a cheating referee (witnessed, § 13.4883 — the one honest-short-for-good recovery admits, borne by the party that chose the referee); parties the **proof** cannot reach (the commit-wins crash/two-cuts residue carries over — argued: the recov layer travels by the same gossip, R27); and a party that **stalls the wave itself** (C12 — short by its own hand; permanence is the silence ticket's) |
| **How many colluders, and what do they gain** (vs plain walk-away default)? | One byzantine **participant**, `f = 0` voters: the refusal split is free (witnessed). Gain: the cheat's partner on the wrong side of the split bears the amount — C3's "A defaults, B eats it" with the rule's own blessing, permanent (argued from the witness traces; no run pins the chit-layer transfer) | `f_flip = max(0, CommitNeed + VoidNeed − V)` equivocating voters to flip a void late (closed-form; the § 13.487 flip table carries each cell's run — four witnessed, one arithmetic-only). Gain: **timing power**, not chit-layer value — when the lift turns committed, with capacity released meanwhile (H1, *reasoning*) | Every checked abuse nets the cheats **no more than walking away**: collusion coalition pinned at exactly −1 = the walk-away price (`ColludePinned`, bounded + sim); withhold-then-reveal bills `X` (bounded + sim); reviving a dead lift costs `X` the amount (bounded + sim); double reversal and late commits are no-ops (bounded + sim) — § 13.4882's table. The exception, again: a byzantine **referee** under `"equiv-any"` moves −1 onto its honest nominator at zero cost to itself (witnessed, § 13.4883) |
| **What proof remains after the dust settles?** | The two opposing locks and whatever held sets happen to exist; the rule neither demands nor uses evidence — a void lock may stand with **zero** `NC` votes behind it (`VoidSafety` violated — witnessed), so the record cannot even justify the outcome it locked | The **self-proving commit block** (R25/R26) on every committed tally — any party can re-derive the outcome from signatures alone (exhaustive on the kernels). An equivocator's double faces may sit in held sets, but nothing acts on them | Everything commit-wins leaves, **plus the double vote as permanent, attributable evidence**: the recovery chit carries the proof (accepting it *is* seeing it — § 13.4882's carriage), `recov` is append-only (`RecoveryStable`, bounded + sim everywhere), and at quiescence every party the wave touched holds the equivocation proof — the offender is identified in signatures, not inference |
| **What still gets stuck?** | Honest vote ties, silent deciding voters, deadline stalemates (C13's list) — plus the splits above, which are worse than stuck | `stuck(commit-wins) ⊆ stuck(corrected)` (closed-form, § 13.487): strictly less, never more; the honest residue is exactly C13's — `CommitWinsStalemate` / `CommitWinsBreakSilent` (exhaustive), the `LiveStalemate` / `LiveBreakSilent` lassos (exhaustive) | The **same decision-layer residue as commit-wins** — recovery adds no stall there (recorded per config, C13 untouched) and repairs none of it (no proof forms — § 13.4883 *what it does not fix*); it adds **one value-layer stall of its own**: the `"equiv-submajority"` stranded wave (witnessed; owned by the silence ticket) |

Three qualifications, honestly:

- **The recovery column's crash/two-cuts residue is a carry-over, not a re-run.** No
  recovery config crashes a party mid-wave; the claim that recovery inherits
  commit-wins' reachability residue is *argued* (the proof and the chit travel by the
  same `Push`/`Deliver` gossip, and broadcast `Push` is already the generous
  over-approximation — § 13.47). Crashed-party self-repair is the silence ticket's.
- **The chit-layer/value-layer seam.** Every "gain" cell above is a chit-layer balance
  fact; **goods** received off-ledger and **reserved capacity** released against an
  apparently-committed lift (H1) are *reasoning* wherever cited, here as in §§ 13.487
  and 13.4882.
- **What the comparison buys, by id.** **C2** ("consequences fall on the party that acts
  badly") — false under today's rule (the partner pays — witnessed), false-by-timing
  under commit-wins (the honest side carries the overlift window), and true at the chit
  layer under recovery in every checked case but one: the referee, whose consequences
  fall on its nominator — C6's warning priced exactly. **C8** — an invariant today only
  in the sense that it is violated (witnessed); a convergence guarantee under
  commit-wins (exhaustive kernels); under recovery, the same convergence *plus* the
  value layer repositioned onto the offender (bounded + sim). **R20**'s ladder: today
  splits below any budget; commit-wins converts the split to a late uniform commit at
  the cheat's chosen time; recovery lets the payer side claw that choice's value back.
  The model tests and reports; `docs/lift-model.md` is not edited, and adopting any rule
  is the doc owners' call.

### The companion table — the two "payee decides" candidates (§§ 13.489–13.4892)

The same four questions over the study's final two rules: **payee-decides** (candidate 1,
§ 13.489 — the payee is the only voter, no clock void) and **payee + referee timekeeper**
(candidate 2, §§ 13.4891 honest + 13.4892 abuse — the payee still the sole decider, a
referee that can receipt a commit or expire an un-receipted one, never vote). **No new
runs**; every cell cites a recorded verdict, same tags as above. Both candidates sit on
commit-wins + the § 13.488 recovery wave, so the main table's commit-wins column is their
shared baseline.

| Question | payee-decides (candidate 1) | payee + referee timekeeper (candidate 2) |
|---|---|---|
| **Who can be left short for good?** | **No honest party, in every checked case** (`SettledNoHonestShort` et al., bounded + sim, § 13.489): one decider cannot split (no vote ties exist), and a *cheating* payee's equivocation full-unwinds with the cheat itself forfeiting (`XPayeeGetsNothing` — witnessed). The failure mode is not shortness but **stranding**: a silent payee leaves everyone pending forever (witnessed lasso, `LivePayeeSilent`) — no value moves, but no one gets paid either | **The payee, by design** — it forfeits any commit it let expire un-receipted (`FullUnwindEvenPR`, bounded + sim, § 13.4891), and a byzantine referee can force that forfeit on a *cleanly committed* lift (witnessed, § 13.4892 finding 2); **and — the § 13.4892 ordering finding — an honest intermediary at the frozen wave-front under a double-signing referee** (witnessed: expired starts the unwind, a late receipt freezes it mid-route; `Bal(C) = −1` permanently — **healed by § 13.48954's switch-gated completion licence**: the pair licenses finishing the wave, the shortfall becomes transient). Every other honest party ends even in every recorded run (`SettledNoHonestShortPR`, bounded + sim) |
| **How many colluders, and what do they gain** (vs plain walk-away default)? | There is no one to collude *with* at the decision layer — the payee alone decides, and cheating alone costs it its own payment (witnessed, § 13.489). The real lever is **timing**: withhold-then-reveal is commit-wins' overlift exposure (flip witnessed in § 13.487; the capacity damage is H1 — *reasoning*) | Split by coalition: **referee + payer** nets exactly walk-away — the clawed-back payment returns to even, nothing more (`ColludePayerBal`, bounded + sim); **referee + payee** is the study's one theft: expired-then-receipt freezes the wave and **nets the coalition +1 off an honest intermediary** (witnessed, § 13.4892 ordering finding) — the one checked coalition anywhere in §§ 13.488–13.4892 that beats walk-away, and § 13.48954's wave-completion licence pins it back to 0 |
| **What proof remains after the dust settles?** | Commit-wins' self-proving block, and nothing else: **the payee holds the only commit pen and the only void pen** — silence and passed deadlines prove nothing (C9), so a hung lift leaves *no* evidence of death, ever (argued from the rule's shape; the stuck witness is the lasso) | The commit block **plus the referee's two dated facts**: a receipt makes the commit permanent (`ReceiptNoReversal`, bounded + sim — holds even against a byzantine referee), an expired is *evidence of death* a payer may act on (C9, improved over candidate 1). A bogus-early expired is **self-incriminating** against the commit timeline (the sharp witness, § 13.4892), and a receipt+expired *pair* is self-proving referee byzantine — the evidence-ranking fix it suggests is now built and checked (§ 13.48954). Caveat: both facts are modelled god's-eye (the § 13.4891 tripwire) — delivery-schedule questions need the signature layer first |
| **What still gets stuck?** | **Everything the payee ignores, forever**: every participant of a lift the payee never decides (witnessed lasso + `NothingEverLocks`, bounded) — no deadline vote exists by design, so the stuck set is the rule's standing cost (R31, H1 — *reasoning*) | **Strictly less when the referee answers** (expired ends every hung lift — the honest module's point, § 13.4891); a *silent* referee degrades exactly to candidate 1's stuck set (bounded, § 13.4892 finding 4; decision-layer liveness kernel built, exhaustive run **deferred** — clean 2.97 M-state prefix recorded); and the frozen wave adds one stuck shape of its own: a **permanently half-unwound route** (witnessed) — stuck *with* value displaced, un-stuck by § 13.48954's completion licence (the pair lets any honest party finish the unwind) |

The study's plain-English bottom line, recorded as reasoning: candidate 1 is **harmless
but stranding** — nobody honest is ever short, and nothing ever finishes without the
payee. Candidate 2 buys liveness and evidence (expired ends hung lifts, receipts make
commits final) at the price of a new trusted party whose *solo* worst case is priced to
the payee that chose it — and whose **collusion with that same payee is the study's one
checked theft** (one unit, one honest intermediary, witnessed). Neither candidate is
adopted here; the frozen-wave fix (treat a receipt+expired pair as byzantine proof
licensing wave completion) is now built and checked — § 13.48954: the theft collapses to
walk-away, the coalition nets 0.
