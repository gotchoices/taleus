# The formal seal: a third signed phase closes the commit (13.67)

**Question.** Take the leading mix under the final ranking with the three 13.6335 switches armed
(`GiveCommittedBlocksRelease`, `ChitCarriesProof`, `PayeeNeverReleases`) and add a **third signed phase**
after the payee's commit vote: each participant signs a **seal** — "I hold the full commit proof" (every
participant's promise plus the deciding commit vote) — and the **complete seal** (every participant signed)
is the lift's finality fact and the payee's signal to ship. Structurally this is three-phase commit:
promise (prepare) → payee vote (pre-commit) → seal (commit). The seal exists because of the 13.64 study's
HEADLINE 2 (`partition-unwind.md`): the payer's confirmation attests only the payer's *own* give, so on
routes ≥ 4 parties the payee can ship and still have its receive reversed — no fact on the shared record
tells the payee that *every* tally on the route holds the commit proof. The complete seal is exactly that
fact. This ticket builds the seal layer in the model on **base (i) — no release at all** (`ReleaseEnabled`
off: if the seal does not form, the lift waits; the stall's safety-first stance with no human rung) and
proves the 3-party behaviour's shape; the 4–5-party and ring carriers, the fork's measurement, and the
base-(ii) release leg are the companion runs ticket (quantify, do not decide).

**Setup.**
- The model: `Local.tla` § 13.67. Switches (overridable definitions, both defaulting off — byte identity
  with them off is the regression, exact, see Results): `FormalSeal` (master — arms
  `SignSeal`/`ByzSealProven` + the seal delivery layer), `SealBeatsProof` (the agreed-finality-vs-fraud-proof
  fork, the 13.651 `OverrideBeatsProof` analog — default FALSE: a double-signature reverse proof (`recov`)
  is final ABOVE the seal, proven fraud always stands, the A21 top rank; TRUE: a complete seal is absolute,
  nothing reverses a sealed lift, not even a proof). ASSUMEs exclude the undecided cross-ranks: repair's
  reassert, the carried release, the L2a confirmation reassert, the 13.64 release-triggered wave, and the
  human stall (separate designs; 13.68 combines seal + ladder, not seal + stall). L2b is allowed — the
  seal-vs-confirmation comparison in the runs ticket reads an L2b conf.
- State: three new variables, one pinned tuple `varsSe` — `seal` (SUBSET Nodes, append-only: who signed;
  a signer holds its own seal from the signing instant), `sheld` (per-node delivered seal signatures — the
  `rheld`/`oheld` held-not-god's-eye transport discipline), `snet` (in-flight seal messages, the `rnet`
  shape with the NetGC collapse). The held/god's-eye split is load-bearing: the SHIP gate is a node policy
  and reads `SeenCompleteSealL(Payee)` (what the payee actually holds); the VALUE rank reads god's-eye
  `SealedL` (value stays a pure function of the fact set) — exactly the `ovr` vs `SeenOverrideL` split.
- Actions: `SignSeal` (honest live participant, not yet sealed, `Classify(held) = "commit"` — under
  commitwins that one conjunct already entails all promises + the deciding commit vote, verified in
  `Settlement.ClassifyCommitWins`; an honest payee that voted void never classifies commit, so
  "never alongside a void vote" falls out), `ByzSealProven` (a byzantine participant with the SAME
  record-verifiable guards, honesty dropped — the 13.48964 discipline: the proof-backed seal's form is
  partner-verifiable; **amendment over the ticket's sketch**, see Decisions below), `PushSealL` /
  `DeliverSealL` (the release-token gossip shape over `sheld`/`snet`, including the NetGC collapse).
- Value: a seal arm in `StallRankValueL` (routed through `ContributionA` → `BalA` and `PerEdgeValueL`),
  byte-identical off. Under the default fork (proof wins) the seal arm IS the base arm verbatim — **the
  seal is value-inert under proof-wins** (it sits downstream of commit); under `SealBeatsProof` a complete
  seal SHIELDS a committed tally from a late double-vote reversal (ignores `recov`). `ConvergesSealL` is
  the seal-mode convergence law; under the default fork it coincides with `ConvergesMixL` (both checked on
  the default-fork carriers); under seal-wins only `ConvergesSealL` may be checked (the 13.651 caveat,
  verbatim).
- Finality: `FinalValueL` branches to `FinalValueSL` under the seal. The headline: **a sealed,
  record-ratified tally is final** — absolutely under seal-wins, and under proof-wins iff no double-vote
  proof can still form (`~ReverseCanFormL` — with a byzantine payee that can still double-vote, nothing
  below the proof is ever strictly final: the fork's cost, measured in the runs ticket). A sealed tally
  whose edge is still PENDING is NOT final (**amendment**, see Decisions), and under proof-wins a `recov`
  stays final none (A21).

**Decisions taken (amendments over the ticket's original sketch), with the reachability arguments.**
1. **The byzantine proof-backed seal path (`ByzSealProven`) was added.** `SealedL` requires every
   participant — the payee included — to seal; on the fork-witness carrier the payee C is byzantine, the
   sketched `SignSeal` is honest-only, and nothing else writes `seal`, so `SealedL` would have been
   unreachable there: the fork witnesses dead, `SealProofExclusiveL` vacuous. A byzantine payee that
   vote-equivocated DOES classify commit under commitwins (its C face wins), so the proof-guard is
   satisfiable for it. The UNGROUNDED byzantine seal (signing with no proof held) stays unmodelled — that
   is the runs ticket's adversarial lever, and `SealGroundedL`'s `\cap Honest` carve-out is written for it.
2. **`FinalValueSL` as first sketched was unsound and was corrected.** All three participants can hold the
   commit proof (gossip) and sign their seals BEFORE any optional `FinalizeL` flips an edge — `SealedL`
   with a pending edge is reachable, and the original sketch's sealed arms would have declared that tally
   final with value none, after which the ratification lands and flips value to committed
   (`FinalValueStableL` violated). Fix: the sealed arm requires `RuleEffectL(e)` (sealed AND ratified on
   the record) — stable because orig is monotone and no release can land on a ratified edge. The sketch's
   bare below-seal `recov` disjunct was also dropped: under seal-wins a reversed-but-unsealed tally is NOT
   final (a completing seal would shield it and flip the value); under proof-wins it is already arm 1.

**Results.** Payment route `<<A, B, C>>` — payer A, relay B, payee C; all configs base (i) (no release).

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Byte identity with every switch off: the seal layer adds NOTHING to any pre-existing space (`SealInertL` now checked on both legs) | holds — exactly 6,099,717 / 893,658 / depth 30 and exactly 45,566,435 / 4,977,717 / depth 33 | **complete** (~54 s / ~5 min) | LocalDirectOff, scratch-LocalMix3NoRelFinal |
| The honest 3-party carrier (seal armed, default fork, no release): seal halves only from participants (`SealByParticipantsL`), every honest sealer holds a real commit proof (`SealGroundedL`), **ship safety** (`ShipSafeSealL` — the payee holding the complete seal is never reversed), exclusivity (`SealProofExclusiveL`), the committed-unsealed rest law (`NoHonestShortSealRestA`), both convergence laws (`ConvergesSealL` = `ConvergesMixL` under the default fork), **finality stability** (`FinalValueStableL` over `FinalValueSL`), full inherited safety set incl. `RecovInertL`, `StallInertL`, Atomicity/EdgeAtomicity | holds as far as searched | bounded (10 × ~9-min checkpointed BFS: clean through depth ~24, frontier 25, 34.3 M distinct, queue 13.7 M and still growing at the cut — **exhaustive deferred, checkpoint kept** at `/var/tmp/tlc/seal-carrier/26-12-11-12-49-13.593`) + simulation (depth 60, 6.8 M states / 156.7 k traces, 0 violations) | LocalMix3Seal |
| The byzantine-payee carrier (default fork, recovery live beside the seal): `SealProofExclusiveL` **non-vacuous** (sealed + reversed reachable, see the fork witnesses), `SealGroundedL`, `SealByParticipantsL`, `NoHonestShortSealRestA`, `FinalValueStableL`, byz-safe inherited set (Atomicity/EdgeAtomicity off — the double-sign transient split; NOT `ShipSafeSealL`, see Caveats) | holds as far as searched | bounded (2 × ~9-min checkpointed BFS: clean through depth ~13, 9.4 M distinct, queue 7.0 M at the cut — checkpoint kept at `/var/tmp/tlc/seal-byz/26-12-11-13-08-36.918`) + simulation (depth 60, 5.3 M states / 42.7 k traces, 0 violations) | LocalMix3SealByzPayee |
| A seal really forms (an honest participant holding the full proof signs) | fails — expected (witness, trace depth 10) | witness (BFS, 1 s) | scratch-LocalMix3SealForms |
| A COMPLETE seal really forms (all three participants signed) | fails — expected (witness, trace depth 14) | witness (BFS, 5 s) | scratch-LocalMix3SealComplete |
| The payee really HOLDS the complete seal — the ship state is reachable through the delivery layer | fails — expected (witness, trace depth 18) | witness (BFS, 45 s) | scratch-LocalMix3SealShip |
| **THE LIVENESS SEED: an absent participant blocks the complete seal** at the committed-but-unsealed rest — value committed, nothing final, nobody short, credit reserved (`Crashed = {B}`; reachable because only C votes and A can still finalize {A,B} after B crashes) | fails — expected (witness, trace depth 12) | witness (BFS, 3 s) | scratch-LocalMix3SealDark |
| The fork, PROOF-WINS face (default): a sealed lift carries a `recov` and the proof wins — value none on the reversed tally (byzantine payee seals proof-backed AND double-votes) | fails — expected (witness, trace depth 14) | witness (BFS, ~4 min, 9.3 M distinct at the violation) | scratch-LocalMix3SealProofWins |
| The fork, SEAL-WINS face (`SealBeatsProof`): the same clash and the complete seal SHIELDS the committed tally — value moves on the reversed tally | fails — expected (witness, trace depth 14) | witness (BFS, ~4 min, 9.0 M distinct at the violation) | scratch-LocalMix3SealWins |

**Finality — what the seal buys and what it costs.** Below the seal, base (i) is the stall's stance with no
human rung: a committed-but-unsealed lift is value-committed but nothing is final (under proof-wins with a
byzantine payee, `ReverseCanFormL` holds until the proof lands or the possibility dies — the A21 shape), and
if the seal never completes the lift WAITS, forever (the dark-participant witness is the lasso seed; the
runs ticket closes it with a liveness spec). Once the complete seal exists AND the record ratification has
landed, the tally is final: under seal-wins absolutely (`FinalValueSL`'s sealed arm ignores every later
fact, the `recov` included — the shield the SealWins witness shows moving value on a reversed tally); under
the default proof-wins, final only when no double-vote proof can still form — so against a byzantine payee
the seal alone never makes the payee's receive strictly final, it makes it final-unless-self-proving-fraud,
and the fraud is attributable the instant it reverses anything (`SealProofExclusiveL`). The fork is the same
trade 13.651's variant (b) measured for the human key: proof-wins keeps "a proven double signature can
always be trusted", seal-wins makes the agreed record absolute (and a sealed lift un-reversible even by a
genuine fraud proof). Both readings are live at 3 parties (the two fork witnesses); neither is picked.

**Ship safety, stated precisely.** `ShipSafeSealL` — once the payee HOLDS the complete seal, its receive is
never reversed — holds on the honest carrier (where it is carried by `RecovInertL`: no proof can ever exist,
so the claim's force there is that the ship STATE is reachable at all, the SealShip witness). On the
byzantine-payee carrier it is deliberately NOT checked: the byz payee can assemble the complete seal
(sealing proof-backed via `ByzSealProven`) and ALSO double-vote, and the wave then reverses its own receive
— self-harm, attributable, and exactly what `SealProofExclusiveL` asserts (a sealed lift coexists with a
reversal only alongside a self-proving double-signer). The honest-payee reading is the one the design needs:
a payee that does not defraud itself and holds the complete seal ships safely — at 3 parties; whether this
survives 4–5 parties and the ring is the runs ticket's first question.

**The design as a rule set (vocabulary 0 of `../docs/lift-rules.md`).** The 13.64 sketch's base (the
leading candidate's facts and ranks) with the seal as the new third-phase fact and no release in base (i):

```yaml
facts: [promise, vote, seal, reverse]          # seal is the new third-phase fact; release GONE in base (i)
licences:
  seal(n):
    by: n                                      # one signature per participant — a SINGLE-signer fact
    requires: holds(n, full-commit-proof)      # all promises + the payee's commit vote
                                               # (Classify = commit under commitwins)
rank:
  - if: sealed and seal-wins, then: committed, final        # nothing reverses a sealed lift
  - if: present(reverse(e)), then: none                     # above the seal iff ~seal-wins (the fork)
  - ...the R-final rank otherwise
# the ship gate is node policy, not a rank rule: the payee ships on holds(payee, complete-seal)
```

**Vocabulary gaps** (reported here; `docs/lift-rules.md` is developer-owned and was not edited — the key
classes, two-signed facts, role quorums and untimed licences gaps are already listed there / in
human-stall.md; new with the seal):
- **A lift-level quorum over ALL participants**: "every participant signed its seal" (`SealedL`) is the
  rank's trigger and the finality fact — vocabulary 0 has no all-participants quorum term (the human-stall
  gaps list notes a role quorum; this is the all-N case).
- **A ship-gate node policy**: "ship on `holds(payee, complete-seal)`" is a per-node ACTION gate, not a
  rank rule — vocabulary 0 has no place to state what a node's own policy reads before acting on the
  outside world.
- Model-level gap surfaced by the design (for the runs ticket): the **ungrounded byzantine seal is
  unmodelled** — a participant signing the seal while NOT holding the proof. Its form is NOT
  partner-verifiable without fetching the holder's evidence (the C9 shape); `SealGroundedL`'s honest
  carve-out is written so the statement survives arming it.

**Lift-model statements this bears on** (ids as `docs/lift-model.md` defines them; nothing developer-owned
was edited).
- **The 13.64 HEADLINE 2 (ship-then-unwind).** The seal is the designed answer: the complete seal is a
  record fact implying every tally on the route holds the commit proof — at 3 parties the payee holding it
  is never reversed (honest carrier, complete up to the cut + witnesses). Whether the ≥ 4-party
  mid-route-release hole stays closed is the runs ticket's base-(ii) question.
- **A21 (harm repairable / proof on top).** The default fork keeps the A21 top rank intact (the seal is
  value-inert under proof-wins — a clean measured result); seal-wins is the first modelled fact that would
  sit ABOVE a genuine fraud proof, which is a design decision the findings only price.
- **C9 (refusal = outage).** A participant that never seals is indistinguishable from a dark one, and one
  absent participant blocks the complete seal forever (the SealDark witness) — the liveness cost of
  requiring ALL participants, the exact seed the 13.68 escalation ladder builds its human rungs on.
- **A20 (attributability).** A sealed-then-reversed lift names its own cheat: the only road there is the
  sole-voter payee's double signature (`SealProofExclusiveL`), self-proving C2 evidence.

**Caveats — read before citing a green.**
- **Neither carrier search is complete.** The seal layer multiplies the no-release space (~5 M distinct
  without the 13.6335 switches) well past the slot: the honest carrier BFS was cut at 34.3 M distinct
  (clean through depth ~24, queue 13.7 M and still growing — the per-node `sheld` matrix and the in-flight
  `snet` sets are the multipliers, as predicted); the byz carrier at 9.4 M distinct (depth ~13, broader
  branching). Every invariant in each holding set was checked on every one of those states, and the depth-60
  simulation passes found nothing — evidence, not proof. Both checkpoints are kept (paths in the Results
  table); resume with `-recover` to finish out of band. All six witness probes are exact BFS
  counterexamples (reachability proofs); both byte-identity legs are complete and exact.
- **`ShipSafeSealL` is honest-carrier-only** — on a byzantine-payee carrier it is reachable-violated by the
  payee's own fraud (see Ship safety above). Do not put it in a byz cfg.
- **`ShipSafeSealL`'s consequent is carried by `RecovInertL` on the honest carrier** (no reversal can ever
  exist there) — the non-trivial content at 3 parties honest is the antecedent's reachability (SealShip
  witness) plus the byz-side exclusivity finding. The claim earns its keep on carriers where `recov` is
  live and the payee honest — none exists at 3 parties (the sole voter IS the payee), so the first real
  test is the runs ticket's 4–5-party carriers.
- **`ConvergesMixL` must not be checked on SEAL-WINS carriers** (it masks the shielded value, the 13.651
  caveat verbatim); under the default fork it coincides with `ConvergesSealL` and both are checked.
- **The seal is value-inert under the default fork by construction** — `SealRankValueL`'s proof-wins arm
  is the base arm verbatim. Greens of the inherited value laws on the seal carriers therefore re-confirm
  the base, not the seal; the seal's own measured content is finality, ship safety, exclusivity, and the
  fork witnesses.
- **Seal gossip to a down node waits forever** (the `DeliverReleaseL` discipline): the payee behind a dark
  relay may never assemble the complete seal — a delivery split, not a value split. At 3 parties the
  closing-link gossip can route around a single dark middle (every node is a `Peers` neighbour) — a
  3-party artifact; do not generalize to routes where gossip is route-constrained.
- **Argued, not run**: the stability hand-checks of `FinalValueSL`'s arms (seal and orig monotone, no
  release on a ratified edge, reassert dead under the ASSUMEs) are checked indirectly by
  `FinalValueStableL` on the bounded searches, not by a complete one.
