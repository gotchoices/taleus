# Commit wins: a valid commit always stands, a void can be overturned

**Question.** Under the corrected rule, one voter that signs both commit and no-commit can leave two honest
parties permanently on opposite outcomes. If a commit proof (every promise plus enough commit votes) always
beats a void once seen, does that split heal? What does it cost, who is still left short, and what still
gets stuck? A mirror rule ("void wins") is run to check the construction is symmetric.

**Setup.**
- Routes: 2-party ring (the "kernel"), triangle, 4-party ring, 5-party ring, 3-party linear route `A–B–C`.
- Votes: `(1,1)` (one vote of either kind decides), strict majority `2/3` and `3/5`, unanimity `(2,2)`,
  hardened `(3,2)`; one sole-referee cell; one mixed participant + referee cell.
- Misbehaviour: a voter double-signs its vote; a pair of dishonest voters double-signs promise and vote; a
  silent voter; a party that only double-signs its promise; crashed parties (one, or two that cut the ring);
  honest refusal; the honest race where one party's deadline fires before it sees all promises.
- Rule: commit-wins (a void-locked party re-locks commit when a commit proof reaches it; commit never
  reverses). Mirror run: void-wins. Old rules (current, corrected) re-run only as a regression check.
- Left out: money and capacity (whether freed capacity is re-lent before a late flip); real delivery
  tiers (messages are broadcast to all peers, so who-gets-stranded results are conservative); a crashed
  party never recovers.

**Results.**
| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| A recorded commit never reverses | holds | complete (3 kernels); bounded + simulation (9 larger) | CommitWinsConverge, CommitWinsCrashHeal, CommitWinsHonestRefuse, CommitWinsVoteEquiv, CommitWinsContainN5, CommitWinsN5Crash, CommitWinsTwoCuts, CommitWinsTwoByzVoters, CommitWinsSoleRefereeEquiv, CommitWinsMixedVoters, CommitWinsAsymmetric, CommitWinsLinear |
| The "never reverses" check would catch a reversal (mutant that lets void overwrite commit) | fails — expected | complete + simulation | (scratch copy of Settlement.tla, not in tree) |
| Every void lock has a deciding count of no-commit votes behind it | holds | complete (kernels); bounded + simulation (others) | all commit-wins configs |
| Honest deadline race between two parties: the split heals, both end commit | holds | complete | CommitWinsConverge |
| The shared tally record, once commit, is never rewritten; both race orders really occur | holds / witness found | complete | CommitWinsConverge |
| A split caused by one double-signing voter (triangle, 5-ring) heals to commit | argued (flip witnessed; no reversal found, bounded + simulation) | argued | CommitWinsVoteEquiv, CommitWinsContainN5 |
| Disagreement among non-crashed honest parties always clears | holds | complete | CommitWinsCrashHeal |
| Every honest participant ends commit even when one crashed | fails — expected | complete | CommitWinsCrashHeal (scratch cfg) |
| One crash on a 5-ring strands no surviving party | argued | bounded + simulation probes | CommitWinsN5Crash |
| Crashed remote party left void while a survivor commits | witness found | simulation only (not within BFS depth 13) | CommitWinsN5Crash |
| Two crashes cut off a segment `{C,D}`: it stays void while `A` commits, but `C`,`D` agree | witness found / argued (agreement) | bounded + simulation | CommitWinsTwoCuts |
| Honest refusal still blocks any commit | holds | complete | CommitWinsHonestRefuse |
| Honest unanimity stalemate and a silent voter still stall forever | fails — expected | complete | CommitWinsStalemate, CommitWinsBreakSilent |
| A dishonest voter majority (2 of 3) forces either outcome, overruling the honest voter | witness found | bounded + simulation (probe mode not stated) | CommitWinsTwoByzVoters |
| Same pair under the corrected rule splits the honest parties for good | fails — expected | simulation | CommitWinsTwoByzVoters (scratch cfg) |
| A sole double-signing referee's lone commit vote decides and heals the split | witness found | bounded + simulation | CommitWinsSoleRefereeEquiv |
| A cheater's withheld commit vote can be revealed late and flip a lift that looked cancelled | witness found | bounded + simulation | CommitWinsVoteEquiv |
| A refusal face never blocks a formed commit proof | witness found | bounded + simulation | CommitWinsVoteEquiv |
| Where the vote thresholds rule out a flip, no honest split appears and no flip happens | holds | bounded + simulation | CommitWinsMixedVoters, CommitWinsAsymmetric |
| An honest tie / honest stalemate still sticks; an equivocator-made stall now commits | witness found | bounded + simulation | CommitWinsMixedVoters, CommitWinsAsymmetric |
| A relay's two tallies end on the same outcome (linear route) | argued (transient disagreement witnessed) | bounded + simulation (safety only) | CommitWinsLinear |
| Mirror rule: the same race heals to void, and commits do reverse there | holds / fails — expected | complete | VoidWinsConverge |
| Cost of a flip: needs `max(0, CommitNeed + VoidNeed − V)` double-signing voters, same as a permanent split under corrected | argued (closed form); spot-checked | argued | table cells above |
| Anything stuck under commit-wins is also stuck under corrected | argued (closed form; V = 4, 5 cells unrun) | argued | — |
| Adding commit-wins / void-wins left the old rules' results unchanged | holds | complete (LiveResolve, exact counts); bounded; simulation | LiveResolve, CorrectedRefusalSplit, CorrectedVoteEquiv, ContainN5Equiv |

**How it fails.**
- *Crashed party left short (CommitWinsCrashHeal).* `A` and `B` promise. `A` locks void, then crashes. `B`
  sees all promises, votes commit, locks commit. `A` is down, so it never re-locks; it stays void forever.
- *Stalemate (CommitWinsStalemate / BreakSilent).* Both votes are needed. One party votes commit, the other's
  deadline makes it vote no-commit (or the second voter says nothing). Neither side reaches two votes; nobody
  ever locks.
- *Dishonest majority under corrected (contrast).* `B` and `C` sign both faces. `A` sees their commit votes
  and locks commit; `D` sees their no-commit votes and locks void. Both locks are final.
- *Mutant / mirror teeth.* A model that lets void overwrite a recorded commit reports the reversal at once;
  void-wins does the same by design.

