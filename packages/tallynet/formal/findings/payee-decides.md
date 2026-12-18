# Payee decides: the payee as sole voter, with or without a referee timekeeper

**Question.** Can the lift be settled by the payee alone — its one signature commits or voids, and no clock
voids the lift? What happens when that payee cheats or goes silent? Second candidate: add a referee that
cannot vote, only sign a *receipt* (before the deadline, after seeing the commit) or *expired* (after the
deadline, if no receipt). Does that referee ever decide the lift, and what is its worst abuse?

**Setup.**
- Route: linear 4-party lift `A`(payer)–`B`–`C`–`D`(payee). Liveness checks shrink to 3 parties `A–B–C`.
- Candidate 1: payee is the only voter, one vote decides either way, the deadline never fires.
- Candidate 2: same, plus referee `R` (receipt / expired only). Expired with no receipt lets honest parties
  reverse the whole route; the payee forfeits. Deadline does fire here.
- Base rule commit-wins; the reversal ("recovery") layer is on for the cheating-payee and referee configs.
- Misbehaviour: payee double-signs its vote; payee silent; a participant refuses; referee double-signs
  (at once, or expired first then receipt), signs a bogus early expired, colludes with payer, or is silent.
- Left out: goods delivery and reserved capacity (reasoning only); receipt/expired are read "god's-eye"
  (who holds a copy, and when, is not modelled); routes of 5+ parties (remote-harm claims are vacuous at 4).

**Results.**
| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Honest sole payee: no split, no no-commit vote ever exists, a commit really locks | holds | bounded + simulation | PayeeHonestCommit, scratch-PayeeHonestCommitProbe |
| Honest payee drives every honest participant to commit | holds | complete (3 parties) | LivePayeeResolve |
| A refusal stalls the lift, never splits it; payee can void it | holds | bounded + simulation | PayeeHonestRefuse, scratch-PayeeHonestRefuseProbe |
| Payee double-signs: whole route unwinds, payee forfeits, no honest party short | holds (unwind witnessed) | bounded + simulation | PayeeEquiv, scratch-PayeeEquivProbe |
| Silent payee: nothing ever locks | holds | bounded + simulation | PayeeSilent |
| Silent payee: the lift still resolves | fails — expected | complete (3 parties) | LivePayeeSilent |
| Honest payee that voids: all void, no split | argued | argued | — |
| Payee withholds commit and reveals late (overlift exposure) | argued | argued | — |
| Honest referee: receipt branch pays everyone as intended; expired branch unwinds all, only payee loses; referee signs no vote | holds | bounded + simulation | PayeeReferee |
| Receipt, expired, reversal, full unwind and paid ending all really happen | witness found | bounded (BFS) / simulation | scratch-PayeeRefereeReceiptProbe, -ExpiredProbe, -ReversalProbe, -FullUnwindProbe, -ReceiptPaidProbe |
| The added receipt/expired state does not leak into base actions | holds | bounded | scratch-PayeeRefereePinned |
| Bogus expired: harm stays with the payee, no other honest party short | holds | bounded + simulation | PayeeRefereeAbuse |
| Bogus expired can strip the payee of a cleanly committed payment, even before the deadline | fails — expected | simulation | scratch-PayeeRefereeAttackProbe, scratch-PayeeRefereeEarlyForfeitProbe |
| Referee signing receipt and expired at once licenses no reversal; everyone paid | holds (both-signed state witnessed) | bounded + simulation | PayeeRefereeBoth, scratch-PayeeRefereeBothProbe, scratch-PayeeRefereeBothPaidProbe |
| Referee + payer collusion gains nothing beyond walking away | holds | bounded + simulation | PayeeRefereeColludePayer |
| Late receipt does not undo reversals already made | holds | bounded (no simulation leg) | scratch-PayeeRefereeBothOrder |
| No referee + payee coalition can leave an honest party short | fails | simulation | scratch-PayeeRefereeFrozenShortProbe, scratch-PayeeRefereeLateReceiptProbe |
| Silent referee: costs no value, degrades to candidate 1 | holds | bounded + simulation | PayeeRefereeSilent |
| Silent referee: lift still resolves (liveness) | argued (partial run, no violation; complete run deferred) | bounded | LivePayeeRefereeSilent |
| Harm stays on the route at 5+ parties | argued | argued | — |

**How it fails.**
- *Silent payee (LivePayeeSilent).* Payer and relay promise; promises reach everyone. The payee signs
  nothing. No clock can void. Every party waits forever, capacity reserved.
- *Bogus expired (AttackProbe / EarlyForfeitProbe).* Byzantine `R` signs expired (in the sharp trace at time
  0, before any promise). Honest parties reverse `{A,B}`, `{B,C}`, `{C,D}`. Then all promise, `D` votes
  commit, tallies commit. Everyone ends at 0: `D` lost its payment; nobody else is touched.
- *Frozen wave theft (FrozenShortProbe).* `R` signs expired early. `A` reverses `{A,B}`; `B` reverses
  `{B,C}`. `R` then signs a receipt: reversal is now blocked forever, before `{C,D}`. The lift commits. `C`
  ends at −1, `D` at +1, `A`/`B` even — one unit moved from honest relay `C` to payee `D`. (The fix lives in
  [silence](silence.md).)

**Lift-model statements.**
- R24 — held: single-voter exception is well-formed, settles when honest, cannot tie; referee adds no vote.
- R25/R26 — held: payee's one commit is self-proving; drives both settlement and the reversal wave.
- R27 — held (3-party liveness): gossip alone carries the commit payee→payer.
- R28 — the silent-referee case: silence costs evidence, not chit value.
- R31 — confirmed: one silent party (the payee) strands everyone, with no clock to cut it loose.
- C2 — contradicted for the referee + payee coalition (frozen wave); held for single cheats.
- C4/C5 — held for every single cheat; contradicted for that coalition. Remote reach untested (N = 4).
- C6 — referee power priced: stall/undo only, never commit.
- C9 — candidate 1: only the payee's signed void proves death. Candidate 2: expired is that evidence.
- C11 — skew explored: a commit just after the deadline is the designed late-commit case.
- C12 — held: the payee that skips the receipt only harms itself.
- C13 — held: resolves with live voter, stalls only when the sole voter is silent.
- H1 — reserved-capacity cost of silence and late reveal: reasoning only.

**Caveats.**
- Only the 3-party liveness kernels are complete; all 4-party safety results are bounded + simulation.
- `SettledNoHonestShortPR` excludes the payee by design (the payee is meant to lose on expired).
- Goods, capacity and "prudent payee waits for receipt" are reasoning, not runs.
- Receipt/expired read god's-eye: a receipt protects before the payee even holds a copy.
- Candidate 1's "never void-settles" is true at rest only; a holder can lock void briefly and heal (l.65–70).
- `ReceiptOnlyWithCommit` is not checked against a byzantine referee (argued harmless).
- 13.4891 says "four vacuity probes" (l.189) but its table lists five.
- Payee runs are dated 2026.12.03; the commit-wins runs they build on are dated 2026-12-07.

## Configurations

  The 13.489 **payee-decides configs** check the simplest settlement rule — the payee is
  the **only** voter (`Voters = {payee}`, `CommitNeed = VoidNeed = 1`) and **no clock
  voids the lift** (`Expire > TimeLimit`), R24's single-voter exception taken at face
  value — on the linear lift `⟨A,B,C,D⟩`, commit-wins base (see below):
  - `PayeeHonestCommit` / `PayeeHonestRefuse` — honest payee commits / a participant
    refuses: safety holds; a refusal stalls, never splits, and the payee may void it.
  - `PayeeEquiv` — the sole decider equivocates (`Recovery` companion): the full unwind
    runs; the cheating payee forfeits its payment, no honest party short.
  - `PayeeSilent` — the sole decider silent: nothing ever locks.
  - `LivePayeeResolve` / `LivePayeeSilent` — the two `Resolves` checks on the 3-node
    shrink `⟨A,B,C⟩` (13.46 liveness budget): holds when the payee acts, fails — the
    lasso is the witness — when it stays silent.
  - `PayeeReferee` — 13.4891, candidate 2's honest half (`Recovery` companion): the payee
    still the only commit voter, plus a **timekeeper** referee that may sign a *receipt*
    (before the deadline, having seen the payee's commit) or *expired* (after it, having
    signed no receipt); expired-without-receipt licenses the full-route unwind and the
    payee forfeits (see below).
  - `PayeeRefereeFrozenFix` — 13.48954, the frozen-wave fix on the same module: a
    receipt+expired pair from one referee is self-proving byzantine evidence and licenses
    honest parties to **finish** a frozen unwind (`FinishFrozenWave`, switch-gated,
    default off); § 13.4892's one theft collapses to walk-away (see [silence](silence.md)).