- **`LocalMixTimely` does not include the seal actions** — a kept-duties timely seal study must extend its
  restriction wrappers first (the 13.651 deferral, repeated).

## The seal measured (13.675)

The scale runs for the layer above: 4- and 5-party routes and the ring, the base-(ii) release leg, the
fork at 4 parties, the liveness cost of one absent participant, the seal-vs-confirmation comparison, and
the overhead numbers. Ground rule unchanged: quantify, do not decide.

**Search honesty, stated once for everything below.** Only the byte-identity legs are complete and exact
(both re-run EXACT after every model edit of this ticket — the scale selections, the 13.675 statements in
`Local.tla`, and a late fix adding the three 13.6335 switch values to `LocalMix5.tla`, which predates
13.6335 and never carried them; definitions only, named only by the new cfgs). Every carrier row is a
bounded (checkpointed) BFS **time-cut** plus a depth-60 simulation pass — timeout snapshots, not proofs;
counts are not comparable across configs. The 5-party carriers are simulation-only by design (the 13.652
precedent). Witness "fails" are the intended reachability proofs; a witness found by simulation is **not
minimal** (said per row). Checkpoints are kept under `/var/tmp/tlc/run675-*`; resume with `-recover`.

### Carriers — the holding sets at scale

| Carrier (config) | What it answers | Result | Search |
|---|---|---|---|
| `LocalMix4Seal` — honest 4-party, base (i), default fork | **THE HEADLINE**: `ShipSafeSealL` at the size where the 13.64 confirmation gate broke, with `recov` live-able and an honest payee — the first carrier where ship safety is not simply carried by `RecovInertL`'s vacuity at 3 parties. Full seal set + inherited safety (incl. `NoHonestShortSealRestA`, Atomicity) | holds as far as searched | bounded (~8.5-min checkpointed BFS: clean through depth ~15, 14.3 M gen / 3.39 M distinct, queue 1.9 M at the cut — checkpoint kept at `/var/tmp/tlc/run675-mix4seal`) + simulation (depth 60, 5.8 M states / 66.1 k traces, 0 violations) |
| `LocalMix4SealByzPayee` — byz payee D (double-signing sole voter), base (i) | Exclusivity at the first size where an honest party (B, tally {A,B}) sits OUTSIDE the byzantine neighbourhood: `SealProofExclusiveL`, `SealGroundedL`, `NoHonestShortSealRestA` (byz-safe set; not `ShipSafeSealL`, by design) | holds as far as searched | bounded (clean through depth ~12, 22.7 M gen / 5.97 M distinct, queue 4.4 M — checkpoint `/var/tmp/tlc/run675-mix4byz`) + simulation (4.9 M states / 25.4 k traces, 0 violations) |
| `LocalMix5Seal` / `LocalMix5SealByzPayee` — 5 parties, honest / byz payee E | No seal-layer verdict flips with a second remote relay | holds as far as searched | **simulation only, by design** (depth 60; honest 4.2 M states / 28.0 k traces, byz 4.3 M / 18.2 k, 0 violations) |
| `LocalRingMix4Seal` — ring, byzantine originator A = payer = payee | The seal on the wrap geometry: Participants on a cycle is EVERY node, A seals only via `ByzSealProven`, the ship gate reads `SeenCompleteSealL(A)`, `PayeeEdgeL` is the wrap {D,A}; `SealProofExclusiveL` with recovery live | holds as far as searched | bounded (clean through depth ~12, 19.2 M gen / 5.09 M distinct, queue 3.8 M — checkpoint `/var/tmp/tlc/run675-ringseal`) + simulation (4.2 M states / 21.9 k traces, 0 violations) |
| `LocalMix3SealRelease` — base (ii): the release as written, ARMED beside the seal | What the seal changes on the EXISTING leading candidate. `NoHonestShortSealRestA` is deliberately NOT in this set: base (ii) re-admits the R-final release short below the seal (a receiver that released at deadline against a late proof is short one unit at rest — the known leading-mix profile, now able to sit under a complete seal: see the coexistence witness below) | holds as far as searched (the set WITHOUT the rest law) | bounded (clean through depth ~19, 28.0 M gen / 4.85 M distinct, queue 1.7 M — checkpoint `/var/tmp/tlc/run675-mix3rel`) + simulation (6.3 M states / 142.5 k traces, 0 violations) |
| `scratch-LocalMix4SealShipSafe` — base (ii) + L2b confirmation, honest 4-party | **The direct counter to `scratch-LocalMix4UnwindShipLoss`** (13.64 HEADLINE 2): same route, release and confirmation layers armed, ship gate = the complete seal — the ship-then-unwind shape must NOT occur | **no hit** — `ShipSafeSealL` holds as far as searched | bounded (clean through depth ~16, 30.4 M gen / 6.91 M distinct, queue 3.8 M — checkpoint `/var/tmp/tlc/run675-shipsafe`) + simulation (10.8 M states / 119.7 k traces, 0 violations) |