**Lift-model statements.**
- C8 — traded: transiently violated, then restored wherever the proof can travel (complete on kernel only).
- C5 — same trade at remote parties (`CommitWinsContainN5`); argued, not checked there.
- C6 — untouched: a dishonest voter majority keeps full power; a silent deciding set still stalls.
- C7 — held: a sole untrusted referee decides and times the outcome.
- C13 — held/untouched: both stalemates survive.
- R20 — "at worst stall, not split" becomes "at worst transiently split, then commit" above the cheat budget.
- R24 — exclusivity relaxed in one direction only (void→commit; commit→void under the mirror).
- R25/R26 — the healing mechanism (self-proving commit block binds both of a holder's tallies).
- R27–R29 — not modelled (broadcast push); they decide who the proof reaches, hence who is left short.

**Caveats.**
- Atomicity/Containment are not checked where a flip can occur; healing on the larger topologies is argued.
- Only the 2-party kernels are complete. Everything with a cheater is bounded or simulation.
- The probe runs, the mutant, the corrected-rule contrast and the crash `ConvergesCommit` contrast use
  scratch cfgs or a scratch module that are not in the tree.
- Late-flip "overlift" exposure is a timing result only; money and capacity are not modelled.
- `ConvergesCommit` covers participants only, not referees (scope note, body l.123–128).
- Body says Atomicity is checked "only in the two no-flip cells" (l.510–513), but CommitWinsStalemate and
  CommitWinsBreakSilent check it too (l.197).
- CommitWinsN5Crash quotes two different BFS sizes (l.208 vs l.216).
- Void-wins crash residue (l.399–401) is argued; no void-wins crash run exists.
- CorrectedRefusalSplit's full exhaustive re-run was deferred; only a bounded chunk was re-run.

## Configurations

  The 13.486 **commit-wins configs** exercise the third `RefusalRule` value, `"commitwins"`:
  once any party holds a valid commit proof (every promise plus a deciding count of `C`
  signatures), that commit stands — a party that had already recorded void moves to commit when
  the proof reaches it (`Refinalize`), and no commit, once recorded, ever reverses
  (`CommitStable`, an action property). These configs deliberately do **not** check
  `Atomicity`/`Containment`: the transient disagreement is exactly the state the rule admits
  and then heals, and the healing claim (`ConvergesCommit`, a leads-to) replaces them. They
  also carry **no `ExploreFrontier` constraint** — its soundness argument assumes decisions
  freeze once made, which `Refinalize` breaks (see below):
  - `CommitWinsConverge` — ring `A–B`, both honest, `CommitNeed = VoidNeed = 1` (non-exclusive,
    so the honest deadline race splits it under the corrected rule), deadline live:
    `ConvergesCommit`, `CommitStable` and `EdgeNoClobber` all hold (**exhaustive**).
  - `CommitWinsVoteEquiv` — `CorrectedVoteEquiv`'s exact constants (the `f = 1` splitting
    topology) under `"commitwins"`: `CommitStable` holds (bounded BFS + simulation).
  - `CommitWinsContainN5` — `ContainN5Equiv`'s exact constants (the remote-split topology)
    under `"commitwins"`: `CommitStable` holds (bounded BFS + simulation).

  The 13.487 **commit-wins analyses + void-wins mirror** add twelve configs that answer the
  sibling study's three questions — *what does a cheater's flip cost and when can they time it?
  who gets stranded when the proof chain is cut? what stays stuck?* — and one mirror
  (`"voidwins"`) as a duality check (see below). All use `RefusalRule = "commitwins"` except `VoidWinsConverge`; none check
  `Atomicity`/`Containment` (the transient split is admitted and heals) except the two
  no-flip-possible cells, and none carry `ExploreFrontier`:
  - `VoidWinsConverge` — `CommitWinsConverge`'s exact constants under the **mirror** rule
    `"voidwins"`: the honest deadline race heals to **void** instead of commit; `ConvergesVoid`,
    `VoidStable`, `EdgeNoClobberVoid`, `CommitSafety` all hold (**exhaustive**).
  - `CommitWinsCrashHeal` — kernel ring `A–B` + `Crashed = {A}`: `LiveAgree` (disagreement among
    non-crashed honest parties is always temporary) + `CommitStable` hold (**exhaustive**); the
    crashed party is who `Refinalize` (guarded `n ∉ down`) can leave short.
  - `CommitWinsHonestRefuse` — kernel ring `A–B` + honest refusal on: `RefusalBlocksCommit`,
    `VoidSafety`, `CommitStable` hold (**exhaustive**).
  - `CommitWinsN5Crash` — `CommitWinsContainN5`'s constants + `Crashed = {A}` (the remote party):
    one stopped node strands no one (the ring routes round it); `CommitStable`/`VoidSafety` hold
    (bounded).
  - `CommitWinsTwoCuts` — N = 5 ring, all honest, `Crashed = {B, E}`, `(1,1)`, deadline live: two
    cuts strand the honest segment `{C, D}`; `CommitStable`/`VoidSafety` hold (bounded).
  - `CommitWinsTwoByzVoters` — ring `A–B–C–D`, `Voters = {A,B,C}`, `Byzantine = {B,C}` (a
    dishonest voter **majority**): the pair forces a uniform outcome under commit-wins (splits the
    honest parties under corrected); `CommitStable`/`VoidSafety` hold (bounded).
  - `CommitWinsSoleRefereeEquiv` — `CorrectedSoleRefereeEquiv`'s constants (`Voters = {R}`
    byzantine, `f = 1`) under `"commitwins"`: the single-point-of-trust split becomes a transient
    disagreement healing to commit; `CommitStable`/`VoidSafety` hold (bounded).
  - `CommitWinsMixedVoters` — `CorrectedMixedVoters`'s constants (`Voters = {A, R}`, no voter
    equivocates): **no flip possible** (`2+2 > 2+0`), so the full four-invariant list is sound and
    kept; all hold, plus `CommitStable` (bounded).
  - `CommitWinsAsymmetric` — `CorrectedAsymmetric`'s constants (`(3,2)`, `f = 1`): **no flip
    possible** (`3+2 > 3+1`); full four invariants + `CommitStable` hold; the equivocation stall
    heals to commit while the honest stalemate stays (bounded).
  - `CommitWinsStalemate` — kernel ring `A–B`, all honest, unanimity `(2,2)` (sum `N + 2`),
    deadline live: `Resolves` must **FAIL** — the honest deadline-race stalemate lasso survives
    commit-wins unchanged (commit-wins only privileges a proof that forms; here none does);
    `Atomicity`/`VoidSafety` hold (**exhaustive**).
  - `CommitWinsBreakSilent` — kernel ring `A–B`, `Byzantine = {B}` (silent voter), unanimity
    `(2,2)`, deadline live: `Resolves` must **FAIL** — the silent-voter lasso survives commit-wins
    unchanged; `Atomicity`/`VoidSafety` hold (**exhaustive**).
  - `CommitWinsLinear` — polyline `⟨A,B,C⟩`, intermediary `B` with two tally edges, `(1,1)`,
    deadline live: `CommitStable`/`VoidSafety` hold (bounded); the transitive claims
    `IntermediaryAgrees`/`ConvergesCommit` are **argued** (the liveness run is past the 13.46
    wall), grounded by two probes.
  - `CommitWinsVoteEquiv` — reused from 13.486 with two added cost-of-flip probes
    (`ProbeNoByzPivotFlip` — the withheld-`C` late-reveal witness; `ProbeNoCommitOverNP`).

---

*The sections below are the detailed records written with each run.*

## 13.486 commit-wins — a valid commit always wins once seen: commit is permanent, and a split heals

Plan 13.487's candidate **trial-settlement rule**, built and checked here as the third
`RefusalRule` value `"commitwins"`. The problem it answers is the headline failure above: under
the corrected rule, **one voter that signs both `C` and `NC` splits two honest parties
permanently** (`CorrectedVoteEquiv`; remote parties included, `ContainN5Equiv`), because every
answer is final on sight and strict majority at odd `N` tolerates `f = 0` (13.41 bound 2). The
commit-wins rule gives up the finality of **void only**:

- Per voter, `C` beats `NC`: a voter's `C` counts for commit even when its `NC` is also seen
  (`CommitCountCW = |Cset|`); its `NC` counts for void only while no `C` from it is seen
  (`VoidCountCW = |NCset \ Cset|`). These are *not* the old "neither" set-difference counts.
- A record with every promise and `CommitNeed` `C` signatures is **commit, checked before void**
  (`ClassifyCommitWins`).
- **Commit is permanent; void is provisional.** A party that recorded void moves to commit when
  it later sees a commit proof — the new `Refinalize` action, the model's only un-freeze, strictly
  void→commit, guarded to fire only under `"commitwins"` (so `Finalize` and every existing config
  are untouched). Its edge write flips the shared tally record to commit unless the record already
  reads commit (either partner may present the proof; a racing commit is never re-written). This
  is lift-model **R25/R26** taken at full strength: the deciding commit block proves itself, binds
  both partners of a tally, and loses nothing by arriving late.