---

*The sections below are the detailed records written with each run.*

## 13.489 payee decides — the payee is the only voter

Candidate 1 of the "payee decides" study: **the payee is the *only* voter.** Once every
participant has promised, the payee's single signature settles the lift — commit or void —
and nothing else does: no other node votes, and **no clock voids the lift** (the payee
decides even when time is up, because the payee is the party that wants the payment). This
is exactly **R24**'s stated exception — "no single voter decides the lift *unless it is the
only voter*" — taken at face value, and it confirms the small-voter-set boundary R24 leaves
open: `CommitNeed = VoidNeed = 1` over a one-element voter set satisfies the model's
`ASSUME CommitNeed ∈ 1..Cardinality(Voters)` at its minimum and is well-formed throughout.
With one decider there are no honest vote ties, so the deadline-race stalemate
`LiveStalemate` witnesses (§ 13.46) cannot arise. Candidate 2 (payee **plus** a referee as
timekeeper) is the follow-on tickets' scope, and the final both-candidates side-by-side
belongs to the abuse ticket — deliberately **not** added here.

The rule is almost all configuration, no new mechanism: `Voters = {payee}`,
`CommitNeed = VoidNeed = 1`, and — load-bearing for the "even when time is up" claim —
`Expire (1) > TimeLimit (0)`, so `DeadlineVote`'s `now >= Expire` guard never fires (pinned
per config by the invariant `ClockNeverExpires`, and by `ProbeNoNCFromClock` in the
honest-commit configs: no `NC` face is ever signed by anyone). Base rule `"commitwins"`
(R25/R26: a deciding commit block proves itself, either tally partner may record it; R27:
it travels payee→payer) with the § 13.488 recovery layer on in the equivocation config. No
new TLA+ action was needed.

All configs sit on the linear lift `⟨A,B,C,D⟩` (payer `A`, payee `D`,
`TallyEdges = {{A,B},{B,C},{C,D}}` pinned by `ASSUME`), except the two liveness kernels:
a temporal `PROPERTY` on the 4-node polyline exceeds the 13.46 liveness budget (measured
here: >3.4 M distinct states at depth 20 and still expanding after 10 min), so per the
recorded *shrink, never constrain* rule the two `Resolves` checks live on the 3-node
shrink `⟨A,B,C⟩` (payer `A`, intermediary `B`, payee `C`) — the mechanism (a single
deciding payee across a non-voting intermediary) survives the shrink intact. **No
`ExploreFrontier` anywhere** (commit-wins discipline: `Refinalize` — and in the recovery
config `AttachRecovery` — stays live after every node has decided).

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on an 8-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep.
**NO VIOLATION anywhere except the two deliberate witnesses (the silent-payee lasso and
the vacuity probes), each recorded below as expected.**