**The headline claim, stated honestly.** On every carrier where the payee is honest, the payee holding the
complete seal is never reversed, released or voided — as far as searched. On the honest carriers `recov` is
structurally inert (the sole-voter payee never double-signs) and the release-triggered reversal wave is
excluded beside the seal by ASSUME (the rejected pairing), so the "cannot occur" claim is **design + search,
not proof**: the seal design removes the wave, and the only reversal left (the fraud proof) needs the
payee's own double signature — `scratch-LocalMix4SealVsConf` (below) shows the gap state is genuinely
reachable, so the green is not vacuous about the shapes that broke the confirmation.

### Witness probes

| Probe (config) | Shape proved reachable | Result |
|---|---|---|
| `scratch-LocalMix3SealRelCoexist` | **Base (ii): a release coexists with the COMPLETE seal** (`SealExcludesReleaseL` violated) — see the finding below | fails — expected (exact minimal BFS counterexample, depth 17, 36 s, ~175 k states generated at the violation; full trace kept at `/var/tmp/tlc/run675-coexist-trace.log`) |
| `scratch-LocalMix4SealVsConf` | **The seal vs the confirmation as ship signals**: payee D holds the delivered L2b confirmation (would ship under the 13.64 gate) while a release sits on {A,B} and D's held seal set is {A,D} — the complete seal is NOT held; the seal gate withholds the ship exactly where the confirmation fired (`ProbeNoSealConfGapL` violated) | fails — expected (simulation, 2 s, 61-state trace, **not minimal**; trace kept at `/var/tmp/tlc/run675-vsconf-trace.log`) |
| `scratch-LocalMix4SealProofWins` | The fork's proof-wins face at 4 parties: byz payee D seals proof-backed AND double-votes — final state `seal = {A,B,C,D}` with `recov[{A,B}]` on a committed edge, the proof zeroing a sealed tally. Doubles as exclusivity NON-VACUITY at 4 (sealed + reversed coexist on the carrier `SealProofExclusiveL` holds on) | fails — expected (simulation, 1 s, 54-state trace, not minimal; kept at `/var/tmp/tlc/run675-pw4-trace.log`) |
| `scratch-LocalRingMix4SealShip` | The ring's ship state: the originator-payee A holds all four seal signatures (`sheld[A] = {A,B,C,D}`) — the cycle's participant set is read correctly by the finality fact and the ship gate, and a held complete seal implies the god's-eye `SealedL` | fails — expected (BFS first: cut at depth 12 / 7.7 M distinct WITHOUT reaching the shape; then simulation, 1 s, 60-state trace, not minimal; kept at `/var/tmp/tlc/run675-ringship-trace.log`) |
| `scratch-LocalMix3SealComplete` / `scratch-LocalMix3SealShip` (re-run for the overhead read) | Complete seal / payee-holds at 3 parties | fails — expected (exact BFS, depths 14 and 18, 5 s / 42 s) |
| `scratch-LocalMix4SealComplete` | Complete seal at 4 parties (+ the overhead read) | fails — expected (BFS attempt cut at depth 18 / 76.0 M gen / 16.6 M distinct without the hit — the minimal shape is deeper than 3-party's 14; checkpoint `/var/tmp/tlc/run675-m4complete`; then simulation, 2 s, 47-state trace, not minimal) |
| `scratch-LocalMix4SealShip` | Payee D holds the complete seal at 4 parties through out-of-order `sheld` assembly (final trace state assembles D's set as {A,B,C,D} from mixed push/deliver orders) | fails — expected (simulation, 2 s, 55-state trace, not minimal; BFS not attempted separately — the shape sits strictly deeper than SealComplete's, whose BFS already cut) |

### Base (ii): the release coexists with the complete seal — measured, real

`SealExcludesReleaseL` is **violated**, with an exact minimal counterexample (depth 17): B releases its
receive {A,B} at the deadline (no proof held yet, its give not ratified); the payee C's commit vote and all
three promises then gossip to everyone (every `held` carries the full proof); both edges ratify to
"commit"; A, C and finally B sign seals (`SignSeal(B)` is the violating step) — `seal = {A,B,C}` complete
while `rel[{A,B}]` carries B's release with NO orig chit. The tally {A,B} is value-dead, **B is short −1 at
an all-committed, fully-sealed rest**, `recov` everywhere FALSE, the lift sealed, the payee ships. The
measured upshot: **the ship gate alone does not exclude stranded value below it** — the seal makes the
payee's ship signal safe, and base (ii) still prices the release short exactly as the leading mix did.
This is the measured reason base (i) is the safer below-seal stance, and it is knowledge for the 13.68
escalation ladder's rung-0 decision (the below-seal stance), not a defect ticket: `SignSeal` has no
"nothing released under me" guard by design — adding one is a design change the decision comment at
`SignSeal` already names as the open question.

### The fork, both faces (no winner)

Both 3-party fork witnesses from the model ticket stand (re-reported): proof-wins — a `recov` zeroes a
sealed-committed tally (`scratch-LocalMix3SealProofWins`, exact depth 14); seal-wins — the complete seal
shields the committed tally and value moves on the reversed one (`scratch-LocalMix3SealWins`, exact depth
14). New at 4 parties: the proof-wins face survives the remote-relay geometry
(`scratch-LocalMix4SealProofWins` above), and `SealProofExclusiveL` holds on every byzantine carrier it is
armed on (3/4/5 + ring) while its antecedent is reachable — **any seal-vs-reversal coexistence is
attributable to a double-signer**. With payee-decides (the sole voter) the count is ONE: the payee must
both seal and double-vote, self-proving. Note for the ladder: a majority-void rung raises this count to
`VoidNeed` double-signers — the exclusivity economics scale with the voting rule, not the seal. The fork
is only observable where `recov` is live (byzantine payee); on honest carriers the seal is value-inert
under both faces. Both faces profiled; neither picked.

### Liveness: one absent participant — deferred run, stronger argument

The lasso leg (`LocalMix3SealLassoDarkParty`: machines-only next `SealMachineNextL`, crash allowed never
forced, fairness on machines only) **did not close in an agent slot**: cut at 4.2 M distinct / depth 19
with ~2.6 M closed states checked and no verdict after ~19 min (TLC liveness cannot checkpoint-chain; the
13.652 stall lassos closed at 1.4 M — the seal gossip layer multiplies the shrunken space past the slot).
The spec and cfg are kept for an out-of-band run (log: `/var/tmp/tlc/run675-lasso-attempt.log`). Two
statements carry the finding instead:

- **The exact witness** (model ticket, exact BFS depth 12): the committed-but-unsealed rest with B crashed
  (`scratch-LocalMix3SealDark`) — value committed, nothing final, nobody short, credit reserved.
- **The action-set argument — argued, not run, and stronger than the lasso claim**: `down` is append-only
  (there is no un-crash action), and the only writers of `seal` are `SignSeal(n)` / `ByzSealProven(n)`,
  which add exactly the signer and require `n \notin down` — so from the witnessed state **every**
  continuation, fair or not, leaves the seal incomplete forever. A dark participant is a permanent hostage
  of base (i); the 13.68 ladder's human rungs exist to cure exactly this.

**A documented deviation in the deferred spec**: the liveness statement is
`SealsCompleteL == <>[]((\A e : edge[e] = "commit") => SealedL)` — **conditioned on the committed
record**, not the ticket's bare `<>[]SealedL`. The bare form is violated by an honest VOID (the lift
fails, no seal should form) — lift failure, not a seal pathology; the conditioned form is the seal claim.