Two support properties were added to `Settlement.tla` (both additive — no existing config
references them): `CommitStable == [][\A n ∈ Honest : decision[n] = "commit" ⇒ decision'[n] =
"commit"]_vars`, an **action** property (a reversal is a two-state event no state invariant can
see; TLC checks it during state generation, so it is valid under `-simulate` as well as BFS and
needs no SCC search), and `ConvergesCommit == (∃ honest p : Classify(held[p]) = "commit") ~>
(∀ honest participants : decision = "commit")`, a genuine leads-to under `LiveSpec`. The
antecedent is **stable** once true (held sets only grow, `PromiseComplete` is monotone, `Cset`
only grows, commit is checked first), so the leads-to is well-posed. A relocked node never
re-enters the vote actions (`Vote`/`DeadlineVote`/`RefuseVote` all require `Classify = "pending"`,
and its held set classifies commit).

**Checking discipline for commit-wins — no `ExploreFrontier`, ever.** The frontier's soundness
argument ("once every honest node has decided, decision and edge are frozen") is false under this
rule: a void-decided node still has a live `Refinalize`, so the constraint would prune the graph
*before* the flip. The commit-wins runs bound the space by the finite signature set + `TimeLimit`
alone (and the liveness run must also be constraint-free for the usual 13.46 reason).

**Claim 1 — commit never reverses (`CommitStable`), on the two splitting topologies.** Both
rerun with their corrected-rule twin's exact constants and `RefusalRule = "commitwins"`,
checking `CommitStable` plus `TypeInvariant`/`VoidSafety` (TLC 2026-12-07, 8 workers, 5 GB heap,
`-fpmem 0.5`, local-disk `-metadir`):

- `CommitWinsVoteEquiv` (triangle, equivocating voter `C`, strict majority 2/3): **no
  violation** — simulation `-depth 80`, 61.3 M states / 514 k traces (5 min), and a bounded BFS
  chunk, 136.7 M generated / 34.8 M distinct, complete through frontier depth 15 (8 min).
- `CommitWinsContainN5` (N = 5 ring, equivocating voter `C`, strict majority 3/5, remote edge
  `{E,A}`): **no violation** — simulation `-depth 80`, 42.1 M states / 123 k traces (5 min), and
  a bounded BFS chunk, 132.7 M generated / 33.5 M distinct, through frontier depth 14 (8 min).
- **Non-vacuity (the flip really happens there)**: `ProbeNoFlip` (`Settlement.tla` — FALSE iff
  some honest node sits void-locked while its held set classifies commit, i.e. `Refinalize`
  enabled) is **violated in under a second** on both topologies from scratch `.cfg`s under
  `Spec`/`-simulate` (7.8 k and 35.9 k states respectively).
- **The green verdict can fail (mutant sanity)**: a scratch copy of `Settlement.tla` whose
  `Finalize` may overwrite a locked commit with void makes TLC report **"Action property
  CommitStable is violated"** — in BFS *and* in `-simulate` mode — on the kernel config. So the
  property genuinely catches reversals, in both run modes used here.

`VoidSafety` still holds under commit-wins by the same monotonicity as before: a void lock needs
`SettlesVoid(VoidCountCW)`, `VoidCountCW ≤ |NCset|`, and `SettlesVoid` is upward-closed. Neither
config checks `Atomicity`/`Containment` — see claim 2.

**Claim 2 — the split heals (`ConvergesCommit`), exhaustive on a kernel + argued on the
equivocation topologies.** The leads-to needs TLC's SCC search over the full unconstrained
graph, and the equivocation topologies are `>10⁷` states (the 13.46 wall), so per
shrink-don't-constrain the convergence proof splits:

- **`CommitWinsConverge` (exhaustive kernel).** The smallest topology carrying a void→commit
  flip with *no* equivocation: ring `A–B`, both honest, `CommitNeed = VoidNeed = 1` (sum
  `2 = N` — non-exclusive by 13.41 bound 1, so under the corrected rule the honest deadline race
  alone splits it, the `TwoRefWeakDeadline` shape), deadline live (`Expire = TimeLimit = 1`),
  no loss. Under `LiveSpec` with `-lncheck final`, no constraint: **`ConvergesCommit`,
  `CommitStable` and `EdgeNoClobber` all HOLD, exhaustively** — 13,925 states generated / 3,646
  distinct, complete depth 17, 2 s; `TypeInvariant`/`VoidSafety` clean alongside.
  The flip, in plain words (the 11-state BFS witness from `ProbeNoFlip`): both parties promise;
  `A`, its view still incomplete at the deadline, deadline-votes `NC` and — one `NC` sufficing —
  **locks void** (the shared record now reads void); `B` receives `A`'s promise, sees the
  complete set, votes `C` and holds a commit proof; `B`'s push delivers the proof to `A`, whose
  held set now classifies commit while its decision reads void — `Refinalize` fires, `A`
  re-locks commit and flips the shared record. The two honest parties that *disagreed* about the
  lift end **agreed on commit**.
- **The edge race, both orders (exhaustive on the kernel).** `EdgeNoClobber ==
  [][edge commit ⇒ stays commit]_vars` (defined in the kernel module) holds over every
  transition, and two probes witness both racing orders really occur: the shared record settles
  **void first** and the other endpoint then finalises commit against it
  (`ProbeNoCommitDecisionOverVoidEdge` violated — `Refinalize` is what later flips the record),
  and the record settles **commit first** while the other endpoint locks void
  (`ProbeNoVoidDecisionOverCommitEdge` violated — `Refinalize`'s `edge ≠ commit` guard then
  leaves the record alone, no double-write).
- **The equivocation topologies (argued + probed, NOT an exhaustive liveness verdict).** On
  `CommitWinsVoteEquiv`/`CommitWinsContainN5` convergence to commit is argued from the mechanism
  the kernel checks exhaustively: held sets only grow and the commit proof is self-proving
  (R26), so once any honest node holds it, fair `Push` re-offers it, fair `DeliverTo` drains it
  to every honest node, and each then classifies commit (the antecedent-stability argument) and
  locks via fair `Finalize`/`Refinalize` — the identical chain, just over more nodes. Confirmed
  on each topology by (a) the `ProbeNoFlip` violation (the flip occurs there) and (b)
  `CommitStable` holding (the healed state never regresses). Stated as a bounded/argued result,
  mirroring 13.46's treatment of the same topologies.

