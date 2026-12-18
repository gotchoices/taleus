# The untested settlement ideas (A10), modelled

`../../docs/lift-rules.md` **Appendix A10** sketches three settlement ideas the developer wrote down before any
modelling, each already in the rule-set language, each marked with *expected* behaviour — hypotheses, not
results. This file tests them. The ground rules of every formal study apply: **test and report, do not decide**;
a pass is only as strong as its search — complete / bounded / simulation / argued, as the legend in
[`summary.md`](summary.md#completeness-legend) defines them; bounded state counts are timeout snapshots, not
comparable across configs. Every run is listed in [`runs.md`](runs.md).

The three ideas, one section each (written by separate studies — each study appends its own section and does not
rewrite a sibling's):

- **Model B — sequential signing around the circle** (below): every participant signs in turn over the signature
  before it; commit = the chain complete.
- **Model C — the optional "closed" step** (`tallynet-formal-closed-step`): after a void, each participant may
  sign "I accept this as closed"; a full set makes the void final.
- **Model D — secession of an innocent arc** (`tallynet-formal-secession`): a contiguous stretch of the route
  unanimously leaves a stuck lift.

The cross-design comparison against the leading mix ([`leading-mix.md`](leading-mix.md)) is the compare study
(`tallynet-formal-untested-compare`) and lands at the end of this file.

---

# Model B: sequential signing around the circle

**Question.** A10's sketch: each participant's vote has one slot — a `link` fact signed over the link before it —
and the lift commits exactly when the chain is complete (every slot filled, each extending the previous). The
developer's hypotheses to confirm or refute: (1) one honest participant, extending only one chain, prevents two
conflicting complete chains; (2) the weakness is the last signer, who can finish the commit and withhold it, or
never sign — so compare signing orders; (3) does B work with no referee if parties accept waiting indefinitely;
(4) does B plus A2 (the timekeeper referee) give a referee-free normal case with a *bounded* wait; (5) how does a
linear (payment) lift close the loop?

**Setup.**
- The model: `SeqSign.tla` (EXTENDS `Settlement`). A link is a fact `[signer, face "L", slot, tag, pred]` living
  inside the existing held sets and message bag — Settlement's vote counters ignore it, `Push`/`Deliver` carry it,
  no new variable. `slot` is the signer's route position; `tag` distinguishes the signer's (at most two)
  content-distinct links — the stand-in for the content hash; `pred` names the predecessor link's tag (0 at the
  base, slot 1). "Signs over link(i−1)" is rendered order-free: a link is *valid in a set* iff the set holds its
  named predecessor, recursively to the base (`GroundedIn` — monotone, arrival order never read). A complete
  chain = a grounded slot-N link; distinct grounded slot-N heads = distinct chains. The chain is the ONLY commit
  decider (`ChainClassify`, commit checked first); Settlement's vote/refusal actions are absent from the next-state
  relation and `NoStrayFaces` asserts no stray C/NP face can ever exist.
- Equivocation: a byzantine slot may sign both tags (`ByzSignLink`), each injected alone to each peer (selective
  reveal, withholding and late reveal all reachable by delivery nondeterminism). Honest participants sign at most
  one link ever (`SignLink`; `HonestExtendOne` green everywhere). `double(slot i)` = two distinct link facts at
  one slot (`HasDouble`) — see the re-sign note below for why *any* distinct pair counts.
- Carriers: ring `⟨A,B,C⟩` (complete search), ring `⟨A,B,C,D⟩` honest / byzantine-last / byzantine-mid /
  crash-last, payment route `⟨A,B,C⟩` (payer A, relay B, payee C — no closing tally), and the B+A2 route with
  timekeeper referee R as the only voter (`DeadlineVoteS`: NC at/after the deadline while its view is pending;
  one NC settles void) in two flavours: `ChainWins = TRUE` (void provisional — a void-locked node re-locks commit
  when the complete chain reaches it, the R25/R26 commit-wins shape) and first-wins (`ChainWins = FALSE`).
- Pure Model B has **no void decider at all**: configs keep the required voter set nonempty but the deadline
  never arrives, so no NC can exist — void is unreachable and `Atomicity`/`EdgeAtomicity`/`VoidSafety` are
  **trivially** green there (reported as such, not cited as findings).
- Discipline: no `ExploreFrontier` anywhere (under `ChainWins` a void-decided node keeps a live `RefinalizeS`;
  even without it the pending chain keeps the last slot live). Byzantine and 4-party verdicts are bounded
  time-cuts (9-min checkpointed BFS) + simulation.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Zero equivocators: at most one complete chain ever exists (`NoTwoChains`), plus the full holding set (self-proving commit, attributability, commit never reverses) | holds | **complete** at 3 (ring and linear: 12,698,611 generated / 1,410,574 distinct / depth 38, ~70 s each); bounded + simulation at 4 | SeqSign3, SeqSignLinear, SeqSign4, SeqSignStallCrash |
| One equivocating slot at the **last** position: two distinct complete chains coexist — A10's protection has no honest successor left to filter | **fails — expected** (witness, 15-state trace, 3 s) | witness (BFS) | scratch-SeqSign4Split on SeqSign4LastEquiv |
| One equivocating slot at a **non-last** position: the honest successor extends one fork and blocks the second chain (`NoTwoChains` POSITIVE on the byzantine-mid carrier) | holds | bounded (depth 19, 78.3 M gen / 19.1 M distinct) + simulation; double really produced (7-state witness) | SeqSign4MidEquiv, scratch-SeqSign4MidDouble |
| Two complete chains imply a double — the split is always attributable (`TwoChainsImplyDouble`) | holds | complete at 3, bounded + simulation on every byzantine carrier (also structural: distinct chains must differ at some slot) | all mains |
| The double proof assembles in an HONEST party's hands by gossip | witness found (17-state trace, 8 s) | witness (BFS) | scratch-SeqSign4DoubleHonest |
| The last-signer withhold stalls the lift: slots 1..N−1 signed, no commit, forever (pure B has no void path) | witness found (11-state trace); terminality structural — only the last slot's member can sign slot N | witness (BFS) | scratch-SeqSign4Stall |
| A crashed last signer leaves the identical record as the withholder (C9) | witness found (same stall shape, 11 states) + argued (a byzantine slot that never signs takes exactly the actions of an honest one that has not yet signed) | witness + argued | scratch-SeqSignCrashStall on SeqSignStallCrash |
| The commit lock is self-proving and permanent: an honest node locks commit only holding the complete chain (`ChainCommitSafety`), and commit never reverses (`CommitStable`) | holds | complete at 3, bounded + simulation elsewhere | all mains |
| Linear route: the complete chain reaches the PAYER over the closing message path — the payment lift's "loop closure" is delivery, not a tally | holds + witness (13-state trace) | complete + witness | SeqSignLinear, scratch-SeqSignLinearPayer |
| B+A2, the bounded wait is real: payee withholds, the timekeeper's deadline NC settles void, every honest participant locks it | witness found (10-state trace) | witness (BFS) | scratch-SeqSignTKVoidRest on SeqSignTimekeeper |
| B+A2 + ChainWins: the cheat can TIME A FLIP — complete the chain, withhold past the deadline, let void lock, reveal late (`RefinalizeS` enabled) | witness found (14-state trace) | witness (BFS) | scratch-SeqSignTKFlip |
| B+A2 + ChainWins holding set (commit self-proving, commit stable, attributable, no stray faces) | holds | bounded (depth 18, 116.2 M gen / 22.5 M distinct) + simulation (98.5 k traces, 13.5 M states, no violation — sim leg captured during 13.631 review) | SeqSignTimekeeper |
| B+A2 first-wins (no reconciliation): the withheld chain and the deadline NC race to a PERMANENT split — payer locks void, relay locks commit | **fails — expected, the measured cost** (Atomicity violated, 16-state trace, ~66 s) | witness (BFS) | SeqSignTKFirstWins |

**How it fails (traces).**

- *The last-slot double (15 states).* Everyone promises and links in turn; byzantine D (slot 4) holds the unique
  slot-3 link and signs TWO content-distinct slot-4 links over it. Both are grounded heads: two distinct complete
  chains exist the moment the second is signed, no honest party in a position to filter either. Note the two
  links share their predecessor — the pair A10's edge-case reads as a "harmless re-sign" is exactly the split.
- *The firewall (why the same attack fails mid-chain).* Byzantine B (slot 2) signs both tags; honest C (slot 3)
  extends exactly one (it signs at most one link, ever). A slot-4 head can only ground through C's one link, so
  at most one complete chain can ever exist — `NoTwoChains` green on the whole bounded search with the double
  really produced. One honest participant *after* the equivocator is the firewall; A10's hypothesis holds
  exactly for the slots that have one.
- *The stall (11 states), and C9.* Slots 1..3 sign; D never does. No continuation completes the chain (only D can
  sign slot 4), nothing voids (pure B has no void decider): a reachable quiescent no-commit ending. The crashed-D
  carrier reaches the same record — no held set anywhere distinguishes the withholder from the outage.
- *The permanent split under first-wins B+A2 (16 states).* Deadline live from the first state. A promises, links
  (slot 1); the timekeeper R, seeing a pending view, signs NC; A receives it and locks void. Meanwhile B links,
  the byzantine payee C signs the completing slot-3 link and reveals it to B only; B holds the complete chain and
  locks commit. A: void; B: commit; no rule can ever reconcile them. Bounding the wait with a deadline referee
  but WITHOUT making void provisional re-creates the exact split the chain was supposed to prevent.
- *The timed flip under ChainWins (14 states).* Same race, reconciliation on: the void-locked node later receives
  the withheld chain and `RefinalizeS` re-locks it commit. The split heals wherever the proof travels — and the
  cheat gets to CHOOSE when, the commit-wins late-flip hazard (R25/R26) reproduced on the chain.

**The five comparison questions** (the cross-design section at the end of this file consumes these).

1. *Can honest parties split, and permanently?* Pure B: commit-vs-void split is impossible by construction (no
   void decider exists — nothing to disagree with a commit). The split notion that remains is two conflicting
   complete chains: never with zero equivocators (complete at 3, bounded at 4); never with a non-last
   equivocator (the honest successor is the firewall); ALWAYS available to a last-slot equivocator (witness).
   B+A2 first-wins: yes, permanently (witness). B+A2 ChainWins: transiently, healing wherever the chain travels
   (witness + bounded holding set; convergence argued from the kernel `CommitWinsConverge` — the chain is a
   monotone self-proving proof exactly like a deciding commit block).
2. *What can get stuck, and who can cause it?* Any unsigned slot stalls the lift forever (pure B), and exactly
   one party can cause each stall: the slot's own member — the chain's progress point is always a single, named
   participant. The LAST slot's member holds completion-and-withhold power over the whole commit (witness). On
   ordering: a linear route puts the payee last naturally — the withholder then stalls only its own payment; on
   a ring the originator chooses the base slot, hence who goes last — going last itself concentrates both the
   withhold power AND the only split-capable position (the last-slot double) in one seat. Who should go last is
   therefore "whoever is hurt most by the stall and trusted most against the double" — the payee on a payment
   route scores on both counts (argued; no run compares orders beyond the linear-vs-ring pair).
3. *Which outcome can reverse, can a cheater time it, and when is a value final?* A complete chain is a
   self-proving, deliverable, monotone commit proof (`ChainCommitSafety`, `CommitStable` — the R25/R26 shape):
   commit, once locked, is final in every variant checked. "No commit" is never final in pure B — the chain can
   complete at any time, and only an agreed timeout (not tested, per A10 and the lift-rules absence rule) could
   make a stall final. In B+A2 the deadline void IS the timeout made explicit — and the model measures its
   price both ways: first-wins void is final but splits against a withheld chain; ChainWins void is provisional
   and the withholder times the flip.
4. *Who must be online in the normal case, and who must be trusted for what?* Referee-free normal case: yes —
   the chain alone commits with no voter and no referee (complete at 3, the whole pure-B family). Every
   participant must act (every slot must sign), each needs only its predecessor's link (gossiped) — but the wait
   on any silent slot is indefinite; "B with no referee" works exactly iff parties accept waiting indefinitely,
   confirming the developer's framing. B+A2 restores a bounded wait at the cost of trusting the timekeeper for
   the deadline (one NC from it voids a pending lift) plus choosing a reconciliation hazard (split or flip).
5. *When a party cheats or disappears, who bears the loss, and is there signed proof?* A stall moves no value:
   every tally stays pending, nobody is short — the loss is time and locked liquidity, borne by the whole route
   equally (and C9: the record cannot say whether to blame a cheat or an outage — there is NO signed proof of a
   withhold). A double IS signed, attributable proof — two links bearing the cheat's own signature at one slot —
   and gossip assembles it in honest hands (witness), the same shape the recovery layer consumes
   (`double(slot(i), link)` in A10's rank rule). SeqSign carries no value/chit layer, so "who is short by how
   much" when two chains coexist or a flip lands is NOT measured here — the compare study should borrow the
   leading-mix value layer if it needs that (noted as scope).

**Model vs A10 as written.**

- The order-free rendering is faithful: "requires present(link(i−1))" became set-validity (`GroundedIn`),
  arrival order is never read, and every result is a function of the facts held — consistent with lift-rules.md
  § Facts form a set. Nothing in A10's sketch needed arrival order.
- A10's protection claim needs a position qualifier: "one honest signer who extends only one chain blocks two
  complete chains" is TRUE of every slot that has an honest successor and FALSE of the last slot — the last
  signer can always mint two conflicting commits by itself (witness). A10 names the last signer's *withhold*
  weakness but not its *double-commit* power; they sit in the same seat.
- The "two links at one slot that do not fork (harmless re-sign)" case does not exist as A10 imagines it: with
  content-addressed facts a byte-identical re-sign IS the same fact (a set cannot hold it twice), and any two
  content-DISTINCT links at one slot fork the chain — the same-predecessor pair at the last slot is exactly the
  split witness. `double(slot(i), link)` should therefore read "two content-distinct link facts at one slot",
  and it then has no false-positive — PROVIDED the implementation identifies a link by its signed content and
  not by signature bytes (randomized signatures over identical content would make an honest retransmit look
  like a double).
- Vocabulary confirmed/gaps: chained facts (`link` naming its predecessor, `chain(link) complete`) are confirmed
  NEW and sufficient for the decider. The linear lift's loop closure is confirmed to be DELIVERY (the
  payee→payer closing message path carries the complete chain back — witness), i.e. behaviour outside the
  rule-set language, as lift-rules.md gap 4 already states — the vocabulary cannot and need not express it. The
  B+A2 variant needs one rank decision the sketch leaves open: where a deadline void ranks against a
  later-surfacing complete chain (the model measured both orders: split vs timed flip).

**Caveats — read before citing a green.**
- Complete searches: `SeqSign3` and `SeqSignLinear` only (both exactly 12,698,611 / 1,410,574 / depth 38 — the
  two carriers' state graphs coincide because the ring's extra tally edge is a derived function of the two
  endpoints' decisions when commit is the only outcome). Every 4-party and byzantine verdict is a 9-min
  checkpointed BFS time-cut + a ~3-min simulation leg (65–200 k traces each; `SeqSignTimekeeper`'s sim leg was
  captured during the 13.631 review — 98.5 k traces, 13.5 M states, no violation); counts are snapshots; checkpoints were kept
  (`-recover /var/tmp/tlc/<run>/...`) so the deferred exhaustive runs can resume.
- The simulation legs are random walks (depth 60); "sim green" is absence of a found violation, nothing more.
- `Atomicity`/`EdgeAtomicity`/`VoidSafety` greens on pure-B configs are TRIVIAL (void unreachable) — do not cite
  them as findings; the pure-B safety content lives in `NoTwoChains`/`TwoChainsImplyDouble`/`ChainCommitSafety`.
- Convergence under ChainWins (every honest party ends commit once any holds the chain) is ARGUED from the
  kernel result, not model-checked here (the 13.46 liveness wall; a deadline-live 3-node graph is past it).
- No value/chit layer: Model B's "who ends short" is bounded by "a stall moves nothing"; finer-grained value
  questions (two coexisting chains, the flip's effect mid-ship) need the Local/leading-mix machinery.

<!-- MODEL C SECTION (tallynet-formal-closed-step) appends below this line; do not edit Model B above. -->

# Model C: an optional "closed" step

**Question.** A10's second sketch: after a void, every participant may sign **"I accept this as closed"**, and a
*full* set of closed signatures makes the void **final — even under commit-wins**, where a void is otherwise
provisional (a later commit proof re-locks it, `Refinalize`). A10 calls this *finality by agreement* — the
multi-party form of the two-partner timeout. The developer's hypotheses to confirm or refute: (1) refusing to sign
leaves the void provisional, no worse than before; a party that has **not** signed can still rely on a commit, one
that **has** signed is in **doubt** until it sees the full set; (2) how long can that doubt last, and can a bad
actor cause it **cheaply**; (3) is it better than plain commit-wins; and A10's explicit **open design question** —
does an agreed closure outrank a later **double-signature** proof, or stay below it? (The same open finality
question as `lift-rules.md` § Open and the secession ticket. **Both rankings are tested and reported; neither is
decided.**)

**Setup.**
- The model: `ClosedStep.tla` (EXTENDS `Settlement`, `RefusalRule = "commitwins"` in every config — the
  void-provisional kernel: `ClassifyCommitWins`, `Refinalize`, `CommitStable`, `ConvergesCommit`). A `closed`
  signature is a fact `[signer, face "CL"]` living inside the existing held sets and message bag — the Signature
  shape with a face *outside* `{P,NP,C,NC}`, so Settlement's vote/promise counters never see it and `Push`/`Deliver`
  carry it unchanged; **no new variable** (the `SeqSign.tla` link pattern). Model C **replaces** Settlement's raw
  `Refinalize` in the next-state relation (`CNext`) with a closure-guarded `RefinalizeC`; every other Settlement
  action is reused.
- The licence `requires: lift outcome = void`, two-sided. An **honest** participant signs `closed` only while its
  own held set classifies the lift void (`SignClosed`'s guard). A **validator** treats the void as final only on
  `VoidFinal(H) == AllSignedClosed(H) /\ VoidBasis(H)`: every participant's `closed` signature **and** the void
  BASIS — a deciding count of `NC` votes, counted over `NCset` the self-proving monotone way `VoidSafety` counts it,
  so a later commit proof cannot retract it. Requiring the basis is what makes an honest validator **reject an
  ungrounded `closed`**: a byzantine `closed` with no `NC` count behind it cannot manufacture finality.
- A byzantine participant (`ByzSignClosed`) signs `closed` with **no** void-basis guard and injects it to peers —
  the ungrounded-closed probe.
- **The ranking switch** `ClosureOutranksDouble` (a constant, the `LateRanking` two-value treatment in `Local.tla`):
  `TRUE` — closure is absolutely final, even a double-signature (fraud) proof is blocked; `FALSE` — closure
  outranks an *ordinary* commit proof but stays **below** the double-signature proof, which still flips a closed
  void. `FlipAllowed(n) == ~VoidFinal(held[n]) \/ (~ClosureOutranksDouble /\ HasDoubleSig(held[n]))`, so the switch
  bites **only on the fraud proof** (an ordinary proof is blocked under both values — the reduction is structural).
- Carriers: ring `A–B` honest voters `(1,1)` deadline live (`ClosedKernel`, exhaustive); ring `A–B` + an
  equivocating referee voter `R` (`ClosedFinal` closure-wins / `ClosedFinalProofWins` proof-wins) — the smallest
  carrier that holds **both** a void the participants close over (`R`'s `NC`) and a later commit proof (`R`'s
  withheld `C`); ring `A–B` with `B` crashable (`ClosedCheapDoubt`); ring `A–B` with `A` byzantine, `Voters = {B}`
  (`ClosedByzClosed`). `(1,1)` throughout; `CommitNeed = VoidNeed = 1`.
- Discipline: **no `ExploreFrontier`** anywhere (README: unsound under commit-wins — a void-decided node keeps a
  live `RefinalizeC`, and `closed` re-freezing the node is the same shape). `SignClosed` gets **no fairness** —
  closure is optional, and forcing it would hide the cheap-doubt case. All runs TLC 2026-12-10.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Model C is additive over commit-wins on the honest kernel: the honest-race void still heals to commit (`ConvergesCommit`), commit never reverses (`CommitStable`), and where closure *does* complete no commit proof exists to flip the void (`ClosedStable`) | holds | **complete** (485,117 gen / 91,132 distinct / depth 24, ~30 s; `CLiveSpec`, `-lncheck final`, no constraint) | ClosedKernel |
| Closure and a commit proof are mutually exclusive on the honest kernel — the heal fires (non-final void, commit-classifying held) and the all-void race completes closure, but never both at once | witness ×2 | witness (BFS, 1–2 s) | scratch-ClosedKernelHeal (670 d, depth 8 / 4,594 d, depth 11), scratch-ClosedKernelAllClosed |
| With a full closed set the void is **final against a later commit proof** (`ClosedStable`): a post-`AllClosed` commit proof does NOT flip it — **closure-wins ranking** | holds | **bounded + sim** (BFS clean through depth 16, 22,569,571 gen / 4,749,389 distinct; plus a depth-60 simulation sweep, 30 M+ states / 524 k+ traces, 0 violations — 13.632 review; exhaustive finish deferred) | ClosedFinal |
| The late commit proof really arrives and is blocked (a void-final node whose held set classifies commit) | witness found (72,879 d, depth 11, 4 s) | witness (BFS) | scratch-ClosedFinalBlocked |
| Closure completes with a genuine void basis on the finality carrier (`VoidFinal` reached) | witness found (4,798 d, depth 9, 1 s) | witness (BFS) | scratch-ClosedFinalVoidFinal |
| **A10's open question, proof-wins ranking**: closure stays BELOW a double-signature proof — a fraud proof flips a closed void (`ClosedStable` must FAIL) | **fails — expected** (depth 12, 788,135 gen / 220,256 distinct, 8 s) | witness (BFS) | ClosedFinalProofWins |
| Closure introduces a **permanent honest split** under closure-wins: one party void-final, another flipped to commit in its doubt window (the cost; `ConvergesCommit` no longer holds) | witness found (20,868 d, depth 10, 3 s) + argued | witness (BFS) + argued | scratch-ClosedFinalSplit |
| The **doubt window**: a party that signed `closed` can still end commit (flipped after committing to accept the void) — under proof-wins even after `AllClosed` | witness found (19,546 d, depth 10, 2 s) | witness (BFS) | scratch-ClosedProofFlip |
| **Cheap doubt**: one withheld `closed` (a crashed/silent participant) leaves the void provisional FOREVER — `AllSignedClosed` structurally unreachable | witness found (143 d, depth 6, 1 s) + safety set holds exhaustively (818,867 gen / 182,264 distinct / depth 25) | witness + complete | scratch-ClosedCheapDoubt, ClosedCheapDoubt |
| An honest validator rejects an **ungrounded `closed`**: finality is never manufactured from closures without the `NC` basis (`NoUngroundedFinality`, `HonestClosedGrounded`) even with a byzantine ungrounded `closed` in play | holds | **complete** (425,873 gen / 68,798 distinct / depth 21, 6 s) | ClosedByzClosed |
| The ungrounded `closed` is really modelled (a byzantine participant signs `closed` while its held set does not classify void) | witness found (8 d, depth 4, 1 s) | witness (BFS) | scratch-ClosedByzClosed |

**How it fails (and why the "failures" are the measured behaviour).**

- *The late commit proof is blocked (closure-wins, `ClosedFinal`, depth-11 witness).* `A`, `B` promise; the
  equivocating referee `R` signs both `C` and `NC`, injecting each separately and withholding `C`. `R`'s `NC`
  reaches `A` and `B` — both classify void, lock void, sign `closed`; the closed set completes and, with `R`'s `NC`
  as the basis, both reach `VoidFinal`. `R`'s withheld `C` then surfaces: a held set with both promises and `R`'s
  `C` classifies commit. Under closure-wins `RefinalizeC`'s `FlipAllowed` is **false** at a `VoidFinal` node — the
  void is final, the proof is blocked. This is Model C's whole point, and `ClosedStable` holds (bounded) through it.
- *The permanent split, the cost (closure-wins, `ClosedFinal`, depth-10 witness).* The block fires only *after* a
  node's own view is `VoidFinal`. A node that receives `R`'s `C` in the **doubt window** — after signing `closed`
  but before collecting the full closed set — flips (its view was not yet final, `RefinalizeC` fires normally). So
  one participant can lock commit while the other, whose view *did* reach `VoidFinal`, stays void: a permanent
  honest split, `A` void / `B` commit, no rule left to reconcile them. This is exactly the risk the developer's
  hypothesis (1) names — the party that signed `closed` early is the one in doubt — made permanent by closure. It
  is why `ConvergesCommit` no longer holds once closure wins (a `VoidFinal` node's `RefinalizeC` is permanently
  disabled); stated and argued from this witness, **not** model-checked as liveness (a deadline-live 3-node
  equivocation graph is past the 13.46 liveness wall).
- *The fraud proof flips a closed void (proof-wins, `ClosedFinalProofWins`, depth-12 witness).* Same carrier,
  `ClosureOutranksDouble = FALSE`. The commit proof on this carrier is `R`'s withheld `C`, and `R` also signed the
  `NC` the parties closed over, so the proof **is** a double-signature proof (`Equiv = {R}`). `FlipAllowed` is
  therefore true even at a `VoidFinal` node — the fraud evidence re-opens the closed void and `RefinalizeC` flips
  it. `ClosedStable` is **violated**, as designed: this is the other ranking, where the attributable double can
  always undo an agreed closure.
- *Provisional forever on one withheld `closed` (`ClosedCheapDoubt`, depth-6 witness).* Both deadline-vote `NC`
  and lock void; `A` signs `closed`; `B` crashes before signing. `AllSignedClosed` needs `CL_B`, which never comes.
  `A`'s `closed` is a promise of a finality that never arrives — the void stays provisional for everyone who signed,
  for the cost of **one** withheld signature (doing nothing). The safety set still holds exhaustively here.

**The five comparison questions** (the cross-design section at the end of this file consumes these).

1. *Can honest parties split, and permanently?* **Baseline (plain commit-wins):** no — a void heals to commit for
   everyone the proof reaches (`ConvergesCommit`, exhaustive on the kernel; `commit-wins.md`), the only permanent
   residue being parties the proof *cannot* reach (crashed / cut off). **Model C adds a new split.** Under
   closure-wins, a party whose view reached `VoidFinal` holds its void against the proof while a party that flipped
   in its doubt window holds commit — a **permanent honest split among parties the proof DID reach**
   (`scratch-ClosedFinalSplit`, witness). This is strictly worse than plain commit-wins on this axis: closure buys
   final voids at the price of a split commit-wins does not have. Under proof-wins there is no such split (the fraud
   proof heals every closed void wherever it travels, like commit-wins), but then closure buys nothing against a
   double-signer.
2. *What can get stuck, and who can cause it?* The closed step is optional, so a **single** participant who never
   signs — refusenik, silent, or crashed — holds the void provisional **forever** (`ClosedCheapDoubt`, witness):
   `AllSignedClosed` is unreachable, so no view ever reaches `VoidFinal`. Doubt is therefore **maximally cheap**: one
   withheld signature, by any one participant, costs nothing to withhold and cannot be told from an outage (C9, below).
   This is the developer's hypothesis (2) answered: a bad actor causes unbounded doubt for free. Commit-wins has no
   analogue — it needs no closing step, so nothing to withhold.
3. *Which outcome can reverse, can a cheater time it, and when is a value final?* **Commit is final in every
   variant** (`CommitStable` holds on the kernel exhaustively, bounded on the finality carrier). **The void's
   finality is the whole subject.** Before `AllClosed`, a signed-closed party is still flippable by commit-wins —
   the **doubt window** — and that window is **unbounded**: the commit proof is withheld by a byzantine voter with no
   fairness, so the flip can land arbitrarily late (`scratch-ClosedProofFlip`, witness). After `AllClosed` the void
   is final **against an ordinary proof under both rankings**; against a **double-signature** proof it is final under
   closure-wins (`ClosedFinal`, bounded) and **not** final under proof-wins (`ClosedFinalProofWins`, `ClosedStable`
   violated). **A10's open question, reported both ways and not decided:** *closure-wins* makes the agreed void
   absolutely final — but a provable double-signer then escapes recovery, and the doubt-window split can be
   permanent; *proof-wins* keeps the double-signer accountable (the fraud proof always re-opens the void, so every
   closed void heals the commit-wins way) — but then closure never actually finalises anything a cheater cares about.
   The shared finality-vs-proof decision (with secession) is exactly this trade.
4. *Who must be online in the normal case, and who must be trusted for what?* Closure needs **every** participant
   online to sign — a strictly stronger liveness demand than plain commit-wins, which needs no closing step and
   finalises commit on the proof alone. No referee is required for closure itself (the honest `SignClosed` guard is
   the only check), but the void basis it rests on still needs whatever voter set produced the deciding `NC` count.
   The trust added over commit-wins is the agreement itself: a party that signs `closed` trusts that the others'
   closures are grounded — which the model guarantees only for honest signers (`HonestClosedGrounded`) and which the
   validator enforces by requiring the `NC` basis (so a byzantine ungrounded `closed` cannot manufacture finality,
   `NoUngroundedFinality`, exhaustive on `ClosedByzClosed`).
5. *When a party cheats or disappears, who bears the loss, and is there signed proof?* A withholder of `closed`
   leaves **no attributable trace** — silence, refusal and a crash are indistinguishable (C9; the stuck
   partial-closure record is identical whoever caused it), so the cost (indefinite doubt / locked liquidity) is
   borne by everyone who signed, with no one to blame. A `closed` face that *is* signed is **attributable** (it bears
   the signer's id); an honest one carries a void basis, a byzantine ungrounded one is detectable as such but is
   inert (it cannot create finality). The double-signature proof is the attributable fraud face, and the ranking
   decides whether it can still undo a closure (proof-wins) or not (closure-wins). `ClosedStep` carries no value/chit
   layer, so "who is short by how much" when the doubt-window split lands is **not** measured here — the compare
   study should borrow the leading-mix value layer if it needs that (noted as scope).

**Model vs A10 as written.**
- The `closed` fact and the `all(closed, participant) → void` rank are faithful to A10's form. `closed` is
  expressible with existing terms (a signed face in the held set); A10's claim that it needs no new vocabulary is
  **confirmed** — unlike Model B's `link`, no chained-fact machinery is required.
- A10's licence `requires: lift outcome = void` is **two-sided** and the model makes both sides explicit: the signer
  must classify void (honest `SignClosed` guard), and the validator must see the void basis before treating closure
  as final. A10's one-line form states the signer side only; the validator side is what defends against an
  ungrounded `closed` (A10's edge case), and the model shows it is load-bearing — without the `VoidBasis` conjunct a
  byzantine `closed` could freeze a void with no `NC` behind it.
- A10's rank comment "outranks a later commit proof" is confirmed for an **ordinary** commit proof under *both*
  rankings. A10's **open question** — closure vs a **double-signature** proof — is exactly the `ClosureOutranksDouble`
  switch, and the two settings have materially different behaviour (absolute finality + a possible permanent split,
  vs. a double-signer who always escapes closure). The model reports both; the doc owners decide.
- Finality here is the multi-party two-partner timeout A10 names, with one caveat A10 does not: because closure is a
  *set* that completes incrementally and the void is provisional until it does, closure introduces a **doubt window**
  (and, under closure-wins, a permanent split) that the two-partner timeout — a single bilateral act — does not have.

**Caveats — read before citing a green.**
- Only `ClosedKernel` (finality/convergence), `ClosedByzClosed` (ungrounded closed) and `ClosedCheapDoubt` (the
  safety set under a crash) are **complete**. `ClosedFinal` (the closure-wins finality claim against a real late
  commit proof) is a **bounded** BFS chunk, clean through depth 16 (4.75 M distinct) — which covers every
  finality/split interleaving (the witnesses sit at depth ≤ 11). Its **simulation leg landed at review** (13.632
  review, TLC 2026-12-10): `./bin/tlc -simulate -depth 60 ClosedFinal.tla` ran 30 M+ states / 524 k+ traces
  (mean trace length 16) with **no** violation of `ClosedStable`/`CommitStable`/the safety set, so the greens are
  no longer bounded-only — bounded-BFS-through-depth-16 **plus** a depth-60 simulation sweep. The remaining gap is
  only the **exhaustive finish** (the distinct-state count grows past 4.75 M), still **deferred** to a checkpointed
  out-of-band batch (`-checkpoint 4 -metadir /var/tmp/tlc/cf -fpmem 0.5`), not an agent run.
- `ConvergesCommit` **not holding** under closure-wins (the permanent split) is **argued** from the
  `scratch-ClosedFinalSplit` safety witness, not model-checked as a liveness property (the 13.46 wall).
- The finality carrier's commit proof is *always* a double-signature proof (the sole equivocating referee), so
  "an **ordinary** proof is blocked under proof-wins too" is **argued** from the `FlipAllowed` formula, not
  re-witnessed on a larger two-referee carrier.
- No value/chit layer: the doubt-window split's monetary effect is not measured (scope, as in Model B).


<!-- MODEL D SECTION (tallynet-formal-secession) appends below this line. -->

# Model D: secession of an innocent arc

**Question.** A10's third sketch (fuller prose: `tickets/backlog/feat-lift-timeout-release.md` § Remedy 2): a lift
is stuck — a **deadbeat** (a party that won't or can't finish) stalls it — and a **contiguous arc** of innocent
(reachable, willing) parties, **including its two end nodes**, unanimously signs `secede(arc)`. Having seceded, the
arc either **voids** its internal edges by mutual supersession (both partners of each internal edge co-sign "the
old chit is superseded"; the edges move no value) or **completes** via a healing linear lift from the arc's
**winner** to its **loser** (a second lift — A10 flags this needs a **cross-lift reference** the vocabulary lacks).
The developer's expectations to confirm: atomicity still holds for every edge the deadbeats can still affect (the
two boundary edges keep their pending chits); **if the original lift later commits, exactly the arc's two end
nodes hold equal-and-opposite one-sided imbalances, owed between them** (winner and loser swap roles on the
boundary), and nobody else is affected; **no remote party** is ever worse off (containment, design.md principle
5); and secession generalises the two-partner timeout from a pair to a contiguous group — the agreement binds only
the arc.

**Setup.**
- The model: `Secession.tla` (EXTENDS `Recovery` for the value layer — `Giver`/`Receiver`, the `Contribution`/`Bal`
  arithmetic shape — and the commit-wins base, so a withheld commit can surface late and `Refinalize` re-locks:
  exactly the "deadbeats later commit" leg). The recovery layer itself is pinned OFF (`RecoveryEnabled = FALSE`,
  no equivocator on these carriers; `ProbeNoRecovery` is checked as a HOLDS invariant). The per-edge old-lift
  value reads one formula, `edge = "commit" /\ ~recov /\ ~sup`, so a reversed-and-superseded chit could only ever
  count none ONCE (the `RevOnReleased` read-none-once shape) — **by construction, argued**: arming both layers at
  once needs an equivocating-deadbeat carrier this study does not build.
- `secede(arc)` is one signed fact per arc member (`[signer, face "SE"]` in the held sets, the Model B/C pattern;
  gossiped by `Push`/`Deliver`; one arc per config, so the fact needs no arc argument). A10's NEW terms rendered:
  `arc(a, b)` = the `Arc` constant (a contiguous route segment in route order, pinned by ASSUMEs);
  `internal(e, arc)` = both endpoints arc members — for a contiguous proper arc exactly the arc's consecutive
  edges, so "internal" needs no further subtlety.
- The licence `expects: the lift is stuck past my limit` is rendered per signer: the agreed deadline has passed
  (`now >= Expire`) and the signer's **own view still classifies the lift pending** — a member whose view already
  classifies commit can never secede.
- **Void branch**: `sup[e]` is a monotone per-tally supersession flag. The two-signer mutual supersession is
  rendered as: either honest endpoint writes the shared record once its own held set carries the **full secede
  set** — which contains both partners' own signatures, so both partners signed the agreement that licenses the
  write (the `AttachRecovery` "either endpoint attaches, the proof licenses it" precedent). A modelling reduction
  of "the partners co-sign each edge's supersession record", reported as such. The attach reads **no** edge
  status: a late commit on a seceded edge is disregarded either way.
- **Complete branch (abstract)**: `CompleteHeal` is one atomic step standing in for the whole healing lift —
  supersedes every internal edge, moves each internal edge's unit giver→receiver **under the new lift**, and moves
  one unit over the abstract repair leg WinnerEnd→LoserEnd. What the abstraction hides — the repair lift itself
  stalling, splitting, or finding no route — is the **cross-lift gap, confirmed and not modelled**.
- The carrier (`SecessionVoid` / `SecessionComplete`): N = 5 ring `A-B-C-D-E`, deadbeat **D = the sole voter**
  (`CommitNeed = VoidNeed = 1`), honest, **no fairness** — silence past the deadline is the stuck lift ("a
  majority of voters never votes", majority = 1); its late `C` is the old lift committing after secession; its
  deadline `NC` is the clean protocol void; `Crashed = {D}` makes the permanent outage reachable. All legs live in
  one state graph. Arc `<<E, A, B, C>>` (wrapping the originator): internal edges `{E,A},{A,B},{B,C}`; boundary
  `{C,D},{D,E}`; WinnerEnd = C (gives to D), LoserEnd = E (receives from D); **RemoteParties = {A, B} — non-empty**
  (the ContainN5 rule: N = 5 is the smallest ring carrying a party remote from one deadbeat; on N ≤ 4 the
  containment invariant would pass vacuously; pinned by a startup ASSUME).
- Discipline: no `ExploreFrontier` (commit-wins base), no fairness/liveness (the 13.46 wall). Cycle routes only
  (`ASSUME IsCycle`). All runs TLC 2026-12-10.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Void branch holding set: supersession only on internal edges, nothing without unanimity, interior square, **ends equal-and-opposite** under a late commit, whole arc square without one, **no remote party worse off**, one-unit floor for everyone, exact balance pins (A=B=D=0, C=−1, E=+1 late; all 0 clean), supersession final, commit stable, recovery pinned | holds as far as searched | **bounded** (9-min checkpointed BFS, clean through depth ~13, 41.9 M gen / 10.6 M distinct at the cut — a time snapshot, not comparable) + **simulation** (depth 60, 87.5 k traces / 8.7 M states, 0 violations) | SecessionVoid |
| Complete branch, same holding set (the healing leg cancels against the internal edges' new-lift value — **the boundary residue is identical in both branches**) | holds as far as searched | bounded (depth ~13, 41.3 M gen / 10.3 M distinct) + simulation (depth 60, 127.8 k traces / 12.4 M states, 0 violations) | SecessionComplete |
| The secession really lands (every internal edge superseded) | witness found (29 traces, <1 s) | witness (simulation) | scratch-SecessionVoidDone |
| **The key leg**: the deadbeat commits late, the boundary settles AFTER the secession landed — the exact state `EndsEqualOpposite` conditions on (final state: all internal superseded, both boundary edges commit, D locked commit) | witness found (209 k traces / 21.0 M states, 104 s) | witness (simulation) | scratch-SecessionVoidLateSettle |
| Partial agreement is reachable and does nothing (one member signed, another not; no supersession exists — `SecessionNeedsUnanimity` green through every search) | witness found (BFS depth 5, 342 states, 1 s) | witness (BFS) + the holds row above | scratch-SecessionVoidPartial |
| A superseded internal edge really meets the old lift's commit — the "disregard a late commit" state; its value is none (`UnitRangeS`/`InteriorSquare` hold through it) | witness found (155.7 k traces, ~5 min) | witness (simulation) | scratch-SecessionVoidSupOnCommitted |
| The clean leg: the deadbeat deadline-votes NC, every tally voids, a signed secede fact coexists — secession was never needed and costs nothing | witness found (84 traces, 1 s) | witness (simulation) | scratch-SecessionVoidCleanVoid |
| Complete branch: the healing lift really commits; the boundary settles late after it | witness found ×2 (49 traces; 168.1 k traces) | witness (simulation) | scratch-SecessionCompleteHeal, scratch-SecessionCompleteLateSettle |
| The late-commit RACE strands a partial secession (one member seceded, another's view classifies commit so it can never sign) | **not witnessed** (0 hits in ~660 k traces / 75 M states across two runs) — components each witnessed: a commit-classifying member that never seceded (`ProbeDiagA`, 230 k traces) and partial secede (depth 5); the mechanism is **structural**: the secede licence reads the signer's own pending view, so a member the proof reaches first is permanently unable to sign | argued + component witnesses | scratch-SecessionVoidCommitStrand (open), ProbeDiagA/ProbeDiagB (diagnostic, in Secession.tla) |

**How the key leg plays out (the LateSettle witness, simulation, 104 s).** All five promise; the deadline passes
with D silent; the four arc members sign `secede`; the set gossips and the three internal supersessions attach —
the arc has left the lift (everyone square, `SecededArcSquare`). D then votes `C` late; the commit proof spreads;
D (and whoever else finalises) writes the two boundary edges commit. The internal edges stay value-none (the
partners both signed the supersession); the boundary edges deliver: C gave to D (−1), E received from D (+1).
Final balances A=B=D=0, C=−1, E=+1 — **equal and opposite, exactly the two end nodes**, matching `BalancePinN5`.
The same residue arises in the complete branch: the healing leg (C→E) cancels against the internal edges'
new-lift value, so the boundary imbalance is a property of what the arc could not speak for, not of which branch
it took.

**The five comparison questions** (the cross-design section at the end of this file consumes these).

1. *Can honest parties split, and permanently?* Secession adds **no decision-layer split**: the sup/heal layer
   never writes `decision`/`edge`, and on every seceded internal edge the two partners signed the same agreement —
   they agree by construction (no analogue of Model C's doubt-window split exists, because the supersession is not
   an incrementally-completing set a proof can race per-party: each edge's record is licensed by the one complete
   secede set). On the **boundary**, a late commit settles both boundary edges with the old lift's one outcome
   (`EdgeAtomicity` green) — no split, but the two end nodes are left holding the equal-and-opposite one-unit
   imbalance **owed between them** (their obligation to complete the healing lift; checked exactly, both
   branches). Caveat on strength: the carrier's sole voter signs at most one vote face, so `Atomicity` is
   near-trivially green here — the no-split claim rests on the structural argument plus `EdgeAtomicity`, not on a
   hostile-voter search.
2. *What can get stuck, and who can cause it?* The deadbeat causes the original stall (silence = crash = withhold:
   C9, and `Crashed = {D}` puts the outage in the same graph). After secession, what stays stuck is exactly what
   the arc could not speak for: the two boundary edges and the deadbeat arc's own edges keep their pending chits
   (`SupOnlyInternal`; and they really still settle — the LateSettle witness). That residual stuck-ness is borne
   by the **two end nodes only** — the deadbeat's direct partners, the accepted-risk seats. Secession itself can
   be stalled by **any one arc member**: unanimity means one refusenik/silent/crashed member keeps the arc in the
   stuck lift forever (partial agreement does nothing — witnessed + invariant). That is Model C's cheap-doubt
   shape again, with one big difference: a failed secession leaves the arc **no worse than before** (still stuck,
   nothing moved), whereas Model C's failed closure leaves signers in doubt about a void they committed to accept.
   A late-commit race can also strand a started secession (argued + component witnesses): the original lift then
   simply settles normally everywhere.
3. *Which outcome can reverse, can a cheater time it, and when is a value final?* The mutual supersession is
   **final**: monotone (`SupStable`), two-signed, with **no reassert licence at all** — nothing exists to re-open
   it, unlike the leading mix's one-sided receiver release, which a commit proof can re-assert under L2a/R-repair.
   A seceded edge's value is final at supersession time. The deadbeat **can** time its commit: surfacing `C` after
   the secession flips who ends imbalanced (the ends swap winner/loser roles) — but the damage is bounded at one
   unit each, equal-and-opposite, landing only on the two ends, who hold the healing obligation between them
   (checked). The boundary edges' value becomes final only when the deadbeats act (or never). **The finality-vs-
   proof question is shared with Model C and reported, not decided**: these carriers have no equivocator, so
   whether an agreed supersession outranks a later double-signature proof was not exercised; if the Model C
   decision lands on proof-wins (the attributable double always re-opens agreements), consistency would demand a
   fraud proof can re-open a seceded edge too — the same open design decision, one answer should cover both.
4. *Who must be online in the normal case, and who must be trusted for what?* The **whole arc including both end
   nodes** must be online and willing — a strictly stronger demand than any per-pair remedy, and the end nodes
   are being asked to absorb the boundary risk, so their signatures are the load-bearing ones. No referee and no
   voter is needed for the secession itself; the secede facts and supersessions are ordinary signed, attributable
   facts assembled by gossip (any member can organise — the model needs no distinguished organiser). What the
   model does NOT carry: the backlog's requirement that "deadbeat" be a neighbour-observed, **evidence-backed**
   fact — here "stuck past my limit" is each signer's own clock-plus-pending view, and nothing stops a whim-
   secession of a healthy-but-slow lift; the protection is only that unanimity-of-the-arc plus both-partners-
   signed makes every seceded edge consensual, and non-members are untouched. The trust story is therefore: trust
   nobody outside the arc; inside the arc, trust that signers meant their signatures (they are attributable).
5. *When a party cheats or disappears, who bears the loss, and is there signed proof?* **Containment confirmed on
   a non-vacuous carrier**: `RemoteSquare` (remote parties exactly square once the secession lands),
   `InteriorSquare`, and the exact `BalancePin` greens at N = 5 with `RemoteParties = {A,B}` pinned non-empty —
   only the deadbeat's direct partners (the two ends) ever carry the one-sided boundary movement, equal and
   opposite, owed between them. Mid-secession, a party can be transiently one unit short (`UnitRangeS` floor −1,
   the mid-wave-transient analogue), and the shortfall always sits at the short party's **own** unsuperseded edge
   (`ShortSitsAtOwnEdge`) — self-curable once the evidence reaches it, never stranded at a third party. Proof: the
   secede set and supersessions are signed and attributable; the **stall itself leaves no signed proof** (C9 — the
   withholder and the outage leave identical records), so "who was the deadbeat" is exactly as unattributable as
   every other silence in this family; a late commit is self-proving as ever.

**Model vs A10 / the backlog prose as written.**
- A10's rank rule `if all(secede(arc), arc) ∧ internal(e, arc) then none` is rendered faithfully and its expected
  consequence is **confirmed**: if the original lift later commits, exactly the arc's two end nodes hold equal and
  opposite imbalances and nobody else is affected (checked at N = 5, both branches, bounded + simulation).
- The two NEW terms are confirmed needed and sufficient: `arc(a, b)` (a contiguous route segment — contiguity,
  properness and route order are the load-bearing well-formedness conditions the vocabulary must pin) and
  `internal(e, arc)`, where plain both-endpoints-membership suffices — for a contiguous proper arc that is exactly
  the arc's consecutive edges, no "strictly inside" subtlety needed.
- The **cross-lift reference** gap is confirmed: the complete branch could only be modelled as one atomic effect
  (`CompleteHeal`); the healing lift's own failure modes (stalling, splitting, finding no route — the backlog's
  open question on repair-route capacity) are invisible to this model and remain unexamined.
- "It generalises the two-partner timeout from a pair to a contiguous group" — supported: a two-member arc
  degenerates to one internal edge between two partners who both signed (the two-partner case; argued from the
  arc ASSUMEs, not run), and the agreement binds only the arc (`SupOnlyInternal`, `SecessionNeedsUnanimity`).
  Unlike the two-partner timeout, though, the group form inherits a **unanimity liveness cost**: one member
  withholds for free and unattributably (the Model C cheap-doubt parallel — though failing closed, see question 2).
- Like Model C, A10's one-line licence is **two-sided** in the model: the signer side (`expects: stuck past my
  limit` → deadline passed, own view pending) and a validator side A10 leaves implicit (a supersession is honoured
  only against the full secede set). The backlog's "each internal edge's two partners co-sign the supersession" is
  rendered as either-partner-writes-under-the-full-set (which carries both partners' signatures) — a modelling
  reduction; the schema work should still require both partners' signatures on the supersession record itself, as
  the backlog says.
- One behaviour A10 does not name: the secede licence's pending-view guard means a commit proof arriving mid-round
  **strands** the secession (a member that has seen the proof can never sign) — the safe outcome (the lift settles
  normally), but it makes secession a race against a deadbeat who is merely slow rather than dead.

**Caveats — read before citing a green.**
- **No complete search anywhere in Model D.** Both main configs are 9-minute checkpointed BFS time-cuts (counts
  are snapshots per the bounded-counts rule, clean through depth ~13) plus depth-60 simulation legs. Checkpoints
  were kept for out-of-band exhaustive resumes: `-recover /var/tmp/tlc/secv-main/26-12-10-14-07-52.144` and
  `-recover /var/tmp/tlc/secc-main/26-12-10-14-23-01.659`.
- The commit-race strand probe (`scratch-SecessionVoidCommitStrand`) is **open**: not witnessed in ~660 k traces;
  both components witnessed separately; the mechanism is structural (read off the `SignSecede` guard). A longer
  seed sweep or a constraint-guided witness hunt would close it.
- The sole-voter deadbeat is a **stand-in** for "a majority of voters never votes" (the pivotal silent voter);
  `Atomicity` greens on these carriers are near-trivial (one vote face ever) and are not cited as findings.
- Cycle routes only (`ASSUME IsCycle`); the linear-route variant is unmodelled. Multiple scattered deadbeat arcs
  are argued only: each arc's machinery touches only its own internal edges and its own unanimity, so arcs are
  independent; not run (the module carries one `Arc` constant).
- The byzantine/recovery interplay (equivocating deadbeat with the recovery wave armed over seceded edges) is
  unmodelled; read-none-once is by construction of the single value formula, argued.
- `CompleteHeal` is atomic: everything about the healing lift's own execution is out of scope (the cross-lift gap).

<!-- CROSS-DESIGN COMPARISON (tallynet-formal-untested-compare) appends at the end. -->

# Compare: the three ideas beside the leading candidate

This is **synthesis, not new modelling**: it places the three A10 ideas — **Model B** (sequential signing),
**Model C** (the optional "closed" step) and **secession** — beside the **leading candidate** (payee decides +
the release as written + recovery, under the final ranking) on the five questions the parent study asks. The
leading-candidate column is a **restatement** of [`leading-mix.md`](leading-mix.md)'s R-final results (cited, not
re-run); the three idea columns consume each section's own "five comparison questions" block above. Ground rule
as throughout: **report, do not decide.** Every cell carries its **search strength** — *complete* / *bounded* /
*simulation* / *argued*; bounded and simulation mean nothing was found within the search's limits, **not** a
proof (as [`summary.md`](summary.md) § The candidate designs side by side states), and a sibling's "bounded" is
never read as a clean green. The table is one row per design and one column per question, the same shape as
`summary.md`'s "candidate designs side by side" table, so the two read together.

Two scope facts shape the cells and must be read with them:
- **Model A** of the developer's original list (referees keep time, do not vote) is **not** a separate row — it
  is the payee + timekeeper design already studied in [`payee-decides.md`](payee-decides.md) (A5) and the
  local-lift studies; it appears below only as the **A2/A5 reference** Model B's "B plus A2" variant leans on.
- **Model B and Model C carry no value/chit layer** (they are signature/chain safety studies), so their
  "who bears the loss" answers are about the chain split, the stall and the withhold — **not** `BalA` units.
  The leading candidate and secession do model balances (`BalA` / the `Bal` arithmetic), so only their value
  claims are measured rather than argued.

| Design | Can honest parties split, and permanently? | What can get stuck, and who can cause it? | Which outcome can reverse, can a cheat time it, when is a value final? | Who must be online / trusted for what? | When a party cheats or disappears, who bears the loss — and is there signed proof? |
|---|---|---|---|---|---|
| **Leading candidate** (payee decides + release as written + recovery, R-final; `leading-mix.md`) | No **decision** split — the payee is the sole voter, nothing to split. But a **late message alone permanently shorts an honest relay** one unit under the final ranking (release outranks the late commit): the headline, witnessed (`scratch-LocalMix3HonestFbContain`, BFS; re-confirmed 13.6335 via the *deadline* arm with both design pieces armed, 13-state trace). A **cheat's** harm is repairable by the recovery wave; the **schedule's** harm is not. *(honest 3-party **complete**; byzantine carriers **bounded+sim**; headline a BFS witness)* | A **silent payee** stalls everyone (`LivePayeeSilent`, **complete** lasso — no clock can void, by the sole-voter design); a **dark relay** strands parties toward the payer beyond it (`LocalDirectOff`, **complete**). The stuck residue is locked credit, not a wrong lock. | A released `none` is **final immediately** under R-final; a ratified commit is final at ratification (`FinalValueStableL`, complete honest). That immediate finality is exactly **why the late short is permanent** — finality and repairability trade off (the A21 conflict). The release is **one-signed** by `receiver(e)`. The R-repair twin makes the release provisional and repairs the loss at the price of a one-unit overlift — the open final-vs-repair choice (`leading-mix.md` § 13.606; `lift-rules.md` § Open). | The **payee** must be online (sole decider). The safe regime needs timely duties + a known delivery bound (`LocalMixTimely`, bounded+sim). Recovery trusts that **every chit carries its proof** and **any** double vote counts (audit `nocarry4`/`pivotal4` **fail** without — complete at 4–5). | A cheat gains at most walk-away, taken from its **direct partner** (C3/C4; `UnitRangeA`/`CoalitionWalkAwayMixL`, bounded+sim). Releases are **receiver-signed and attributable**; a withholder leaves **nothing** (C9); the payee's double vote is attributable proof assembled in honest hands by gossip (`scratch-LocalMix3BothFaces`). Value layer modelled. |
| **Model B** (sequential signing; `SeqSign.tla`, no value layer) | Pure B: commit-vs-void split is **impossible by construction** (no void decider). Two conflicting complete chains: **never** with zero equivocators (`SeqSign3`, **complete** at 3) or a **non-last** equivocator (the honest successor is the firewall, `SeqSign4MidEquiv`, bounded+sim); **always** available to a **last-slot** equivocator (`scratch-SeqSign4Split`, witness). B+A2 **first-wins**: a **permanent** split (`SeqSignTKFirstWins`, witness, Atomicity); B+A2 **ChainWins**: a split heals wherever the chain travels (`SeqSignTimekeeper`, bounded+sim; convergence **argued**). | Any **unsigned slot** stalls the lift forever (pure B) and exactly the slot's **own member** can cause each stall (`scratch-SeqSign4Stall`, witness). The **last** slot's member holds completion-and-withhold power over the whole commit — and is the only split-capable seat. The originator's choice of the base slot fixes who goes last. | A complete chain is a self-proving, monotone commit proof (`ChainCommitSafety`/`CommitStable`): **commit final** in every variant. "No commit" is **never** final in pure B — only an agreed timeout makes a stall final, and B+A2's deadline void **is** that timeout: first-wins void is final but splits a withheld chain; ChainWins void is provisional and the withholder **times the flip** (`scratch-SeqSignTKFlip`). | **Referee-free normal case works** — the chain alone commits, no voter (`SeqSign3`, complete) — **iff parties accept waiting indefinitely** on any silent slot. B+A2 (the payee+timekeeper of A5/`payee-decides.md`) restores a **bounded** wait at the cost of trusting the timekeeper's deadline NC and choosing a reconciliation hazard (split or flip). | A stall **moves no value** — every tally stays pending, nobody short; the loss is time and locked liquidity, borne by the whole route, and there is **no signed proof** of a withhold (C9; `scratch-SeqSignCrashStall` — crash ≡ withhold). A **double** is signed, attributable proof, assembled in honest hands by gossip (`scratch-SeqSign4DoubleHonest`). No `BalA` layer: "short by how much" is not measured. |
| **Model C** (optional "closed" step; `ClosedStep.tla`, commit-wins base, no value layer) | Plain commit-wins: **no** permanent split among parties the proof reaches (`ConvergesCommit`). Model C **adds** one: under **closure-wins** a party whose view reached `VoidFinal` holds its void while a party flipped in its **doubt window** holds commit — a **permanent honest split** (`scratch-ClosedFinalSplit`, witness + argued). Under **proof-wins** no such split, but then closure buys nothing against a double-signer. | The closed step is **optional**, so a **single** withheld `closed` (refusenik / silent / crashed) keeps the void **provisional forever** (`ClosedCheapDoubt`, witness + **complete** safety set): doubt is **maximally cheap** — one signature, by any one participant, for free. Commit-wins has no analogue (no closing step to withhold). | Commit is **final** everywhere (`CommitStable`). The **void's** finality is the whole subject: before `AllClosed` a signed-closed party is still flippable — the **unbounded doubt window** (`scratch-ClosedProofFlip`); after `AllClosed` the void is final vs an **ordinary** proof under **both** rankings, and vs a **double-signature** proof final under closure-wins (`ClosedFinal`, bounded+sim) but **not** under proof-wins (`ClosedFinalProofWins`, `ClosedStable` violated). **A10's open question, reported both ways.** | Closure needs **every** participant online to sign — a strictly stronger liveness demand than commit-wins, which finalises on the proof alone. No referee for closure itself, but the void basis still needs whatever voter set produced the deciding `NC`. Trust added: that others' closures are **grounded** — guaranteed for honest signers only (`HonestClosedGrounded`) and enforced by the validator requiring the `NC` basis (`NoUngroundedFinality`, **complete** on `ClosedByzClosed`). | A withholder of `closed` leaves **no attributable trace** — silence, refusal and crash are identical (C9). A signed `closed` **is** attributable; an honest one carries a void basis, a byzantine ungrounded one is detectable but **inert**. The double-signature proof is the attributable fraud face; the ranking decides whether it can still undo a closure. No `BalA` layer: the doubt-window split's monetary effect not measured. |
| **Secession** (`Secession.tla`, EXTENDS Recovery — value layer; N=5) | **No decision-layer split** (the sup/heal layer never writes `decision`/`edge`; each seceded internal edge's two partners signed the same agreement). On the **boundary**, a late commit settles both boundary edges with the old lift's one outcome (`EdgeAtomicity` green) — no split, but the arc's **two end nodes** are left holding the **equal-and-opposite one-unit imbalance owed between them** (`BalancePinN5`, checked both branches). Caveat: the sole voter signs one vote face, so `Atomicity` is near-trivial here — the no-split claim rests on the structural argument + `EdgeAtomicity`. | The **deadbeat** causes the original stall (silence ≡ crash ≡ withhold, C9). After secession the residue is the **two boundary edges** + the deadbeat's own, borne by the **two end nodes only** (`SupOnlyInternal`; `scratch-SecessionVoidLateSettle`). Secession itself is stalled by **any one** arc member (unanimity) — Model C's cheap-doubt shape, **but** a failed secession leaves the arc **no worse than before** (still stuck, nothing moved). | The mutual supersession is **final** — monotone, **two-signed**, with **no reassert licence at all** (`SupStable`); contrast the leading mix's **one-signed** receiver release, which a commit proof can re-assert under R-repair/L2a. The deadbeat **can** time its commit (flips which end is imbalanced), bounded at one unit each, equal-and-opposite. **Finality-vs-proof is shared with Model C and not decided:** these carriers have no equivocator, so supersession-vs-double-signature was not exercised. | The **whole arc including both end nodes** must be online and willing — stronger than any per-pair remedy; the end nodes absorb the boundary risk, so their signatures are load-bearing. No referee / voter for the secession. **Not carried:** the backlog's evidence-backed "deadbeat" requirement — "stuck past my limit" is each signer's **own** clock + pending view, so nothing bars a whim-secession of a merely-slow lift; the only guard is arc-unanimity + both-partners-signed. | **Containment confirmed on a non-vacuous carrier**: only the deadbeat's **two direct partners** carry the one-sided boundary movement (`RemoteSquare`/`InteriorSquare`/`BalancePin` at N=5, `RemoteParties={A,B}`). Mid-secession a party can be one unit short at its **own** edge, self-curable (`ShortSitsAtOwnEdge`). The secede set + supersessions are signed and attributable; the **stall leaves no signed proof** (C9); a late commit is self-proving. *(**no complete search anywhere** — both mains bounded+sim; witnesses mostly simulation; the commit-race strand probe open.)* |

**Reading across the rows.**

- **The finality-by-agreement thread (Model C and secession), and the one decision they share.** Model C's full
  closed set and secession's mutual supersession are the **same move**: *finality by agreement* — the multi-party
  generalisation of the two-partner timeout (and of the deadline void that B+A2 makes explicit). Both raise one
  open design question, and it is the same question [`lift-rules.md`](../../docs/lift-rules.md) § Open and
  [`summary.md`](summary.md) § Where we stand § Open already record: **does an agreed finality — an all-closed void, or an
  agreed secession — outrank a later double-signature (fraud) proof, or stay below it?** `lift-rules.md` § Facts
  states the general principle both rankings turn on: *"anything ranked below a double-signature proof is never
  strictly final, because a double signature can always still appear."* So the two answers are, **both reported,
  neither picked**:
  - **Proof-wins** keeps that principle — a fraud proof always re-opens the agreement (Model C's
    `ClosedFinalProofWins`, where the double-signature flips a closed void; and by consistency a fraud proof would
    re-open a seceded edge too). Price: the agreement never finalises anything a cheater cares about, so closure
    "buys nothing" against a double-signer.
  - **Closure-wins** overrides it — the agreed void is absolutely final (Model C's `ClosedFinal`, bounded+sim).
    Price: a provable double-signer escapes recovery, and — Model C only — the doubt-window split can be
    **permanent**.

  Secession's carriers carry **no equivocator**, so this was exercised only in Model C; the secession section
  reports the question as inherited, not run. Because closure and supersession are the same kind of agreed fact,
  **one answer should cover both** — the same open decision, not two.

- **Where each idea's written A10 form and its model diverged.** Each one-line A10 sketch needed a qualifier the
  model surfaced:
  - **Model B** — A10's protection claim ("one honest signer who extends only one chain blocks two complete
    chains") is **true of every slot with an honest successor and false of the last slot**, which can mint two
    conflicting commits by itself. A10 named the last signer's *withhold* weakness but not its *double-commit*
    power — they sit in the same seat. A10's "two links at one slot that do not fork (harmless re-sign)" case
    does **not** exist with content-addressed facts (any two content-distinct links at one slot fork). And B+A2
    needs a rank decision A10 leaves open (a deadline void vs a later complete chain: split or timed flip).
  - **Model C** — A10's licence `requires: lift outcome = void` is **two-sided** in the model: the signer must
    classify void *and* the validator must see the void basis, or a byzantine ungrounded `closed` could
    manufacture finality. A10's "outranks a later commit proof" holds for an *ordinary* proof under both
    rankings; the **double-signature** case is exactly the open question. Closure adds a **doubt window** (and,
    under closure-wins, a permanent split) that the single-act two-partner timeout does not have.
  - **Secession** — the `all(secede(arc)) ∧ internal(e) → none` rank and its equal-and-opposite consequence are
    rendered faithfully and **confirmed** (checked at N=5, both branches). Its licence is likewise two-sided; the
    **pending-view guard** means a commit proof arriving mid-round **strands** the secession (safe — the lift
    just settles normally), making secession a race against a merely-slow deadbeat. The model does **not** carry
    the backlog's evidence-backed "deadbeat" requirement.

- **The vocabulary gaps the three models confirmed** (feeding `lift-rules.md` § Gaps found by the appendix /
  "what the vocabulary lacks" — reported here, not edited into the developer-owned doc):
  - **Model B** confirms **chained facts** (`link` naming its predecessor by hash, `chain(link) complete`) are
    genuinely **new** vocabulary and **sufficient** for the decider; and that a linear (payment) lift's loop
    closure is **delivery** — the payee→payer closing-message path carrying the complete chain back — i.e.
    behaviour **outside** the rule-set language (gap 4: "delivery is behaviour"), which the vocabulary cannot and
    need not express.
  - **Model C** confirms the opposite for `closed`: it needs **no new vocabulary** — a signed face in the held
    set, expressible with existing terms (unlike B's `link`).
  - **Secession** confirms the two new terms **`arc(a, b)`** and **`internal(e, arc)`** are needed and
    sufficient (contiguity, properness and route order are the load-bearing well-formedness conditions a
    validator must pin; `internal` is plain both-endpoints membership). Its **cross-lift reference** gap is
    **confirmed and not modelled**: the complete/healing branch could only be an atomic abstraction
    (`CompleteHeal`), so the healing lift's own failure modes (stalling, splitting, finding no route) stay
    unexamined.

<!-- gap 1 (tallynet-formal-secession-double) below; gaps 2/3 append after. -->

# Model D, the gaps 13.633 left (13.66)

**Gap 1: the stuck party double-signs.** 13.633's carriers had no equivocator, so secession's
finality-vs-fraud-proof question was inherited from Model C, never run. This gap runs it: the same N=5 ring
and arc as `SecessionVoid` (ring A-B-C-D-E, flow A → B → C → D → E → A, innocent arc `<<E, A, B, C>>`, void
branch), but the stuck party **D is now byzantine** — its only vote action is the double vote (both commit
and no-commit faces at once), so D can look stuck past the deadline, let the arc secede, and then surface
its two conflicting votes. D is the sole voter, so **every commit proof on this carrier is a fraud proof**
(all-commit implies D equivocated — argued from the action set, the way Model C argued its `ClosedFinal`
carrier from `FlipAllowed`; an ordinary-proof commit leg does not exist here). The model: `SecessionDouble.tla`
over an additive `Secession.tla` switch, **`SupOutranksDouble`** — TRUE means an agreed supersession stays
value-none even against the fraud proof ("sup-wins", the default, byte-identical semantics on every old
config); FALSE means the proof re-opens every seceded edge's value ("proof-wins"). Crossed with the 13.488
recovery wave on/off: four main configs. With D the positioned equivocator the wave reaches `{A,B}`, `{B,C}`
and the boundary edge `{C,D}`; `{D,E}` and the wrap `{E,A}` stay beyond it.

**The balance matrix, in plain words.** Start from the landed secession (all three internal edges
superseded) with D's double vote surfaced and every chit standing (all five edges commit — reachable, and on
this carrier automatically fraud-proven):

- **Sup-wins, no wave:** 13.633's verdicts verbatim — the supersessions hold their edges at value-none, the
  two boundary edges settle, and the arc's two end nodes hold the equal-and-opposite one-unit residue
  (C = −1, E = +1, owed between them; `BalancePinSDNoRec` is 13.633's `BalancePinN5` unchanged,
  `EndsEqualOpposite` included). The fraud proof changes **no balance**.
- **Sup-wins, wave armed:** the proof arms recovery instead of re-opening values. While the wave has not
  reached the boundary, the 13.633 residue stands; once `recov` attaches to `{C,D}` the boundary loss
  **moves to the cheat**: A = B = C = 0, **D = −1**, E = +1 (`BalancePinSD`, the exact pin, held). At wave
  done nobody honest is short and D bears the amount (`SettledNoHonestShortSD`, `XBearsAmountSD`).
- **Proof-wins, wave armed:** the re-opened values and the wave compose. The checked facts: at wave done no
  honest party is short and **D still bears the −1** (`SettledNoHonestShortSD` + `XBearsAmountSD`, held on
  the full search). With every balance unit-bounded that forces exactly one honest node to end +1 ahead;
  **which one differs from sup-wins** — the derived identification (from the wrap `{E,A}` sitting beyond the
  wave, so its re-opened value stands) is the **originator A**, not E. The invariants pin "one honest +1,
  D −1"; the A-vs-E split is derived geometry, not a separate checked pin.
- **Proof-wins, no wave — the rawest case:** the fraud proof re-opens seceded values and nothing cleans up.
  The 13.633 holding set breaks, concretely (witness traces, balances read from the final states):
  - `SecessionValueStable` (action property): a superseded, voided edge `{B,C}` **re-finalizes to commit**
    once its holder carries D's two faces — a value-none seceded edge reads value again in one step
    (the direct analogue of Model C's `ClosedStable` falling under proof-wins).
  - `InteriorSquare` = `RemoteSquare` (on this carrier `ArcInterior = RemoteParties = {A, B}`, so they fail
    in the same states; one witness covers both): secession landed, then the re-asserted commits on `{A,B}`
    and the wrap `{E,A}` leave **B = +1 and E = −1** with A square — an interior = remote member off square.
  - `ShortSitsAtOwnEdge`: **B sits short (−1, with D = +1)** while **both** of B's edges already carry
    supersessions — nothing left for B to attach; the 13.633 "self-curable" claim does not survive
    proof-wins.
  - `EndsEqualOpposite`: with the full ring re-opened and committed, **every balance is 0** — the pinned
    end-node residue (C = −1, E = +1) vanishes because the voided lift has, in effect, fully settled over
    the arc's objection. No one is short in *this* state; what breaks is the secession's **meaning** — the
    landed secession moved nothing off the lift's original outcome.

  The quantified trade, side by side: **sup-wins** keeps every 13.633 verdict and (with the wave) hands the
  boundary loss to the cheat, at the price of letting a provable double-signer's agreed-upon void stand
  (the proof never re-opens the seceded edges; recovery, where armed, is the only teeth). **Proof-wins**
  keeps the fraud proof supreme, at the price of un-finalising the agreement: transient honest shorts with
  no attachable edge (B above), the end-node residue un-pinned, and — without the wave — a seceded arc
  whose secession changed nothing. Both rankings keep the unit bound and, with the wave armed, both end at
  "nobody honest short, D bears the amount".

**Search strength, per config** (all bounded or simulation — **no complete search anywhere on this
carrier**; checkpoints kept for a deferred exhaustive finish, 13.633-style):

- Byte-identity gate first: the `Secession.tla` edit adds the switch with a TRUE default that
  short-circuits (`SupActive(e) = sup[e]` verbatim) and touches no action, variable or `Init`/`Next`, so the
  state graph of every existing config is **identical by construction**; the gate re-ran the unchanged
  `SecessionVoid` and `SecessionComplete` configs and confirmed at verdict level (clean 8-min checkpointed
  BFS legs, both through depth 14 — 72.3 M / 17.9 M distinct and 73.4 M / 18.2 M distinct — plus clean
  depth-60 simulation legs, 133.9 k and 117.3 k traces). Verdict-level, not a state-count comparison: the
  13.633 runs cut at different depths, so counts are not comparable across cuts.
- The four mains, each an ~8.5-min checkpointed BFS (clean through depth 12: sup-wins 32.0 M / 8.2 M
  distinct; proof-wins 33.2 M / 8.5 M; sup-wins-no-wave 34.2 M / 8.7 M; proof-wins-no-wave 36.6 M / 9.3 M)
  plus a depth-60 simulation leg each (10.4 k / 10.8 k / 13.7 k / 14.4 k traces): **no violation in any
  main**. The expected proof-wins failures are quarantined in their own witness configs so the mains'
  holding sets get the full search.
- Seven witnesses, all found by simulation in ≤ 1 s (every expected failure fell): the double vote
  surfacing while the arc is seceded; a proof-wins superseded edge reading value again (state probe) and
  re-finalizing (action step); the wave attaching to a superseded internal edge (harmless under sup-wins —
  value-none both ways, the overlap pinned as tested); and the three proof-wins balance breaks above.

**Checked structurally or argued, not searched:**

- `UnitRangeS` holds on this ring in the void branch **structurally** (each node has one give edge and one
  receive edge and `heal` stays FALSE, so every balance is a sum of at most one +1 and one −1) — reported
  green at that strength, not as a search result.
- On the no-wave configs `WaveDone` is unreachable once a double exists (three reversible edges, none ever
  reversed), so the wave-done pair (`SettledNoHonestShortSD`, `XBearsAmountSD`) would be vacuous there and
  is not checked there.
- **The payee-equivocates variant** (the double-signer at the originator boundary rather than mid-arc) is
  **argued, not run**: the geometry is `Recovery.BoundaryPos`'s originator-boundary case, and D's position
  enters this model only through the wave's reach — a different equivocator position moves which edges are
  reversible, not whether the ranking question arises.
- **The complete branch** is argued, not run: the ranking bites on `sup`, which both branches set
  identically; the healing lift adds value on top but does not change what the fraud proof re-opens.
- **The per-node-view variant** is an explicit tripwire, not run: `SupActive` reads the proof from global
  existence (`AllHeld`, a god's-eye computation like the value layer itself); a per-holder re-read is noted
  at the definition site in `Secession.tla`.
- `Atomicity`/`EdgeAtomicity` are **deliberately not checked** on this carrier: commit-wins plus an
  equivocating voter admits the transient commit/void split (the `CommitWinsVoteEquiv` convention,
  refusal-rule study) — known behaviour, not this gap's subject.

**Reported, not decided.** This is the same open ranking Model C surfaced (`ClosedFinal` vs
`ClosedFinalProofWins`), now quantified on secession's own carrier: sup-wins = closure-wins, proof-wins =
proof-wins, same shape, same trade. Because an all-closed void and an agreed secession are the same kind of
agreed fact, **one ranking answer should cover both Model C and secession** — one decision, not two; this
study adds the secession-side numbers and picks nothing.

<!-- gap 2 (tallynet-formal-secession-guard) below; gap 3 appends after. -->

**Gap 2: seceding from a merely-slow lift, and whether a validator-checkable guard exists.** 13.633's
`SignSecede` licenses a secede signature on `now >= Expire /\ Classify(held[m]) = "pending"` — each signer's
OWN clock and OWN view. Silence is indistinguishable from a crash from a slow-but-honest voter (the C9
withhold/outage identity), so nothing bars a WHIM SECESSION: the arc walks away from a lift that was merely
slow and would have committed. This gap (a) prices that premature secession and (b) asks whether any
validator-checkable guard can tell a genuinely-stuck lift from a slow one before licensing the walk. The
model: `SecessionGuard.tla` over `SecessionVoid`'s exact N=5 carrier (ring A-B-C-D-E, deadbeat D the honest
sole voter, innocent arc `<<E, A, B, C>>`, void branch, `Byzantine = {}`, recovery OFF — the guard question
is about the LICENCE, not fraud or the wave, so gap 1's `SupOutranksDouble` stays at its default). It adds a
**boundary-timeout attestation** `BT`: an end node (C = WinnerEnd, E = LoserEnd) signs `BT` when its own view
of its boundary tally with D is pending past the deadline — the strongest thing an end node can honestly
attest ON ITS OWN. A two-value switch `StuckGuard` (default FALSE): FALSE reduces `SignSecedeG` to 13.633's
`SignSecede` and disables `SignBT` (byte-identical to `SecessionVoid`); TRUE additionally requires, in the
signer's own view, that BOTH end nodes have signed `BT` (the evidence the secession carries).

**The premature cost is the same whether the lift was dead or merely slow.** Run to the quiescent
`SecessionDone /\ BoundaryCommitted` state (secession landed, deadbeat commits late, both boundaries settle)
and the end-node residue is exactly **C = −1, E = +1** — a one-unit-each boundary imbalance, borne only by
the two ends (the deadbeat's direct partners), owed between them (`BalancePinN5` / `EndsEqualOpposite`, held
through the main search under BOTH switch values). This is the price the arc pays for walking early, and it
is the SAME number whether the lift was genuinely dead or merely slow — because the model (like the protocol)
cannot tell the two apart at secession time. Unit-bounded and contained: no remote party ever moves off
square (`RemoteSquare`, `UnitRangeS`).

**The weak guard is expressible but POWER-EQUIVALENT to the bare licence.** With `StuckGuard = TRUE`:

- Secession is STILL reachable when D is stuck — the end nodes sign `BT` on their own clock, every arc member
  then signs the guarded secede, all three internal edges supersede (`SecessionDone` reached;
  `scratch-SecessionGuardStillSecedes`, `ProbeNoSecessionDone` violated, 32 traces, < 1 s — D signs nothing
  the whole time; the final state carries both `BTSig(C)` and `BTSig(E)`).
- The premature / late-commit leg STILL reaches with the guard on, and the ends still hold ±1
  (`scratch-SecessionGuardWhimCost` — see Search strength: reachable, but too deep/narrow for random
  simulation to catch in a practical trace budget; its reachability is established compositionally).

Because `BT` uses the SAME own-clock-plus-pending condition as `SignSecede`, it certifies nothing
`SignSecede` did not already — the guard blocks no whim (a whim is, by construction, a secession of a lift
whose end nodes' own views still read pending, which is exactly when `BT` is signable). Its ONE real effect:
it adds the two ends' `BT` to the unanimity set, so a partial `BT` (one end only) blocks secession
(`GuardNeedsBothBT`, held under the guard — the cheap-doubt shape, one missing signer stalls it). The guard
costs two extra signed facts and narrows nothing.

**The strong guard the backlog literally proposes is NOT expressible — the headline.** Remedy 2 asks for a
"two-partner agreed timeout at each boundary tally": BOTH partners of each boundary tally co-sign the
timeout. But one partner of every boundary edge is the stuck party D, and D by definition does not sign.
`ProbeNoTwoPartnerBoundaryTimeout` (some boundary edge carrying a `BT` from BOTH its partners) is checked as
a HOLDS invariant and holds on the full search: no boundary edge ever carries both partners' attestation. The
arc's own side of each boundary (C, E) DOES sign `BT` (witnessed above) — only the deadbeat side never does.
**A validator check that needs the stuck party's cooperation can never fire against the stuck party.** Any
guard reduces to "the arc's own members agree it's stuck", which is exactly what unanimity already is.

**Naming the stuck party is cheap and worth having, but it is not an evidence check.** Naming D on the secede
fact is free and attributable (per principle 5), but proves nothing about whether D is dead or slow; keep the
two separate. The vocabulary a real guard would need, reported here (NOT added to `docs/lift-rules.md`):

- a **`names-stuck-party`** reference carried on the secede fact — attributability, cheap, worth having;
- a **boundary-timeout attestation** fact (the `BT` face modelled here) — expressible, but power-equivalent
  to the bare licence, since only the arc's own side can sign it.

**Search strength, per config** (bounded BFS + simulation — no complete search on this carrier):

- Byte-identity gate: `SecessionGuardBaseline` (`StuckGuard = FALSE`) reproduces `SecessionVoid`'s verdicts —
  `SignSecedeG` collapses to `SignSecede`, `SignBT` is disabled, no `BT` fact is ever created, so the
  reachable graph is identical by construction. Clean checkpointed BFS through depth 14 (37.3 M gen / 9.4 M
  distinct) + clean simulation (depth 60, 33.1 k traces / 3.3 M states).
- The main `SecessionGuard` cfg (`StuckGuard = TRUE`): the full 13.633 holding set + `GuardNeedsBothBT` + the
  headline `ProbeNoTwoPartnerBoundaryTimeout` (HOLDS) — clean checkpointed BFS through depth 14 (29.1 M gen /
  7.4 M distinct, exhaustive deferred, checkpoint kept) + clean simulation (depth 60, 24.7 k traces / 2.6 M
  states). `Atomicity`/`EdgeAtomicity` near-trivial here (sole voter, one vote face) — green at that strength.
- `UnitRangeS` holds structurally on this ring (each node one give + one receive edge, `heal` FALSE).
- Witness `StillSecedes` found by simulation in 32 traces (< 1 s). Witness `WhimCost` (the full
  double-boundary late-settle) is **open — not witnessed directly** (0 in ~2.4 M simulation traces across
  depth-60 and depth-70 legs): under the guard, BOTH end-node `BT` facts must propagate the full length of the
  arc (3 hops each) AND the secede set must then propagate, ALL before D's late commit flips any arc member's
  view — the critical path roughly doubles over `SecessionVoid`'s (whose own late-settle took 209 k traces),
  putting the state beyond random-simulation reach at this budget. Its **reachability is established
  compositionally**: (1) `StillSecedes` witnesses a reachable guard-state with `SecessionDone` and D silent;
  (2) from any seceded state the boundary-commit tail (D votes C late → proof delivers to C and E → both
  finalize) uses ONLY guard-independent actions — `SignBT`/`SignSecedeG` are the only actions the guard
  touches, and the tail uses neither — so it is exactly `SecessionVoid`'s **witnessed** `LateSettle`. The
  quiescent balances (C = −1, E = +1) are the `BalancePinN5` pin, held non-vacuously only once that state is
  reached; whether the depth-14 BFS actually reaches that state (and so checks the pin non-vacuously within the
  search) is undetermined, so this pin's guard-on non-vacuity rests on the composition, not on a single trace.
  A longer simulation or a guided search is a cheap follow-up if a direct trace is wanted.

**The guard's verdict does not depend on topology.** The expressibility result is structural: the stuck party
is unreachable on any route, so on a linear route or with several arcs the two-partner boundary timeout is
equally unreachable. Argued, not re-built (as 13.633 argued the linear/multi-arc cases).

**Reported, not decided.** The weak guard is expressible-but-power-equivalent; the strong guard is not
expressible. Either way the premature-secession cost is the same bounded ±1 at the two ends, because nothing
the arc can check distinguishes slow from dead.

<!-- gap 3 (tallynet-formal-secession-heal) below — final gap of the 13.66 set. -->

**Gap 3: the healing lift as a lift of its own — stall, no-route, and the race with the original.** 13.633's
complete branch modelled the whole repair lift as one atomic, always-successful step (`CompleteHeal`), so the
repair lift's own failure modes — it stalls, it finds no route, it finishes out of step with the original —
stayed unexamined. This gap gives the heal a result of its own and races it against the original lift's
boundary outcome. The model: `SecessionHeal.tla` over `SecessionVoid`'s exact N=5 carrier (ring A-B-C-D-E,
deadbeat D the honest sole voter, innocent arc `<<E, A, B, C>>`, void branch, recovery off, gap 1's ranking
switch at its default), with the heal layered ON the seceded arc — secede first, then run the separate repair
lift, the backlog's reading.

**The abstraction, stated (the plan ticket's "two-lift abstraction", not a full second lift).** The heal is a
lift with a **payee-decides** result (the sole-voter design of [payee-decides](payee-decides.md)): its payee
is its only decider, so the heal can **commit** or **not commit** — a sole decider cannot leave two honest arc
members disagreeing about the heal's outcome, so **"the heal splits" has no reachable state** (structurally
excluded by the abstraction, not disproved; a heal run under a *voting* rule set could split — the backlog does
not pin the heal's rule set, out of scope). The outcome is one god's-eye tristate `healState`
(pending/committed/stuck): `HealCommit` = the committed-heal value of 13.633 (every internal edge superseded
**in the same step** — the "superseded by lift X" co-signature is part of the repair lift's content — plus the
new-lift unit on each internal edge and one unit WinnerEnd→LoserEnd on the abstract repair leg); `HealStuck` =
the payee never decides / no route is found, **collapsed** (under payee-decides they are the same: the repair
leg never commits), moving **no value** and touching nothing but `healState`; "stuck" is absorbing (a heal
whose payee would decide later is the run that stays pending longer — the C9 not-yet/never identity, applied
to the heal). The commit is **atomic, not per-edge**: a per-edge wave (a `HealReached` gate mirroring
`Recovery.WaveReached`) would let the heal stall partway; that partial state is **argued** from the
recovery-wave transient instead of searched — mid-wave an arc member holds the new-lift unit on one incident
internal edge and not the other, a ±1 transient with the same one-unit floor as the recovery wave's
(`UnitRangeS`'s −1) and the same self-curable shape (the unpaid leg is the member's own edge).

**The race matrix** — (heal outcome) × (original lift's boundary outcome), balances per cell, checked by
`HealMatrixPin` + `UnitRangeH` + `RemoteSquareH` over the whole search:

| | original voids clean / never commits outside | original commits late (both boundary edges) | original partial boundary |
|---|---|---|---|
| **heal committed** | **everyone square** — the repair circuit closes on itself; no phantom imbalance (the no-double-spend probe, witnessed reachable) | **C = −1, E = +1**, all else 0 — identical to `SecessionComplete`'s `BalancePinN5C`: the residue is driven by the *original*, not the heal (the heal's leg cancels against the internal edges' new-lift value); witnessed reachable | ±1 between the deadbeat and the single settled end; unit-bounded and contained (`UnitRangeH`, `RemoteSquareH`); not cell-pinned |
| **heal stuck** | **everyone square** (nothing moved anywhere; stuck∧landed witnessed reachable) | **the same C = −1, E = +1, unrepaired** — the gap-3 headline, see below | same bound |
| **heal pending** (transient) | everyone square | C = −1, E = +1 — the void-branch residue, where a real system spends time while the repair lift is in flight | same bound |

**The headline: a failed heal is no worse than the void branch — literally, by construction.** `HealStuck`
changes only `healState`, and the heal-aware balance `BalH` is *definitionally identical* to the void-branch
balance `BalS` in every non-committed heal state (the heal arm and the repair leg both read
`healState = "committed"`). So the stuck and pending rows of the matrix ARE the 13.633 void-branch results —
the ends keep the contained, equal-and-opposite one-unit boundary residue they already owed each other (the
backlog's "responsible to each other"), nobody exceeds ±1, and no remote party moves off square. The old
(void-layer) invariant set was checked alongside the new one on the full search and held.

**The stacking hazard is structurally closed, and verified.** The real danger was the committed heal and a
late original commit both moving value on one edge (an end at ±2), or a committed heal over a clean original
minting a phantom ±1. Neither is reachable: `HealCommit` supersedes every internal edge in its own step
(`HealCommitSupersedes`, held), so no edge ever carries the old chit's unit and the new lift's unit at once —
and `UnitRangeH` (every balance in −1..1, every reachable state) plus `SecededArcSquareH` held over the full
search. The no-double-spend probe (`scratch-SecessionHealCleanOverpay`) reaches committed-over-clean with
`UnitRangeH` and `SecededArcSquareH` checked alongside: the probe trips, the squareness invariants do not.

**The cross-lift reference vocabulary is confirmed needed** (reported here, NOT edited into
`docs/lift-rules.md`): the heal lift must name the original lift and its winner/loser to target the residue —
in the model that reference is implicit in the `Arc`/`WinnerEnd`/`LoserEnd` constants the two layers share,
which is exactly the vocabulary the rule-set language lacks (A10's NEW mark, now exercised rather than only
flagged). Whether a repair **route can usually be found** is the simulator's question, not TLC's: here "no
route" *is* `HealStuck`, and its likelihood is explicitly out of scope (it lives in `tallysim`).

**Search strength, per config** (bounded BFS + simulation — no complete search on this carrier; no
byte-identity gate needed: `SecessionHeal.tla` is a new companion module and `Secession.tla`/
`SecessionVoid`/`SecessionComplete` are untouched):

- The main `SecessionHeal` cfg (full holding set: the heal-aware balance/matrix invariants, the inherited
  void-layer set, structural + `HealNeedsUnanimity`/`HealCommitSupersedes`, and the four action properties
  including `HealOutcomeStable`): clean checkpointed BFS through depth 13 (54.7 M gen / 13.7 M distinct,
  queue 9.6 M — **exhaustive deferred**, checkpoint kept at `/var/tmp/tlc/sech/26-12-11-08-10-54.038` for
  `-recover`) + clean simulation (depth 60, 137.2 k traces / 13.8 M states). **No violation.**
- Witnesses found by simulation: stuck-after-landed (`scratch-SecessionHealStuck`, 21 traces, < 1 s,
  40-state trace — D silent throughout); committed-over-clean (`scratch-SecessionHealCleanOverpay`, 16
  traces, < 1 s, 31-state trace, squareness checked alongside); committed × late commit
  (`scratch-SecessionHealLateSettle`, 682.4 k traces, 53-state trace: `healState = "committed"`, both
  boundaries commit, all internal edges superseded).
- **Two witnesses open — not witnessed directly** (the deep-and-narrow late-settle tail, as gap 2's
  `WhimCost` precedent): stuck × late commit (`scratch-SecessionHealStuckLateCommit`, 0 in ~1.67 M traces
  over depth-60 and depth-70 legs) and pending × late commit (`scratch-SecessionHealPendingLateSettle`, 0 in
  ~0.83 M traces) — once the secede set lands, random simulation usually fires one of the two *absorbing*
  heal actions before the boundary tail completes, so the stay-pending/stuck-then-settle paths are much rarer
  here than `SecessionVoid`'s own 209 k-trace `LateSettle`. Reachability is established **compositionally**:
  every `SecessionVoid` action is a `SecessionHeal` action that leaves `healState` untouched, so
  `SecessionVoid`'s *witnessed* `LateSettle` trace is verbatim a `SecessionHeal` behavior ending in the
  pending × late cell; inserting one `HealStuck` step at the first point where an arc member holds the full
  secede set (such a point exists in that trace — its first `AttachSupersede`'s actor qualifies, and no later
  action reads `healState`) yields the stuck × late cell. The cells' balances rest on the `BalH = BalS`
  identity for non-committed states plus 13.633's non-vacuously-checked void pin, not on a single trace;
  whether the depth-13 BFS reaches them in-search is undetermined. A longer simulation or a guided search is
  a cheap follow-up if direct traces are wanted.

**Reported, not decided.** The heal's own failure adds **no new harm class**: every cell of the matrix is
unit-bounded, contained, and driven by the *original* lift's boundary outcome — the heal either squares the
arc (committed) or leaves exactly the void-branch state (stuck/pending). What a failed heal costs is the
*unrepaired* residue the ends already owed each other, i.e. the heal's value is in what it fixes, not in what
its failure risks. The open questions this leaves are the cross-lift reference (vocabulary) and route
likelihood (simulator), both named above; the heal-under-a-voting-rule-set split case is noted as out of
scope, not disproved.

<!-- synthesis (tallynet-formal-secession-profile, 13.663) — final entry of the 13.66 set. -->

**Synthesis: the secession profile delta.** The three gaps above measured exactly what 13.633 left open. This
reads 13.633's secession row in the compare table (`# Compare: the three ideas beside the leading candidate`,
above) against the three new results and reports what changed, one row per comparison question. **Split stays
as 13.633 left it** — none of the three gaps add a decision-layer split. Every cell below is bounded +
simulation (no complete search anywhere in Model D); a sibling gap's bounded green is never read as a clean
proof.

| Question | 13.633's answer | The delta after the three 13.66 gaps | Strength |
|---|---|---|---|
| Can honest parties split, and permanently? | No decision-layer split; the arc's two end nodes hold the equal-and-opposite one-unit boundary imbalance, owed between them. | **Unchanged.** Sup-wins (gap 1, `SupOutranksDouble = TRUE`) reproduces this exactly — byte-identical to 13.633 by construction. Proof-wins un-finalises the agreement rather than splitting honest parties against each other: it either erases the residue (every balance back to 0, with no recovery wave) or settles D at −1 against one honest party at +1 (wave armed) — neither is a new *split*. Gaps 2 and 3 don't touch this question. | bounded + simulation (gap 1 mains); exact-by-construction (byte-identity gate) |
| What can get stuck, and who can cause it? | The deadbeat causes the stall; after secession the two boundary edges plus the deadbeat's own edges stay stuck, borne by the two end nodes only; secession itself is stalled by any one arc member (no worse than before). | Gap 3: a **failed heal** (the repair lift meant to un-stick the arc) adds **no new stuck class** — `BalH = BalS` identically whenever `healState ≠ "committed"`, so a stuck or still-pending heal is definitionally the same residue 13.633 already measured, just left unrepaired. Gap 2: seceding from a merely-**slow** (not actually stuck) lift is reachable and costs the same — the model (like the protocol) cannot tell "stuck" from "slow" at secession time, so this question's answer does not change with the lift's true state. | bounded + simulation (gap 3: main + witnesses, two legs argued/compositional); bounded + simulation (gap 2) |
| Which outcome can reverse, can a cheat time it, when is a value final? | Finality-vs-proof shared with Model C and **not exercised** — 13.633's carriers had no equivocator. | Gap 1 exercises it on secession's own carrier, reported **both ways, neither decided** — the **same open ranking as Model C** (`ClosedFinal` / `ClosedFinalProofWins`); one decision should cover both. **Sup-wins:** the supersession stays final even against the stuck party's fraud proof; 13.633's residue stands unchanged, and with the recovery wave armed the boundary loss moves onto the cheat itself. **Proof-wins:** the fraud proof re-opens every seceded edge — a remote, interior party is left transiently short with **no edge left to attach** (`ShortSitsAtOwnEdge` fails), the end-node residue un-pins (every balance returns to 0 — the secession's *effect* is erased, not its safety), still unit-bounded throughout, and with the wave armed nobody honest ends short while the cheat bears the loss (same as sup-wins there). | bounded + simulation, no complete search; sup-wins' no-wave leg reproduces 13.633's verdicts verbatim (bounded), and the byte-identity gate re-ran 13.633's own unchanged void config (`SecessionVoid`) by construction |
| Who must be online in the normal case, and who must be trusted for what? | The whole arc including both end nodes must be online and willing; nothing stops a **whim secession** of a merely-slow lift; trust nobody outside the arc, trust signatures inside it. | Gap 2 quantifies the whim and answers the backlog's guard question. **The whim's cost is quantified**: walking early costs the **same bounded ±1** as walking from a genuinely-dead lift — identical whether the lift was dead or slow, because nothing the arc can check tells the two apart. **The weak guard** (an end-node-only boundary-timeout attestation, `BT`) is **expressible but power-equivalent** to bare unanimity — it certifies nothing `SignSecede` didn't already, so it blocks no whim; its one real effect is adding both ends' `BT` to the unanimity set. **The strong guard** the backlog asks for — both partners of each boundary tally co-signing the timeout — is **not expressible**: the stuck party is, by definition, the partner who never signs, so that check is structurally unreachable on any topology (`ProbeNoTwoPartnerBoundaryTimeout` holds). | bounded + simulation; the "not expressible" result holds as a HOLDS invariant on the full search |
| When a party cheats or disappears, who bears the loss, and is there signed proof? | Containment confirmed on a non-vacuous carrier (N=5): only the deadbeat's two direct partners ever carry the boundary movement; the stall itself leaves no signed proof (C9); a late commit is self-proving. | Gap 1: under sup-wins the fraud proof changes no balance (same two partners bear it; with the wave armed the loss moves onto the cheat, D at −1, nobody honest short). Under proof-wins a remote, interior honest party can be transiently short with **no edge left to attach** — still unit-bounded, and the loss again ends on the cheat once the wave is armed. Gap 3: the repair lift's own failure moves **no additional loss** onto anyone — a stuck or pending heal just leaves the already-contained ±1 unrepaired, never adds to it. The secede set, supersessions, and (gap 2's) boundary-timeout attestations remain signed and attributable throughout. | bounded + simulation throughout; no complete search anywhere in Model D |

This delta table sits beside [`human-stall.md`](human-stall.md)'s § Side-by-side profile (13.65) and 13.633's
own secession row in the compare table above — together they are what `summary.md`'s "candidate designs side
by side" table draws from for secession and the human stall. The two profile tables use different question
sets (this one restates the parent study's five ChipNet-remedy questions; 13.65's is organised around what a
late commit costs) and are not merged; `summary.md` § Where we stand has a secession-specific line that is now
stale given the three 13.66 measurements — reported below, not edited (`summary.md` is developer-owned).

**The vocabulary gaps, consolidated** (feeding `lift-rules.md` § Gaps — reported here, **not** edited into the
developer-owned doc):

- **A shared ranking tag**, not two independent switches. Gap 1's `SupOutranksDouble` and Model C's
  `ClosureOutranksDouble` are the same open decision — does an agreed finality (an all-closed void, or an
  agreed secession) outrank a later double-signature proof, or stay below it? One tag on a secede/supersession
  *or* an all-closed agreement should carry this, not a per-design constant; the two models confirmed it is
  the same question with the same two-sided trade (closure/sup-wins: absolute finality, a provable double
  signer escapes; proof-wins: the double signer stays accountable, the agreement never finalises anything a
  cheater cares about).
- **A `names-stuck-party` reference** on a secede fact (gap 2) — cheap, attributable, worth having, but it
  names a party, it does not prove anything: naming is not an evidence check.
- **A boundary-timeout attestation fact** (gap 2's `BT` face) — expressible, but confirmed power-equivalent to
  the bare secede licence, since only the arc's own side of a boundary can ever sign it.
- **The evidence-backed "deadbeat" predicate the backlog asks for is confirmed NOT expressible** as a
  validator check (gap 2): it would need the stuck party's own cooperation, which by definition never comes.
  Any guard reduces to "the arc's own members agree it's stuck" — exactly what unanimity already is.
- **The cross-lift reference** (the healing lift naming the original lift and its winner/loser) — already on
  13.633's list as confirmed-needed-but-unmodelled; gap 3 now **measures** it rather than only flagging it: the
  reference is exercised (implicitly, via the shared `Arc`/`WinnerEnd`/`LoserEnd` constants) throughout the
  race-matrix study, and the healing lift's own failure (stuck, pending) costs nothing beyond the
  already-contained residue the reference lets the matrix pin.