### Overhead — what the third phase costs

The extra round is one `SignSeal` per participant plus gossip of the signatures to the payee. Measured on
exact minimal BFS traces at 3 parties: payee's commit vote at state 10 → complete seal at state 14
(**+4 steps**: three `SignSeal` + one interleaved `FinalizeL`) → payee holds the complete seal at state 18
(**+8 steps** from the vote: the pushes and deliveries on top). At 4 parties the minimal shape is deeper
than a slot's BFS reaches (cut clean through depth ~17 without the complete seal, vs depth 14 minimal at
3 parties — consistent with roughly +1 promise, +1 signature, +1 delivery per added party); the simulation
traces (not minimal) assemble the payee's seal set out of order and land the same shapes.

### Value while unsealed (base i) — the reserved-capacity figure

`NoHonestShortSealRestA` is green on every base-(i) carrier (3/4/5, ring, honest and byzantine): at any
committed-but-unsealed rest nobody honest is short. What the wait costs instead: **one unit of credit
capacity per route tally, pinned at its giver** (`Exposure1L`'s pending/committed arms — the promise holds
the unit whether or not the lift ever seals; the SealDark rest state is the picture). Base (i) converts
every failure mode into reserved-capacity time, never into value; and per the liveness argument above,
"time" is **forever** when a participant stays absent — that, not value risk, is the seal's price tag.