**What stays stuck, noted (the sibling ticket's subject).** `Refinalize` guards `n ∉ down`: a
party that locked void and then crashed stays void forever — the proof chain stops at a vanished
party. And a behaviour in which *no* commit proof ever forms (e.g. both kernel parties
deadline-vote `NC`) settles all-void and stays there — commit-wins only privileges a commit that
*exists*. The containment/cost-of-flip/mirror-rule analyses and the side-by-side rule comparison
are the sibling ticket `tallynet-formal-commit-wins` (13.487).

**Additivity regression — every existing verdict unchanged** (the three-way `CASE` classifier,
the guarded `Refinalize` in `Next`, and the vacuous `WF_vars(Refinalize)` conjunct are
byte-identical in effect under `"current"`/`"corrected"`):

- `CorrectedVoteEquiv`: `Atomicity` **still VIOLATED** (`-simulate`, seconds) — unchanged.
- `ContainN5Equiv`: `Atomicity` **still VIOLATED** (`-simulate`, seconds) — unchanged.
- `LiveResolve`: `Resolves` **still HOLDS, exhaustively** — and with the *exact* 13.46 counts,
  1,066,522 generated / 155,355 distinct / complete depth 34, strong evidence the reachable
  graph under `"corrected"` is bit-for-bit what it was.
- `CorrectedRefusalSplit`: **no violation** in a bounded BFS chunk, complete through frontier
  depth 19 (134.9 M generated / 22.9 M distinct, 8 min) — well past the depths at which the
  current rule trips (`VoidSafety` 4, `Atomicity` 14). Reproducing its full 184.7 M-state
  exhaustive verdict is a ~2.3 h batch job, deferred with the other exhaustive reruns (the
  depth-19-clean chunk plus the `LiveResolve` exact-count match carry the additivity claim).

**Scope note — referees.** All three commit-wins configs have `Voters ⊆ Participants` (no
referee), so `ConvergesCommit`'s consequent over `HonestParticipants` and its antecedent over
`Honest` range over the same nodes here. With referees, a referee can be the commit-proof
holder (antecedent) — fine — but the consequent deliberately stays over participants: whether
an all-`Honest` consequent (referees also "end in commit") is worth a second property is left
to the sibling ticket; recorded as a choice, not checked.

**The two headline facts.** (1) **A committed lift never un-commits** — `CommitStable` holds
exhaustively on the kernel and bounded+simulated on both splitting topologies, with the flip
witnessed and the mutant showing the check has teeth. (2) **The disagreement heals** — on the
kernel, exhaustively: every behaviour in which any honest party ever holds a commit proof ends
with *every* honest participant locked commit; on the equivocation topologies the same
mechanism is argued and probed. Bearing on `docs/lift-model.md`: **C8** is traded from an
invariant to a convergence guarantee (transiently violated, permanently restored); **C5**
likewise at the remote parties (`CommitWinsContainN5`'s transient remote split heals); **R20**'s
"at worst stall, not split" becomes "at worst *transiently* split, then commit" under `f ≥ 1`;
**R24**'s deciding-majority exclusivity is relaxed only in the void→commit direction; **R25/R26**
supply the mechanism (the self-proving block binds both tally partners whenever it arrives);
**C6/C13** are untouched (a stall where no proof forms remains a stall). The model tests and
reports; whether to adopt the rule is 13.487's comparison and the doc owners' call.

## 13.487 commit-wins analyses + void-wins mirror — cost of a flip, who gets stranded, what stays stuck

The 13.486 section above established the rule (commit permanent, void provisional) on its two
splitting topologies. This section records the **raw verdicts** for the sibling study that pushes
the rule across three questions — *what does a cheater's void→commit flip cost, and when can they
time it? who is left short when the proof chain is cut? what stays stuck?* — plus one mirror rule
(`"voidwins"`) run as a duality check. The side-by-side rule comparison table and the cross-rule
narrative are the sibling ticket `tallynet-formal-commit-wins` (13.4872); here are the numbers it
stands on (the comparison itself is the next section, § *13.487 commit-wins — the side-by-side*).
All runs TLC 2026-12-07, 4 workers, `-fpmem 0.5`, local-disk `-metadir`, commit-wins
discipline (**no `ExploreFrontier`** — a void-decided node keeps a live `Refinalize`). Every
commit-wins config's **safety set holds**: `CommitStable` (commit never reverses), `TypeInvariant`,
`VoidSafety` — the two no-flip-possible cells additionally keep the full `Atomicity`/`EdgeAtomicity`
list and it holds there too. Bounded results are a `-simulate` pass plus a breadth-first chunk
(stopped clean at its last progress line); the five small kernels finish exhaustively.

### The mirror and the kernels (exhaustive)

- **`VoidWinsConverge` — the duality check: the race heals to VOID.** `CommitWinsConverge`'s exact
  constants (ring `A–B`, both honest, `(1,1)`, deadline live) under `"voidwins"`. Under `LiveSpec`
  `-lncheck final`, no constraint: **`ConvergesVoid`, `VoidStable`, `EdgeNoClobberVoid`,
  `CommitSafety` all HOLD, exhaustively** — 14,141 generated / 3,694 distinct / complete depth 17.
  Where commit-wins heals the honest deadline race to commit, the mirror heals the same race to
  void: one party sees the complete promise set, votes `C` and locks commit *provisionally*; the
  other deadline-votes `NC` and locks void *permanently*; when the self-proving `NC` reaches the
  commit-locked party, `RefinalizeVoid` re-locks it void. Non-vacuity: `ProbeNoVoidFlip` **VIOLATED**
  (362 states) — a commit-locked node whose held set classifies void, i.e. `RefinalizeVoid` enabled.
  **Teeth check** (the mirror really reverses commits — the dual of the 13.486 mutant): a scratch
  cfg checking `CommitStable` reports **"Action property `CommitStable` is violated"** (6,188
  generated / 2,161 distinct) on a `commit → void` reversal. The duality is not total —
  `PromiseComplete` stays on the commit side in both rules (`ClassifyVoidWins` in `Settlement.tla`).
- **`CommitWinsCrashHeal` — disagreement among the living is temporary; the crashed party is who's
  left short.** Kernel ring `A–B`, `Crashed = {A}`, `(1,1)`, deadline live. Under `LiveSpec`:
  **`LiveAgree` (a commit/void disagreement among non-crashed honest parties eventually clears and
  stays clear) and `CommitStable` HOLD, exhaustively** — 24,593 generated / 7,292 distinct / complete
  depth 18. The complement is the "who is left short" statement, confirmed by the **`ConvergesCommit`
  contrast** (scratch cfg, `LiveSpec` + `PROPERTY ConvergesCommit`): **"Temporal property
  `ConvergesCommit` was violated"**, exhaustive over the same 7,292 distinct — the lasso locks `B`
  commit while `A ∈ down` (crashed) never reaches the commit consequent and stutters. That is not a
  bug: `Refinalize` guards `n ∉ down`, so a party that crashed off the void side of a commit proof
  stays there. The shared edge keeps `B`'s self-proving commit block (R25/R26) against a vanished
  partner — what `B` does with it is the recovery ticket `tallynet-formal-recovery`.
- **`CommitWinsHonestRefuse` — the originator abort under commit-wins.** Kernel ring `A–B`, both
  honest, `(1,1)`, deadline live, `AllowHonestRefuse = TRUE`. **`RefusalBlocksCommit`, `VoidSafety`,
  `CommitStable` HOLD, exhaustively** — 53,404 generated / 12,856 distinct / complete depth 17.
  Non-vacuity: `ProbeNoRefusalVoid` **VIOLATED** (127 states — an honest node locks void on its own
  `NP`) and `ProbeNoCommit` **VIOLATED** (141 states — the no-refusal branch still commits), so
  `RefusalBlocksCommit` is not holding for want of either outcome being reachable.
- **`CommitWinsStalemate` / `CommitWinsBreakSilent` — C13's stalemates survive commit-wins
  unchanged.** Both kernel ring `A–B`, unanimity `(2,2)` (sum `N + 2`), deadline live, under
  `LiveSpec`. `Resolves` must **FAIL**, and does — the lasso is the *witness*, not a bug:
  `CommitWinsStalemate` (all honest) **`Resolves` VIOLATED** (5,683 generated / 1,678 distinct) on
  the honest deadline-race stalemate; `CommitWinsBreakSilent` (`Byzantine = {B}`, a silent voter)
  **`Resolves` VIOLATED** (2,773 / 728) on the silent-voter lasso. `Atomicity`/`VoidSafety` hold in
  both (checkable here — unanimity is exclusive and no voter equivocates, so no flip can arise).
  Commit-wins only privileges a commit proof that *forms*; where no deciding majority is ever cast,
  nothing settles, exactly as under the corrected rule (lift-model **C13/C6**, untouched).

### Who is left short — crash and cut topologies (bounded + argued)

- **`CommitWinsN5Crash` — one stopped node strands no one.** `CommitWinsContainN5`'s constants
  (N = 5 ring, `Byzantine = {C}` equivocating its vote, `f = 1`, strict majority `3/5`, remote edge
  `{E,A}`) plus `Crashed = {A}` (the remote party). Safety set **HOLDS** (bounded): `-simulate
  -depth 80` 9,533,002 states / 51,934 traces (length mean 54); BFS chunk cleared frontier depth 12
  into 13, 50,179,791 generated / 12,947,378 distinct. The ring minus `A` is still connected
  (`B–C–D–E`), so once any survivor holds the proof, fair `Push`/`Finalize`/`Refinalize` carry it to
  every survivor — **stranding a *segment* needs two cuts** (`CommitWinsTwoCuts`). Witnesses:
  `ProbeNoSurvivorFlip` **VIOLATED** (22.99 M states — a surviving honest node void-locked while its
  held set classifies commit, so the flip does real work here), and `ProbeNoCrashShort` **VIOLATED**
  (random simulation `-depth 100`, 51,771,560 states / 282,022 traces): `decision[A] = "void"`,
  `A ∈ down`, a survivor holds commit — the crashed remote party left short, its void now unflippable
  (`Refinalize` guards `n ∉ down`). That shape is **not reachable within the BFS frontier at depth
  ≤ 13** (77 M generated / 19.2 M distinct cleared, no hit) — it is a deep interleaving — so
  containment *at quiescence* here is **argued** (the equivocation graph at N = 5 is past exhaustion),
  carried by the kernel `CommitWinsCrashHeal`'s exhaustive `LiveAgree` plus these two probes.
- **`CommitWinsTwoCuts` — two cuts strand the honest segment, and it moves as one.** N = 5 ring, all
  honest (the provisional void is the honest deadline race, not a cheat), `(1,1)`, deadline live,
  `Crashed = {B, E}`. Safety set **HOLDS** (bounded): `-simulate -depth 80` 11,033,836 states /
  270,844 traces (mean 20); BFS chunk cleared frontier depth 11 into 12, 39,424,203 generated /
  9,718,699 distinct. Arithmetic: `Peers(C) = {B,D}`, `Peers(D) = {C,E}`, so every message path from
  `A` into the segment `{C,D}` crosses `B` or `E`; with both down and no new-signature message in
  flight, `held[C]`/`held[D]` are frozen and a provisional void there is permanent — but `C` and `D`
  are adjacent and alive, so they stay consistent with each other. Witnesses: `ProbeNoStranded`
  **VIOLATED** (7.19 M states — `down = {B,E}`, `decision[A] = "commit"`,
  `decision[C] = decision[D] = "void"`: the parties left short, **by name, `C` and `D`**), and
  `ProbeNoSegmentHeal` **VIOLATED** (515,828 states — `C` and `D` *both* commit when the proof beats
  the second cut).

### The cost of a flip, and who can time it — dishonest-voter topologies (bounded)

- **`CommitWinsTwoByzVoters` — a dishonest voter majority forces a UNIFORM outcome (and times it).**
  Ring `A–B–C–D`, `Voters = {A,B,C}` (strict majority `2/3`), `Byzantine = {B,C}` equivocating both
  promise and vote; two honest parties `A` (a voter) and `D` (a bystander). Safety set **HOLDS**
  (bounded): `-simulate -depth 80` 9,109,483 states / 27,657 traces (mean 41); BFS chunk cleared
  frontier depth 10 into 11, 30,427,236 generated / 8,504,888 distinct. `VoidSafety` stays safe under
  forcing — the forced provisional void carries a genuine `NC` quorum (the byzantine pair really
  signed `NC`). What two of three voters can force, all **VIOLATED** as witnesses:
  `ProbeNoByzQuorumCommit` (2,625 — an honest node commits on a quorum of byzantine `C` faces alone),
  `ProbeNoOverruledVoter` (5,147 — the honest voter ends commit although its own cast vote was `NC`),
  `ProbeNoByzForcedVoid` (9,270 — an honest node locks provisional void on the pair's `NC` faces
  alone, which their withheld `C` faces can later overturn), `ProbeNoFullViewStall` (2,592 — a node
  holding all four byzantine vote faces plus an honest `NC` classifies *pending forever* under
  corrected but *commit* under commit-wins). **Contrast** (scratch cfg, `RefusalRule <- "corrected"`,
  `-simulate`): `Atomicity` **VIOLATED** (234,086 states) — `decision[A] = "commit"`,
  `decision[D] = "void"`, the pair **splits** the two honest parties, each lock final. So under a
  dishonest voter majority the choice is forced-but-uniform (commit-wins) versus permanent split or
  stall (corrected); the loss of containment is lift-model **C6** verbatim (voters are the
  exception), not a commit-wins regression.
- **`CommitWinsSoleRefereeEquiv` — the single point of trust: the split becomes transient, healed by
  the cheater's own signature.** `CorrectedSoleRefereeEquiv`'s constants (ring `A–B–C` all honest,
  `Voters = {R}` byzantine and equivocating its vote, `(1,1)`, `f = 1` over `V = 1`). Safety set
  **HOLDS** (bounded): `-simulate -depth 60` 13,100,166 states / 77,205 traces (mean 31); BFS chunk
  cleared frontier depth 12 into 13, 57,886,691 generated / 13,247,182 distinct. Under corrected this
  is the single-point-of-trust split (`Atomicity` violated); under commit-wins the void lock is
  provisional and `R`'s `C` face (with the complete promise set) heals it to commit wherever it
  lands. Witnesses: `ProbeNoFlip` **VIOLATED** (the corrected-split state arises and is flip-enabled —
  `B` void-locked, `R`'s `C` delivers, `held[B]` classifies commit), and `ProbeNoByzOnlyQuorum`
  **VIOLATED** (1,367 — the healing quorum is `R`'s **lone** `C` face, `Cset ⊆ Byzantine`): with
  `V = 1`, "commit wins" means the equivocating referee's `C` decides and times the outcome for
  everyone (**C6/C7** — a voter set you don't trust is the harm, not the settlement rule).
- **`CommitWinsVoteEquiv` — the withheld-`C` late-reveal: the cheat chooses WHEN the flip lands.**
  The 13.486 `CommitStable`/non-vacuity verdict stands (the `"voidwins"` edit to `Settlement.tla` is
  vacuous under commit-wins — see *Additivity* below — so the graph is unchanged). This ticket adds
  two cost-of-flip probes, both **VIOLATED**: `ProbeNoCommitOverNP` (3,022 — a node locks commit while
  holding an `NP`: `ClassifyCommitWins` ignores `NP` entirely, so a refusal face never blocks or
  delays a formed commit proof) and `ProbeNoByzPivotFlip` (4,128 — an honest node sits void-locked
  with a commit-classifying held set in which the byzantine voter's `C` is *pivotal*,
  `|Cset \ Byzantine| < CommitNeed`). Any `Refinalize`-enabled state already proves the
  quorum-completing signature arrived *after* the void lock (had it been held at lock time, commit is
  checked first and `Finalize` would have locked commit); pinned to the equivocator's withheld `C`
  face, and byzantine actions carry no fairness, the reveal can wait until the honest side has long
  treated the lift as cancelled — the overlift / late-flip exposure. Capacity release is value-layer
  reasoning this model does not carry; it is the recovery ticket's subject.

### What stays stuck — the no-flip cells (bounded, full invariant list sound)

When no *voter* equivocates and the rule is exclusive, the flip law `CommitNeed + VoidNeed ≤ V + f`
is unsatisfiable, so `Refinalize` can never fire and commit-wins has the **same reachable graph** as
the corrected rule — which makes checking the full `Atomicity`/`EdgeAtomicity` list sound (no
transient disagreement can arise to trip it spuriously). Both cells keep that list and it **HOLDS**.

- **`CommitWinsMixedVoters`** — `CorrectedMixedVoters`'s constants (ring `A–B–C`, `Voters = {A, R}`,
  `Byzantine = {C}` promise-only, `(2,2)`). `TypeInvariant`, `Atomicity`, `EdgeAtomicity`,
  `VoidSafety`, `CommitStable` all **HOLD** (bounded): `-simulate -depth 80` 11,622,966 states /
  72,217 traces (mean 33); BFS chunk cleared frontier depth 13 into 14, 35,445,919 generated /
  8,013,531 distinct. Arithmetic: `2 + 2 = 4 > 2 + 0` (no voter is byzantine — `C` holds no vote), so
  no flip. `ProbeNoTie` **VIOLATED** (2,163 — the 1–1 honest vote tie settles neither side and stays
  pending, the stuck case unchanged from corrected); `ProbeNoFlip` **NOT violated** over 19,094,787
  states / 118,591 traces (bounded) — the no-find corroborates the arithmetic (the arithmetic is the
  proof).
- **`CommitWinsAsymmetric`** — `CorrectedAsymmetric`'s constants (ring `A–B–C`, `Voters = {A,B,C}`,
  `Byzantine = {C}` equivocating its vote, `(3,2)`, `f = 1`). Same five properties **HOLD** (bounded):
  `-simulate -depth 80` 11,483,625 states / 96,138 traces (mean 26); BFS chunk cleared frontier depth
  13 into 14, 31,566,077 generated / 8,907,956 distinct. Arithmetic: `3 + 2 = 5 > 3 + 1`, so no flip
  even at `f = 1` (a void lock needs an honest `NC` ballot, and that voter can never also be in the
  unanimous `Cset`). Two stuck-comparison cells meet here: `ProbeStalemateCW` **VIOLATED** (2,858 —
  the C13 honest stalemate survives: full promises, a vote from every honest voter, both
  equivocator faces, yet `CommitCountCW = 2 < 3` and `VoidCountCW = 1 < 2`), and `ProbeNoHealedStall`
  **VIOLATED** (3,883 — a node *locks* commit on a held set the corrected rule classifies pending
  forever, because the equivocator's `C` counts under commit-wins where the "neither" count erases
  it). `ProbeNoFlip` **NOT violated** over 18,657,395 states / 156,313 traces, as the arithmetic
  predicts.

### The intermediary on a linear route (bounded + argued)

- **`CommitWinsLinear` — the party charged on one tally that must collect on the other.** Polyline
  `⟨A,B,C⟩`, `B` the intermediary with two tally edges `{A,B}`/`{B,C}`, `Voters = {A,C}`, all honest,
  `(1,1)`, deadline live from the first state (`Expire = 0`). **Decision recorded for the reviewer:**
  the committed cfg originally ran the transitive claim as liveness (`IntermediaryAgrees` +
  `ConvergesCommit` + `CommitStable` under `LiveSpec`), but a `-lncheck final` run is **past the 13.46
  liveness wall** — it reached depth 14 with 2,827,323 generated / 762,527 distinct / 421,000 on queue
  still growing (~0.9 M states/min, liveness mode), no completion. Per shrink-don't-constrain the cfg
  is therefore **demoted to a safety run** (`SPECIFICATION Spec`, `PROPERTY CommitStable`,
  `INVARIANTS TypeInvariant VoidSafety`; the module comment and cfg are edited to match honestly), and
  `IntermediaryAgrees`/`ConvergesCommit` are stated **argued**: the structural argument is that one
  held proof settles *both* of `B`'s edges in one atomic step (`Finalize(B)` writes both pending
  incident edges, `Refinalize(B)` flips both non-commit incident edges), so `B` never needs a second
  evidence source to match its charged and collecting tallies; the kernel `CommitWinsConverge` proves
  `ConvergesCommit` exhaustively on the same `(1,1)` deadline race (the only new fact here is the
  two-edge atomicity), and the two probes ground the reachability — mirroring how `CommitWinsVoteEquiv`
  treats convergence. The safety run: `CommitStable`, `TypeInvariant`, `VoidSafety` all **HOLD**
  (bounded) — `-simulate -depth 80` 14,118,303 states / 319,405 traces (mean 16); BFS chunk cleared
  frontier depth 16 into 17, 35,489,718 generated / 7,494,578 distinct. Witnesses: `ProbeNoEdgeSplit`
  **VIOLATED** (25,333 — `B`'s two records transiently disagree, one commit and one void), and
  `ProbeNoIntermediaryFlip` **VIOLATED** (2,892 — `B` itself locks void and later holds a
  commit-classifying set, so `Refinalize(B)`'s one-proof-flips-both-records step really fires).

### Additivity — the `"voidwins"` edit changed nothing under the other rules

The mirror rule added a fourth `CASE` branch to `Classify`, a guarded `RefinalizeVoid` in `Next`, and
a `WF_vars(RefinalizeVoid)` conjunct to `Fairness` — all guarded by `RefusalRule = "voidwins"`, so
vacuous under `"current"`/`"corrected"`/`"commitwins"`. Three reruns confirm the reachable graph is
unchanged:

- `CommitWinsConverge` (commit-wins kernel): **exact additivity match** — 13,925 generated / 3,646
  distinct / complete depth 17, all properties hold.
- `LiveResolve` (corrected, liveness): `Resolves` **still HOLDS, exhaustively**, with the *exact* 13.46
  counts — 1,066,522 generated / 155,355 distinct / complete depth 34. Bit-for-bit evidence.
- `CorrectedVoteEquiv` (corrected): `Atomicity` **still VIOLATED** in seconds (`-simulate`, 41,816
  states) — `decision[A] = "void"`, `decision[B] = "commit"`, unchanged.

**Bearing on `docs/lift-model.md` (within the stated bounds).** The 13.486 trades — **C8**/**C5** from
invariants to convergence guarantees, **R20**'s "stall not split" to "transiently split then commit",
**R24**'s exclusivity relaxed void→commit only, **R25/R26** supplying the mechanism — are confirmed to
**survive every stress** this section adds: a dishonest voter *majority* (forced-but-uniform, C6), a
single byzantine referee (the cheater's lone signature decides and times the outcome, C6/C7), crashes
and cuts (the crashed or cut-off party is who stays short — a recovery concern, not a safety one), the
linear route (the intermediary's two tallies agree), and the hardened/no-flip rules (**C13**'s stalemate
and the honest tie are untouched). The one new exposure the model surfaces but does not carry is the
**withheld-`C` late reveal** (`CommitWinsVoteEquiv.ProbeNoByzPivotFlip`): commit-wins lets a byzantine
voter choose *when* an already-cancelled-looking lift flips to commit — a value-layer / capacity-release
concern for the recovery ticket. The `"voidwins"` mirror confirms the construction is a genuine duality
(the same race heals to void, commits really reverse there), not an artefact of checking commit only.
The model tests and reports; the rule comparison is the next section, and any adoption is the doc
owners' call.

## 13.487 commit-wins — the side-by-side

The synthesis the 13.48x commit-wins study builds toward: the four settlement rules the model can
run — **current** (the code as it runs today: any-`NP`→void checked first, every lock final),
**corrected** (lift-model R20/R24: settlement only by a deciding vote count, every lock final),
**commit-wins** (commit permanent, void provisional — `Refinalize` re-locks void→commit when a
commit proof arrives), and the **void-wins mirror** (void permanent, commit provisional) —
compared on plan 13.487's questions: who can be left short, what a cheater's flip costs and when
it can land, what still gets stuck, and what the mirror trades. **No new runs**: every claim cites
a run recorded above (marked exhaustive | bounded | simulate | closed-form) or a stated argument.
Throughout, `V = |Voters|` (the 13.41 sweep's `N`) and `f` counts vote-equivocating voters. The
model tests and reports; `docs/lift-model.md` is not edited, and adopting any rule is the doc
owners' call.

### Can a split be permanent? (two honest parties locked on opposite outcomes, forever)

- **current — yes, with no dishonest voter needed beyond a promise-equivocator.** The
  any-`NP`→void clause splits on one equivocating participant (`SettlementRefusalSplit`,
  `Atomicity` violated at depth 14), and an honest refusal voids a node with zero `NC` votes
  behind it (`CurrentHonestRefuse`, `VoidSafety` violated at depth 4). Every lock is final, so
  both states are permanent. Contradicts **R20** and **C8** as written.
- **corrected — yes, once the equivocator budget is met.** The budget is 13.41 bound 2:
  a permanent split needs `f ≥ CommitNeed + VoidNeed − V` equivocating voters. Strict majority at
  odd `V` tolerates `f = 0`, so **one** equivocating voter of three splits permanently
  (`CorrectedVoteEquiv`, simulate), and the harm reaches parties two tally hops from the cheat —
  remote parties included (`ContainN5Equiv`, `Containment`/`EdgeContainment` violated, simulate).
  Below the budget: at worst a stall (R20 holds there — `CorrectedRefusalSplit`, exhaustive).
- **commit-wins — no, among honest parties the proof can reach.** The disagreement still arises
  but is **transient**: it heals to commit — exhaustive on the kernel (`CommitWinsConverge`,
  `ConvergesCommit`), argued + probed on the equivocation topologies (`CommitWinsVoteEquiv`,
  `CommitWinsContainN5`: `ProbeNoFlip` violated shows the flip really fires there, `CommitStable`
  holding shows the healed state never regresses). The permanent residue is exactly **who the
  proof cannot reach**: a **crashed party** (`CommitWinsCrashHeal`'s scratch `ConvergesCommit`
  run is VIOLATED by design — the lasso's crashed `A` stays void while live `B` holds commit;
  `CommitWinsN5Crash.ProbeNoCrashShort` is the same shape at N = 5) and a **segment behind two
  cuts** (`CommitWinsTwoCuts`: with `B` and `E` down, **`C` and `D` — by name — are who end
  short**, voided while `A` holds commit; the stranded pair stays consistent with *each other*).
  One stopped node strands no one — a ring routes around it (`CommitWinsN5Crash`, bounded);
  stranding a segment needs two cuts.
- **void-wins mirror — dual.** The same race heals to **void** (`VoidWinsConverge`, exhaustive);
  the residue dualises — a party that crashes off the *commit* side of a deciding void stays
  committed while the survivors void.

### Which outcome can reverse?

- **current / corrected: none.** `Finalize` writes from `"pending"` only (the `releaseOnce`
  lock); no action rewrites a decision. That finality is not a free good — it is exactly what
  makes the splits above *permanent* (C8 bought at the price of C5/R20 under equivocation).
- **commit-wins: void→commit only.** `CommitStable` holds in **every** commit-wins run that
  checks it — exhaustive on three kernels (`CommitWinsConverge`, `CommitWinsCrashHeal`,
  `CommitWinsHonestRefuse`), bounded + simulate on the nine larger topologies — the mutant check
  shows the property has teeth, and the `ProbeNoFlip` family shows the void→commit direction
  genuinely fires. (`CommitWinsStalemate`/`CommitWinsBreakSilent` form no proof, so no flip can
  arise there; they check `Atomicity`/`VoidSafety` in its place.) No action re-opens a commit.
- **mirror: commit→void only.** `VoidStable` holds on `VoidWinsConverge` (exhaustive), and the
  scratch `CommitStable` check there is genuinely **violated** — commits really do reverse under
  the mirror, confirming the asymmetry is the rule's, not the model's.

### What a flip costs a cheater — and when it can land

The flip under commit-wins and the permanent split under corrected are **the same event at the
same price**: a transient void overturned by a commit proof needs opposite deciding counts to
form in two views, which is 13.41 bound 2's budget —
`f_flip = max(0, CommitNeed + VoidNeed − V)` equivocating voters. Commit-wins does not make the
cheat cheaper; it changes what the cheat buys (a late uniform commit instead of a permanent
split).

| Rule `(CommitNeed, VoidNeed)` over V | `f_flip` | Flip shown / excluded |
|---|---|---|
| (1,1) over V = 2 | **0** — the honest deadline race alone flips | `CommitWinsConverge` (exhaustive; no cheat in the config) |
| strict majority (2,2) over V = 3 | 1 | `CommitWinsVoteEquiv` (bounded; `ProbeNoFlip` + `ProbeNoByzPivotFlip` violated) |
| strict majority (3,3) over V = 5 | 1 | `CommitWinsContainN5` (bounded; `ProbeNoFlip` violated) |
| sole voter (1,1) over V = 1 | 1 — the cheater's lone `C` decides | `CommitWinsSoleRefereeEquiv` (bounded; `ProbeNoByzOnlyQuorum`) |
| hardened (3,2) over V = 3 | **2** — so `f = 1` shows **no flip** | `CommitWinsAsymmetric` (arithmetic `3 + 2 = 5 > 3 + 1`; `ProbeNoFlip` **not** violated over 18.7 M simulated states — corroboration; the arithmetic is the proof) |

Three qualifications:

- **The overturned void was never conjured from silence.** `VoidSafety` holds in every
  commit-wins run, so each provisional void lock carried a genuine deciding `NC` count (the
  cheater's own `NC` face may be in it). The flip's precondition is the honest-looking split —
  a cancellation that, on the vote evidence held, was legitimately settled.
- **The cheater chooses *when*.** Any `Refinalize`-enabled state proves the quorum-completing
  signature arrived *after* the void lock; pinned to a withheld byzantine `C` face
  (`CommitWinsVoteEquiv.ProbeNoByzPivotFlip`) and with **no fairness on byzantine actions**, the
  reveal can wait arbitrarily — the lift can look cancelled for as long as the cheat likes, then
  turn committed. This **late-flip / overlift exposure** is the one new cost commit-wins
  introduces, and it is what motivates `tallynet-formal-recovery` (13.488). Whether capacity
  freed by an apparent void gets re-lent in the meantime is **value-layer reasoning this model
  does not carry** — the model shows the timing power, not the monetary damage.
- **A dishonest voter *majority* is a different animal.** Two of three voters force a uniform
  outcome — and its timing — under commit-wins, where corrected hands the same pair a permanent
  split or a stall (`CommitWinsTwoByzVoters` + its corrected-rule contrast, `Atomicity`
  violated). That power is lift-model **C6** verbatim (voters are the exception), not a
  commit-wins regression; commit-wins only converts the majority's split into forced-but-uniform.

### What still gets stuck

**Closed form first.** Under corrected's "neither" accounting the void count is
`|NCset \ Equiv| = |NCset \ Cset|` — the **identical function** commit-wins uses
(`VoidCountCW`). The commit counts differ: commit-wins counts `|Cset|`, corrected counts
`|Cset \ Equiv| ≤ |Cset|`. So any held set pending under commit-wins is pending under corrected:
**stuck(commit-wins) ⊆ stuck(corrected)** (a per-held-set, classifier-level inclusion — the two
rules' *reachable* held sets are not identical, since a flip disables the vote guards),
strictly smaller exactly where an equivocator's `C` was pivotal — witnessed: the same held set that corrected classifies pending forever locks
commit under commit-wins (`CommitWinsAsymmetric.ProbeNoHealedStall`,
`CommitWinsTwoByzVoters.ProbeNoFullViewStall`). Everything honest is unchanged: honest vote ties
(`CommitWinsMixedVoters.ProbeNoTie`, the 1–1 stall), the honest deadline-race stalemate
(`CommitWinsStalemate`, `Resolves` fails, exhaustive), the silent voter
(`CommitWinsBreakSilent`, exhaustive) — commit-wins only privileges a commit proof that *forms*.
And an **honest refusal yields all-void under every rule** — no proof forms, nothing to flip,
nobody short (`CommitWinsHonestRefuse.RefusalBlocksCommit`, exhaustive; under current the refusal
also voids, just without a vote behind it — the `VoidSafety` finding).

Cells over the 13.41 spine (strict majority at `V = 1..5`, plus the one- and two-referee cells);
as in the 13.41 table, a cell without a run is marked **closed-form**:

| Cell | Stuck under corrected | Under commit-wins | Backing |
|---|---|---|---|
| V = 1, (1,1) sole voter/referee | voter silent before voting → everyone pending forever | unchanged (no `C` face exists to privilege) | `RefereeSilent` + `StallPermanent` (exhaustive, corrected); carry-over closed-form |
| V = 2, (2,2) strict = unanimity | honest 1–1 tie; a silent voter blocks both quorums | unchanged | `CommitWinsStalemate` / `CommitWinsBreakSilent` (exhaustive); `CommitWinsMixedVoters.ProbeNoTie` (bounded) |
| V = 3, (2,2) strict majority | no full-turnout honest stalemate (sum `4 = V + 1`, bound 3); pends only while votes are missing; an equivocator-pivotal view pends forever | the equivocator-pivotal view **commits** instead — strictly less stuck | closed-form (`|Cset| ≥ |Cset \ Equiv|`); the pivotal heal witnessed at (3,2) |
| V = 3, (3,2) hardened | honest stalemate reachable (sum `5 = V + 2`) **and** the equivocator-erased stall | honest stalemate survives (`ProbeStalemateCW`); the equivocator-pivotal stall heals (`ProbeNoHealedStall`) | `CommitWinsAsymmetric` (bounded) |
| V = 4, (3,3) strict majority | honest 2–2 stalemate possible (sum `6 = V + 2`) | unchanged (a tie forms no commit quorum to privilege) | **closed-form only** |
| V = 5, (3,3) strict majority | no full-turnout honest stalemate (sum `6 = V + 1`); missing votes pend | equivocator-pivotal views commit | **closed-form only** |
| two referees, (2,2) | a 1–1 referee race stalls everyone | unchanged | `TwoRefUnanimity` (corrected, bounded); carry-over closed-form |
| two referees, (2,1) | decides void, or stalls when the commit-blocking referee is silent | unchanged while honest; the `f = 1` referee split becomes a transient heal | closed-form (13.485 cells); flip budget `2 + 1 − 2 = 1` |
| two referees, (1,1) | never stalls — **splits** on the honest race instead | still never stalls; the split heals to commit | `TwoRefWeakDeadline` (corrected split, simulate); `CommitWinsConverge` is the same (1,1)-race shape (exhaustive) |

### The mirror's decision content (reported, not decided)

The duality is a **vote-layer swap** — `C ↔ NC`, commit ↔ void, `CommitNeed ↔ VoidNeed`,
`Refinalize ↔ RefinalizeVoid` — and at that layer it is exact: `VoidWinsConverge` (exhaustive)
heals the identical race to void with `VoidStable`/`EdgeNoClobberVoid`/`CommitSafety` holding,
and the teeth check shows commits genuinely reverse there. It is **not total**:
`PromiseComplete` stays on the **commit** side in both rules (a commit needs every promise; a
void never does), so promise-layer results do **not** map across — `RefusalBlocksCommit` and the
self-proving *commit* block of R25/R26 have no void-side duals, and a "void proof" is a deciding
`NC` count alone, with no promise-completeness check behind it.

What the choice means one layer up — laid side by side for the doc owners, not picked here:

- **commit-wins:** the payee is paid once any valid commit proof exists, however late it
  surfaces. Cost: a lift the honest side has long treated as **cancelled can turn committed
  late** — the overlift / late-flip exposure above, timed by whoever withheld the pivotal `C`.
- **void-wins:** a cancellation, once decided, sticks. Cost: a **payment can be cancelled
  late** — a lift a party treated as delivered can be pulled back when a deciding void count
  surfaces (the mirror's teeth check is that reversal, witnessed).

### Transient vs permanent — which formalisation carries each claim

`Atomicity`/`Containment`/`EdgeAtomicity` as plain **state invariants are the wrong tool** under
commit-wins and void-wins: the transient disagreement is the state the rule admits and then
heals, so a state invariant would "fail" on behaviour that is working as designed. They are
checked only in the two **no-flip cells** (`CommitWinsMixedVoters`, `CommitWinsAsymmetric`),
where the flip law is unsatisfiable and the reachable graph provably equals corrected's — there
they are sound, and hold. Everywhere else the claim is quiescent ("permanently split" vs
"transiently split"), carried per claim by:

- **Eventually-always / leads-to on exhaustible kernels** (the (a)-style formalisation):
  `ConvergesCommit` (`CommitWinsConverge`), `LiveAgree` (`CommitWinsCrashHeal` — disagreement
  among non-crashed honest parties is always temporary), `ConvergesVoid` (`VoidWinsConverge`).
  All exhaustive, no constraint.
- **Mechanism argument + probes on the big topologies**: `CommitWinsVoteEquiv`,
  `CommitWinsContainN5` (convergence argued from the kernel's checked mechanism, grounded by
  `ProbeNoFlip` + `CommitStable`); `CommitWinsN5Crash` (containment at quiescence **argued** —
  the `ProbeNoCrashShort` shape lies past the BFS frontier, reached only by deep simulation);
  `CommitWinsLinear` (`IntermediaryAgrees`/`ConvergesCommit` were **not kept as checked
  properties** — the liveness run is past the 13.46 wall, so the cfg is demoted to safety and
  the transitive claims are argued, grounded by `ProbeNoEdgeSplit`/`ProbeNoIntermediaryFlip`).

The **intermediary claim** is the linear route's anchor: one held proof settles **both** of a
party's tallies in one atomic step (`Finalize`/`Refinalize` write every incident edge), so the
party charged on one tally and collecting on the other can never be caught permanently between
them (`CommitWinsLinear`) — **C5 at the single-party seam, by R25's mechanism** (any holder of
the deciding block records it on both of its tallies). Who the proof *reaches* is the R26–R29
delivery question (§ Spreading the result: R26 the block proves itself, R27 bound to propagate,
R28 obliged to answer, R29 may answer): the commit-wins runs use the broadcast `Push`
over-approximation, so their stranding residues are conservative — a crashed party or a
twice-cut segment stays short **even with every message path open**; under the real tiers the
R28/R29 answer paths are what a recovery design has to lean on. One residue sits below the
decision layer: a vanished partner's **voided shared record stays void in-model while the live
partner holds the self-proving commit proof** (`CommitWinsCrashHeal` module comment) — what the
holder can do with that proof against a vanished partner is `tallynet-formal-recovery`'s
subject, reported here, not modelled.

### Bearing, by id

**C8** — under current/corrected an invariant (and violated at/above the f-budget); under
commit-wins traded to a convergence guarantee: transiently violated by design, permanently
restored wherever the proof can travel. **C5** — same trade at remote parties
(`CommitWinsContainN5` heals what `ContainN5Equiv` breaks); the residue (crash, two cuts) is a
reachability failure, not a settlement-rule failure. **C6** — untouched: a dishonest voter
majority keeps its full power under every rule (`CommitWinsTwoByzVoters`); a silent deciding set
still stalls (`CommitWinsBreakSilent`). **C13** — untouched: both stalemate lassos survive
commit-wins verbatim (`CommitWinsStalemate`/`CommitWinsBreakSilent`). **R20** — "at worst stall,
not split" holds under corrected only below the f-budget; commit-wins re-reads it as "at worst
*transiently* split, then commit" above the budget. **R24** — exclusivity is relaxed in exactly
one direction (void→commit under commit-wins, commit→void under the mirror), never both.
**R25/R26** — the mechanism doing the healing: the self-proving block binds both of a holder's
tallies whenever it arrives. **R27–R29** — the delivery tiers that decide who the proof reaches,
hence who the residue is. The model tests and reports; `docs/lift-model.md` is not edited.
