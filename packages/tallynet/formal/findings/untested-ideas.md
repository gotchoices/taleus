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

<!-- MODEL D SECTION (tallynet-formal-secession) appends below this line. -->

<!-- CROSS-DESIGN COMPARISON (tallynet-formal-untested-compare) appends at the end. -->