### Side-by-side profile — the seal beside the earlier candidates

One column, same questions as human-stall.md § Side-by-side profile (R-final / R-repair / partition-unwind
/ human-stall columns there; report, do not decide). Strengths: nothing here is complete except the
3-party witnesses and byte identity; carriers are bounded + simulation.

| Question | Seal, base (i) (base-(ii) deltas inline) |
|---|---|
| **Who bears a late commit — honest short** | Nobody, at any decided or undecided rest (`NoHonestShortSealRestA` + `SettledNoHonestShortL` green on every base-(i) carrier). *Base (ii): the R-final release short returns below the seal — the deadline releaser is short one unit, permanent, and the rest can sit under a COMPLETE seal (the coexistence witness): the seal protects the ship signal, not the releaser.* |
| **Overlift** | None, argued: base (i) has no release and no reassert — nothing frees room, nothing re-takes it. *Base (ii): the leading mix's profile verbatim (release frees room at the deadline).* |
| **Failed sale** | Fails clean while unsealed (void refunds in-protocol; nothing was final). The new failure mode is the sale that never finishes: committed-but-unsealed waits. |
| **What stays locked, how long** | One unit per route tally, pinned at its giver, from promise until the seal completes (or the lift voids). With one absent participant: **forever** — no continuation completes the seal (action-set argument; lasso deferred out-of-band). |
| **What needs a person** | Everything the seal cannot cure: the absent/never-sealing participant (the only blocker — and the lift is then a permanent hostage in pure base (i)). This is exactly the hole the 13.68 ladder's human rungs are built for. |
| **What a routine-key cheat can do** | Refuse to seal / go dark — indistinguishable on the record from an outage (C9 sharpened again: a never-sealer and a dark participant produce identical records). Locks the lift (and every giver's unit) forever; moves no value; the ungrounded byzantine seal (signing without the proof) stays unmodelled — noted as the adversarial lever for later work. |
| **What a STOLEN HIGH key can do** | n/a — no high key exists in the seal alone (the seal is all-participants routine-key signatures). The ladder adds the high keys, and with them this row. |
| **When are values final** | Nothing below the complete seal, ever (base (i)'s stance). Sealed + record-ratified: final absolutely under seal-wins (even against a genuine fraud proof — the priced cost); under default proof-wins, final-unless-the-payee-self-proves-fraud (`ReverseCanFormL`). The payee's SHIP signal is the held complete seal — measured safe at 3/4/5 and the ring as far as searched, including on the exact route-and-layers shape where the 13.64 confirmation gate shipped a loss. |
| **Consistency / attributability** | Record-derivable throughout: the seal is per-participant signatures over a held proof; a sealed-then-reversed lift names its own cheat (one double-signer with payee-decides; `VoidNeed` double-signers under the ladder's majority-void). Delivery splits (who has assembled the seal) are never value splits. |