| Config | Shape | Checked | Outcome | Run stats |
|---|---|---|---|---|
| `PayeeHonestCommit` | honest payee commits; `Byzantine = {}` | `Spec`: `TypeInvariant`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`, `ProbeNoNCFromClock`, `ClockNeverExpires` | **all hold** — one decider cannot split, and no `NC` ever exists | bounded (110.9 M gen / 17.9 M distinct, depth 25) + sim (22.9 M / 281.9 k traces); probe `ProbeNoCommit` VIOLATED (= a commit really locks) at 169.8 k gen / 52.5 k distinct, 2 s |
| `LivePayeeResolve` | 3-node liveness kernel of the above | `LiveSpec`, PROPERTY `Resolves` + the same safety set | **holds (exhaustive)** — WF on `Vote(payee)` + `Push`/`DeliverTo`/`Finalize` drives every honest participant to a commit lock | exhaustive, 247.0 k gen / 36.9 k distinct, depth 24, 8 s |
| `PayeeHonestRefuse` | `PayeeHonestCommit` + `AllowHonestRefuse = TRUE` | `Spec`: the same safety set + `RefusalBlocksCommit` | **all hold** — a refusal **stalls** the lift (no commit proof can ever exist: the refuser never signs `P`, so `PromiseComplete` is false forever and `Vote(payee)` stays disabled), it never splits it; the payee may still settle the refused lift **void** by its own `RefuseVote` `NC` | bounded (95.5 M / 23.9 M, depth 17) + sim (13.7 M / 161.1 k traces); probe `ProbeNoRefusalVoid` VIOLATED (= a refusal branch really settles void) at 1.2 k gen, <1 s |
| `PayeeEquiv` | the sole decider **cheats**: `Byzantine = {D}`, vote equivocation on, recovery on (`"equiv-any"`) | `RSpec`: `TypeInvariantR`, `SettledNoHonestShort`, `XPayeeGetsNothing`, `FullUnwindEven`, `GeometryInvPayee`, `WaveOrderedPayee`, `ReversedStaysReversible`, `VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `BoundaryMonotone` | **all hold** — the full unwind runs and the cheating payee forfeits its payment (below) | bounded (10.6 M / 2.9 M, depth 12) + sim (1.2 M / 7.0 k traces); probe `ProbeNoFullRecovery` VIOLATED (= the full-unwind state is reached) via `-simulate` at 2.4 k states, <1 s — deep probe states need `-simulate`, the § 13.4881 reproduce note again |
| `PayeeSilent` | the sole decider goes **silent**: `Byzantine = {D}`, no equivocation, no fairness on `D` | `Spec`: `TypeInvariant`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`, `NothingEverLocks` | **all hold** — with the only voter silent no `C` or `NC` can ever exist, so **nothing ever locks**, anywhere (the ticket sketched this probe as `~(∀p : pending)`, which is violated at `Init` by construction; it is recorded here in its positive form with the same content) | bounded (124.4 M / 24.7 M, depth 18) + sim (25.8 M / 251.1 k traces) |
| `LivePayeeSilent` | 3-node liveness kernel of the above | `LiveSpec`, PROPERTY `Resolves` | **fails — the lasso is the witness, not a bug** (below) | VIOLATED at 125.7 k gen / 33.3 k distinct, 4 s |

**The equivocation full unwind, in plain words** (the 43-state witness trace from
`scratch-PayeeEquivProbe.cfg`). The cheating payee `D` signs both vote faces; its `C` is a
deciding commit set on its own (`CommitCountCW = 1 ≥ 1`), so the chits go **good** first —
the wave reverses already-good chits, it never manufactures one (`Contribution` is 0 on a
non-committed edge; `WaveDone` itself requires every edge committed). Do the two signatures
always meet somewhere? **Yes**: `ByzVoteEquivocate(D)` pushes both faces to `D`'s peers,
`C` among them, so `D`'s own direct partner comes to hold `Equiv = {D}` — and the wave is
gated on `HasProof`, so the full unwind is reachable only through an honest proof-holder.
The wave then runs the whole route (`XStarPos = Pos(D) = 4`, every edge reversible —
`RecoveryPayee`'s geometry verbatim): `{A,B}`, then `{B,C}`, then `{C,D}`. End state:
every party at `Bal = 0` (`FullUnwindEven`) — the cheating payee forfeits its payment
(`Bal(D) = 0` against intended `+1`, `XPayeeGetsNothing`) and **no honest party is left
short**, including `D`'s own partner `C`, which reverses `{C,D}` and takes its value back.
Unlike the referee case (§ 13.4883, where the nominator pays), there is **no third party to
absorb the loss: the sole decider that cheats pays itself.** One delta from
`RecoveryPayee`'s 2-of-3 run is worth recording: there, `D`'s lone `NC` could never void
anything; here `VoidNeed = 1`, so a holder that sees the `NC` **before** the `C`
transiently locks void (`VoidCountCW = 1`) — `VoidSafety` holds at that lock (one `NC`
from one voter *is* a deciding void count under this rule) and commit-wins' `Refinalize`
heals it to commit when the `C` arrives. "The lift never void-settles" is therefore true
of the quiescent state, not of every transient. Containment is **vacuous** on this N = 4
route (every node is byzantine-adjacent); no containment claim is made — the remote-edge
separation stays `RecoveryContainN5`'s.

**The silent-payee stuck report** (C13's "the votes cast cannot reach a deciding majority",
degenerated to a single silent decider; **R31**'s broken-circuit reading — the silent party
strands the rest). Who is stuck: **everyone** — every participant pending, payer and
intermediaries included (`NothingEverLocks` over the whole bounded space; the
`LivePayeeSilent` lasso: the honest participants promise, the promises gossip everywhere,
the payee casts nothing, stuttering forever). For how long: **forever, until the payee
acts** — there is no deadline vote to cut it off, by the rule's own design. No value moves
(`VoidSafety`/`Atomicity` hold vacuously — nothing locks), but every participant's reserved
capacity stays locked up: **H1** — the unreserve is each party's own lighter step; whether
and when parties may *permanently* release a silently-stuck lift is the silence ticket's
scope (`tallynet-formal-silence-recovery`, which builds on exactly this configuration).

**Argued, not run** (recorded honestly):

- **Honest payee that voids.** Symmetric to `PayeeHonestCommit` by the classifier's
  determinism: a single voter yields one consistent outcome, so a payee that voids drives
  every honest participant to a void lock with no split — `Atomicity` holds for the same
  structural reason (two opposite locks would need both a deciding `C` set and a deciding
  `NC` set from the *same single voter*, i.e. an equivocation, excluded here by honesty).
  The model has no at-will honest-void action (`DeadlineVote` is clock-gated and the clock
  never expires; `RefuseVote` needs an `NP`), so this direction is an **argument**, not a
  run — though `PayeeHonestRefuse` runs its nearest reachable neighbour: the payee's
  `RefuseVote` void after a refusal, locked under the full safety set. *If* a reviewer
  wants the at-will case run, the minimal addition is a one-action module
  (`PayeeVoid(p) == p = Payee ∧ ~HasVoteFace(p) ∧ PromiseComplete(held[p]) ∧ …`) over
  `Settlement` — deliberately not built unless the argument is judged insufficient.
- **Withhold-then-reveal (the H1 exposure).** The payee signs commit, withholds it, and
  reveals late — after partners have released capacity against the apparently-stuck lift.
  Under commit-wins this is the **overlift exposure** already witnessed in § 13.487 (the
  late-uniform-commit flip; the capacity-release damage is *reasoning* — the chit layer
  only shows the flip). Who is exposed: every party that unreserved — pushed past its own
  `Bound` by the late commit, a self-chosen risk bounded by each party's `Bound` (H1).
  **Should a payer pay another way before it holds the payee's signed void? No** (**C9**):
  no party may conclude a lift is void from silence or a passed deadline — a withheld
  commit may still surface, and paying another way risks a double payment. The price of
  this rule, stated plainly: **a timed-out lift is never known finished without the
  payee's signed void** (C9) — the payee holds not just the only commit pen but the only
  void pen too.

**Bearing, by id.** **R24** — the exception is exercised, not just permitted: a
single-voter rule is well-formed at the `ASSUME` boundary (`need = 1` of `V = 1`), settles
cleanly when honest, and cannot tie. **R25/R26** — load-bearing twice: the payee's single
`C` is a self-proving deciding block (that is *why* one signature settles), and it is also
why the equivocation wave reverses good chits rather than blocking them. **R27** — the
block still travels payee→payer by self-interested gossip; the kernels' `Resolves` run
pins that fair gossip alone finishes the job. **R31** — the broken circuit is this rule's
honest cost: one silent party (the payee) strands every participant, with no clock to cut
it loose. **C9** — sharpened by this rule: with no deadline vote there is literally no
evidence of death except the payee's signed void. **C13** — both halves witnessed on the
kernels: `Resolves` holds with the deciding voter live, and fails in exactly the
votes-cannot-decide case (here: the only voter cast nothing). **H1** — the capacity cost
of both failure legs (silence and withhold-reveal) lands as reserved-capacity exposure,
each party's own `Bound` the cap; the chit layer stays clean in every run.

## 13.4891 payee decides + referee timekeeper — the referee can end a hanging lift, never decide one

Candidate 2 of the "payee decides" study (plan 13.489), honest half; the byzantine, colluding
and silent referee cases and the final candidate side-by-side are the follow-on abuse ticket.
The payee is still the **sole commit voter** (candidate 1, § 13.489, unchanged); a referee `R`
joins as a **timekeeper only** — lift-model **C6**'s third-party voter in its narrowest useful
form, a party that can *stall or undo* a lift but never *decide* one:

- `R` **never votes to commit** (or void): the payee's single `C` alone commits the lift
  (**R24**'s single-voter exception, still), and a deciding commit block proves itself to
  every holder (**R25/R26**), travelling payee→payer by gossip (**R27**).
- **Before the deadline**, once it has *seen* the payee's commit, `R` may sign a **receipt**.
  An honest `R` that has receipted **never** signs expired.
- **After the deadline**, having signed no receipt, `R` may sign **expired** (**R28** is the
  obligation behind this role: a referee answers when asked — the honest module gives it both
  windows; whether it *must* act is the abuse ticket's silent case).
- A commit **with** a receipt **stands permanently**. A commit **without** one **gives way to
  expired**: the whole route unwinds — the reversal boundary is fixed **at the payee**, the
  party that forfeits, so the payer's side comes back even and the cost runs to the payee.

**Mechanism** (`PayeeReferee.tla` EXTENDS `Recovery`, reusing the entire value/wave layer —
`recov`, `Bal`, `Intended`, `Contribution`, `WaveReached`). The timekeeper's two facts are
module-local **monotone booleans** `receipt` / `rexpired`, read **god's-eye** — the same
abstraction `Recovery.tla` already uses for `ProducedEquivs` (a union over all held sets,
accepted in the 13.4882 review as sound for a single honest signer); the `NOTE:` tripwire at
the variable declaration records when that stops being sound (any config where the receipt's
*delivery schedule* matters must first move the facts into the `held`/`Signature` layer —
deliberately not done by widening `Settlement.Faces`, which would touch every existing
config's state footprint). `TimekeeperReverses == rexpired ∧ ~receipt` is the licence —
stable once true, since `SignReceipt` is guarded on `~rexpired` — and `AttachExpired` is
`AttachRecovery`'s exact shape (honest endpoint, wave order, idempotent) with the licence
swapped (timekeeper, not equivocation proof) and the boundary fixed at `Pos(Payee)` = the
whole route — `RecoveryPayee`'s full-unwind geometry (§ 13.4881) with a different trigger.
The referee is a voter so it is a reachable node (`held[R]` exists, `Peers` reaches it from
everywhere), but `PRNext` quantifies the inherited vote actions over `Voters \ {Ref}` only,
so `Vote(R)` / `DeadlineVote(R)` / `RefuseVote(R)` / `ByzVoteEquivocate(R)` are **never
disjuncts**. No equivocation is producible (`Byzantine = {}`, `AllowVoteEquiv = FALSE`), so
`ProducedEquivs = {}` throughout, Recovery's own `ReversibleEdges` stays empty and
`AttachRecovery` is never licensed — every reversal goes through `AttachExpired` (pinned by
`GeometryInvPR` and `RecovOnlyByExpired`). `TimeLimit (2) > Expire (1)`, so the pre-deadline
receipt window and the post-deadline expired window are **both** reachable under
nondeterministic `Tick`/`Deliver` — **C11**'s clock skew and message delay are the explored
nondeterminism, and a receipt signed just before the deadline followed by a tick past it
never enables expired (the `~receipt` guard; `ReceiptBlocksExpired`). `DeadlineVote(payee)`
is live at `now ≥ Expire` (unlike candidate 1's clock-free carrier): the honest payee may
itself void a lift it no longer wants, and `VoidSafety` covers that branch (one `NC` from
the one base voter *is* a deciding void count under `VoidNeed = 1`).

**One deliberate deviation from the ticket sketch, recorded.** The sketch reused Recovery's
`NoHonestShort` verbatim as the headline (`WaveDonePR ⇒ NoHonestShort`), but here the payee
is *honest* and the expired branch is *designed* to cost it its payment: at the full unwind
`Bal(D) = 0 < Intended(D) = +1`, so the verbatim form is reachably **false by the rule's own
intent**. The checked headline `SettledNoHonestShortPR` therefore quantifies over
`Honest \ {Payee}`, and `FullUnwindEvenPR` pins the payee's loss to **exactly the forfeited
payment**: in the unwound steady state *every* party ends at `Bal = 0` — the payee gave
nothing and got nothing (**C12**: a payee that skipped the receipt and let the deadline pass
harmed only itself; no honest *other* party is touched, **C4/C5** at the value layer).

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under `/var/tmp/tlc`
(deleted after recording); "bounded" is a BFS chunk stopped on an 8-minute timer with the
frontier depth noted, "sim" a `-simulate -depth 80` sweep. **NO VIOLATION anywhere except
the four vacuity probes, each recorded below as expected.**

| Config | Shape | Checked | Outcome | Run stats |
|---|---|---|---|---|
| `PayeeReferee` | honest payee + honest timekeeper; `Voters = {D,R}`, `1/1`, `TimeLimit 2 > Expire 1` | `PRSpec`: `TypeInvariantPR`, `SettledNoHonestShortPR`, `FullUnwindEvenPR`, `ReceiptBranchPaid`, `ReceiptNoReversal`, `RecoStaysExpiredReversible`, `RecovOnlyByExpired`, `ReceiptBlocksExpired`, `ReceiptOnlyWithCommit`, `RefSignsNothing`, `GeometryInvPR`, `WaveOrderedPR`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `MonotonePR` | **all hold** — both branches end well (below) | bounded (83.4 M gen / 17.9 M distinct, depth 15) + sim (13.9 M / 75.4 k traces) |
| `scratch-PayeeRefereeReceiptProbe` | `ProbeNoReceipt` | deliberately FALSE | **VIOLATED** — a receipt really gets signed | 83.7 M gen / 17.6 M distinct, depth 15, 4 min 32 s BFS (the receipt needs the full promise→vote→gossip prefix, so the witness is deep) |
| `scratch-PayeeRefereeExpiredProbe` | `ProbeNoExpired` | deliberately FALSE | **VIOLATED** — an expired really gets signed | 230 gen / 148 distinct, <1 s |
| `scratch-PayeeRefereeReversalProbe` | `ProbeNoExpiredReversal` | deliberately FALSE | **VIOLATED** — a reversal via expired really happens | 1.6 k gen / 756 distinct, <1 s |
| `scratch-PayeeRefereeFullUnwindProbe` | `ProbeNoFullExpiredUnwind` | deliberately FALSE | **VIOLATED** — the full expired unwind is reached (the exact antecedent the headline invariants condition on) | `-simulate` at 45.9 k states / 253 traces, 1 s — deep probe states need `-simulate`, the § 13.4881 reproduce note again |
| `scratch-PayeeRefereeReceiptPaidProbe` | `ProbeNoReceiptPaid` | deliberately FALSE | **VIOLATED** — the receipt branch's paid steady state is reached (receipt signed **and** every chit good — the antecedent `ReceiptBranchPaid` conditions on, the twin ending of the unwind above) | `-simulate` at 12.0 M states / 64.9 k traces (mean trace len 48) — receipt must be signed before the first tick (now = 0), so deep for BFS and narrow for a short sim; needs the longer `-simulate` sweep |
| `scratch-PayeeRefereePinned` | add-a-variable regression: `RecoveryEnabled = FALSE`, `Expire = 99 > TimeLimit` (expired side quiescent) | `ProbeNoExpired`, `ProbeNoExpiredReversal`, `ReceiptOnlyWithCommit`, `ReceiptBlocksExpired`; PROPERTIES `RecoveryStable`, `MonotonePR` | **all hold** — every wrapped base action pins `recov` **and** the two new booleans (the trap applies twice here) | bounded, 149.8 M gen / 29.7 M distinct, depth 17 |

**The receipt branch, in plain words.** The participants promise; the promises gossip to the
payee `D`; `D` signs its one `C` — a self-proving deciding block (`CommitCountCW = 1 ≥ 1`,
**R25/R26**) — and pushes it; the referee, holding `Sig(D,"C")` before the deadline, signs
the receipt. From that state `SignExpired` is disabled *forever* (`~receipt`), so
`TimekeeperReverses` is false forever, no recovery chit can ever attach
(`ReceiptNoReversal`), and once every tally records the commit, every party holds exactly
its intention — payer `−1`, payee `+1`, intermediaries and referee `0` (`ReceiptBranchPaid`).
A commit with a receipt **stands**. That `ReceiptBranchPaid` is not vacuous — the state it
conditions on (receipt signed **and** every chit good) really is reached — is witnessed by
`scratch-PayeeRefereeReceiptPaidProbe.cfg` (`ProbeNoReceiptPaid`, VIOLATED under `-simulate`),
the twin of the unwind's `ProbeNoFullExpiredUnwind` so that **both** endings carry a
reachability witness, not just the unwind.

**The expired branch, in plain words** (the 46-state `-simulate` witness from
`scratch-PayeeRefereeFullUnwindProbe.cfg`). The participants promise and gossip; the clock
ticks past `Expire` with no receipt signed — in the witness the payee's `C` lands **after**
the deadline (`Vote` is deliberately not clock-guarded, the **C11** bounded-skew window), the
payee finalises commit, and the referee signs expired. `TimekeeperReverses` now licenses the
wave: `A` reverses `{A,B}`, `B` passes it to `{B,C}`, and `D` itself — either honest endpoint
may attach — reverses its own receiving tally `{C,D}`. End state: every chit good, every
tally reversed, **every party at `Bal = 0`** (`FullUnwindEvenPR`): the payer's payment came
back, the intermediaries are even, and the payee forfeited the payment it committed too late
to receipt. The same licence also covers the never-voted case (deadline passes, lift never
commits): the chits are not good, so `Contribution` is already `0` and attaching reversal
chits there is harmless — Recovery's "reviving a dead lift" boundary, unchanged.

**The prudent payee waits for the receipt** (**C12**, and the goods layer — *reasoning, not
modelled*). `TimekeeperReverses` reads `receipt` god's-eye, so a signed receipt blocks the
reversal even before the payee *holds* its copy — the chit layer is safe either way. What the
receipt protects is the **goods** decision: a payee that delivers goods against a commit it
never receipted can still lose the payment to expired, and that loss is the payee's own
choosing (**C12** — it harms only itself). So the rule's operating discipline is: commit,
then **wait for the receipt**, then rely on the payment. The deadline conversely does *not*
license the payer to conclude death and pay another way (**C9** — sharpened here: before
`Expire` only the payee's signed void proves the lift dead, and after `Expire` the thing to
wait for is the referee's expired, which *is* evidence — the improvement over candidate 1,
where no evidence of death could ever exist). Capacity locked while a lift hangs is the
**H1** reserved-capacity exposure, as in § 13.489 — *reasoning*; the chit layer stays clean
in every run.

**The silent-referee floor** (preview; the full treatment is the abuse ticket). A referee
that signs nothing leaves `rexpired = FALSE` forever: no reversal is ever licensed, the
payee's commit stands, and no honest party is short — the chit layer degrades exactly to
candidate 1 with no referee. The timekeeper is therefore **additive at the chit layer**: its
silence costs only what candidate 1 already cost (a hanging lift, the **H1** exposure), never
value. What silence *does* re-open is C9's evidence gap — no receipt and no expired means
the payee cannot safely deliver and the payer cannot conclude death — priced in the abuse
ticket.

### Is this just a voting referee renamed? No — the powers differ in kind

The suspicion is fair: "expired" looks like a provisional void vote with a receipt as its
retraction window. The comparison, argued structurally and against the § 13.4883 witnesses:

- **A sole voting referee decides both ways.** The `CorrectedSoleReferee` / `LiveReferee`
  family (`Voters = {R}`, `1/1`) gives the referee the whole lift: its `C` commits, its `NC`
  voids, and when it equivocates it **splits honest parties** — remote ones included
  (`CorrectedSoleRefereeEquiv`, § 13.41: `Atomicity` VIOLATED; the single point of trust).
  That is **C6**'s stall/undo power *plus* commit power, unbounded in reach.
- **The timekeeper cannot cause a commit — structurally.** There is no action in `PRNext` by
  which `R` produces a `C` or `NC` (the vote disjuncts quantify over `Voters \ {Ref}`), so
  `Cset ⊆ {D}` in every reachable state and the payee's `C` is the only thing that ever
  settles commit. `RefSignsNothing` (no base-layer signature of `R`'s exists *anywhere*, any
  holder, any face) holds over the full bounded run — a checked pin of the structural
  absence, recorded as such rather than as a vacuous "the referee never decided" probe.
- **The timekeeper's only power is the payee-contained claw-back.** Its one lever is to
  reverse an already-committed lift the payee left un-receipted, and the reversal boundary is
  **fixed at the payee** (`ExpiredReversibleEdges` = the whole route, `GeometryInvPR`): the
  payer side unwinds to even, and the only party below its intention is the payee
  (`FullUnwindEvenPR` + `SettledNoHonestShortPR`) — harm contained to the party that chose to
  skip the receipt (**C4/C5**), never a split between honest parties, never a remote
  stranding. Compare the § 13.4883 finding for a *voting* referee's double vote: there the
  **nominator** pays — a third party absorbs the loss. Here there is no third party in the
  blast radius at all.
- **Why "expired = provisional void vote" fails.** A void vote *prevents settlement*: it
  acts on a pending lift, and under the voting rules it competes with the commit side for
  the decision. Expired acts **after** the payee's commit is good and value has *flowed* —
  it is a **reversal of a settled lift** (recovery-shaped: `recov` layer, wave order,
  append-only), not a vote, and it is fenced by a fact the payee controls (get the receipt
  and the power vanishes — `ReceiptNoReversal`). A voter cannot be fenced out by the party
  it would vote against; a timekeeper can. The two mechanisms also fail differently: an
  equivocating voting referee splits honest parties (§ 13.4883), while a misbehaving
  timekeeper can at worst mis-time one claw-back whose cost geometry is pinned to the payee
  — the abuse ticket prices exactly that (`ReceiptBlocksExpired` is the invariant built to
  **fail** there).

**Conclusion to record**: not the same thing renamed. The timekeeper trades away the
referee's commit power entirely and keeps only a payee-contained claw-back; a voting referee
keeps commit power and can harm everyone (**C6** priced against § 13.4883). Containment
claims here are **structural + value-layer**, not topology-swept: on this N = 4 route every
node is adjacent to the action, so no `Containment`-style remote-edge claim is made (the
vacuity trap, § 13.45) — an N ≥ 5 variant, if wanted, belongs to the abuse ticket.

**Bearing, by id.** **R24** — the payee stays the only commit-deciding voter; the referee's
presence in `Voters` adds a node, not a vote. **R25/R26** — load-bearing twice again: the
payee's `C` is self-proving (why one signature commits), and the receipt/expired layer never
touches `decision`/`edge` (the reversal is value-layer, like all of § 13.488). **R27** — the
block travels payee→payer by gossip; the witness traces show the referee receiving it the
same way. **R28** — the referee's duty to answer is the honest module's two windows; the
cost of *not* answering is the silent case (abuse ticket). **C4/C5** — the expired unwind's
damage lands on the payee alone; every other party ends even. **C6** — the third-party
power is priced at its minimum: stall/undo only, commit never. **C9** — improved over
candidate 1: expired is *evidence of death* a payer may finally act on; before it, silence
still proves nothing. **C11** — both windows explored under skew/delay; the late-commit
witness is the skew case landing exactly as designed. **C12** — the only losable value is
the payee's own payment, lost by its own omission (no receipt); checked as
`FullUnwindEvenPR`, not just argued.

## 13.4892 payee + referee timekeeper — abuse: the referee's worst is priced, and one coalition can steal

Candidate 2's byzantine half, closing the "payee decides" study. The timekeeper referee
`R` of § 13.4891 turns **byzantine**: the plan's four cases — double-signing (receipt AND
expired), a bogus early expired, collusion with the payer, and total silence — plus **one
ordering finding beyond the plan's sketch**, found by probing what happens when the two
byzantine signatures land *apart* rather than together: **expired first, receipt later
freezes a running unwind mid-wave, and an honest intermediary caught at the frozen
wave-front is left short for good — a genuine theft channel for a referee + payee
coalition.** That finding is the section's headline; the four planned cases otherwise
price the referee's worst at or below what § 13.4891 already charged.

**Mechanism** (additive to `PayeeReferee.tla`; the honest config's state graph is
untouched — regression re-runs below). Definition-override knobs `ByzRefValue == {R}`,
`SwitchOn == TRUE`, `ByzRefBothOn / ByzRefExpiredOnlyOn == FALSE` let each abuse cfg
flip `Byzantine` and one switch via `CONSTANT x <- y` (the Nominator precedent), leaving
every existing cfg's assignments untouched. Two new `PRNext` disjuncts, both gated on
`Ref ∈ Byzantine` plus their switch, all other variables pinned: `ByzRefBoth` sets
`receipt` **and** `rexpired` in one step (no guards at all — the blind double-sign), and
`ByzRefExpiredOnly` sets `rexpired` with **no** deadline guard and **no** `~receipt`
guard (the bogus early expired). New invariants: `PayeeNeverShortOnGoodLift` (the attack
invariant — antecedent "every edge committed ∧ not an honest-referee expired", built to
**fail** under the attack) and `ColludePayerBal` (`WaveDonePR ⇒ Bal(Payer) = 0 ∧
Bal(Payee) = 0` — the § 13.4882 `ColludePinned` shape for the referee + payer coalition).
New probes: `ProbeNoLateReceipt`, `ProbeNoFrozenShort` (receipt ∧ rexpired ∧ all edges
committed ∧ an honest non-payee short — the ordering finding's witness), and
`ProbeNoEarlyExpiredForfeit` (the payee's tally committed **and** reversed at
`now < Expire` — a state no honest referee can produce, see finding 2).

All runs TLC 2026.12.03, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on an 8-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
4-minute timer. **NO VIOLATION anywhere except the deliberate witnesses, each recorded
as expected.**

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `PayeeRefereeAbuse` | `Byzantine = {R}`, `ByzRefExpiredOnlyOn` — bogus expired at will | **no violation** of the holding set: `TypeInvariantPR`, `SettledNoHonestShortPR`, `FullUnwindEvenPR`, `ReceiptNoReversal`, `RecoStaysExpiredReversible`, `RecovOnlyByExpired`, `ReceiptBlocksExpired`, `ReceiptOnlyWithCommit`, `RefSignsNothing`, `GeometryInvPR`, `WaveOrderedPR`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `MonotonePR` — the attack's damage stays inside § 13.4891's containment claims | bounded (78.3 M gen / 16.0 M distinct, depth 15) + sim (11.2 M / 55.8 k traces) |
| `scratch-PayeeRefereeAttackProbe` | `PayeeNeverShortOnGoodLift`, deliberately FALSE under the attack | **VIOLATED** — the attack witness: a cleanly committed lift unwinds on a bogus expired and the payee forfeits (57-state trace, below) | `-simulate -depth 80` at 155.5 k states, ~2 s |
| `scratch-PayeeRefereeEarlyForfeitProbe` | `ProbeNoEarlyExpiredForfeit`, deliberately FALSE | **VIOLATED** — the **sharp** witness: committed + reversed with the deadline not yet passed, all 25 states at `now = 0` — unreachable by any honest referee | `-simulate -depth 30` at 1.35 M states / 23.6 k traces, 5 s |
| `PayeeRefereeBoth` | `Byzantine = {R}`, `ByzRefBothOn` — blind double-sign | **no violation** incl. `PayeeNeverShortOnGoodLift`, `ReceiptBranchPaid`, `ReceiptNoReversal`, and `ProbeNoExpiredReversal` held **positively** — the double-sign licenses nothing (`ReceiptOnlyWithCommit` deliberately excluded: a byzantine receipt is blind by construction — *argued*, not run; a receipt only ever protects the payee) | bounded (77.8 M / 16.5 M, depth 15) + sim (10.7 M / 52.7 k traces) |
| `scratch-PayeeRefereeBothProbe` | `ReceiptBlocksExpired`, deliberately FALSE | **VIOLATED** — the both-signed state really exists, at depth 2 via `ByzRefBoth` (it was § 13.4891's honest guarantee; here it is the byzantine marker) | BFS, 27 gen / 24 distinct, <1 s |
| `scratch-PayeeRefereeBothPaidProbe` | `ProbeNoReceiptPaid`, deliberately FALSE | **VIOLATED** — blind both-sign from init, then the lift commits and **everyone is paid** (A −1, D +1, rest 0): double-signing at once harms nobody | `-simulate -depth 80` at 10.2 k states / 54 traces, 1 s (54-state trace) |
| `PayeeRefereeColludePayer` | `Byzantine = {R}`, `ByzRefExpiredOnlyOn`, read as referee acting *for* the payer | **no violation**: `ColludePayerBal` + the full holding set — the coalition is pinned at walk-away (below) | bounded (104.5 M / 21.2 M, depth 15) + sim (22.6 M / 112.2 k traces) |
| `PayeeRefereeSilent` | `Byzantine = {R}`, both switches off — the referee signs **nothing** | **no violation**, and `ProbeNoReceipt` / `ProbeNoExpired` / `ProbeNoExpiredReversal` held **positively**: a silent referee signs nothing and reverses nothing; `PayeeNeverShortOnGoodLift` holds — the chit layer degrades exactly to candidate 1 | bounded (76.7 M / 16.9 M, depth 15) + sim (11.3 M / 64.4 k traces) |
| `scratch-PayeeRefereeBothOrder` | **both** switches on (expired may land first, receipt later); holding set incl. `RecoveryStable`, `MonotonePR`, `SettledNoHonestShortPR`, `FullUnwindEvenPR`; `RecovOnlyByExpired` deliberately absent | **no violation** — a late receipt **un-reverses nothing**: reversals already attached stand (`RecoveryStable`), the receipt only stops the wave's *future* | bounded (79.8 M / 15.5 M, depth 14); the sim leg of this cfg was not run (budget) — the BFS leg plus the two witness probes below carry the finding |
| `scratch-PayeeRefereeLateReceiptProbe` | `ProbeNoLateReceipt`, deliberately FALSE | **VIOLATED** — expired → `AttachExpired(A)` on `{A,B}` → `ByzRefBoth`: a receipt really can land on a route already part-reversed, at depth 4 | BFS, 1.7 k gen / 735 distinct, <1 s |
| `scratch-PayeeRefereeFrozenShortProbe` | `ProbeNoFrozenShort`, deliberately FALSE | **VIOLATED** — **the ordering finding's witness** (50-state trace, below): an honest intermediary short, permanently, with every edge committed | `-simulate -depth 80` at 444.9 k states / 2.35 k traces, 3 s |
| `PayeeReferee` (honest) re-run | additivity regression after the abuse-layer edit | **no violation** — the honest config is untouched (§ 13.4891 recorded 83.4 M / 17.9 M depth 15; BFS chunk boundaries differ run to run) | bounded (73.0 M / 15.7 M, depth 15) |
| `scratch-PayeeRefereePinned` re-run | add-a-variable regression after the edit | **no violation** — every wrapped base action still pins `recov` and the two booleans (recorded shape 149.8 M / 29.7 M depth 17) | bounded (132.8 M / 26.7 M, depth 17) |

**Finding 1 — double-signing at once is self-defeating.** `ByzRefBoth` fires from init
(depth 2): both booleans set, no guard consulted. But `TimekeeperReverses` is
`rexpired ∧ ~receipt`, so the referee's own receipt blocks its own expired — **no reversal
is ever licensed** (`ProbeNoExpiredReversal` held positively in the Both cfg), the commit
stands, and the BothPaid witness runs to the fully-paid steady state: payer −1, payee +1,
everyone else 0. The two § 13.4891 invariants that "fail" here fail as designed:
`ReceiptBlocksExpired` was the *honest* guarantee (its violation is the byzantine marker,
witnessed at depth 2), and `ReceiptOnlyWithCommit` is excluded because a byzantine receipt
is blind by construction — *argued, not run*, and harmless: a receipt only ever protects
the payee.

**Finding 2 — a bogus expired is the attack: the payee forfeits a cleanly committed
payment.** The 57-state witness (`scratch-PayeeRefereeAttackProbe`): promises gossip; two
ticks pass `Expire`; `ByzRefExpiredOnly` signs the bogus expired; the wave attaches
`{A,B}`, `{B,C}`, `{C,D}` — all **before** the commit lands (reversing a not-yet-good chit
is harmless, Recovery's reviving-dead-lift boundary); `D` votes `C` after the deadline
(the **C11** skew window), all three edges finalise commit. End state: every chit good,
every tally reversed, `Bal(D) = 0` against intended +1, with no honest expired anywhere —
`PayeeNeverShortOnGoodLift` VIOLATED. This is **C6**'s price, witnessed: a third party
trusted with stall/undo power can exercise it wrongly, and the party that pays is exactly
the party that **chose to accept this referee** — under candidate 2 the payee is
effectively its own nominator, so the § 13.4883 voting-referee contrast closes cleanly:
*there the nominator pays; here the nominator and the victim are the same node.* The
damage is contained (`SettledNoHonestShortPR` holds in the same run — no honest
*non-payee* party is touched, **C4/C5**), and the payee's defence is unchanged from the
honest analysis: **get the receipt** (`ReceiptNoReversal` holds even against a byzantine
referee — a receipt, once signed, is a fence the referee cannot un-sign). One honesty
note on the 57-state witness: its bogus expired lands *after* `Expire` has passed, so its
**timing** is indistinguishable from an honest-late expired — which is why the **sharp**
witness exists: `scratch-PayeeRefereeEarlyForfeitProbe`'s 25-state trace does the whole
attack **at `now = 0`** (bogus expired before any promise, wave reverses all three
tallies, promises complete, `D` votes, `FinalizePR(D)` commits `{C,D}`): the payee's
tally committed **and** reversed with the deadline not yet passed — a state `SignExpired`'s
`now ≥ Expire` guard makes unreachable for any honest referee. Unambiguously byzantine.

**The ordering finding — expired then receipt freezes the wave: a theft channel (the
major new finding, beyond the plan's sketch).** The 50-state witness
(`scratch-PayeeRefereeFrozenShortProbe`): `ByzRefExpiredOnly` signs the bogus expired
early; the wave starts — `AttachExpired` reverses `{A,B}`, then `{B,C}`; **then**
`ByzRefBoth` lands the late receipt. `TimekeeperReverses` goes FALSE **forever** (both
booleans are monotone), so the wave freezes **before `{C,D}`**; the lift then commits
fully. End state, permanent (receipt and `recov` are monotone, committed edges are
stable): `{A,B}` and `{B,C}` reversed, `{C,D}` good — **`Bal(C) = −1, Bal(D) = +1`, A and
B even. One unit moved from the honest intermediary `C` to the payee `D`, for good.** So
"expired-then-receipt" is **not** merely finding 1's self-defeating double-sign split
across two steps: sequenced around a running wave it is a **theft channel for a
referee + payee coalition** — and since the payee is its own nominator under candidate 2,
this coalition is exactly the one the rule's trust story cannot shrug off. It breaks two
claims that held everywhere else in the study: the "no coalition gains more than
walking away" pin (§ 13.4882's standard, met by every other coalition here — the thieves
net +1), and **C4/C5** containment *for this coalition* (the loss lands on an honest
party that neither chose the referee nor skipped any receipt — under the ordering
finding, the payee's own *partner* can pay). What stays true: the freeze is **attributable
in principle** — a receipt+expired pair from one referee is self-proving byzantine
evidence, and honest parties holding both could treat the pair as licence to *finish* the
frozen wave. That fix (evidence ranking, wave-completion licence) was deliberately **not**
designed here when this section was recorded; it is now built, switch-gated, in
§ 13.48954 (`FinishFrozenWave`, `PayeeRefereeFrozenFix.cfg`): the wave completes, the
coalition nets 0, C2/C4/C5 containment is restored — this finding was its first priced
input. Also recorded from the BothOrder leg: a late receipt **un-reverses nothing**
(`RecoveryStable` and `MonotonePR` hold with both switches on) — the theft needs no
rollback mechanics, only a well-timed freeze.

**Finding 3 — referee + payer collusion gains nothing beyond walk-away.** Read
`PayeeRefereeColludePayer` as the referee acting for the payer: the bogus expired is now
the *payer's* tool to claw back a payment it had legitimately committed. The run pins the
coalition at exactly the walk-away default: `ColludePayerBal` holds — at `WaveDonePR` the
payer ends at 0 (its payment came back; it gained nothing it did not already have before
the lift) and the payee at 0 (the forfeit, as in finding 2). No honest intermediary is
touched (`SettledNoHonestShortPR`), and the payer cannot *keep goods and the money* at the
chit layer — whether goods already shipped against the un-receipted commit are lost is the
**goods layer**, *reasoning not modelled*: the prudent payee's **C12** discipline (deliver
only after the receipt) is exactly what makes this coalition's gain zero in practice. The
§ 13.4882 `ColludePinned` shape, reproduced under a different cheat.

**Finding 4 — the silent referee degrades to candidate 1.** `PayeeRefereeSilent` holds
its whole set with the three signing probes held **positively**: a referee that signs
nothing produces no receipt, no expired, no reversal — the chit layer is exactly
candidate 1 (§ 13.489), and `PayeeNeverShortOnGoodLift` holds. The timekeeper is additive
at the chit layer, now checked against a *byzantine*-silent referee, not just argued from
the honest module. What silence costs is **R28**'s evidence, not value: no receipt means
the payee cannot safely deliver (**C12**, goods layer — *reasoning*), no expired means the
payer still cannot conclude death (**C9** falls back to candidate 1's "only the payee's
signed void proves anything"), and the hanging lift's reserved capacity is **H1** —
*reasoning*, the chit layer stays clean in every run. **The decision-layer liveness
kernel is built but its exhaustive run is DEFERRED to a human/CI budget.**
`LivePayeeRefereeSilent.tla/.cfg` (3-node shrink of `LivePayeeResolve` + the silent
byzantine referee in `Voters`; PROPERTY `Resolves`, expected HOLDS) was launched in
model-checking mode per the 13.46 discipline and stopped at the ~10-minute agent-runnable
wall-clock limit still expanding: 18.2 M states generated / 2.97 M distinct at depth 19,
queue ≈ 1.1 M and growing, throughput ≈ 2.3 M states/min, **no violation in the explored
prefix** (every periodic temporal-property pass clean). The § 13.46 budget note predicted
the blow-up class, with a new datum worth recording for extenders: the silent referee is a
**gossip sink** — `held[R]` grows with every deliverable signature subset, multiplying
the 36.9 k-state base kernel by ~100× and counting. The liveness *claim* for the silent
case therefore stands as: structurally argued (R has no enabled action, so `LiveSpec`'s
fairness obligations and `Resolves`' honest quantifier are untouched by its presence) +
the clean explored prefix + `PayeeRefereeSilent`'s bounded chit-layer verdicts — with the
exhaustive temporal verdict deferred, not quietly dropped.

**Containment at N ≥ 5: argued, not run** (the original ticket's allowance). No
`Containment`-style sweep was run for the abuse layer; on this N = 4 route every
remote-edge invariant is vacuous (§ 13.45's trap). The argument: every reversal here
travels the same `AttachExpired` wave whose boundary is **fixed at the payee**
(`GeometryInvPR`), so the blast radius is the route itself, as in § 13.4881's
`RecoveryPayee` geometry; and the § 13.4882 N = 5 carry-over applies unchanged (the
recov layer travels by the same gossip). The one place the argument thins is the frozen
wave: on a longer route the frozen front strands whichever intermediary it stopped at —
the *identity* of the victim scales with route length, but the *mechanism* (one short
party at the front, everyone behind it even, everyone ahead paid) is pinned by
`GeometryInvPR` + `WaveOrderedPR` independent of N.

**Bearing, by id.** **C2** (consequences fall on the party acting badly) — holds for
findings 1–4 (the referee's mischief costs the payee that chose it, or nobody), **fails
for the referee + payee coalition** (the frozen wave bills an honest intermediary —
witnessed; the one C2 break in the whole candidate-2 study — **closed by the § 13.48954
wave-completion licence**, which turns the self-proving pair into the honest parties'
licence to finish the unwind). **C4/C5** — containment
holds in every single-cheat case (`SettledNoHonestShortPR` everywhere), breaks only for
that same coalition (restored with the § 13.48954 fix armed). **C6** — the third-party power is now priced byzantine: its worst
*solo* act forfeits the payee's payment (witnessed, finding 2) and its worst *coalition*
act moves one unit (witnessed, ordering finding); both strictly smaller than a voting
referee's honest-party split (§ 13.4883 contrast). **C9** — expired remains evidence of
death even from a byzantine referee (it can only be *wrongly early*, not forged into
commit power); the sharp witness shows early-expired is **self-incriminating** when
paired with the commit timeline. **R24** — unchanged: no byzantine action adds a vote;
`RefSignsNothing` held in every abuse run. **R28** — the silent case prices the duty to
answer: silence costs evidence (and H1 capacity — *reasoning*), never chit-layer value.
**H1** — every capacity/goods claim above is *reasoning*; the chit layer stays clean in
every recorded run.

## 13.61 payee + timekeeper, order-free form — the frozen-wave theft by construction cannot persist

The one theft the whole candidate-2 study found (§ 13.4892's ordering finding) is the **frozen wave**: a
byzantine timekeeper signs *expired* early, the unwind reverses the first tallies, then a late *receipt*
lands — and because today's reverse licence is `TimekeeperReverses == rexpired ∧ ¬receipt`, the late receipt
turns the licence FALSE **forever**, the wave freezes before `{C,D}`, the lift commits, and an honest
intermediary at the frozen front is short for good. § 13.48954 patched it by *adding* a second action
(`FinishFrozenWave`) that recognises the receipt+expired pair as self-proving byzantine evidence and lets
honest parties finish the frozen wave.

**A5** of [`lift-rules.md`](../../docs/lift-rules.md) writes the same design in an **order-free** form — one
where no rule tests the *absence* of a fact. Its reverse licence is keyed on *expired* **alone**
(`reverse(e): { by: giver(e), requires: holds(giver(e), expired) }`), dropping the `¬receipt` test. A5
predicted (marked *unconfirmed*) that "an unwind no longer depends on *not having seen* a receipt, so the
frozen-wave theft should not arise in this form," and asked what the double-signature rank does to the
referee's *nominator*. This section confirms both for candidate 2.

**Mechanism** (additive to `PayeeReferee.tla`, switch-gated — the honest and abuse configs are byte-identical
until a cfg turns the switch on; no existing cfg names it). One new switch `OrderFreeReverseOn` (FALSE by
default), one new licence `OrderFreeReverses == rexpired` (no `¬receipt`), and one new action
`AttachExpiredOrderFree(n)` — `AttachExpired`'s exact shape (honest endpoint, payee-fixed boundary
`ExpiredReversibleEdges`, wave order `WaveReached`, idempotent `recov` write, every other variable pinned)
with the licence swapped and **no wave-started guard**: the order-free licence *is* the unwind, so it may
start the wave as well as continue it (unlike `FinishFrozenWave`, which only ever finishes one). When the
switch is on, plain `AttachExpired`'s steps (`rexpired ∧ ¬receipt`) are a **subset** of
`AttachExpiredOrderFree`'s (`rexpired`), so leaving `AttachExpired` live adds no reachable state (`recov`
writes are idempotent) — the two never race; `AttachExpired` is left untouched precisely so the switch-off
state graph is provably identical. Two new invariants: `OrderFreeNeverStuck` (A5's prediction as a theorem —
whenever expired is held and a started, in-boundary, wave-reached tally is unreversed, some honest giver is
licensed to take it one step further) and `RecovOnlyByRExpired` (`(∃ recov) ⇒ rexpired`, the universally-true
replacement for `RecovOnlyByExpired`, which breaks by design under order-free).

All runs TLC 2026.12.10, `-fpmem 0.5`, local-disk `-metadir` under `/var/tmp/tlc` (deleted after recording).
Unlike the § 13.4891/13.4892 runs (4-worker, 8-minute BFS chunks), these bounded legs are **shorter ~100 s
4-worker chunks** (the frontier depth is noted and is a snapshot, not a complete search — see
[runs.md](runs.md)'s pre-existing note that bounded counts are timeout cuts); "sim" is a `-simulate -depth 80`
sweep,
also ~100 s. **NO VIOLATION anywhere except the two deliberate witnesses, each recorded below as expected.**

| Config | Shape | Checked | Outcome | Run stats |
|---|---|---|---|---|
| `scratch-PayeeRefereeOrderFreeHonest` | order-free ON, honest referee (`Byzantine = {}`) | full honest holding set **incl. the four receipt invariants** + `OrderFreeNeverStuck`, `RecovOnlyByRExpired` | **all hold** — order-free is a no-op for honest operation (receipt/rexpired stay mutually exclusive, `SignExpired` keeps its own `¬receipt` guard) | bounded (9.4 M gen / 2.2 M distinct, depth 13) + sim (3.2 M states / 17.3 k traces) |
| `PayeeRefereeOrderFree` | order-free ON, `Byzantine = {R}`, **both** byz switches on, `FinishFrozenWaveOn` **OFF** | `TypeInvariantPR`, `OrderFreeNeverStuck`, `SettledNoHonestShortPR`, `FullUnwindEvenPR`, `ColludePayerBal`, `RecovOnlyByRExpired`, `RecoStaysExpiredReversible`, `RefSignsNothing`, `GeometryInvPR`, `WaveOrderedPR`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `MonotonePR` | **no violation** — the order-free form stands **without** the 13.48954 fix; the wave is never a dead end | bounded (10.0 M / 2.1 M, depth 13) + sim (3.4 M / 17.9 k traces) |
| `scratch-PayeeRefereeOrderFreeFrozenProbe` | `ProbeNoFrozenShort`, deliberately FALSE, order-free ON, both byz switches on | — | **VIOLATED** — the frozen-short *state* (receipt ∧ rexpired ∧ all committed ∧ honest non-payee short) is still reachable, now as a **mid-wave transient** (below) | `-simulate -depth 80` at 22.4 M states / 117 k traces |
| `scratch-PayeeRefereeOrderFreeCompletionProbe` | `ProbeNoWaveCompletion`, deliberately FALSE, order-free ON, `FinishFrozenWaveOn` **OFF** | — | **VIOLATED** — `AttachExpiredOrderFree(C)` reverses the frozen front `{C,D}` **while a receipt stands** (5-state trace, below); the direct mirror of the 13.48954 witness, taken by a *different* action | BFS, 10.7 k gen / 3.5 k distinct, <1 s |
| `PayeeRefereeOrderFreeColludePayer` | order-free ON, `Byzantine = {R}`, `ByzRefExpiredOnly`, coalition lens | `ColludePayerBal` + the holding set | **no violation** — the referee + payer coalition is pinned at walk-away (payer 0, payee 0) | bounded (9.7 M / 2.1 M, depth 13) + sim (3.2 M / 15.9 k traces) |

**Switched-off = identical, shown.** The guarantee is *structural*: `AttachExpiredOrderFree`'s first conjunct
is the FALSE constant `OrderFreeReverseOn`, so with the switch off it is identically `FALSE ∧ …` — zero
transitions, the next-state relation textually unchanged — and no existing `.cfg` names the switch. Shown
empirically on two fast, violation-terminated probes run **single-worker** (deterministic BFS) on the module
at HEAD and on the edited module, switch off: `scratch-PayeeRefereeExpiredProbe` gave **40 gen / 30 distinct**
on both, `scratch-PayeeRefereeReversalProbe` **231 gen / 132 distinct** on both — byte-identical to the
violation. (These single-worker counts differ from the 4-worker numbers in § 13.4891's table, which were
nondeterministic across workers; the identity here is HEAD-vs-edited at the *same* worker count, the sound
comparison.) The add-a-variable regression `scratch-PayeeRefereePinned` re-ran clean on the edited module (no
violation, depth 15, 7.7 M distinct and climbing on the recorded 26.7 M / depth-17 trajectory).

**The still-reachable short state is now a transient, not a theft** (the 32-state `-simulate` witness from
`scratch-PayeeRefereeOrderFreeFrozenProbe`). `ByzRefExpiredOnly` signs the bogus expired; `AttachExpiredOrderFree`
reverses `{A,B}` then `{B,C}`; `ByzRefBoth` lands the late receipt; the lift finalises every edge commit. End
of trace: `receipt = TRUE`, `rexpired = TRUE`, `recov = {A,B}↦TRUE, {B,C}↦TRUE, {C,D}↦FALSE`, every edge
`"commit"` — so `Bal(C) = −1 < Intended(C) = 0`: the honest relay `C` is short. **The same state the no-fix
model froze at.** The difference is the exit: under order-free `OrderFreeReverses == rexpired` is *still true*
here (the receipt removed no guard), so `AttachExpiredOrderFree(C)` (or `(D)`) is enabled to reverse `{C,D}` —
`OrderFreeNeverStuck` holds at this very state (checked HOLDING in `PayeeRefereeOrderFree`). The short state is
a **reachable mid-wave transient**, and the exit is **always enabled**; a theft needs *permanence*, and
permanence is exactly what order-free removes. That `AttachExpiredOrderFree` really takes the completing step
under a standing receipt is witnessed separately by `scratch-PayeeRefereeOrderFreeCompletionProbe` (5 states:
`ByzRefBoth` sets both facts, then `AttachExpiredOrderFree` reverses `{A,B}`, `{B,C}`, `{C,D}` in turn — the
third is the `ProbeNoWaveCompletion`-violating step, `recov[{C,D}]` FALSE→TRUE with `receipt = TRUE`).

**The four report questions, answered** (all confirmed by the runs above):

- **Is the theft reachable?** The short *state* is reachable (`ProbeNoFrozenShort` VIOLATED) — a mid-wave
  transient. The *theft* (a **permanent** stranding) is **not** reachable: `OrderFreeNeverStuck` holds, so
  from every short state an honest giver is licensed to finish the unwind. A5's prediction is **confirmed**
  for candidate 2.
- **Does anyone honest end short?** At the completed unwind (`WaveDonePR`) no honest **non-payee** is short
  (`SettledNoHonestShortPR`), and every party sits at `Bal = 0` (`FullUnwindEvenPR`). The payee forfeits its
  payment — by its own choice of referee.
- **Who bears the double signature — the nominator (C7)?** The loss lands on the **payee**, which under
  candidate 2 **is** the nominator (it accepted the voter set before promising, **C6**/**C7**). A5's
  top rank rule "`double(referee, timekeeping) → recovery against the nominator`" and its second rule
  "`present(expired) → the unwind`" bill the **same node** here, because the payee-fixed unwind boundary
  (`GeometryInvPR`) already routes recovery to the payee = the nominator. No honest relay bears it.
- **Vs. the 13.48954 fix.** Same end state (full unwind, payee bears, no honest non-payee permanently short),
  reached two different ways. 13.48954 keeps `reverse = rexpired ∧ ¬receipt`, lets the wave **freeze**, and
  adds a **second** action (`FinishFrozenWave`, gated on the double-sign *proof* and a started wave) to escape.
  Order-free uses **one** licence (`reverse = rexpired`) that **never freezes** — no proof detection, no
  completion action, no wave-started guard. Order-free is also *more* robust: it completes even on a pure
  bogus-expired where no receipt is ever produced (so the double-sign proof never exists), which
  `FinishFrozenWave` would not act on. The trade — shared by *both* forms, not a distinguisher — is that a
  receipt is not a permanent fence against a byzantine referee: `ReceiptNoReversal` breaks under both, by the
  same rank rule (the double-sign / expired rank outranks the receipt's value).

**Scope limit (argued, not checked).** Candidate 2 cannot *distinguish* A5's two top rank rules, because
nominator = payee = the party at the unwind boundary, so "recovery against the nominator" and the payee-fixed
unwind point at the same node. This section therefore confirms the double-sign **does not strand an innocent**
(loss stays on payee/nominator); it does **not** exercise routing recovery to a nominator that is *not* the
payee. That needs a voter set where the nominator and payee differ — a different route/nomination model,
parked in the backlog ticket `feat-tallynet-formal-nominator-not-payee` (deleted 2026-12-11: referee designs ruled out). A both-switches-*and*-`FinishFrozenWave`-on
config is redundant (the order-free form is designed to stand alone) and is argued, not run; `FinishFrozenWave`
is dead code in every order-free cfg (`FinishFrozenWaveOn` FALSE).

**Bearing, by id.** **A5** — its order-free reverse form is confirmed expressible and *correct* for
candidate 2: the frozen-wave theft cannot persist, as predicted. **C2** (consequences fall on the party acting
badly) — restored for the referee + payee coalition *by construction*, a second independent route to the same
repair § 13.48954 reached by evidence ranking. **C4/C5** — containment holds: no honest non-payee is ever
permanently short. **C6/C7** — the double signature bills the payee/nominator, the party that accepted the
referee; priced at the same minimum as § 13.4891 (stall/undo, never commit). **C12** — the payee that skips
the receipt and lets the deadline pass harms only itself, here under a byzantine referee and the order-free
licence alike.
