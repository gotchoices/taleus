# The escalation ladder: human rungs above the sealed lift (13.68)

**Question.** The seal (13.67, `seal-phase.md`) made the automated lift safe at the price of liveness: one
absent or silent participant blocks the complete seal forever and the lift is a permanent hostage (the
SealDark witness; the action-set argument). The developer's direction: machines guarantee safety and stall;
**people are the best judges of liveness** (they can find out out-of-band whether a party is dead or gone —
the principled answer to C9), and the stalled parties have rights of recourse. This ticket models that
recourse as a **ladder of rungs** on top of the seal and proves the 3-party shape, re-using 13.651's
human-stall shapes while fixing its three worst findings: the any-one stolen key that decided a whole lift
(commit is no longer a human decision at all — only VOID is, and it needs a fixed majority), the joint
classes an honest disagreement could brick (void is a count, not a unanimity), and the refusal lock (the
`repair` roll call is single-signer — no partner's cooperation). Ground rule unchanged: quantify, do not
decide.

**The rungs** (base (i): no release — if the seal does not form, the lift waits):

| Rung | Who | Trigger | Outcome |
|---|---|---|---|
| 0 | machines | — | promise, payee vote, **seal** (13.67, unchanged) |
| 1 | machines | late facts arrive | **the seal completes** — the existing layer finishing once gossip delivers the proof; **no new action exists for this** (`SignSeal` fires the moment `HoldsFullCommitProofL` holds) |
| 2 | people, HIGH keys | a **`repair`** proposal by any ONE participant holding an unsealed chit | humans route the ORIGINAL signatures to a live-but-starved participant and the machine seal completes (rung 1's outcome, human-assisted — witnessed as `repair # {} /\ SealedL`, no human commit fact), **or** `VoidNeedL` participants sign `vote-void` and the lift is DECIDED void on every tally |
| 3 | tally partners, HIGH keys | rung 2 cannot complete | both partners of ONE tally sign HIGH-key void halves — that chit alone reads none (the per-tally secession-style remedy) |
| 4 | the tally contract | a dark partner blocks rung 3 | **named, deliberately unmodelled** — the needs-off-protocol residue |

**Setup.**
- The model: `Local.tla` § 13.68. Switches (overridable definitions, defaulting off — byte identity with
  them off is the regression, exact, see Results): `Ladder` (master — ASSUMEs `FormalSeal`: rung 0 IS the
  seal; mutually exclusive with `HumanStall`, whose commit face is a human decision — a different design)
  and `VoidNeedL`, the **fixed majority-void count over the lift's Participants** — never "a majority of
  those who answered" (time-dependent, not validator-checkable). An ASSUME pins the strict majority
  `VoidNeedL > Cardinality(Participants) \div 2` and `VoidNeedL <= Cardinality(Participants)`.
  **Naming**: the inherited CONSTANT `VoidNeed` is Settlement's payee-vote NC threshold; the ladder's
  quorum is `VoidNeedL` — distinct facts, distinct knobs.
- State: six new variables, one pinned tuple `varsLadder` — `repair` (SUBSET Nodes, append-only: who
  signed the HIGH-key roll-call proposal — SINGLE-signer by design, the refusal-lock fix), `vvoid`
  (append-only HIGH-key vote-void faces; the quorum counts `vvoid \cap Participants` — an off-role stolen
  signature accumulates but never decides, the `OvrQuorumOnL` discipline), `lvoid` (BOOLEAN: the DECIDED
  majority void — 13.651's `ovr` decided-once shape collapsed to a boolean because void is the only human
  outcome), `lvheld`/`lvnet` (decided-void delivery, the `oheld`/`onet` shape: only the DECIDED fact
  travels; roll-call coordination is out-of-band human action), `bvoid` (per-tally bilateral-void halves,
  the 13.651 two-signed `stall` shape).
- Actions: `SignRepair` (honest live participant, `HighKeyOK`, holding an unsealed chit:
  `~SeenCompleteSealL(n)` plus some own-tally promise chit in `held[n]` — node-local and form-verifiable; a
  participant holding the complete seal cannot convene, there is nothing to repair), `SignVoteVoid` /
  `SignBilateralVoid` (honest, live, `HighKeyOK`, `n \notin seal` — the one-signature discipline — and
  `repair # {}`), `ByzRepairSign` / `ByzVoidVote` / `ByzBilatVoid` (the stolen HIGH key, the `ByzOverride`
  precedent: NO honesty, liveness, roll-call or seal guard, per-face dedup only; the bilateral half
  restricted to the thief's own tallies — an off-role half decides nothing and only multiplies state),
  `PushVoidL` / `DeliverVoidL` (the override gossip shapes over `SeenVoidL`).
- Value: the ladder rank, order-free over monotone facts alone —
  **recov (unless `SealBeatsProof`) › sealed › majority-void › bilateral-void(e) › unsealed-commit ›
  pending** — routed through `StallRankValueL`'s `FormalSeal` branch (`LadderRankValueL`; the off-path is
  the prior body verbatim). The seal OUTRANKS both voids: a complete seal past a majority void carries
  `VoidNeedL` double-signers (the exclusivity bound), so the all-N fact wins. There is **no
  `VoidBeatsProof` fork**: a void and a reverse proof both read none, so they never disagree in value —
  nothing to fork over (`recov` under a decided void is value-consistent by construction).
- Finality: `FinalValueL` branches to `FinalValueLadderL` under the ladder (the seal path keeps
  `FinalValueSL` verbatim). See Finality below.

**Decisions taken (and why), each carried into the model.**
1. **The one-signature discipline** (the 13.651 `SignOverride` precedent): an honest participant signs its
   seal OR a void fact, never both — the seal attests "I hold the full commit proof", a void repudiates
   it. `SignVoteVoid`/`SignBilateralVoid` carry `n \notin seal`; `SignSeal` gained the Ladder-vacuous
   guard `~Ladder \/ (n \notin vvoid /\ \A e : n \notin bvoid[e])` (byte-identical off). `ByzSealProven`
   gained NO guard — byz/stolen double-signing is exactly what the exclusivity bound counts. Consequence:
   on the honest carrier a sealed-and-voided state is UNREACHABLE (`SealVoidExclusiveL` vacuous there,
   like `SealProofExclusiveL` on the honest seal carrier); the coexistence witness needs `Byzantine =
   {B,C}` with both HIGH keys stolen.
2. **Honest void licences gate on `repair # {}`** — the roll call convened — read GOD'S-EYE (the 13.651
   stall-exists precedent: human coordination is out-of-band). **The bilateral void shares the gate,
   deliberately**: rungs 2 and 3 are both outcomes of the one roll call; a two-party kill with no roll
   call anywhere is rung 4, the tally contract, out of protocol. Tradeoff: this makes rung 3 unavailable
   until someone convenes — the cost of keeping the per-tally remedy inside the escalation instead of a
   free-floating licence.
3. **Rung 2's commit arm is NOT a new action.** Gossip (`Push`/`Deliver` + the seal layer) is already
   free, so "humans route the proof" is witnessed as the state `repair # {} /\ SealedL`
   (`ProbeNoRepairSealL`) — and rung 1 is the seal completing, period; no "rung-1 action" exists.
4. **Decided-once is trivial by the boolean**: every `vvoid` writer re-checks the quorum in its own step
   (`lvoid' = lvoid \/ VoidQuorumL(vvoid')`), so the 13.651 latent-quorum hole cannot occur at ANY route
   size (contrast `OverrideDecidesL`'s ≥ 4-party caveat) — checked both directions (`VoidDecidedSoundL`,
   `NoLatentVoidQuorumL`).
5. **The seal rest law and both prior convergence laws are deliberately EXCLUDED from ladder carriers**,
   each replaced by a successor (the 13.651 caveat pattern): `ConvergesMixL`/`ConvergesSealL` — a decided
   void masks a committed edge's value, which is the point (`ConvergesLadderL` is the law here);
   `NoHonestShortSealRestA` — **expected violated and witnessed exact** (see Results): a bilateral void of
   {A,B} beside a record-committed {B,C} leaves honest B at −1 while `AllDealtL` holds. B signed that void
   itself — **the secession boundary falls on a CONSENTER** — so the successor
   `NoHonestShortLadderRestA` carves out `LadderConsentedL(n)` (n's key on a vote-void face or a bilateral
   half) and is green.

**Results.** Payment route `<<A, B, C>>` — payer A, relay B, payee C; all configs base (i), default fork,
`VoidNeedL = 2` unless said. Honest carrier = `LocalMix3Seal`'s constants + the ladder armed.

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Byte identity with every switch off: the ladder layer adds NOTHING to any pre-existing space (`LadderInertL` now checked on both legs) | holds — exactly 6,099,717 / 893,658 / depth 30 and exactly 45,566,435 / 4,977,717 / depth 33 | **complete** (~55 s / ~5.5 min) | LocalDirectOff, scratch-LocalMix3NoRelFinal |
| The honest 3-party carrier: the exclusivity bounds (`SealVoidExclusiveL`, `BilatSealExclusiveL` — both vacuous here by the one-signature discipline, see the coexist witness), half-void inertness (`HalfBilatVoidInertL`), the ladder rest law (`NoHonestShortLadderRestA`), the ladder convergence law (`ConvergesLadderL`), catch-up (`CatchUpL`), key separation (`LadderKeySeparationL`), decided-once both ways (`VoidDecidedSoundL`, `NoLatentVoidQuorumL`), **finality stability** (`FinalValueStableL` over `FinalValueLadderL`), and the full inherited seal/ledger set (`SealByParticipantsL`, `SealGroundedL`, `ShipSafeSealL`, `SealProofExclusiveL`, `ConvergesL`, `SettledNoHonestShortL`, `VoidEndEvenL`, `OneUnitFloorL`, `UnitRangeA`, `RecovInertL`, `StallInertL`, Atomicity/EdgeAtomicity, `VoidSafety`) | holds as far as searched | bounded (2 × ~9-min checkpointed BFS: clean through depth ~16, 44.9 M gen / 12.3 M distinct, queue 7.5 M at the cut — **exhaustive deferred, checkpoint kept** at `/var/tmp/tlc/ladder-carrier/26-12-11-18-03-42.031`) + simulation (depth 60, 12.7 M states / 237.9 k traces, 0 violations) | LocalMix3Ladder |
| **The stolen HIGH key decides nothing alone** (the 13.651 any-one fix, measured): `HighCompromised = {C}`, node honest, key stolen — `VoidNeedsSoundKeyL` (a decided majority void carries ≥ 1 uncompromised participant key) and `BilatNeedsSoundKeyL` (a completed bilateral void carries ≥ 1 uncompromised half), plus the full carrier holding set | holds as far as searched | bounded (~9-min checkpointed BFS: clean through depth ~15, 47.0 M gen / 6.85 M distinct, queue 4.0 M — checkpoint kept at `/var/tmp/tlc/ladder-stolen/26-12-11-18-30-51.808`) + simulation (depth 60, 7.2 M states / 132.0 k traces, 0 violations) | LocalMix3LadderStolen |
| A repair roll call really convenes — ONE signer, no partner | fails — expected (exact BFS, 4-state trace) | witness (BFS, 1 s) | scratch-LocalMix3LadderRepair |
| **Rung 2's commit arm**: a roll call convened and the seal then COMPLETED (`repair # {} /\ SealedL` — no human commit fact anywhere) | fails — expected (exact BFS, 15-state trace, 24.3 M gen at the violation) | witness (BFS, ~2 min) | scratch-LocalMix3LadderRepairSeal |
| **Rung 2's void arm**: 2-of-3 HIGH-key votes really DECIDE the lift void | fails — expected (exact BFS, 6-state trace) | witness (BFS, 1 s) | scratch-LocalMix3LadderMajVoid |
| **Rung 3**: a bilateral void really completes (both partners signed, one tally) | fails — expected (exact BFS, 5-state trace) | witness (BFS, 1 s) | scratch-LocalMix3LadderBilatVoid |
| **The secession boundary falls on a consenter**: a completed bilateral void leaves an honest partner short — and the short party is a SIGNER (minimal trace: payee C relinquishes its own still-pending receive-tally, 0 < +1; the −1 shape is the next row) | fails — expected (exact BFS, 6-state trace) | witness (BFS, 1 s) | scratch-LocalMix3LadderBoundary |
| **Why `NoHonestShortSealRestA` is excluded**: {A,B} bilaterally voided beside record-committed edges — honest B at −1 while `AllDealtL` holds, by B's own signature | fails — expected (exact BFS, 14-state trace, final state `bvoid[{A,B}] = {A,B}`, both edges "commit") | witness (BFS, ~1.5 min) | scratch-LocalMix3LadderSealRestExcl |
| **The refusal lock is GONE** (the direct answer to 13.651's `ProbeNoRefusalLockL`): byzantine relay B never cooperates — honest A convenes `repair` ALONE and A + C vote-void to a DECISION | fails — expected (exact BFS, 5-state trace: `SignRepair(A)`, `SignVoteVoid(A)`, `SignVoteVoid(C)`) | witness (BFS, 1 s) | scratch-LocalMix3LadderRefusalGone |
| **The exclusivity antecedent is reachable** — sealed AND majority-voided coexist, at the predicted price: final state `seal = {A,B,C}`, `vvoid = {B,C}`, `lvoid` — exactly `VoidNeedL = 2` double-signers (B, C hold both facts; honest A sealed only) | fails — expected (simulation, 37-state trace, **not minimal**; BFS first cut clean at depth ~12, 177.3 M gen / 35.9 M distinct, ~10 min, without the shape) | witness (simulation, 1 s after the BFS cut) | scratch-LocalMix3LadderSealVoidCoexist (`Byzantine = {B,C}`, `HighCompromised = {B,C}`) |
| Boundary `VoidNeedL = 1`: **the model refuses to instantiate a one-key void quorum** — the strict-majority ASSUME rejects the config at startup (the 13.651 any-one hole, closed at the ASSUME) | TLC exits at the ASSUME (line 672 of `Local.tla`); no state search runs — the rejection IS the result | startup rejection | scratch-LocalMix3LadderVoidNeed1 |
| Boundary `VoidNeedL = 3 = N` (collapses toward the seal's all-N): the majority void still fires with ALL THREE voting | fails — expected (exact BFS, 6-state trace: repair + three `SignVoteVoid`) | witness (BFS, 1 s) | scratch-LocalMix3LadderVoidNeedAll |

**The exclusivity bound (the headline safety property).** A seal needs ALL N participants; a majority void
needs `VoidNeedL > N/2` of them. So a lift both sealed and majority-voided carries ≥ `VoidNeedL`
participants whose seal ("I hold the full commit proof") and void vote BOTH exist — more than half the lift
self-proving equivocation. `SealVoidExclusiveL` states the count and holds on every carrier; the coexist
witness shows the antecedent is reachable exactly as priced: it took TWO stolen HIGH keys plus two byzantine
routine identities to build (the thief votes void with both stolen keys; B and C seal proof-backed via
`ByzSealProven`; honest A seals normally). This is `SealProofExclusiveL`'s economics scaled from ONE
double-signer (the sole-voter payee) to `VoidNeedL` — the bound scales with the voting rule, as
seal-phase.md predicted. The same shape per-tally: `BilatSealExclusiveL` — a bilateral void on a sealed
lift needs both of that tally's partners as double-signers.

**Catch-up (convergence).** `ConvergesLadderL` is green on both carriers: per-edge value is a function of
(edge status, release/reassert presence, reverse presence, the complete seal, the decided void, the two
bilateral halves) ALONE — all append-only/monotone facts, so a reconnecting party computes the same nets
whatever order the evidence landed in. The adversarial leg is `CatchUpL`, also green: a reconnecting party
holding a late UNSEALED commit proof finds majority-void › unsealed-commit, so a decided void stands — the
only road over it is COMPLETING the seal, which needs the void-voters themselves to double-sign (the
exclusivity bound again: self-proving). A who-has-seen delivery split (`lvheld`) is never a value split —
the rank reads the god's-eye decided fact, the ship gate reads what the node holds (the `ovr` /
`SeenOverrideL` split, verbatim).

**Finality — conservative, keyed to the decided facts.** `FinalValueLadderL`, each arm hand-stable and
model-checked via `FinalValueStableL`:
- `recov` under proof-wins: final none, forever (A21, inherited verbatim);
- sealed AND record-ratified (`FinalValueSL`'s sealed arm verbatim — the seal outranks both voids, so no
  void conjunct is needed);
- a decided majority void below a **stably blocked** seal: final none everywhere. `SealBlockedL` is the
  stability predicate: some participant is outside the seal and can never enter it — it is down (crash is
  permanent), or it is a non-byzantine node whose HIGH key is on a void fact (`SignSeal`'s one-signature
  guard refuses it forever; `ByzSealProven` needs a byzantine identity);
- a bilateral void below a stably blocked seal: final none for that tally.
**No arm covers an unsealed commit below an UNDECIDED ladder**: the HIGH-key voids are untimed
people-action (the 13.651 liveness stance), so while a void can still be signed and the seal can still
complete, nothing below a decided void / a complete seal / `recov` is strictly final — the parent ticket's
conservative stance. Note the stolen-key side effect `SealBlockedL` makes precise: a thief that signs a
void face with an honest node's stolen key blocks that node's seal forever (the fact set carries the
repudiation) — the thief cannot decide a void alone (`VoidNeedsSoundKeyL`), but it CAN deny the lift its
all-N finality fact; the lift's exit is then rung 2's void arm.

**The design as a rule set (vocabulary 0 of `../docs/lift-rules.md`).** The seal rule set
(seal-phase.md) plus the ladder's three human facts:

```yaml
facts: [promise, vote, seal, reverse, repair, vote-void, bilateral-void]   # three new HIGH-key facts
licences:
  repair(n):                                   # rung 2's trigger — SINGLE-signer
    by: n, key: HIGH
    requires: participant(n) and holds(n, own-chit) and not holds(n, complete-seal)
  vote-void(n):
    by: n, key: HIGH
    requires: participant(n) and present(repair) and not signed(n, seal)
  bilateral-void(n, e):
    by: n, key: HIGH
    requires: n in partners(e) and present(repair) and not signed(n, seal)
rank:                                          # order-free over monotone facts
  - if: present(reverse(e)) and not seal-wins, then: none          # A21 top rank
  - if: complete(seal) and ratified(e), then: committed, final-per-seal-rules
  - if: count(vote-void, participants) >= VoidNeedL, then: none on EVERY tally
  - if: both-signed(bilateral-void, e), then: none on THAT tally
  - ...the unsealed-commit / pending base otherwise
# VoidNeedL: a FIXED count over the lift's participants, pinned strict-majority
# finality below the seal: only a decided void (with the seal stably blocked), a
# complete seal, or a reverse proof is ever final — an undecided roll call arms
# the rungs forever
```

**Vocabulary gaps** (reported here; `docs/lift-rules.md` is developer-owned and was not edited):
- **HIGH-key multi-signed facts**: `repair`, `vote-void` and the `bilateral-void` halves are accumulating
  signer-set facts under a second key class — vocabulary 0 has neither the key classes (the human-stall
  gap, still open) nor the signer-set fact shape.
- **The fixed-count threshold over participants**: `count(vote-void, participants) >= VoidNeedL` is a new
  quorum form — not the all-N seal quorum, not the role quorums the human-stall gaps list; it needs the
  count AND the domain (participants only: off-role signatures must not count) stated on the licence.
- **The cross-lift `repair` reference**: the void licences require `present(repair)` — one lift-level fact
  gating OTHER facts' licences; vocabulary 0 has no way for a licence to reference a sibling fact's
  presence.
- Already-listed gaps that recur here: key classes, untimed human licences (the voids have no clock), and
  the all-N quorum (the seal's, inherited).

**Lift-model statements this bears on** (nothing developer-owned edited).
- **C9 (refusal = outage).** The ladder is the designed cure for the seal's C9 cost: a participant that
  never seals leaves the lift hostage — now any ONE participant convenes the roll call alone, and the lift
  exits through the seal completing (rung 2a, witnessed) or a majority void (rung 2b, witnessed). The
  refusal lock — 13.651's finding that a refusing partner could keep the lift un-stalled and the human
  layer unreachable — is gone (the RefusalGone witness: decision reached with the byzantine relay never
  cooperating).
- **A20/A21 (attributability / proof on top).** `recov` keeps its top rank (no `VoidBeatsProof` fork
  exists — a void and a proof never disagree in value); every rung collision resolves order-free, and the
  only coexistences that move value against a void are self-proving double-signatures counted by the
  exclusivity bounds.
- **The 13.651 stolen-key finding, answered.** Under the ladder a stolen HIGH key decides nothing alone
  (`VoidNeedsSoundKeyL` / `BilatNeedsSoundKeyL` green, vs `scratch-LocalMix3StallAnyOneStolen` where one
  key decided the lift). What one stolen key CAN still do: convene a roll call at will, and block its
  owner's seal forever (see Finality) — denial, not value movement.

**Caveats — read before citing a green.**
- **Neither carrier search is complete.** The honest carrier BFS was cut at 12.3 M distinct (clean through
  depth ~16, queue 7.5 M and still growing), the stolen carrier at 6.85 M distinct (depth ~15) — bounded
  counts are time-cut snapshots, not proofs, and not comparable across configs. Every invariant in each
  holding set was checked on every state searched, and the depth-60 simulation passes found nothing —
  **design + search, not proof**. Both checkpoints are kept (paths in Results); resume with `-recover` to
  finish out of band. The byte-identity legs are complete and exact; all witness probes except the
  coexistence are exact minimal BFS counterexamples.
- **The coexistence witness is simulation-found, not minimal** (37 states); its BFS cut clean at depth ~12
  after ~10 min on the biggest space of the ticket (two byzantine identities + two stolen keys). The
  minimal sealed-and-voided shape is deeper than an agent slot's BFS.
- **`SealVoidExclusiveL` and `BilatSealExclusiveL` are vacuous on the honest and stolen carriers** — the
  one-signature discipline makes their antecedents unreachable there (that is the finding); the colluding
  witness cfg is where the antecedent lives, and the bound's content there is the double-signer count. A
  carrier-grade search of the colluding space was not run (witness only).
- **`ConvergesMixL`, `ConvergesSealL` and `NoHonestShortSealRestA` must NOT be checked on ladder
  carriers** — each is deliberately violated by design there (the void masks committed value; the
  secession boundary); `ConvergesLadderL` and `NoHonestShortLadderRestA` are the successors.
- **The boundary witness's minimal trace is the degenerate face of the claim**: the payee relinquishing its
  own still-pending receive (0 < +1 intended). The load-bearing −1 shape (an honest party out one unit it
  already gave, beside a committed neighbour) is the SealRestExcl witness, exact at depth 14. Both short
  parties are signers of the void that made them short.
- **A half bilateral void suspends nothing** (`HalfBilatVoidInertL` green), so **a dark partner blocks
  rung 3** — the residue is rung 4 (the tally contract), named and deliberately unmodelled. The lift-level
  exit past a dark partner is rung 2's majority void, which needs no specific partner (any `VoidNeedL`
  participants).
- **3-party artifact**: every node is a `Peers` neighbour here, so closing-link gossip routes around a
  single dark middle and rung 2's commit arm (route the proof, seal completes) is always structurally
  available. Whether machine gossip can reach a starved MIDDLE participant on routes ≥ 4 is the runs
  ticket's question — do not generalize the RepairSeal witness past 3 parties.
- **The roll-call gate is god's-eye** (`repair # {}` read globally by the honest void licences): the model
  treats "the roll call reached me" as out-of-band human coordination (the 13.651 precedent). A
  held-not-god's-eye repair delivery layer would add a delay, not a value split (the rank never reads
  `repair`), but it is unmodelled.
- **`VoidNeedL` is fixed at config time.** What the fixed count costs when many participants are dark is a
  runs-ticket question (at 3 parties with `VoidNeedL = 2`, one dark participant still leaves a quorum; at
  `VoidNeedL = N` the void inherits the seal's all-N liveness hole — the VoidNeedAll boundary cfg is the
  3-party shape of that collapse).
- **Liveness is argued, not model-checked here**: no ladder lasso spec was built (the 13.675 seal lasso
  already did not close in an agent slot, and the ladder only adds actions). The liveness content carried:
  the rungs are untimed human licences — the machines never force them, and the model only proves they are
  AVAILABLE (the witnesses) and SAFE (the holding sets), not that anyone acts.

## The ladder measured (13.681)

The scale-and-cost pass over the model above: the same design run at 4 and 5 parties and on a ring, priced.
**No new mechanism** — only per-module carrier selections, witness probes (`Local.tla` § 13.681, definitions
only), and one witness-only search aid (below). The -model sections above are unchanged.

**Search honesty, stated once.** Only the byte-identity legs are complete and exact (re-run after these
edits: identical to the digit). Every carrier row is a bounded checkpointed BFS **time-cut** plus a depth-60
simulation pass — timeout snapshots, not proofs, and counts are **not comparable across configs** (the two
4-party legs ran concurrently, two of the eight cores' worth slower each; same for the ring pair). 5-party
is simulation-only by design. Witness "fails" are the intended reachability proofs; a simulation-found
witness is **not minimal** and is flagged per row.

**Setup at scale.** `LocalMix4Ladder` / `LocalMix4LadderByzPayee` (route `<<A,B,C,D>>`, `VoidNeedL = 3`),
`LocalMix5Ladder` (`<<A,B,C,D,E>>`, `VoidNeedL = 3`), `LocalRingMix4Ladder` (cycle `<<A,B,C,D>>`, byzantine
originator A, `VoidNeedL = 3` over all four — A holds no stolen HIGH key, so the quorum must be exactly the
honest `{B,C,D}`). All base (i), default fork. The strict-majority ASSUME holds at every size
(3 > 4÷2, 3 > 5÷2). On ladder carriers `ConvergesMixL`/`ConvergesSealL`/`NoHonestShortSealRestA` are
excluded and replaced by their ladder successors, exactly as at 3 parties (the caveat pattern above).

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Byte identity after the 13.681 edits (all definitions, no action or constant) | holds — exactly 6,099,717 / 893,658 / depth 30 and exactly 45,566,435 / 4,977,717 / depth 33 | **complete** (~1.7 / ~5.9 min) | LocalDirectOff, scratch-LocalMix3NoRelFinal |
| The honest 4-party carrier: the full 3-party ladder holding set one relay longer — `SealVoidExclusiveL` now counting ≥ 3 double-signers, `NoHonestShortLadderRestA` with an honest party outside any 3-vote quorum, `ConvergesLadderL`, `CatchUpL`, decided-once both ways, finality stability, full inherited seal/ledger set | holds as far as searched | bounded (~9-min checkpointed BFS, shared box: clean through depth ~11, 17.4 M gen / 3.30 M distinct, queue 2.26 M — checkpoint kept at `/var/tmp/tlc/run681-m4ladder/26-12-11-19-45-44.727`) + simulation (depth 60, 3.7 M states / 35.3 k traces, 0 violations) | LocalMix4Ladder |
| **Byzantine payee beside the rungs**: `recov` LIVE on the 4-party ladder carrier — the seal-vs-recov fork and the void-vs-recov value agreement with a real reversal reachable; `NoHonestShortLadderRestA` held **unamended** (its built-in wave-done recovery carve-out — the 13.652 `RecoveredEvenA` shape — absorbed the mid-recovery transient; no law-conditioning amendment was needed at scale) | holds as far as searched | bounded (clean through depth ~10, 16.1 M gen / 3.81 M distinct, queue 2.97 M — checkpoint `/var/tmp/tlc/run681-m4byz/26-12-11-19-45-44.736`) + simulation (2.5 M / 14.0 k, 0 violations) | LocalMix4LadderByzPayee |
| 5-party honest: no ladder verdict flips with a second remote relay, no new short appears | holds as far as searched | **simulation only, by design** (depth 60, 4.5 M states / 36.1 k traces, 0 violations) | LocalMix5Ladder |
| The ladder on the ring (wrap geometry, byzantine originator): full ladder set with the quorum forced onto the honest three | holds as far as searched | bounded (clean through depth ~10, 13.8 M gen / 3.23 M distinct, queue 2.54 M — checkpoint `/var/tmp/tlc/run681-ringladder/26-12-11-20-02-07.479`) + simulation (2.2 M / 12.4 k, 0 violations) | LocalRingMix4Ladder |
| Rung 2's void arm at 4: 3-of-4 HIGH-key votes decide | fails — expected (exact BFS, depth 7, 1 s) | witness (BFS) | scratch-LocalMix4LadderMajVoid |
| **Rung 2 survives one dark party**: the void decides with relay C down — the fixed count needs any `VoidNeedL` participants, no specific one | fails — expected (exact BFS, depth 8, 2 s; `vvoid = {A,B,D}`, `down = {C}`) | witness (BFS) | scratch-LocalMix4LadderVoidOneDark |
| **Rung 2 dies at two dark** (the fixed count's break-even): B and C down, roll call convened, live participants {A,D} = 2 < 3 and no vote cast — no continuation can decide a void or complete the seal (action-set argument at the probe: every ladder writer requires `n \notin down`, `down` is monotone, no stolen key exists) | fails — expected (exact BFS, depth 6, 1 s) | witness (BFS; the reachability is proved, the *forever* is the argument) | scratch-LocalMix4LadderRung2Dead |
| **Rung 3 dies at a dark partner**: B's half on {B,C} beside crashed C — the half frees nothing and the completing half can never come | fails — expected (exact BFS, depth 6, 1 s) | witness (BFS) | scratch-LocalMix4LadderRung3DarkPartner |
| **Rung 2's commit arm at 4** (the gossip-reach question): the roll call convened by the MIDDLE relay B (`repair = {B}` first) and the machine seal then completed to all four — route-constrained gossip (Peers is the cycle A–B–C–D–A) carried the proof with no human commit fact | fails — expected (47-state trace, **simulation — not minimal**, 2 s, under `NoVoidSignedConstraintL`; see the self-poisoning note below) | witness (constrained simulation) | scratch-LocalMix4LadderRepairSeal |
| **The mid-route split** (the 13.64 HEADLINE-1 shape under the ladder): payer paid ({A,B} committed, value live), sale hanging ({B,C} pending), nothing decided | fails — expected (33-state trace, simulation — not minimal; BFS cut clean at depth ~13, 51.0 M gen / 9.1 M distinct, ~8 min, without the shape) | witness (simulation, 8 s) | scratch-LocalMix4LadderMidSplit |
| ...and the majority void **closes it from the payer's side**: {A,B} committed then read none under the decided void — the payer refunded in-protocol (the completing seal is the other resolution, the RepairSeal row) | fails — expected (39-state trace, simulation — not minimal) | witness (simulation, 2 s) | scratch-LocalMix4LadderVoidRefund |
| **The void clawback** (the 13.652 `VoidClawbackDirect` shape): the payee-side tally {C,D} record-committed, then read none under the decided void — everyone square at the rest (`NoHonestShortLadderRestA` green on the carrier), but a per-tally auditor sees a committed tally voided by a lift-level record | fails — expected (51-state trace, simulation — not minimal; BFS cut clean at depth ~13, 52.3 M gen / 9.2 M distinct, without the shape) | witness (simulation, 1 s) | scratch-LocalMix4LadderVoidClawback |
| **Catch-up witnessed** (`CatchUpL` is the law, this is the state): A did NOT vote, holds the DELIVERED decided void (`lvheld[A]`, `vvoid = {B,C,D}`) beside its own record-committed unsealed tally {A,B} — recomputes none, overturns nothing | fails — expected (38-state trace, simulation — not minimal) | witness (simulation, 8 s) | scratch-LocalMix4LadderCatchUp |
| **The secession rest at 4** (the 13.651 open shape, measured): {B,C} bilaterally voided (both partners signed) beside committed-but-unsealed neighbours — the balance shape is IN the probe, so the violation proves who carries it: B long +1, C short −1, **equal and opposite at the killed tally's seat; A and D exactly even** | fails — expected (32-state trace, simulation — not minimal, 2.5 min / 19.3 M sim states) | witness (simulation) | scratch-LocalMix4LadderSecessionRest |
| **The decided void crosses the wrap**: ring tally {D,A} record-committed, then read none under the honest-three void — the lift-level record reads the same on the closing edge as on any route edge (the 13.675 wrap precedent, ladder edition) | fails — expected (53-state trace, simulation — not minimal) | witness (simulation, 1 s) | scratch-LocalRingMix4LadderVoidWrap |
| **Liveness** (`LadderResolvesL` under `LadderNoHumanCrashSpecL`: machines fair, crash and every rung allowed but never forced): once the record commits everywhere, eventually sealed / majority-voided / bilaterally voided — EXPECTED VIOLATED (the dark party with the rungs idle) | **DEFERRED — no verdict**: cut at 9.7 M gen / 2.03 M distinct / depth ~13, ~9 min, periodic temporal checks passed without finding the lasso; TLC liveness cannot checkpoint-chain, so the leg is not agent-runnable at this size (the 13.675 precedent exactly) — **kept for an out-of-band run**. The finding is carried by the Rung2Dead witness + the action-set argument | liveness model-check, cut without verdict | LocalMix3LadderLassoDark |

**No honest party short — the secession shape at scale.** `NoHonestShortLadderRestA` held on every carrier
cut and simulation at 4, 5 and ring sizes — including the shape 13.651 left open: a bilateral void beside
committed-but-unsealed neighbours. Who carries it, in route terms (the SecessionRest witness, balance
conjuncts checked by TLC): **the two partners of the killed tally, equal and opposite** — the partner who
RECEIVED over a committed neighbour keeps a unit it no longer owes onward (+1); the partner who GAVE over
its committed neighbour is out the unit (−1). Both are **signers** of the void that made it so (the
consenter carve-out, unchanged), and every remote party is exactly even — the 13.633 secession finding
reproduced under seal + ladder at the first size with genuinely remote parties. The witness state is
stronger than required: the killed tally itself was record-committed, and inert half-signs sat on both
neighbour tallies without moving value (`HalfBilatVoidInertL` green throughout).

**Catch-up at scale.** `ConvergesLadderL` and `CatchUpL` green on every carrier cut + simulation at 4, 5 and
ring — all parties that hold the facts agree, whatever order they landed; a who-has-seen delivery split is
never a value split. The witnessed catch-up state: the non-voter receives the decided void late, beside its
own unsealed commit proof, and recomputes none — the only road over a decided void remains completing the
seal, which needs the void-voters to double-sign (the exclusivity bound, now ≥ 3 double-signers at N = 4/5).

**Failure of each rung — what the fixed count costs, and the two residue sets.**

- **Rung 2 dies exactly when dark-count > N − VoidNeedL.** Dark tolerance is `N − VoidNeedL`: at
  `VoidNeedL` = strict majority it is ⌈N/2⌉ − 1 — N=3/VoidNeedL=2 tolerates 1 dark, N=4/VoidNeedL=3
  tolerates 1, N=5/VoidNeedL=3 tolerates 2, ring N=4/VoidNeedL=3 tolerates 1 (minus any byzantine member:
  on the ring the byzantine originator cannot vote, so ONE dark honest member already leaves exactly 3 —
  the quorum has zero slack there). Witnessed both sides at 4: one dark, void decides; two dark, the dead
  state is reached and nothing can ever decide. At `VoidNeedL = N` the void inherits the seal's all-N
  hole (the VoidNeedAll boundary above) — the knob buys exclusivity-bound margin (more double-signers for
  a sealed-and-voided coexistence) at the price of dark tolerance, one for one.
- **Rung 2 has only its void arm when anyone is dark.** The commit arm completes a seal, and a seal needs
  all N signatures — a dark participant makes it unreachable by definition, not by gossip geometry. So the
  gossip-reach question (can the proof reach a starved MIDDLE relay at ≥ 4 parties?) only matters with
  everyone live, and there the answer is YES by machine gossip alone: Peers at 4 is the route plus the
  closing link (a cycle), and the RepairSeal witness completes the seal after the starved middle relay
  itself convened. The roll call's human-assisted sharing is a redundancy, not a necessity, at this size
  and geometry. (Simulation self-poisons here — honest signers that touch a void fact can never seal, so
  random walks almost never finish; the witness ran under a **reachability-sound pruning constraint**,
  `NoVoidSignedConstraintL`: a state constraint only prunes successors, so the found trace is a genuine
  full-space path. ~100 M unconstrained simulation states across three seeds found nothing first.)
- **The needs-a-person set** (resolvable in-protocol, but only if people act): every stuck lift with
  dark-count ≤ N − VoidNeedL. Any one participant convenes alone; then either people route the original
  signatures and the machine seal completes (everyone live), or any `VoidNeedL` live participants vote
  void (some dark). No specific person is ever needed — any majority serves. The cost is attention, not
  permission.
- **The needs-a-court set** (no rung resolves it — rung 4, the tally contract, out of protocol): (a) a
  lift with dark-count > N − VoidNeedL — the Rung2Dead state: no void quorum can form, no seal can
  complete, and each tally with a dark partner cannot even be bilaterally voided (the Rung3DarkPartner
  witness: a half-void frees nothing, ever); live partner pairs can still secede their own tallies, so the
  court residue is exactly **the tallies with a dark partner**. (b) A single tally whose partner is dark
  when its mate wants out — same residue at any dark-count. In both cases the court's subject is per-tally
  and the counterparty is identified: the dark partner.

**Liveness.** `LadderResolvesL` (eventually every stuck lift is decided) is the ladder's "live iff enough
people act" claim, and its EXPECTED violation (people never act, the rungs idle beside the seal's dark
hostage) did not get a machine verdict: the lasso leg cut without closing, exactly as the 13.675 seal lasso
(TLC liveness cannot checkpoint-chain; the spec and cfg — `LadderNoHumanCrashSpecL`,
`LocalMix3LadderLassoDark.cfg` — are kept for an out-of-band run). The content is carried without it: the
rungs are untimed human licences (nothing forces an action), the HIGH-key facts are append-only, and every
honest writer requires `n \notin down` — so a behaviour where the dark party stays dark and no person acts
is a fair machines-only behaviour in which nothing ever decides (the Rung2Dead witness is a reachable
prefix of it). Do not cite a liveness green here; there is none.

**Deferred (named, not half-built).**
- **The 3-party carrier exhaustion** (`LocalMix3Ladder`): not resumed — at its prior cut the queue held
  7.5 M states and was still growing, so a second slot's BFS would move the cut, not close the space. The
  checkpoint remains at `/var/tmp/tlc/ladder-carrier/26-12-11-18-03-42.031` (resume with `-recover`).
- **The kept-duties (timely) leg**: `LocalMixTimely`'s `TNextU` restriction wrappers still exclude the
  ladder actions (the 13.651/13.675 standing deferral). Extending them is model work that did not fit this
  slot — **deferred to the attacks ticket** (13.682), which should report how often rung 2 is reached at
  all with duties kept and delivery bounded (expected: only with a dark party).
- **The stolen HIGH key at ≥ 4 parties** (`VoidNeedsSoundKeyL` at the size where quorums have slack) and
  the colluding coexistence at 4: the attacks ticket's ground.
- **The side-by-side settlement profile row** is NOT written here — it needs the attack-surface numbers
  too; it is the attacks ticket's closing deliverable.

## The ladder attacked (13.682)

The adversarial pass over the model and runs above: the attack surface (padding, minority refusal, the
stolen HIGH key per rung, the combined cases), the byzantine stall-half 13.651 left unmodelled, and the
closing side-by-side profile. **Appends only** — the -model and runs sections above are unchanged. No new
action or constant anywhere: `Local.tla` § 13.682 and `LocalMix4.tla`'s 13.682 block are definitions only
(probes + one witness pruning constraint), and `LocalMix3LadderByzRelay` reuses selections already in
`LocalMix3.tla`. Ground rule unchanged: quantify, do not decide.

**Search honesty, stated once.** The byte-identity legs are complete and exact, re-run after the
`Local.tla` edit (the `LocalMix4.tla` additions are definitions only and sit outside both legs' import
chains). Both new carriers are bounded checkpointed BFS **time-cuts** plus a depth-60 simulation pass —
snapshots, not proofs, counts not comparable across configs. All found witnesses are exact minimal BFS
counterexamples this time (depths 5–6); the ONE unfound witness (StolenBilatShort) is reported as exactly
that, with the argument that carries its claim.

**Setup.** `LocalMix3LadderByzRelay` — the routine-key cheat: `LocalMix3Ladder` + `Byzantine = {B}` (the
middle relay), NO stolen key. `LocalMix4LadderHighComp` — the stolen key at 4 parties:
`LocalMix4Ladder` + `HighCompromised = {C}` (relay C's HIGH key stolen, node honest) — the first size
where the void quorum has SLACK (3 of 4: the thief's vote leaves room to matter; at 3 parties any 2
decide). **Padding is an interpretation, not a mechanism**: a padded seat (one owner running several route
identities) holds a distinct, valid key and behaves protocol-conformantly, so the model — like the record —
cannot represent "same owner"; the padded witnesses pin the STATES (a void decided by fewer real people
than its key count) and the indistinguishability is itself the finding.

**Results.** 4-party rows on route `<<A, B, C, D>>`, `VoidNeedL = 3`, base (i), default fork.

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Byte identity after the 13.682 edits (definitions only) | holds — exactly 6,099,717 / 893,658 / depth 30 and exactly 45,566,435 / 4,977,717 / depth 33 | **complete** (~54 s / ~5.2 min) | LocalDirectOff, scratch-LocalMix3NoRelFinal |
| **The routine-key cheat beside the rungs** (`Byzantine = {B}`, every tally B's): `LadderKeySeparationL` carrier-grade — B appears on NO repair / vote-void / bilateral half, ever — plus the full ladder holding set including `Atomicity`/`EdgeAtomicity`/`RecovInertL` (the RelayHide precedent: a non-voter byzantine has no vote face to equivocate) | holds as far as searched | bounded (~9-min checkpointed BFS: clean through depth ~14, 39.2 M gen / 8.13 M distinct, queue 5.19 M — checkpoint kept at `/var/tmp/tlc/run682-byzrelay/26-12-11-21-08-17.561`) + simulation (depth 60, 5.9 M states / 82.1 k traces, 0 violations) | LocalMix3LadderByzRelay |
| **The stolen HIGH key at 4** (quorum slack): `VoidNeedsSoundKeyL`, `BilatNeedsSoundKeyL`, and `ProbeNoStolenKeyAloneL` (a decided void whose participant votes are ALL stolen is unreachable — the any-one answer as one named invariant, green) + the full carrier holding set | holds as far as searched | bounded (~9-min checkpointed BFS: clean through depth ~11, 37.4 M gen / 5.22 M distinct, queue 3.48 M — checkpoint kept at `/var/tmp/tlc/run682-m4highcomp/26-12-11-21-20-56.289`) + simulation (depth 60, 3.9 M states / 36.9 k traces, 0 violations) | LocalMix4LadderHighComp |
| **The padded majority voids at gain ZERO**: `lvoid` with participant votes exactly {A, B, C} — read B, C as one owner's sybil seats: a "majority of 4" by TWO real people — and every balance 0 (nothing moved; void is the null outcome) | fails — expected (exact BFS, 6-state trace: promise, repair by A, three `SignVoteVoid`) | witness (BFS, 1 s) | scratch-LocalMix4LadderPadded |
| **Stolen key + padding, the worst combined case**: `lvoid` by {B, C, D} with C's vote the thief's and B, D one owner — ONE voluntary real person plus the thief decide; balances all 0 | fails — expected (exact BFS, 6-state trace) | witness (BFS, 1 s) | scratch-LocalMix4LadderStolenPadded |
| **A refusing minority cannot stop rung 3**: A and D cast NO ladder fact (no repair, vote, or half), the void count is stuck at 2 < 3 — and the honest pair B, C still completes the bilateral void of ITS OWN tally | fails — expected (exact BFS, 5-state trace: promise, repair by B, two halves) | witness (BFS, 1 s) | scratch-LocalMix4LadderMinorityRefuse |
| **The refusal lock stays gone at 4**: relay C never cooperates — B convenes ALONE, {A, B, D} vote-void to a DECISION | fails — expected (exact BFS, 6-state trace) | witness (BFS, 1 s) | scratch-LocalMix4LadderRefusalGone |
| **The stolen half imposed on the theft victim** (rung 3's worst stolen-key case): record committed, C SEALED, the thief signs C's bilateral half on {B, C} (only the thief can — honest signing is barred by `n \notin seal`), B completes it genuinely — C at −1 having signed nothing but its seal, and the record shows C seal-and-void "equivocating" | **expected VIOLATED — NOT witnessed**: 2 × ~25 M simulation states (plain + constrained) and a ~7-min constrained BFS (clean through depth ~16, 76.5 M gen / 8.5 M distinct) missed the shape — the full-proof-then-seal prefix exceeds an agent slot. **Kept for an out-of-band run.** The claim is carried in TWO parts, both resting on the same guard gap (`ByzBilatVoid(C)` has strictly FEWER guards than `SignBilateralVoid(C)`, identical effect): (a) the −1-on-victim boundary is the SecessionRest witness state (B +1 / C −1, both halves signed) replayed with C's half FORGED — thief-replayable verbatim, since that state's C-half is already a bare bvoid add; (b) the sharper seal-and-void sting (`C \in seal`, which SecessionRest itself does NOT have — its C-half is honest, so `C \notin seal` there) rests on `ByzBilatVoid` carrying no `n \notin seal` guard, so a thief can add a forged half for an ALREADY-SEALED C — the one thing honest signing forbids. Part (b) is what needs the deep committed-then-C-seals prefix the searches could not reach | searched, not found (probe + pruning constraint kept in the cfg) | scratch-LocalMix4LadderStolenBilatShort |

**The padded majority (the plan's load-bearing claim, measured).** A majority void IS cheap to assemble —
the witness needs six states and two real people where the count says three — and the design survives that
cheapness because the void **moves nothing**: at the witness state every balance is zero, and at any later
rest the carrier laws hold (`NoHonestShortLadderRestA`, `ConvergesLadderL`, `CatchUpL` green on every
carrier cut and simulation). A padded or colluding majority can only *fail a sale* — the payee has not
shipped without a complete seal, the payer is refunded by the same decided fact that killed the sale
(the VoidRefund row above). This is why a vote-majority is tenable here when multi-voter settlement was
ruled out elsewhere: there a quorum DECIDED COMMIT and moved value; the ladder's only human-majority
outcome is the null one, and commit stays an all-N machine fact. Padding against the seal gains nothing
either: padded seats are distinct keys, so `VoidNeedL` padded voters inside a complete seal are `VoidNeedL`
self-proving double-signers — `SealVoidExclusiveL`'s count is interpretation-blind (it counts keys, and the
pad cannot reduce the keys). What padding DOES buy is named under Gaps below: the record cannot tell a
padded majority from a genuine one.

**The refusing minority.** Refusal is simply never acting, and nothing in the model (or the design — the
rungs are untimed human licences) forces a vote: while a blocking minority holds out, the count sits below
`VoidNeedL` forever and rung 2 cannot be overcome — the action-set argument, the same one as Rung2Dead with
"will not" in place of "cannot". The measured answer is rung 3: the MinorityRefuse witness completes a
bilateral void of the honest pair's own tally with the refusers contributing nothing — the per-tally exit
needs no one but the two partners. The residue is exactly the one the runs pass named for dark partners,
with "refusing" substituted: **an honest party whose own partner is the refuser** has no rung left (rung 3
on that tally needs the refuser's key) — the needs-a-court set gains the refusing partner alongside the
dark one, and the two are identical on the record (C9's sharpening, a third time). At 3 parties the
ByzRelay carrier makes this concrete: the byzantine relay is a partner of EVERY tally, so rung 3 is dead
route-wide and the only exit is rung 2's void with the zero-slack quorum {A, C}.

**The stolen HIGH key, per rung (the 13.651 any-one study, against the fixed count).**
- **Rung 2, void arm: one vote.** `ProbeNoStolenKeyAloneL` green as a checked invariant on the 4-party
  stolen carrier (with `VoidNeedsSoundKeyL` / `BilatNeedsSoundKeyL`, now at the size where the quorum has
  slack): a decided void carries at least one uncompromised participant key, and a void by stolen keys
  alone is unreachable at `VoidNeedL` > the stolen count. Contrast 13.651's `"any-one"`, where ONE stolen
  key decided the WHOLE lift on EITHER face — including commit, which moved value. The fixed count caps the
  single stolen key at one vote toward the null outcome.
- **Rung 2, commit arm: nothing to steal.** Commit is never a human decision — the seal is per-participant
  routine-key signatures over a held proof (`SealGroundedL`), and no HIGH key appears anywhere in
  `SignSeal`/`ByzSealProven`. The thief can at most help deliver the real proof, which only completes the
  lift correctly.
- **Rung 3: one half — and this is where theft reaches value.** A completed bilateral void needs the honest
  partner's genuine co-signature (`BilatNeedsSoundKeyL`), so the thief alone kills nothing
  (`HalfBilatVoidInertL`). But the thief's half is indistinguishable from the victim's consent: the
  completed void then imposes the secession boundary's −1 **on the theft victim** — one unit, at the
  victim's own tally, with every remote party even (the SecessionRest shape, thief-replayable by the
  guard-subset argument) — and if the victim had already sealed, the record now shows it seal-and-void
  double-signed: **the forged half turns the self-proving-equivocation evidence against the victim**. This
  is the ladder's sharpest stolen-key residue; its blast radius is still one unit per victim tally,
  direct-partner scale (`UnitRangeA`), needing a genuine counterparty signature per tally.
- **Blast radius and denial.** The value ceiling of key theft is `VoidNeedL` stolen keys ⇒ a decided void —
  still the null outcome. Below that, one stolen key retains two denial levers: convene roll calls at will
  (harmless — a roll call decides nothing, it only opens the void licences), and block the VICTIM's seal
  forever (any void fact under the victim's key trips `SignSeal`'s one-signature guard — `SealBlockedL`;
  the lift's exit is then rung 2's void). Attribution limit, unchanged from 13.651: the record shows WHICH
  key signed, never whether its owner did — a thief's vote and an owner's vote are the same state.

**Stolen key + padding together (the honest-cooperation floor).** The combined witness decides a void with
the thief plus ONE voluntary real person (B and D one owner, C's vote stolen). The floor the record
guarantees is in KEYS: every decided void carries `VoidNeedL` distinct participant keys, of which at least
`VoidNeedL − |HighCompromised|` are sound (`VoidNeedsSoundKeyL`, green) — the ladder's analogue of 13.651's
`OvrNeedsSoundKeyL`. The floor in PEOPLE is not a record fact at all: sound keys need not be distinct
owners. Both floors bound a NULL outcome, so the combined attacker still nets zero (balances zero in the
witness); what the combination actually buys is the same identity gap, deeper.

**A forced seal-vs-void conflict (record-derivability restored).** To make a sealed lift also carry a
decided void, an attacker needs `VoidNeedL` keys signing BOTH facts — self-proving equivocation counted by
`SealVoidExclusiveL`, witnessed at its exact price in the -model pass (two stolen keys + two byzantine
identities at 3 parties). Contrast the finding that sank `"any-one"`: there the WINNER of a commit/void
conflict was temporal — not derivable from the record — so a trusted order was load-bearing. Under the
fixed count every conflict is decided by counting signatures on the record, and every way to force one
manufactures its own evidence. (The one attribution twist: a forged bilateral half can point that evidence
at a theft victim — the rung-3 residue above.)

**The byzantine stall-half (the 13.651 gap, closed for the ladder).** 13.651 left `SignStall` honest-only;
the ladder's answer is measured on `LocalMix3LadderByzRelay`:
- A routine-key cheat **cannot sign any ladder fact** — `LadderKeySeparationL` holds by construction
  (`HighKeyOK` excludes a byzantine non-compromised identity) and is now re-confirmed carrier-grade with
  the byzantine party sitting on every tally of the route. The model ticket deliberately gave routine-key
  byzantines NO bilateral-void action — a byz `bvoid` half exists only via a stolen HIGH key — so "can a
  byzantine void-half strand an honest neighbour" collapses into the stolen-key rung-3 case: contained to
  the killed tally's two seats, remote parties exactly even (the SecessionRest balance conjuncts), no
  neighbour stranded.
- Its whole arsenal is **silence**: refuse to seal (the lift hostage — rung 2 exits past it: the
  RefusalGone witnesses at 3 and now 4), and refuse its bilateral half (kills rung 3 at its own tallies —
  the needs-a-court residue, identical on the record to an outage). Silence moves no value on any carrier
  cut or simulation; a cheat that co-signs its own tally's void kills a tally it is party to — self-harm,
  two-signed, attributable.

**Kept-duties (timely) leg — deferred again, explicitly, with the argument.** Extending `LocalMixTimely`'s
`TNextU` wrappers with the ladder actions turned out to be more than wrapper plumbing, and it was not
half-built: (a) `LocalMixTimely` is a base-(ii) release-armed module with no seal — a duties-kept ladder
leg needs it re-based to base (i) with `FormalSeal`/`Ladder` armed; (b) the duty set has no SEAL duty —
seal signatures travel `snet`, which `SyncedT` (held/net forwarding) never covers, so "a duty-kept lift
seals by the horizon" is not even expressible without designing a new duty, which is model design, not an
attack-ticket errand. The argument carried instead: under the kept duties the record commits before any
deadline (the 13.603 greens) and gossip delivers the full proof to every live participant, so `SignSeal` is
enabled everywhere and rung 1 completes the lift — rung 2 is never NEEDED absent a dark party. It is
however always AVAILABLE: `SignRepair` gates only on holding an unsealed own chit (the 4-state repair
witness fires mid-flight on a perfectly healthy lift), i.e. the design has no "something is wrong" gate on
convening — harmless, since a roll call decides nothing and the void still needs `VoidNeedL` live signers.
Filed as `backlog/debt-tallynet-formal-ladder-timely-leg`.

**Rule-set gaps surfaced by the attack study** (additions to the 13.68 list above; `docs/lift-rules.md` is
developer-owned and was not edited):
- **The identity gap (padding)**: `count(vote-void, participants) >= VoidNeedL` counts SEATS (keys), not
  people. A padded majority is byte-identical on the record to a genuine one — catch-up converges to the
  same null outcome either way (`ConvergesLadderL`), and an offline verifier cannot tell them apart. Any
  people-floor behind the count is an identity/reputation assumption that lives OUTSIDE the lift record —
  in route formation and tally-partner vetting. The rule language has no way to say it.
- **The stolen-key attribution gap**: the record shows which key signed, never whether its owner did; there
  is no revocation/compromise fact, so a forged void fact permanently blocks the victim's seal and a forged
  bilateral half reads as the victim's consent (and, past its seal, as the victim's equivocation).

**Caveats — read before citing a green.**
- **Neither new carrier search is complete**; both cuts are time-boxed snapshots with growing queues, kept
  resumable (`-recover`, checkpoint paths in Results). Every invariant was checked on every state searched;
  the simulations found nothing — design + search, not proof.
- **Padding greens are honest-carrier greens.** The model cannot represent "same owner", so the padded
  carriers ARE `LocalMix4Ladder`'s space under an interpretation; the witnesses add reachability of the
  named states, nothing more. The indistinguishability is the finding, not a modelling shortcut.
- **StolenBilatShort is an argued claim, not a machine witness** — the only expected-violated probe of the
  ladder study without a trace. The probe, its reachability-sound pruning constraint and the cfg are kept;
  the two-part guard-subset argument in Results carries it meanwhile (verbatim replay for the −1 boundary,
  the missing `n \notin seal` guard on `ByzBilatVoid` for the seal-and-void sting).
- **`Atomicity`/`EdgeAtomicity`/`RecovInertL` were KEPT on the byz-relay carrier** (the RelayHide
  precedent — a non-voter byzantine has no vote face) and held as far as searched; they are dropped only on
  byz-PAYEE/voter carriers.
- **"Gain zero" is measured at the witness states and at carrier rests**, not as a game-theoretic theorem:
  the claim is that every attack ending in a void ends with no value moved and no honest non-consenter
  short, as far as searched.

### Side-by-side profile — seal + ladder beside the earlier candidates

The closing deliverable: one column, same questions as `human-stall.md` § Side-by-side profile (R-final /
R-repair / partition-unwind / human-stall columns there; the seal-alone column is `seal-phase.md` § its
profile). Strengths: nothing here is complete except byte identity and the 3-/4-party witnesses; carriers
are bounded + simulation; 5-party is simulation-only. Report, do not decide.

| Question | Seal + escalation ladder, base (i) (`VoidNeedL` strict-majority fixed count) |
|---|---|
| **Who bears a late commit — honest short** | Nobody, at any rest, who did not sign a void (`NoHonestShortLadderRestA` green on every carrier at 3/4/5/ring, byz payee and stolen key included): a late commit self-heals (rung 1 — the seal completes on late facts, witnessed) or the lift voids to the null outcome. The one short shape is the secession boundary — the two partners of a bilaterally voided tally, ±1 equal and opposite, both SIGNERS of that void; remote parties exactly even. Stolen-key residue: that −1 can be imposed on the theft victim via a forged half (argued; witness kept out-of-band). |
| **Overlift** | None, argued: base (i) has no release and no reassert — nothing frees room, nothing re-takes it (action-set; lift2 not armed). |
| **Failed sale** | Voids/refunds in-protocol: the decided majority void reads none on EVERY tally, refunding the payer and clawing back committed route legs (VoidRefund / VoidClawback witnesses) — or the sale completes late via the seal (RepairSeal witnesses, human-assisted proof routing at worst). The mid-route split is locked-undecided, never a rest. |
| **What stays locked, and how long** | One unit per unsealed route tally, pinned at its giver, until a rung fires: rung 1/2a (seal completes), rung 2b (majority void), rung 3 (that tally's bilateral void). FOREVER if dark-count > N − `VoidNeedL` and the dark tallies' partners (Rung2Dead) — or if nobody acts: the rungs are untimed human licences, live iff enough people act (liveness deliberately unforced; lasso deferred out-of-band). Dark tolerance is N − `VoidNeedL`, one-for-one against exclusivity margin. |
| **What needs a person, what needs a court** | A person: every stuck lift with dark/refusing-count ≤ N − `VoidNeedL` — any ONE participant convenes alone (refusal lock gone, witnessed at 3 and 4), then any `VoidNeedL` live participants decide; no specific person is ever needed — attention, not permission. A court (rung 4, the tally contract): exactly the tallies whose PARTNER is dark or refusing — a refusing partner and a dark one are identical on the record. |
| **What a routine-key cheat can do** | **Silence only** (`LadderKeySeparationL` carrier-grade, byz relay on every tally of the route): it can sign no repair, no vote, no half — it can refuse to seal (hostage; rung 2 exits past it) and refuse its bilateral half (kills rung 3 at its own tallies — the court residue). Moves no value; voiding its own tally is two-signed self-harm, attributable. |
| **What a STOLEN HIGH key can do** | **One void vote** — the fixed count caps 13.651's any-one (one key = the whole lift, either face) at one vote toward the NULL outcome (`VoidNeedsSoundKeyL` / `ProbeNoStolenKeyAloneL` green at 3 and 4). Plus denial: convene roll calls at will (harmless) and block the VICTIM's seal forever (`SealBlockedL`). Value reach only at rung 3, one unit at the victim's own tally, needing a genuine counterparty half — and the forged half frames the victim as consenter/equivocator (the attribution gap). Blast radius `VoidNeedL` keys ⇒ a void, still null. |
| **When are values final** | Nothing below `recov` (proof-wins), a complete seal (ratified — final per seal rules), or a decided void under a STABLY blocked seal (`FinalValueLadderL`, stability model-checked). An undecided ladder keeps everything below provisional forever — the untimed-licence stance, the price of "people are the judges of liveness". |
| **Consistency / attributability of the resolution** | Record-derivable and order-free throughout (`ConvergesLadderL`, `CatchUpL` green everywhere searched): every rung outcome is a count of signatures over monotone facts, delivery splits are never value splits, and every forced conflict manufactures ≥ `VoidNeedL` self-proving double-signers (`SealVoidExclusiveL` — the fixed count restores the record-derivability any-one's temporal tiebreak lost). Two record-blind spots, named: a padded majority is indistinguishable from a genuine one (seats, not people), and a stolen key's signature is indistinguishable from its owner's. |
