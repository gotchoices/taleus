# TallyNet formal settlement model

A TLA+ model of the lift **settlement phase** at the level of signed facts — which signed
faces (`P` promise, `NP` refusal, `C` commit-vote, `NC` void-vote) each node holds, and what
each node has irrevocably finalised. No route discovery, no value arithmetic, no cryptography:
"unforgeable" is structural (no action can create a face bearing another node's signer id).
The settlement rule mirrors the **code as it runs today** (`src/consensus/participant.ts`
`getRecordState` :655-730), and the
finalisation lock mirrors `releaseOnce` (:884-905): first finalisation wins, a later-arriving
refusal never flips a locked decision.

The **settle threshold is two absolute vote counts**, one per side: `CommitNeed` distinct commit
votes settle a commit, `VoidNeed` distinct void votes settle a void — `SettlesCommit(count)` /
`SettlesVoid(count)`, each simply `count >= need`, with `1 <= need <= Cardinality(Voters)` and
**no strict-majority floor**. Symmetric counts `CommitNeed = VoidNeed = floor(V/2)+1` reproduce
the code's `settlesUnder` 1/2 strict majority (`src/discovery/types.ts`) *exactly*: that is how
every checked config below is wired (N=1→1, N=2→2, N=3→2, N=4→3), so the change is
behaviour-preserving and every recorded verdict — including the deferred exhaustive reruns under
§ Findings — stands unchanged. The counts can *also* express rules `settlesUnder` cannot:
**asymmetric** (`CommitNeed # VoidNeed`) or **sub-majority** (e.g. 2 of 4 voters) — the degrees
of freedom the 13.41 voting-rules sweep uses to exhibit a rule that fails `Atomicity`
(`CorrectedSubMajority`, § Findings).

- `Settlement.tla` — the generic module: constants, actions, the settlement classifiers and
  invariants. **The rules are parameterised**: the `RefusalRule` constant selects the
  classifier the actions use — `"current"` is `ClassifyCurrent` (the code as it runs today,
  any-`NP`→void checked first), `"corrected"` is `ClassifyCorrected` (`docs/lift-model.md`
  R20/R23/R24: a refusal is grounds for the voters to cancel, settlement only by a deciding
  majority), `"commitwins"` is `ClassifyCommitWins` (13.486, plan 13.487's candidate
  trial-settlement rule: commit checked first, a voter's `C` counts even beside its `NC`, and
  void is **provisional** — the `Refinalize` action, enabled only under this rule, re-locks a
  void-decided node to commit when a commit proof reaches it), and `"voidwins"` is
  `ClassifyVoidWins` (13.487, the commit-wins **mirror** used as a duality check: void checked
  first and permanent, commit provisional via the `RefinalizeVoid` action — enabled only under
  this rule — which re-locks a commit-decided node to void when a deciding void count reaches it;
  the duality is not total, as `PromiseComplete` stays on the commit side in both rules).
  `AllowHonestRefuse` gates the `HonestRefuse` action (R21 / the originator abort).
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
  `Voters = Participants = {A,B,C}`, `Byzantine = {C}`, symmetric counts
  `CommitNeed = VoidNeed = 2` (the 1/2 strict majority over 3 voters), no
  crashes, no message loss, no byzantine vote equivocation, deadline beyond the tick horizon —
  and differ only in the rule and the honest-refusal toggle:
  - `SettlementRefusalSplit` — current rule, no honest refusal (13.1's witness; must fail).
  - `CorrectedRefusalSplit` — corrected rule, no honest refusal (must pass).
  - `CurrentHonestRefuse` — current rule, honest refusal on (report what trips).
  - `CorrectedHonestRefuse` — corrected rule, honest refusal on (must pass).
  - `CorrectedVoteEquiv` — corrected rule, byzantine **vote** equivocation on (splits; run
    with `-simulate` — see its Findings entry).

  The 13.22 **breadth sweep** adds six corrected-rule configs that vary the topology, the
  voter mix and the fault instead (all symmetric majority counts `= floor(V/2)+1`, all checking
  the same four invariants; see § Findings → *13.22 breadth sweep*):
  - `CorrectedSoleReferee` — ring `A–B–C`, `Voters = {R}`: one non-participant referee (V=1).
  - `CorrectedMixedVoters` — ring `A–B–C`, `Voters = {A, R}`: participant-voter + referee (V=2).
  - `CorrectedThreeReferees` — ring `A–B–C`, `Voters = {R1,R2,R3}`: three interchangeable
    referees (V=3), with `SYMMETRY Permutations({R1,R2,R3})` — the one sound symmetry set here.
  - `CorrectedN4` — ring `A–B–C–D`, all four participants vote (V=4).
  - `CorrectedCrash` — ring `A–B–C`, no byzantine node; `B` may crash at any point; deadline
    voting live (`TimeLimit = Expire = 1`).
  - `CorrectedLoss` — ring `A–B–C`, no byzantine node; any in-flight message may drop
    (`AllowLoss`); deadline voting live.

  The 13.41 **voting-rules sweep** adds three corrected-rule configs that vary the vote counts
  (`CommitNeed`, `VoidNeed`) and the voter-set size instead of the topology, to exhibit
  asymmetric, sub-majority and single-voter rules (see § Findings → *13.41 voting-rules sweep*):
  - `CorrectedAsymmetric` — ring `A–B–C`, `Voters = {A,B,C}`, asymmetric rule `CommitNeed = 3`
    (unanimous commit) / `VoidNeed = 2` (bare-majority void), one equivocating voter (`f = 1`):
    no split, but a reachable honest stalemate (`ProbeStalemate`).
  - `CorrectedSubMajority` — ring `A–B–C` (`C` byzantine) + two referees, `Voters = {A,B,R1,R2}`,
    sub-majority rule `CommitNeed = VoidNeed = 2` over `N = 4`, `f = 0`: the rule that fails
    `NotBoth` — `Atomicity` VIOLATED by the honest refusal race alone (run with `-simulate`).
  - `CorrectedSoleRefereeEquiv` — ring `A–B–C`, lone referee voter `R` byzantine and equivocating
    its vote (`Voters = {R}`, `N = 1`, `f = 1`): the single-point-of-trust split, `Atomicity`
    VIOLATED (run with `-simulate`).

  The 13.45 **containment sweep** adds two invariants and three corrected-rule configs on the
  **N = 5 ring** `A–B–C–D–E` (`Voters = Participants`, `Byzantine = {C}`) — the smallest ring
  where containment separates from atomicity: `C`'s direct tally partners are `B` and `D`
  (`ByzNbhd = {B,C,D}`), so `{E,A}` is the one tally edge **remote** from the byzantine node
  (at N ≤ 4 every edge touches the neighbourhood and the containment invariants pass vacuously
  — pinned per config by a startup `ASSUME`). `Containment` forbids a split in which either
  locking node is outside `ByzNbhd`; `EdgeContainment` is its shared-record view over
  `RemoteEdges` (see § Findings → *13.45 containment sweep*):
  - `ContainN5Promise` — promise equivocation only (`AllowVoteEquiv = FALSE`), strict majority
    `CommitNeed = VoidNeed = 3`: all six invariants hold (bounded).
  - `ContainN5Equiv` — vote equivocation on (`f = 1`), strict majority 3/3: `Atomicity` AND
    `Containment`/`EdgeContainment` VIOLATED — the split reaches the remote parties (run with
    `-simulate`).
  - `ContainN5Tolerant` — vote equivocation on (`f = 1`), hardened `CommitNeed = 4` /
    `VoidNeed = 3`: no split, containment restored; an honest stalemate is reachable and
    allowed (bounded).

  The 13.46 **liveness configs** check a temporal property instead of invariants: `Resolves`
  (every honest participant eventually finalises — lift-model C13) under `LiveSpec`
  (`Spec` + `Fairness`: weak fairness on every honest action and on per-target delivery to
  every honest node; byzantine nodes get **no** fairness). These run in **model-checking mode
  only** (`-simulate` cannot check temporal properties) and carry **no state constraint**
  (unsound with liveness), so they must stay tiny (see § Findings → *13.46 liveness*):
  - `LiveResolve` — ring `A–B–C`, no byzantine node, strict majority 2/3, deadline quiescent:
    `Resolves` must **hold** (exhaustive).
  - `LiveResolveRace` — ring `A–B`, no byzantine node, sweet-spot rule `CommitNeed = 2` /
    `VoidNeed = 1` (sum `N + 1`), deadline **live**: `Resolves` must **hold** (exhaustive) —
    the deadline race splits the voters and every full turnout still decides.
  - `LiveBreakSilent` — ring `A–B`, `Byzantine = {B}`, unanimity 2/2, deadline live:
    `Resolves` must **fail** — the lasso (the silent voter blocks both quorums forever) is
    the *witness* of C13's excluded no-majority case, not a bug.
  - `LiveStalemate` — ring `A–B`, all honest, unanimity 2/2 (sum `N + 2`, hardened past the
    13.41 sweet spot), deadline live: `Resolves` must **fail** — the lasso is C13's honest
    deadline-race stalemate, the documented price of `f ≥ 1` tolerance.

  The 13.47 **delivery-tier configs** run a different spec: `SettlementDelivery.tla` extends
  `Settlement` with a **directional, tiered** delivery model — `DPush` sends only along the
  directed `ResultEdges` (lift-model R27, the self-interest direction) and to published
  `ContactPoints` (R32), and `Pull` fetches a referee's or contact point's merged copy (R28/R32);
  `DSpec`/`DNext` swap `DPush` for the broadcast `Push` and add `Pull`. Three new constants
  (`ResultEdges`, `ContactPoints`, `AllowPull`) live in the new module so **no existing config
  changes**; `Settlement.tla` gains only the `HoldsOutcome(n)` observer (R26). All three configs:
  ring `A–B–C–D` oriented `A→B→C→D→A`, interior `C` may crash, `Byzantine = {}`, corrected rule,
  deadline quiescent (see § Findings → *13.47 delivery tiers*):
  - `DeliverSilentNoHelp` — push tier only (`AllowPull = FALSE`, no contact points): the silent
    `C` strands `D`; `RemoteStranded` (R31 as an invariant) holds **exhaustively**.
  - `DeliverSilentReferee` — pull on, referee voter `R` (also its published contact point):
    stranded `D` reaches the outcome by pulling `R` (bounded).
  - `DeliverSilentContact` — pull on, near-side voter `A` is a contact point, no referee:
    stranded `D` reaches the outcome by pulling `A` (bounded).

  The 13.48 **linear-lift configs** are the first to route a lift on a **linear** (payment)
  route `<<A,B,C>>` (`Polylines`) instead of a ring — the closing link `<<C,A>>` is a payee→payer
  message path, **not** a tally, so `TallyEdges = {{A,B},{B,C}}` (one edge fewer than a ring),
  pinned by a startup `ASSUME` (see § Findings → *13.48 linear lift*):
  - `LinearBasic` — `Settlement` companion; the linear counterpart of `CorrectedRefusalSplit`
    (corrected rule, `Byzantine = {C}`, strict majority 2/2): all six invariants hold (bounded;
    exhaustive deferred).
  - `LinearSilent` — `SettlementDelivery` companion; payee `C` sole voter, silent interior `B`,
    result routed `C→B→A` "back along the route": `PayerStranded` (R31's linear half) holds
    **exhaustively**, and the two R5 tiers — payer stranded with no help, payer reaches the
    outcome by pulling contact point `C` — are each a `Probe*` witness.

  The 13.485 **one-honest-referee safety configs** check the single-trusted-referee arrangement
  (`Voters = {R}`, one honest decider off the route, `CommitNeed = VoidNeed = 1`) with the
  participants hostile — the safety half of the trusted-referees work (see § Findings → *13.485
  trusted referees — one honest referee, safety*):
  - `RefereeTwoByz` — ring `A–B–C`, `Byzantine = {B,C}` (two promise-equivocators), message loss
    on, deadline live: `VoidSafety`/`EdgeAtomicity` hold; `Atomicity` is near-vacuous here (one
    honest participant).
  - `RefereeTwoByzN4` — ring `A–B–C–D`, `Byzantine = {B,D}`, **two honest** participants `A,C`:
    the non-vacuous "honest participants never split" result.
  - `LinearReferee` — linear `⟨A,B,C⟩`, `Byzantine = {C}` (payee): the ordinary-payment case, all
    six invariants.

  The 13.485 **two-referee configs** compare three two-voter rules on a ring `A–B–C` with
  `Voters = {R1, R2}` (both off the route), corrected rule, to show which rule lets two referees
  split the participants, which only stall, and who is affected (see § Findings → *13.485 trusted
  referees — two referees*):
  - `TwoRefUnanimity` — `(CommitNeed, VoidNeed) = (2,2)`, both referees honest, `Byzantine = {C}`
    (promise-equivocating participant): no split, a 1–1 referee split **stalls** everyone.
  - `TwoRefWeakDeadline` — `(1,1)`, `Byzantine = {}` (all honest), deadline live: an honest deadline
    race **splits** two honest participants with **no malice** (`Atomicity`/`EdgeAtomicity`).
  - `TwoRefAsymEquiv` — `(2,1)`, `Byzantine = {R2}` (one equivocating referee), `AllowVoteEquiv`:
    the equivocating referee **splits** the participants.

  The 13.486 **commit-wins configs** exercise the third `RefusalRule` value, `"commitwins"`:
  once any party holds a valid commit proof (every promise plus a deciding count of `C`
  signatures), that commit stands — a party that had already recorded void moves to commit when
  the proof reaches it (`Refinalize`), and no commit, once recorded, ever reverses
  (`CommitStable`, an action property). These configs deliberately do **not** check
  `Atomicity`/`Containment`: the transient disagreement is exactly the state the rule admits
  and then heals, and the healing claim (`ConvergesCommit`, a leads-to) replaces them. They
  also carry **no `ExploreFrontier` constraint** — its soundness argument assumes decisions
  freeze once made, which `Refinalize` breaks (see § Findings → *13.486 commit-wins*):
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
  (`"voidwins"`) as a duality check (see § Findings → *13.487 commit-wins analyses + void-wins
  mirror*). All use `RefusalRule = "commitwins"` except `VoidWinsConverge`; none check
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

  The 13.488 **recovery module** (`Recovery.tla`, `EXTENDS Settlement`) adds the fourth
  settlement candidate as a *layer*, not a classifier arm: commit-wins chits plus an
  append-only recovery chit (one new variable, `recov`; every inherited action wrapped
  with `UNCHANGED recov`) that lets a holder with proof of equivocation reverse the value
  of the tallies on the **payer's side of the equivocator**, payer-first, stopping at the
  cheater. Derived value layer (`Giver`/`Receiver`/`Bal`/`Intended`), proof knob
  (`RecoveryProof`), positional reversible set (`XStar`/`ReversibleEdges`/`WaveReached`),
  and `RSpec` over `varsR`. Configs (see § Findings → *13.488 recovery* and its subsections):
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
    definition override: configs without a referee never mention it).

  The 13.489 **payee-decides configs** check the simplest settlement rule — the payee is
  the **only** voter (`Voters = {payee}`, `CommitNeed = VoidNeed = 1`) and **no clock
  voids the lift** (`Expire > TimeLimit`), R24's single-voter exception taken at face
  value — on the linear lift `⟨A,B,C,D⟩`, commit-wins base (see § Findings → *13.489
  payee decides*):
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
    payee forfeits (see § Findings → *13.4891 payee decides + referee timekeeper*).
  - `PayeeRefereeFrozenFix` — 13.48954, the frozen-wave fix on the same module: a
    receipt+expired pair from one referee is self-proving byzantine evidence and licenses
    honest parties to **finish** a frozen unwind (`FinishFrozenWave`, switch-gated,
    default off); § 13.4892's one theft collapses to walk-away (see § Findings →
    *13.48954 silence — frozen-wave fix*).

  The 13.4895 **silence module** (`Silence.tla`, `EXTENDS Recovery`) models the
  timeout-and-recover rule for a lift that goes silent: a three-kind append-only per-tally
  chit `ledger` (`orig` / `reverse` / `reassert` — the `RecoveryDoubleReverse` shape, kind
  set widened), a **local, per-tally timeout licence** (`AttachTimeout`: the giver of a
  still-unratified tally, past its own deadline, attaches the reversing chit — no referee,
  no offender boundary; the repair boundary is *emergent*), re-assertion on late commit
  (`FinalizeS`/`RefinalizeS` append `reassert` when a commit lands on a reversed tally —
  commit outranks timeout), and the ledger-derived value layer
  (`RuleEffectS`/`BalS`/`ConvergesS`).  Configs (see § Findings → *13.4895 silence*):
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
    (see § Findings → *13.48953 silence — overlift*).

  The 13.48961/13.48962/13.48963 **local-lift module** (`Local.tla`, `EXTENDS Recovery`)
  models layers L0–L2 of
  the local-lift candidate (plan 13.4896): the payee the **only** outcome signer, plus a
  **two-party timeout release** — a three-kind append-only per-tally chit `rel`
  (`orig` / `release` / `reassert`, the `Silence.tla` ledger shape with the **opposite
  ranking**: `RuleEffectL == HasOrigL ∧ ¬HasReleaseL` — release wins, a late commit never
  revives a released tally, which is `RecoveryDoubleReverse`'s rule renamed; that opposition
  is why this extends `Recovery` directly, not `Silence`), the release action
  (`SignRelease`: only the tally's **receiver**, past `Expire + Grace`, on a still-unratified
  tally, not itself holding the commit proof; no wave order — releases are independent
  two-party acts), and the optional honest ordering `SeekFirst` (a receiver may release its
  giver only once its own give-tally is released or committed).  `reassert` is in the kind
  set but never produced in L0 or L1 (the L2a re-assertion below is its only producer).
  **Layer L1 (13.48962), the carried release**, lives in the same module behind two
  overridable definitions (`CarriedRelease` / `CarryOrdered`, default FALSE/TRUE — the
  `Recovery.Nominator` precedent, so no L0 `.cfg` changes): `CarryRelease` (rule 5+ — a
  party that has SEEN a release on its own receive-tally appends a giver-signed release to
  its own give-tally unilaterally and queues a token to its partner) plus a held-visibility
  token layer (`rheld`/`rnet`, `SeenRelsL = chits-you-signed ∪ tokens-delivered`; every
  carry-licence read goes through it, never god's-eye — the `PayeeReferee` receipt NOTE
  done right this time) and the re-gossip pair `PushReleaseL`/`DeliverReleaseL` (Push /
  Deliver's shape on the release layer).  Configs (see § Findings → *13.48961 local lift —
  L0* and *13.48962 local lift — L1*):
  - `LocalConverge` — all-honest payee-decides base `⟨A,B,C,D⟩`, clock live
    (`Expire 1 + Grace 0 < TimeLimit 2`): convergence, the release/commit race, the skew
    strand; `LocalEarlyVoid` (a probe cfg over it) is the payee's early-void ending.
  - `LocalBreakSilent` / `LocalTwoBreaks` — one break `⟨A,B,C,D,E⟩` (`Crashed = {D}`) and
    two (`{B, D}`, honest C isolated between them): who is short, and what stays locked.
  - `LocalDropAfterRelease` — the party that both signs and gets a release (`Crashed = {B}`)
    goes dark on either side of its own release: which stranding is repairable.
  - `LocalCircular` — the ring `⟨A,B,C,D,E⟩`, originator = payee: the harm is
    route-shape-independent.
  - `LocalDirectOff` — the payee→payer direct channel OFF (`OffSpec`: directional push back
    along the route, no closing-link edge): the payer stranded on knowledge AND capacity.
  - `LocalBreakSilentWitness` / `LocalTwoBreaksWitness` — scratch-only steered witness
    generators for the two deep short endings (the `SilenceTwoCutsWitness` technique;
    never verdict carriers).
  - **L1 (carried release)**: `LocalCarriedPayee` — the all-honest carried base
    (`LocalConverge` constants, carry armed; also the carrier for the five L1 vacuity
    probes and the `CarryOrdered = FALSE` sweep legs); `LocalCarriedConverge` /
    `LocalCarriedTwoBreaks` — one break and two, carry armed (the direct contrasts to
    `LocalBreakSilent` / `LocalTwoBreaks`: who the wave repairs, where the loss parks);
    `LocalCarriedDropMid` — the carrier drops mid-wave (does the handoff survive?);
    `LocalCarriedCircular` — the ring with **no** crash (deliberate deviation from
    `LocalCircular`: isolates the wrap-around; commits the rest law `RingCarriedEvenL`);
    `LocalCarriedDropMidWitness` — scratch-only steered generator for the
    loss-ends-at-the-dropout ending.

  **Layer L2 (13.48963), the confirmation**, same module, three more overridable
  definitions — `ConfirmRace ∈ {"none","L2a","L2b"}` (default `"none"`, which keeps every
  L0/L1 config byte-identical), `AllowLift2L` (default FALSE) and `BoundL` (the
  per-partner credit limit, 1) — and four more variables, all frozen with the switches
  off: `conf` (the payer's one-bit signed confirmation, rule 6 — `SignConfirm` enabled
  only once the payer's own give-tally is orig-good with no release), `cheld`/`cnet` (the
  confirmation's held-visibility transport, `PushConfL`/`DeliverConfL` —
  `SeenConfL(n) = signed-by-n ∨ delivered-to-n`, never god's-eye), and `lift2` (the
  abstract capacity reuser: `SilenceOverlift.tla`'s H1 layer adapted — derived
  `Exposure1L`/`Exposure2L`/`ReservedL` against `BoundL`, honest-discipline guards on both
  promise arms).  `ConfirmRace = "L2a"` arms `ReassertL` — a receiver that has SEEN the
  confirmation re-asserts its released-but-ratified receive-tally, producing the ledger's
  third kind (`RuleEffectL` gains the `∨ HasReassertL` arm: confirmation outranks release
  outranks unconfirmed commit); `"L2b"` arms the confirmation as **value-inert**
  information (the L0/L1 release-wins ranking stands).  Configs (see § Findings →
  *13.48963 local lift — L2*):
  - `LocalConfirmPaid` — the all-honest L2a base (`LocalCarriedPayee` constants + the
    confirmation; also the carrier for most L2 vacuity probes, the `"none"` byte-identity
    twin and the `Grace 1` boundary leg); `LocalConfirmRaceA` / `LocalConfirmRaceB` — the
    **comparison pair**: same constants, `lift2` armed, one per resolution (L2a pays in
    overlift, L2b in ship loss); `LocalConfirmPartial` — one break `⟨A,B,C,D,E⟩`
    (`Crashed = {D}`, plus the `{A}` lost-confirmation leg): the confirmation-race resting
    states; `LocalConfirmN5` — five nodes all honest (the remote clash);
    `LocalConfirmCircular` — the ring (the polyline shield's deliberate counterexample);
    `LocalConfLostWitness` / `LocalBlindConfirmWitness` — scratch-only steered witness
    generators (never verdict carriers).

  **The adversarial layer (13.48964)**, same module: five more overridable switches,
  default FALSE (`ByzQuietCommitOn` / `ByzEarlyReleaseOn` / `ByzFalseCarryOn` /
  `ByzBlindConfirmOn` / `ByzReassertOn`), arming five switch-gated byzantine actions
  (`ByzQuietVote` — sign C into your own held set, broadcast nothing; `ByzEarlyRelease` —
  the false "it timed out"; `ByzFalseCarry` — an ungrounded giver-signed carried release;
  `ByzBlindConfirm` — the rule-6 confirmation with no edge guard; `ByzReassert` — the
  byz-timed re-assertion, which *carries* its licensing confirmation to the tally's giver
  — see the carriage NOTE at `ReassertL`).  Guards model only what the direct partner can
  verify on the shared two-party record (form: whose signature, is the tally ratified, is
  the chit single); the unverifiable licence guards are dropped, and that unverifiability
  is itself a finding (C9).  Withholding needs no action at all — Push/Deliver are
  optional, and every honest duty is honesty-gated, so a byzantine node simply *lacks*
  it.  A value layer over the ledger (`BalA`, = `BalL` wherever recovery is quiet, with
  the **tested** cross-licence ranking: a recovery chit outranks everything on its tally,
  reassert included — reported, not decided), the structural walk-away ceiling
  `UnitRangeA` (`BalA ∈ −1..1` in every reachable state), rest laws with the honest
  carve-out (`CarryRestA`, `CarriedContainmentA`, `RingCarriedEvenA`, `RecoveredEvenA`)
  and the attack-reachability probes (`ProbeNoByzChitA`, `ProbeNoLaunderA`,
  `ProbeNoBothFacesA`, `ProbeNoFullRecovA`, `ProbeNoStuckLiveRefuserA`,
  `ProbeNoCleanUnshippedA`, `ProbeNoByzTimedOverliftA`).  Configs — seven single-cheat /
  one-coalition wrappers plus three collusion/circular wrappers, each pinning its
  topology, `ByzNbhd` and (honestly) `RemoteEdges`, with per-instance coalition ceilings
  defined in the wrapper (see § Findings → *13.48964 local lift — adversarial*):
  `LocalByzHideCommit`, `LocalByzRelayHide`, `LocalByzFalseSilent`,
  `LocalByzRefuseRelease`, `LocalByzNoConfirm`, `LocalByzTerminusDouble`,
  `LocalColludePayeeW`, `LocalColludeUV`, `LocalColludePayerPayee`, `LocalByzCircular`.

  Each breadth config also defines `Probe*` operators: deliberately FALSE "invariants" whose
  violation trace, checked from a scratch `.cfg` in `-simulate` mode, *witnesses* that an
  outcome is really reachable (vacuity check — a config in which nothing settles would pass
  the four invariants for the wrong reason). They are not referenced by the committed `.cfg`s.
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
(resume an interrupted run with `-recover states/<id>`). The same goes for every 13.22 breadth
config (`CorrectedSoleReferee`, `CorrectedMixedVoters`, `CorrectedThreeReferees`,
`CorrectedN4`, `CorrectedCrash`, `CorrectedLoss`) — each adds a node, an action or a clock
tick over `CorrectedRefusalSplit` and is strictly larger than its 184.7 M distinct states, so
an exhaustive finish is a multi-hour batch job; use a **local-disk** `-metadir` and
`-fpmem 0.5` (see the `CorrectedHonestRefuse` finding for why).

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
`SettlesVoid(0)` is false, so the lock has no deciding majority behind it. The current rule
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
(archived at `/mnt/work/kyle/tlc/tlc-chr/26-12-07-02-58-43.329` on aries; that drive is a slow USB disk, so copy
`tlc-chr` to `/var/tmp/tlc/` first). It predates the `CommitNeed`/`VoidNeed` change to `Settlement.tla`, and resuming it
against the current module is untested:

```
java -XX:+UseParallelGC -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock \
  -checkpoint 10 -fpmem 0.5 -metadir /var/tmp/tlc/tlc-chr \
  -seed -8093431771482638050 -fp 49 -recover /var/tmp/tlc/tlc-chr/26-12-07-02-58-43.329 \
  CorrectedHonestRefuse.tla
```

or rerun fresh with the same flags minus `-seed/-fp/-recover` (~3.3 h to re-reach this point;
total plausibly 6–10 h). **Use a local-disk `-metadir`**: TLC's disk-backed fingerprint set
and state queue collapse to a tenth of their throughput on an NFS home directory — that, plus
`-fpmem 0.5`, is the difference between hours and days here, and 13.22's sweep will need the
same setup.

Bearing: same ids as `CorrectedRefusalSplit` (C8/C5, R20/R21/R24); R21's honest refusal and the
originator abort are exercised under the corrected rule with a byzantine equivocator in play.

### 13.22 breadth sweep — corrected rule across sizes, voter mixes and faults: NO VIOLATION (all bounded)

Six configs vary what the four corrected-rule configs above hold fixed. All use
`RefusalRule = "corrected"`, threshold `1/2` strict majority, `NetGC = TRUE`, the
`ExploreFrontier` constraint (crash-refined in `CorrectedCrash` — see its module comment), and
check all four invariants `TypeInvariant`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`.
**None found any violation.** None ran to exhaustion: each config's state space is strictly
larger than `CorrectedRefusalSplit`'s 184.7 M distinct (≈ 2.3 h), so — as with
`CorrectedHonestRefuse` — the exhaustive finishes are multi-hour batch jobs deferred
out-of-band, and every result below is **bounded**: a breadth-first chunk (TLC 2026.12.03,
8 workers, 4 GB heap, `-fpmem 0.5`, local-disk `-metadir`, `-checkpoint 5`, stopped clean at
~8.5 min) plus a random-trace pass (`-simulate`, trace depth cap 100, 8 workers, ~3–4 min)
checking the same four invariants. Depth context: every violation the *current* rule exhibits
on this family is shallow (`VoidSafety` at depth 4, `Atomicity` at depth 14 on N = 3), and
each BFS chunk cleared frontier depth 12–19 while the simulations sampled on past depth 60.

| Config | Route / V | Fault | BFS chunk: generated / distinct / frontier depth | Simulate: states / traces |
|---|---|---|---|---|
| `CorrectedSoleReferee` | N=3, V=1 (referee) | byz `C` | 174,686,149 / 34,209,342 / 15 | 41.2 M / 297,985 |
| `CorrectedMixedVoters` | N=3, V=2 (A + referee) | byz `C` | 167,428,326 / 35,465,622 / 15 | 26.6 M / 166,491 |
| `CorrectedThreeReferees` (SYMMETRY) | N=3, V=3 (referees) | byz `C` | 78,634,199 / 15,859,937 / 13 | 15.6 M / 24,829 (no-symm cfg) |
| `CorrectedThreeReferees` (no symmetry) | N=3, V=3 (referees) | byz `C` | 161,513,618 / 35,099,024 / 12 | — |
| `CorrectedN4` | N=4, V=4 (participants) | byz `C` | 148,373,071 / 35,165,079 / 16 | 23.0 M / 155,309 |
| `CorrectedCrash` | N=3, V=3 (participants) | crash `B`, deadline live | 154,388,456 / 39,019,915 / 19 | 28.1 M / 1,075,566 |
| `CorrectedLoss` | N=3, V=3 (participants) | drop any msg, deadline live | 194,836,803 / 32,156,408 / 19 | 29.8 M / 433,432 |

Reachability witnesses (each a `Probe*` violation trace found by `-simulate` against a scratch
`.cfg`, seconds each — so no row above is vacuously safe):

- `CorrectedSoleReferee`: commit AND void both settle participants — the referee really
  receives the promises over `Peers` and its lone vote really reaches and settles the ring.
  `SettlesCommit(1)`/`SettlesVoid(1)` hold and `SettlesVoid(0)` does not with V = 1: a single `C` commits, a single `NC`
  voids, no "majority of zero" (the degenerate-majority check). Bears on C6/C7 (one voter is a
  single point of trust) — reported, not judged.
- `CorrectedMixedVoters`: commit, void AND a mixed 1-commit/1-void vote state are all
  reachable; with V = 2 a strict majority is unanimity, and the 1–1 split settles neither
  (stays pending) — present in the checked graph with no invariant violation, i.e. a stall,
  not a split.
- `CorrectedThreeReferees`: commit and void both reachable — the byzantine *participant*
  equivocates `P`/`NP` but holds no vote, and the referees settle the ring purely on pushed
  promise evidence (the containment-relevant shape for 13.3).
- `CorrectedN4`: commit and void both reachable on the four-party ring. The module `ASSUME`
  pins `TallyEdges = {{A,B},{B,C},{C,D},{D,A}}` (ring closes `D→A`); TLC evaluates it at
  startup, so the runs above also prove the enumeration and `EdgeAtomicity` ranges over all
  four edges.
- `CorrectedCrash`: commit reachable; void-with-`B`-down reachable (crash before promising
  strands no one — the surviving voters deadline-vote `NC` and settle void); and a
  crashed-after-locking state reachable (`B` down with its decision set) — invariants hold
  across all three, so no crash timing produces a commit/void split.
- `CorrectedLoss`: commit and void both reachable with `Drop` enabled — loss only adds
  pending end states (starvation), never a split, and a locked decision never flips
  (`Finalize` writes from `"pending"` only; `EdgeAtomicity`/`VoidSafety` clean throughout).
  The matrix row has no byzantine node, so no `NP` exists to lose; a supplementary
  simulate-only pass on the same module with `Byzantine = {C}` substituted (scratch `.cfg`)
  checked the four invariants over 35.5 M states / 411,852 traces with loss + equivocation —
  no violation, so a dropped `NP` or vote also never flipped a locked decision there.
  Loss+byzantine has **no committed exhaustive config** (state explosion with no added safety
  coverage — the equivocation case is `CorrectedRefusalSplit`'s subject); noted as a gap.

**Symmetry reduction** (`CorrectedThreeReferees`): with `SYMMETRY Permutations({R1,R2,R3})`
TLC reached the depth-12 frontier with 2,175,854 distinct states; without, 13,826,987 —
≈ 6.3×, essentially the theoretical 3! = 6. Canonicalisation roughly halves raw throughput
(9.6 M vs 20 M states generated/min), so the net win at equal wall time is ≈ 2.2× distinct
states and one extra frontier level (13 vs 12). Verdicts agree (no violation) in both runs,
consistent with the referees being genuinely interchangeable; the exhaustive
same-verdict comparison is deferred with the runs themselves. Symmetry stays **referee-only**:
the ring is ordered and the byzantine node distinguished (participant symmetry is unsound —
13.1 finding).

**Deferred**: the six exhaustive finishes, out-of-band — rerun fresh per config, e.g.
`java -XX:+UseParallelGC -Xmx5g -cp ~/bin/tla2tools.jar tlc2.TLC -workers 8 -deadlock
-checkpoint 10 -fpmem 0.5 -metadir /var/tmp/tlc/<config> <Config>.tla` (local-disk `-metadir`;
plausibly 3–10 h each, going by `CorrectedRefusalSplit`/`CorrectedHonestRefuse`). The 13.1
tripwire (`Push` sends whole-`held` snapshots, so message variety grows with node count) is
confirmed as the driver: adding even one node (a referee or `D`) or one clock tick puts every
breadth config past agent-interactive size.

Bearing on `docs/lift-model.md` (within the stated bounds): **C8** — `Atomicity` checked,
N ≤ 4, V ∈ {1,2,3,4}, participant/referee/mixed voter sets, under equivocation, crash and
loss; **C5** — `EdgeAtomicity` checked, N ≤ 4 (all four N = 4 ring edges enumerated by
`ASSUME`); **R20/R24** and design.md "the voter model" — `VoidSafety` checked, N ≤ 4: every
void lock carries an `NC` majority in every run, including the V = 1 degenerate case
(`SettlesVoid(0)` false) and deadline voids under crash/loss; **C6/C7** — the V = 1 row is the
single-point-of-trust shape, reported above; **C11** — `CorrectedCrash`/`CorrectedLoss` keep
`Vote` un-clock-guarded alongside live `DeadlineVote`, the bounded-skew window, with no split.

### CorrectedVoteEquiv — corrected rule + byzantine vote equivocation: Atomicity VIOLATED

Scope caveat for every corrected-rule result above: all of them run with
`AllowVoteEquiv = FALSE`. Where the byzantine node is in `Voters` (every config except
`CorrectedSoleReferee`/`CorrectedThreeReferees`/`CorrectedCrash`/`CorrectedLoss`), it is a
voter that **never votes** — a silent voter, not an equivocating one. Their green verdicts
cover promise equivocation only.

Config: `CorrectedRefusalSplit` with `AllowVoteEquiv = TRUE` (ring `A–B–C`,
`Voters = {A,B,C}`, `Byzantine = {C}`, strict majority 1/2). Result (TLC 2026.12.03,
`-simulate -depth 60`, 4 workers): **`Atomicity` violated** in under a second (a few thousand
states; a ~30-step trace). BFS does not reach it within ~5 min (frontier depth 14), so the
config is run in simulation mode (the `.cfg` header says so).

The trace, condensed:

1. `C` equivocates its promise (`P` and `NP` as separate messages); `A`, `B` promise.
2. `B` receives `C`'s `NP` before the complete promise set → `RefuseVote(B)`: `B` signs `NC`
   (R20's honest voter behaviour).
3. `C` equivocates its **vote**: signs both `C` and `NC`, sent as separate messages.
4. `B` receives `NC_C`: `{NC_B, NC_C}` is a void majority (2 of 3) → `B` finalises **void**.
5. `A` receives `C`'s `P` (complete promise set) and `C_C`, votes `C_A`: `{C_A, C_C}` is a
   commit majority → `A` finalises **commit**.

This is the quorum-intersection bound, not a modelling artefact: a strict majority of 3 makes
commit and void quorums of 2 that overlap in exactly one voter. When honest voters are split by
the refusal race (the honest-voter race the lift model describes), a single equivocating voter
in that overlap completes both quorums. In general a split is prevented only when every commit
quorum and every void quorum share more voters than can equivocate
(`CommitNeed + VoidNeed − V > f`). Strict majority gives an overlap of 1 for odd V, so it
tolerates **f = 0** equivocating voters.

Bearing on `docs/lift-model.md`:

- **R20** ("at worst stall, not split"): holds only while no *voter* equivocates its vote. It
  fails when the equivocating participant is also a voter.
- **R24 / C8**: a "deciding majority" defined as a strict majority does not fix the outcome
  against one equivocating voter of three. The threshold rule must meet the intersection bound
  for the number of equivocating voters it claims to tolerate (the voting-rules sweep's subject).
- **C6 / C7** (the voter-majority harm exception; the voter-set acceptance test): the harm here
  comes from **one voter, a minority**, not a voter majority. The split edge `A–B` is between
  two honest parties, so this is also a **containment** breach (principle 5 / 13.3). The
  equivocation is attributable: `B` (and later `A`) holds both of `C`'s vote signatures.

Found by the 13.2 audit (orchestrator), not by the 13.2x tickets.

### 13.41 voting-rules sweep — asymmetric rules, small voter sets, and honest stalemate

This answers the three questions `docs/lift-model.md` **R24** leaves open — *may the commit and void
rules differ (asymmetric)? how do they behave for very small voter sets? when can they strand honest
voters in a stalemate?* — and ties them to **C13** (a fully-promised lift can break only when the votes
cast cannot reach a deciding majority, including "when the voting rules leave room for a stalemate among
honest voters split by the deadline race"). The sweep carries **two absolute vote counts**, `CommitNeed`
and `VoidNeed`, over `N = Cardinality(Voters)` voters, of which `f` are byzantine and equivocate their
vote (sign both `C` and `NC`). Three facts are arithmetic in `CommitNeed`, `VoidNeed`, `N`, `f`; each is
stated with its one-line proof and then confirmed by a small, enumerated set of TLC runs (not a config
per cell). **This model tests and reports; it does not decide, and `docs/lift-model.md` is not edited.**

**The three bounds.** Honest voters cast at most one vote face each (`Vote`/`RefuseVote`/`DeadlineVote`
all guard `~HasVoteFace`); under `equivocation = "neither"` a voter holding both faces is removed from
both tallies (`CommitCount = |Cset \ Equiv|`, `VoidCount = |NCset \ Equiv|`).

1. **Exclusivity (`NotBoth` / `Atomicity`): no single view holds both majorities iff
   `CommitNeed + VoidNeed > N`.** In any held set, `Cset \ Equiv` and `NCset \ Equiv` are disjoint
   subsets of the `N` voters, so `CommitCount + VoidCount ≤ N`. Both sides settling at once needs
   `CommitNeed + VoidNeed ≤ CommitCount + VoidCount ≤ N`; contrapositive gives the bound. (Independent of
   `f` — equivocators are removed from both counts, so they only lower the sum.) Bears on **C8**.
2. **Equivocation tolerance (no split): no two views hold opposite majorities iff
   `CommitNeed + VoidNeed − N > f`.** A split needs one node to lock commit and another to lock void; a
   commit quorum of `CommitNeed` and a void quorum of `VoidNeed` over `N` voters overlap in at least
   `CommitNeed + VoidNeed − N` voters (inclusion–exclusion). Each equivocating voter can sit in that
   overlap (its `C` face completing one quorum, its `NC` face the other); an honest voter cannot (it votes
   once). So the split is blocked exactly when the forced overlap exceeds the equivocator budget. The
   largest tolerated `f` is `CommitNeed + VoidNeed − N − 1`. This is the `CorrectedVoteEquiv`
   quorum-intersection bound, generalised. **Bound 1 is the `f = 0` case of bound 2.** Bears on **R20 /
   R24 / C8**.
3. **No honest stalemate at full turnout: a full honest turnout always decides iff
   `CommitNeed + VoidNeed ≤ N + 1`.** With all `N` honest voters voting, `c + v = N`. Neither side
   settles iff `c ≤ CommitNeed − 1` and `v ≤ VoidNeed − 1`, i.e. `N ≤ CommitNeed + VoidNeed − 2`. So a
   full-turnout honest stalemate exists iff `CommitNeed + VoidNeed ≥ N + 2`. Bears on **R24 / C13**.

**The headline (bears on R24 and C13).** Exclusivity (bound 1: `CommitNeed + VoidNeed ≥ N + 1`) **and**
no-stalemate (bound 3: `CommitNeed + VoidNeed ≤ N + 1`) force `CommitNeed + VoidNeed = N + 1`, which by
bound 2 tolerates only `f = 0`. To survive even one equivocating voter (`f ≥ 1`) a rule must set
`CommitNeed + VoidNeed ≥ N + 2`, which by bound 3 *necessarily* admits an honest-split stalemate (a full
honest turnout can leave both sides short). **You cannot have exclusivity, zero honest stalemate, and
`f ≥ 1` tolerance at once.** That is the plain answer to "when can the rules leave honest voters in a
stalemate": *exactly when the rule is hardened past `CommitNeed + VoidNeed = N + 1` (to `≥ N + 2`) to
tolerate an equivocating voter.* The stalemate C13 names and the equivocation tolerance R24 wants are the
same `+1` of slack, spent on one or the other — never both. Whether to spend it (how many equivocating
voters to tolerate, and the stalemate it costs) is a per-proposal choice for the participants (R18); the
model shows the tradeoff, it does not pick a point on it.

**Rule × N table.** `N = 1..5`, counts (not percentages). *Exclusive?* = bound 1; *max f* =
`CommitNeed + VoidNeed − N − 1` (bound 2; "none" = splits even at `f = 0`); *Stalemate?* = bound 3
(`CommitNeed + VoidNeed ≥ N + 2`). The **TLC** column marks cells an enumerated run confirmed (see the
config findings below); every other cell is **closed-form only** — the arithmetic bound stands, the
exhaustive confirmation is deferred exactly as the 13.22 exhaustive runs are.

| N | Rule | (Commit, Void) | sum | Exclusive? | max f tolerated | Stalemate possible? | TLC |
|---|---|---|---|---|---|---|---|
| 1 | sole voter / unanimity | (1, 1) | 2 | yes | 0 | no | ✓ `CorrectedSoleReferee` (f=0) · `CorrectedSoleRefereeEquiv` (f=1 split) |
| 2 | strict = unanimity | (2, 2) | 4 | yes | 1 (pure stall †) | yes | ✓ `CorrectedMixedVoters` (f=0, 1–1 stall) |
| 3 | strict majority | (2, 2) | 4 | yes | 0 | no | ✓ `CorrectedRefusalSplit` (f=0) · `CorrectedVoteEquiv` (f=1 split) |
| 3 | asymmetric (unanimous commit) | (3, 2) | 5 | yes | 1 | yes | ✓ `CorrectedAsymmetric` (f=1, no split + stalemate) |
| 3 | unanimity | (3, 3) | 6 | yes | 2 | yes | closed-form |
| 4 | strict majority | (3, 3) | 6 | yes | 1 | yes | ✓ `CorrectedN4` (f=0) |
| 4 | **sub-majority** | (2, 2) | 4 | **no** | **none (splits at f=0)** | no | ✓ `CorrectedSubMajority` (f=0 **SPLIT**) |
| 4 | asymmetric sweet-spot | (3, 2) | 5 | yes | 0 | no | closed-form |
| 4 | unanimity | (4, 4) | 8 | yes | 3 | yes | closed-form |
| 5 | strict majority | (3, 3) | 6 | yes | 0 | no | closed-form (state-space heavy) |
| 5 | asymmetric | (4, 3) | 7 | yes | 1 | yes | closed-form |
| 5 | unanimous commit / majority void | (5, 3) | 8 | yes | 2 | yes | closed-form |
| 5 | unanimity | (5, 5) | 10 | yes | 4 | yes | closed-form |

† **N = 2 "tolerance" is pure stalemate.** `max f = 1` means no *split* with one equivocating voter — but
with one of two voters equivocating, only one honest voter remains, which can never reach either need
(both are 2). The lift stalls, it does not progress. A clean illustration that "no split" (safety) and
"makes progress" (liveness) are different guarantees.

Two patterns the table makes explicit. **Odd-`N` strict majority lands exactly on the sweet spot**
`CommitNeed + VoidNeed = N + 1` (N=1→2, N=3→4, N=5→6): exclusive, no stalemate, `f = 0`. **Even-`N` strict
majority overshoots to `N + 2`** (N=2→4, N=4→6): it buys `f = 1` tolerance at the cost of a possible 2–2
(or 1–1) honest stalemate. **Asymmetry's value is at even `N`:** a (3, 2) rule over `N = 4` reaches the
sweet-spot sum `5 = N + 1` that symmetric strict majority (sum 6) misses — exclusive, no stalemate, `f = 0`
— whereas to buy `f ≥ 1` any rule (symmetric or asymmetric) must reach `≥ N + 2` and take the stalemate.
So asymmetry buys *either* a full-turnout decision *or* `f`-tolerance, **never both** — the headline again,
now visible as a choice of where to place `CommitNeed` and `VoidNeed`.

#### CorrectedAsymmetric — N=3, CommitNeed=3 / VoidNeed=2, f=1: NO VIOLATION (bounded) + stalemate reachable

Config: ring `A–B–C`, `Voters = {A,B,C}`, `Byzantine = {C}`, `CommitNeed = 3` (unanimity to commit),
`VoidNeed = 2` (bare majority to void), `AllowVoteEquiv = TRUE` (so `f = 1`), `RefusalRule = "corrected"`,
refusal race (`TimeLimit = 0`, deadline quiescent). `.cfg` checks all four invariants.

Result (TLC 2026.12.03): **no violation.** A bounded BFS chunk (4 workers, `-fpmem 0.5`, local-disk
`-metadir`, ~5 min) cleared frontier depth 11 — 1,040,292 states generated, 332,450 distinct — and a
random-trace pass (`-simulate -depth 80`, ~4 min, stopped by timeout) checked 34.9 M states across
293,124 traces (trace length mean 23). Neither found a split. This matches bound 2: `3 + 2 − 3 = 2 > f = 1`,
so one equivocating voter cannot complete both quorums. Concretely a commit lock needs all three voters'
clean `C` (`CommitCount ≥ 3`); whenever `B` refuse-votes `NC` under the refusal race, clean `C` tops out
at `{A, C} = 2 < 3`, so commit can never lock while void can — only one side ever locks.

Reachability witnesses (each a `Probe*` violation found by `-simulate` against a scratch `.cfg`, seconds
each — so the green verdict is not vacuous):

- `ProbeNoCommit` violated → **commit reachable** (`A` locks commit on `{C_A, C_B, C_C}` + complete
  promises).
- `ProbeNoVoid` violated → **void reachable** (`B` locks void on two clean `NC`).
- `ProbeStalemate` violated → **stalemate reachable** (the C13 witness). A node holds the complete promise
  set and a vote from *every* honest voter (`A`'s `NC`, `B`'s `C`) while `C` equivocates, yet
  `CommitCount = 1 < 3` and `VoidCount = 1 < 2` — "the votes cast cannot reach a deciding majority on
  either side," the honest voters split by the race, with the equivocator counting for neither. The node
  stays pending. This is the documented price of hardening to `CommitNeed + VoidNeed = 5 = N + 2` to
  tolerate `f = 1`.

So asymmetry **can** buy `f = 1` tolerance (no split where symmetric strict majority splits) — at exactly
the stalemate cost the headline predicts. Bears on **R24** (asymmetric rules are well-defined with a clear
tradeoff), **C13** (the stalemate is this rule's), **C8** (`Atomicity` holds).

#### CorrectedSubMajority — N=4, CommitNeed=VoidNeed=2, f=0: Atomicity VIOLATED (the rule that fails NotBoth)

Config: ring `A–B–C` with `C` byzantine (equivocates its **promise** only), plus two referee voters —
`Voters = {A, B, R1, R2}`, `N = 4` — `CommitNeed = VoidNeed = 2`, `AllowVoteEquiv = FALSE` (`f = 0`),
`RefusalRule = "corrected"`, refusal race. `.cfg` checks all four invariants. This is the rule that fails
bound 1 (`2 + 2 = 4`, **not** `> 4`), and it is **not expressible through tallynet's `settlesUnder`**,
which imposes a strict-majority floor of 3 over 4 voters — it needs the model's floor-free counts (the
13.40 prereq) to even state.

Result (TLC 2026.12.03, `-simulate -depth 80`, 4 workers): **`Atomicity` violated** in 30 s (41,955
states, a 79-step trace). BFS does not reach it quickly (the five-node topology is large), so the config
runs in simulation (the `.cfg` header says so). The trace uses the **honest refusal race alone** —
`ByzEquivocate` (C's `P`/`NP`) + two `Vote` + two `RefuseVote`, **no** `ByzVoteEquivocate`:

1. `C` equivocates its promise; `A`, `R1` see the complete promise set and vote `C`; `B`, `R2` see `C`'s
   `NP` first and `RefuseVote` `NC` (R20's honest-voter behaviour).
2. Honest participant `A` holds `{C_A, C_R1}` + complete promises → `CommitCount = 2` → **locks commit**.
3. Honest participant `B` holds `{NC_B, NC_R2}` → `VoidCount = 2` → **locks void**.

`decision[A] = commit`, `decision[B] = void` — two honest commit votes and two honest void votes coexist
over four distinct voters, and the two honest participants on tally edge `{A,B}` lock opposite outcomes.
`Atomicity` is reported first; the split lands on the honest `A–B` tally edge (`edge[{A,B}] = commit`
while `decision[B] = void`), so `EdgeAtomicity` fails in the same state. No vote equivocation, no message
loss — the reorder of a single promise-equivocating participant is enough once the rule is not exclusive.
Bears on **C8 / C5** (the split and its edge), and is the concrete witness that a rule violating bound 1
splits even at `f = 0`.

#### CorrectedSoleRefereeEquiv — N=1, CommitNeed=VoidNeed=1, f=1: Atomicity VIOLATED (single point of trust)

Config: ring `A–B–C` (all three participants **honest** and promising), `Voters = {R}` with
`Byzantine = {R}` — the lone referee is the equivocating voter — `CommitNeed = VoidNeed = 1`,
`AllowVoteEquiv = TRUE` (`f = 1`), `RefusalRule = "corrected"`. No byzantine participant, so **no promise
equivocation**: the split is driven by the lone voter's vote equivocation alone. `.cfg` checks all four
invariants. This is the vote-equivocation counterpart of `CorrectedSoleReferee` (the V=1 single-point-of-
trust shape, C6/C7).

Result (TLC 2026.12.03, `-simulate -depth 60`, 4 workers): **`Atomicity` violated** in 19 s (5,520
states, a 41-step trace). `R` signs both `C` and `NC` (`ByzVoteEquivocate`) and injects them as separate
messages; participant `C` receives `R`'s `C` (and the complete promise set) → `CommitCount = 1 ≥ 1` →
**locks commit**; participant `B` receives `R`'s `NC` → `VoidCount = 1 ≥ 1` → **locks void**.
`decision[C] = commit`, `decision[B] = void`; the split lands on the honest `B–C` tally edge
(`edge[{B,C}] = void` while `decision[C] = commit`), so `EdgeAtomicity` fails too. This matches bound 2:
`1 + 1 − 1 = 1`, tolerates `f = 0`, splits at `f = 1` — one equivocating voter, which here is the *only*
voter, splits the two honest participants. The lone voter decides, and a lone byzantine voter splits: the
single-point-of-trust risk R24/C6/C7 name, exhibited. Reported, not judged.

#### Enumerated cells reused from existing configs

- **N=3 strict, f=0 → no split.** `CorrectedRefusalSplit` (corrected rule, no vote equiv) — exhaustive,
  184.7 M distinct, no violation. Bound 2: `2 + 2 − 3 = 1 > 0`. ✓
- **N=3 strict, f=1 → SPLIT.** `CorrectedVoteEquiv` — re-confirmed here (`-simulate -depth 60`,
  `Atomicity` violated in 14 s, 46,979 states, a 30-step trace: `A` voids, `B` commits). Bound 2:
  `2 + 2 − 3 = 1`, tolerates `f = 0`, splits at `f = 1`. ✓

#### The `settlesUnder` findings (bearing on R24 / C8)

`settlesUnder` (`packages/tallynet/src/discovery/types.ts:182-184`) is
`count*2 > totalWeight && count*thresholdDen >= thresholdNum*totalWeight` — a mandatory strict-majority
floor **plus** a symmetric threshold fraction, the *same* predicate applied to commit and to void. Two
consequences:

- **Every rule `settlesUnder` allows satisfies `NotBoth` (exclusivity is structural).** The floor forces
  `CommitNeed, VoidNeed ≥ floor(N/2) + 1`, so `CommitNeed + VoidNeed ≥ 2·(floor(N/2) + 1) > N` always.
  tallynet therefore **cannot be configured into a `NotBoth`-failing rule** — the `CorrectedSubMajority`
  cell above lies outside what `settlesUnder` accepts (it needs the model's floor-free counts to even
  express). So the sweep's "any rule `settlesUnder` allows that fails `NotBoth` becomes a finding" resolves
  to: **there is no such rule**; the finding is that the floor makes exclusivity structural, confirming the
  `settlesUnder` doc-comment's own claim by construction. Bears on **C8**.
- **`settlesUnder` cannot express an asymmetric pair at all** (one fraction, applied to both sides). So
  R24's asymmetric family — "commit needs more than `t`, void at least `1 − t`" — is **outside tallynet's
  current configurable space**. The model shows asymmetric rules are well-defined and have a clear tradeoff
  (the `CorrectedAsymmetric` cell), but tallynet as built offers only the symmetric floor-plus-fraction.
  This is the concrete answer to R24's asymmetry question. **Not changed here**: whether to widen
  `settlesUnder`/`ConsensusMethod` to asymmetric or sub-majority rules is a developer decision; it is noted
  as a finding, and any code change is scoped by the `tallynet-formal-findings-to-code` follow-up ticket —
  the model does not decide it.

#### Audit additions to the 13.41 sweep

Found by the orchestrator's audit, not by the 13.4x tickets.

- **`settlesUnder` can already express equivocation-tolerant rules**, as symmetric ones: a threshold that gives `k`
  on both sides tolerates `f = 2k − N − 1` (bound 2). Only the asymmetric pairs need a code change. The proposal's
  fraction rounds up to a whole vote, so the same fraction means different things at different sizes:

  | N | 1/2 (default) | 2/3 | 3/4 |
  |---|---|---|---|
  | 3 | k=2, f=0 | k=2, **f=0** | k=3, f=2 |
  | 4 | k=3, f=1 | k=3, f=1 | k=3, f=1 |
  | 5 | k=3, f=0 | k=4, f=2 | k=4, f=2 |
  | 6 | k=4, f=1 | k=4, f=1 | k=5, f=3 |
  | 7 | k=4, f=0 | k=5, f=2 | k=6, f=4 |

  "Two thirds" over three voters is still 2 of 3 and tolerates no equivocator. Every `f ≥ 1` cell can stalemate
  (bound 3). Bears on **R24**: counts, not fractions, say what a rule guarantees.
- **All-honest stalemate, witnessed.** `CorrectedAsymmetric`'s `ProbeStalemate` trace has an equivocating voter, so it
  does not exhibit bound 3, which is about honest voters only. A scratch variant with the same (3, 2) rule,
  `Voters = {A, B, R}` all honest and `C` equivocating only its promise, violates `ProbeStalemate` in about a second of
  `-simulate`. Every vote is cast and held, and neither side reaches its need.
- **Bounds and table re-derived** by enumerating every vote split for `N = 1..7`: no mismatch with the three bounds
  or with any table row. This is a check of the arithmetic, separate from the TLC runs.
- **`CorrectedAsymmetric` BFS rerun on local SSD:** no violation at 8.9 M distinct states, into depth 14 (3 min, stopped
  by timeout; was 0.33 M, depth 11). Still bounded.

#### R24 / C13 answers, by id

- **R24 asymmetric?** Yes — asymmetric rules (`CommitNeed # VoidNeed`) are well-defined and obey the same
  three bounds as symmetric ones. Their distinct value is reaching the sweet-spot sum `N + 1` at even `N`
  (e.g. (3, 2) over `N = 4`) that symmetric strict majority overshoots. They cannot buy both a full-turnout
  decision and `f`-tolerance (the headline). tallynet's `settlesUnder` cannot currently express them.
- **R24 very small voter sets?** N=1 is the single-point-of-trust rule (1, 1): exclusive, `f = 0`, never
  an honest stalemate — and a lone *byzantine* voter splits it (`CorrectedSoleRefereeEquiv`). N=2 strict is
  unanimity (2, 2): exclusive, but its `f = 1` "tolerance" is pure stalemate (`CorrectedMixedVoters`'
  1–1 stall) — safety without progress.
- **R24 / C13 when do honest voters stalemate?** Exactly when `CommitNeed + VoidNeed > N + 1`
  (`≥ N + 2`) — the hardening past the sweet spot that buys `f ≥ 1` equivocation tolerance. C13's
  "the voting rules leave room for a stalemate among honest voters split by the deadline race" is bound 3
  made precise; `CorrectedAsymmetric`'s `ProbeStalemate` is a reachable instance (via the refusal race —
  the deadline race produces the same split through `DeadlineVote` under a live clock, as
  `CorrectedCrash`/`CorrectedLoss` exercise).

### 13.45 containment sweep — does harm stay on the byzantine node's own and its partners' edges?

This checks `docs/lift-model.md` **C5** ("harm should not propagate beyond a direct partner") and
its **C6** exception ("voters are the exception — a deciding majority … can stall the lift for
every participant") as invariants of their own, separate from atomicity. Two observers were added
to `Settlement.tla` (no new variables or actions; `Next` and every committed config unchanged):

- `ByzNbhd` — the byzantine node(s) plus their direct tally partners: the neighbourhood C5 says
  harm may fall on.
- `Containment` — no two honest nodes lock opposite outcomes **with either of them outside
  `ByzNbhd`**. Strictly weaker than `Atomicity`: a split between byzantine-adjacent nodes is
  tolerated; only harm reaching a *remote* honest party trips it. A stall (all pending) never
  trips it — C6's allowed harm is pending state, and `Containment` forbids inconsistent locks
  only.
- `RemoteEdges` / `EdgeContainment` — the same at shared-record granularity, restricted to the
  tally edges both of whose endpoints are outside `ByzNbhd`, so a violation names the exact
  remote edge the harm reached.

**Why N = 5.** At N ≤ 4 every honest tally edge is incident to the byzantine node or one of its
two direct tally partners, so `Containment` is indistinguishable from `Atomicity` (and
`RemoteEdges = {}` — the invariants pass **vacuously**; the trap is noted at `ByzNbhd` in the
module). On the ring `A–B–C–D–E` with `Byzantine = {C}`: `ByzNbhd = {B,C,D}` and the one remote
edge is `{E,A}`. Each ContainN5 module pins `ByzNbhd = {B,C,D} /\ RemoteEdges = {{E,A}}` with an
`ASSUME` TLC checks at startup.

All three configs: ring `A–B–C–D–E`, `Voters = Participants = {A,B,C,D,E}`, `Byzantine = {C}`,
`RefusalRule = "corrected"`, refusal race (`TimeLimit = 0`, deadline quiescent), `NetGC = TRUE`,
`ExploreFrontier` constraint; each `.cfg` checks all six invariants (`TypeInvariant`, `Atomicity`,
`EdgeAtomicity`, `VoidSafety`, `Containment`, `EdgeContainment`). The N = 5 ring is state-space
heavy, so — like the 13.22 sweep — every green verdict is **bounded**: a BFS chunk plus a
`-simulate -depth 80` pass (TLC 2026-12-07, 8 workers, 4 GB heap, `-fpmem 0.5`; `-metadir` on NFS
`states/<run>` per the 13.45 disk rule, which costs BFS throughput — ~0.3 M states/min versus the
13.22 chunks' ~20 M on local disk — so the BFS frontiers here are shallower; exhaustive finishes
deferred as ever). Reachability probes (`ProbeRemoteCommit` / `ProbeRemoteVoid`, scratch `.cfg`s
under `-simulate`) confirmed in **every** config that the remote edge's endpoints `A` and `E`
really both lock commit, and really both lock void, in seconds each — so no green `Containment`
below is vacuously green because nothing ever reaches `E`/`A`.

#### ContainN5Promise — promise equivocation only, strict majority 3/5: NO VIOLATION (bounded)

`AllowVoteEquiv = FALSE` (`C` is a voter but `ByzVoteEquivocate` is gated off — `C` never signs
any vote face; its only byzantine action is equivocating its promise), `CommitNeed = VoidNeed = 3`.
Result: **no violation** — BFS chunk to frontier depth 12 (2,267,387 generated / 624,118 distinct,
8 min) plus simulation of 31.4 M states / 124,284 traces (5 min), all six invariants clean.
Promise equivocation by a byzantine participant leaves pending or one-sided state only within
`C`'s neighbourhood; the remote edge `{E,A}` settles consistently whenever it settles at all.
Bears on **C5** (held under promise equivocation) and **R20** (a refusal at worst stalls — here
verified out to a party two hops from the equivocator).

#### ContainN5Equiv — one equivocating voter, strict majority 3/5: Containment VIOLATED (the headline)

`AllowVoteEquiv = TRUE` (`f = 1`), `CommitNeed = VoidNeed = 3` — sum `6 = N + 1`, which by the
13.41 bound 2 (`CommitNeed + VoidNeed − N > f`) tolerates `f = 0` and splits at `f = 1`.

Result (all `-simulate -depth 80`, violations in under a minute each):

- Committed `.cfg` (all six invariants): **`Atomicity` violated** in 38 s (2.08 M states / 6,188
  traces, a 60-step trace): `D` and `E` see `C`'s `NP` first and refuse-vote `NC`; `A` and `B`
  see the complete promise set and vote `C`; `C` equivocates its vote; `B` locks **commit** on
  `{C_A, C_B, C_C}` and `A` locks **void** on `{NC_D, NC_E, NC_C}`. Note `A ∉ ByzNbhd`: this
  particular trace is *already* a containment breach — TLC reports `Atomicity` only because it
  is checked first. (Simulation is seed-dependent: some seeds surface an adjacency-only split
  first — e.g. `B` void / `D` commit, both in `ByzNbhd` — which trips `Atomicity` without
  breaching containment. Either way `Atomicity` is violated; the *remote* breach is confirmed
  independently by the `Containment`-alone run below.)
- Scratch `.cfg`, `Containment` alone: **`Containment` violated** in 46 s (7.27 M states / 21,652
  traces, a 72-step trace): `A` and `B` refuse-vote, `D` and `E` vote commit; `D` (adjacent)
  locks **commit** on `{C_D, C_E, C_C}`, and **remote `A` locks void** on `{NC_A, NC_B, NC_C}` —
  the lone equivocator `C` completes both quorums, and the harm lands on a party two tally hops
  away from it.
- Scratch `.cfg`, `EdgeContainment` alone: **`EdgeContainment` violated** in 36 s (4.54 M states
  / 13,538 traces, a 74-step trace): the **remote shared record `{E,A}` itself splits** — `E`
  locks void first (writing `edge[{E,A}] = "void"`), then `A` locks commit, leaving the two
  honest remote partners holding one record with two truths.

Which honest nodes land the split is nondeterministic — any two honest participants that assemble
opposite quorums first; the traces above are witnesses of the general shape, not the only cases.
The breach is **attributable**: each splitting node holds both of `C`'s vote signatures, so the
harm is detectable and provably `C`'s even though containment fails. (Both classifiers check void
first, but `Containment` reads the `decision` lock, so the tiebreak plays no role here.)

Bearing on `docs/lift-model.md`:

- **C5 — refuted under vote equivocation.** A *single equivocating voter — a minority of five —*
  pushes inconsistent outcomes onto parties remote from it. Containment of harm to "self and
  direct partners" holds for promise equivocation (above) but not for vote equivocation under a
  strict-majority rule.
- **C6 / C7** — the stated exception is a deciding voter *majority* stalling everyone; this harm
  comes from a voter *minority* (`f = 1` of 5) and is a *split*, not a stall — outside the
  exception as written.
- **C8 / R24** — the 13.41 quorum-intersection bound, now shown to reach remote parties: at
  `CommitNeed + VoidNeed = N + 1` the forced quorum overlap is one voter, and that one voter's
  two faces split not just the lift but parties that never dealt with the equivocator.

#### ContainN5Tolerant — one equivocating voter, hardened 4/3: NO VIOLATION (bounded) — containment restored

`AllowVoteEquiv = TRUE` (`f = 1`), `CommitNeed = 4`, `VoidNeed = 3` — sum `7 = N + 2`, bound 2
gives overlap `2 > f = 1`. Result: **no violation** — BFS chunk to frontier depth 11 (2,178,677
generated / 649,480 distinct, 8 min) plus simulation of 31.0 M states / 92,347 traces (5 min),
all six invariants clean. The threshold the 13.41 sweep found tolerates `f = 1` restores
containment on the same topology and fault. The price is the same `+1` of slack the 13.41
headline names: `ProbeStalemate` (scratch `.cfg`, seconds) witnesses a reachable honest
stalemate — a node holding the complete promise set and a vote from every honest voter with
neither tally at its need. A stalemate is pending state, which `Containment` deliberately
allows. Bears on **C5** (restored by the `f`-tolerant threshold), **R24/C13** (the
tolerance↔stalemate tradeoff, reaching containment too: buying `f = 1` tolerance buys remote
parties their safety and costs a possible honest stall).

#### The standalone statement

Under the corrected rule with a strict-majority threshold, **one equivocating voter out of five —
a minority, not C6's deciding majority — breaks C5 at parties remote from it**: honest nodes two
tally hops from the byzantine voter lock opposite outcomes, and the one tally record between two
honest, byzantine-remote partners splits. Hardening the threshold to
`CommitNeed + VoidNeed ≥ N + 2` (here 4/3 over 5) restores containment at the cost of a reachable
honest stalemate. Promise equivocation alone never breaks containment in these runs. The model
tests and reports; whether C5/C6's prose should be reworded to scope the voter exception to *any*
equivocating voter under non-`f`-tolerant thresholds is for the doc owners.

### 13.46 liveness (C13) — under fairness, a fully promised lift finishes unless the votes cast cannot decide

Everything before this section is **safety** (invariants over reachable states). This adds the
**liveness** half: `docs/lift-model.md` **C13** — "a fully promised lift can break (stay pending)
only when the votes cast cannot reach a deciding majority on either side". Checked as the temporal
property `Resolves == <>(every honest participant's decision ≠ pending)` under `LiveSpec`
(`Settlement.tla`), which is `Spec` plus a `Fairness` conjunct — all additive: `Spec`, `Next` and
every invariant are untouched, every safety config still uses `Spec`, and `LiveSpec` refines `Spec`
(fairness only removes behaviours), so every safety verdict above carries over to the live configs.

**The fairness assumptions, in plain words.** Honest nodes eventually act: an honest participant
that can promise eventually promises; an honest voter that can vote (fresh, deadline or
refusal-triggered) eventually votes; an honest node with undelivered material eventually pushes,
and one with a decidable record eventually finalises; the clock eventually ticks (to its bound).
In-flight messages eventually deliver **to each honest target** — stated per target
(`DeliverTo(m)`, a sub-case of `Deliver` used only in the fairness formula), because a single
"some message delivers" assumption would let one node's mail starve while another's is served
forever. **Byzantine nodes are assumed nothing**: no fairness on any byzantine action, so a
byzantine voter may equivocate — or stay silent forever. All weak fairness (`WF`): an action only
has to fire if it stays enabled, so these are "eventually gets through / eventually acts"
assumptions, not timing claims.

**Checking discipline.** TLC checks temporal properties by an SCC search over the full reachable
graph, so (a) `-simulate` is useless here (invariants only) and (b) a state constraint
(`ExploreFrontier`) is **unsound** — it cuts the graph the search runs over. The live configs
therefore carry no constraint and must be genuinely exhaustible. That forced a shrink from the
ticket's nominal topologies: the byzantine-free `A–B–C` ring with a live deadline measures ~39 M
distinct states at 9 min and still growing (≈10⁸ scale — the deadline race multiplies message
interleavings), a silent-byzantine-pair triangle and the 13.41 asymmetric-equivocation triangle
likewise; none is liveness-checkable. Per the shrink-don't-constrain rule the race and break cases
moved to the 2-node ring (the smallest topology that carries them), and the triangle keeps the
deadline quiescent. All four runs: TLC 2026-12-07, 8 workers, 5 GB heap, `-fpmem 0.5`, local-disk
`-metadir`, every one **complete** (no bounded verdicts here).

- **`LiveResolve` — positive half, `Resolves` HOLDS (exhaustive).** Ring `A–B–C`, everyone honest,
  strict majority 2/3 (sum `4 = N + 1`), deadline quiescent. 1,066,522 states generated / 155,355
  distinct, complete depth 34, 35 s (liveness check over the complete graph, `-lncheck final`,
  1 s); the four safety invariants checked alongside, clean. Fairness alone drives promises →
  propagation → three commit votes → every `Finalize`: every behaviour ends with all three
  participants locked commit (commit is the only reachable outcome here — no refusal, no deadline,
  no byzantine; `ProbeNoAllCommit` violated in a scratch run witnesses all-commit really reached).
- **`LiveResolveRace` — positive half with the deadline race live, `Resolves` HOLDS (exhaustive).**
  Ring `A–B`, both honest, `CommitNeed = 2` / `VoidNeed = 1` (sum `3 = N + 1`, the 13.41
  sweet spot at `N = 2`; also the natural two-party-tally rule — both commit, either voids),
  `Expire = 1`, `TimeLimit = 1`. 12,621 / 3,268 states, depth 17, 1 s. The deadline race is real:
  `ProbeNoVoteSplit` violated (one voter has cast `C`, the other `NC`), and both outcomes settle
  (`ProbeNoCommit` / `ProbeNoVoid` violated) — yet `Resolves` holds, i.e. **every** full turnout,
  split or not, decides under a sum-`N + 1` rule, and fair delivery + `Finalize` fairness carry
  the decision to both parties. This is 13.41 bound 3's "always decides" as a liveness fact.
- **`LiveBreakSilent` — C13's excluded case #1, `Resolves` VIOLATED as expected (the lasso is the
  witness, not a bug).** Ring `A–B`, `Byzantine = {B}`, unanimity 2/2 over `N = 2` (the `N = 2`
  strict majority — the silent voter sits in **every** quorum), deadline live. 2,773 / 728 states,
  1 s. The reported lasso: `B` equivocates its promise and then never votes; `A` promises,
  deadline-votes `NC`, everything delivers — `A`'s lone `NC` leaves `VoidCount = 1 < 2`,
  `CommitCount = 0 < 2`, and the system stutters pending forever. Exactly C13's "the votes cast
  cannot reach a deciding majority on either side" (one vote was cast; neither side can ever
  reach 2) and the stall C6 grants a deciding voter set — at `N = 2` a single voter is already
  deciding; the ticket's nominal byzantine voter-*majority* triangle `{B,C}` of 3 is the same
  shape but ≈10⁸ states, so the kernel is checked instead.
- **`LiveStalemate` — C13's excluded case #2, `Resolves` VIOLATED as expected (the lasso is the
  witness, not a bug).** Ring `A–B`, **all honest**, unanimity 2/2 (sum `4 = N + 2` — hardened
  past the sweet spot; by 13.41 bound 2 that buys `f = 1` tolerance, by bound 3 it must admit a
  full-turnout honest stalemate), deadline live. 5,683 / 1,678 states, 1 s. The reported lasso:
  both promise; `A`, its view incomplete past the deadline, deadline-votes `NC`; `B` then sees the
  complete promise set (and `A`'s `NC`, still short of `VoidNeed`) and votes `C`; everything
  delivers; full honest turnout `CommitCount = 1 < 2`, `VoidCount = 1 < 2`, pending forever. That
  is C13's "stalemate among honest voters split by the deadline race" **verbatim**, now shown to
  be a genuine terminal lasso under fairness (every honest action that can fire has fired), not
  just a reachable state. Paired with `LiveResolveRace` (same topology, same race, rule one step
  softer) this is the 13.41 headline as liveness: sum `≤ N + 1` always resolves, sum `≥ N + 2`
  can stall honestly.

**Scope limits.** (1) **No loss, no retransmit**: `AllowLoss` stays `FALSE` in every live config —
the model has no retransmit action, so unbounded loss would fail `Resolves` for a modelling
reason, not a protocol one; the real recovery loop (`onRecoveryTick` — see tallynet
`docs/design.md` § Record availability) is what fair delivery abstracts, and it is not modelled.
(2) **No equivocation under liveness**: the 13.41 equivocation-driven stalemate
(`CorrectedAsymmetric`, rule 3/2, `f = 1`) stays witnessed as a reachable *state*
(`ProbeStalemate`); its liveness-lasso form is out of reach (the triangle with `ByzVoteEquivocate`
is >10⁷ states before the live clock) — `LiveStalemate` checks the same bound-3 stalemate on its
honest 2-node carrier instead, which is the case C13's wording actually names (the 13.41 audit
already noted bound 3 is about honest voters only). (3) Liveness holds here for topologies up to
the checked sizes; the triangle's live-deadline resolution is unchecked (too large), argued only
by the same fairness mechanism checked at `N = 2` and quiescently at `N = 3`.

**C13 conclusion, by id.** Positive half **holds** where checked: under the stated fairness, with
a rule obeying 13.41 bound 3 (`CommitNeed + VoidNeed ≤ N + 1`), every honest participant of a
fully promised lift eventually finalises — exhaustively on `LiveResolve` (N = 3, quiescent
deadline) and `LiveResolveRace` (N = 2, live deadline race). The "unless" clause is witnessed for
**two of C13's three named causes** of "votes cast cannot reach a deciding majority": voters that
fail to record an answer (`LiveBreakSilent`, a silent deciding voter set; C6's stall) and the
honest stalemate a hardened rule admits (`LiveStalemate`; bound 3's price of `f ≥ 1` tolerance,
R24/C13 tradeoff). C13's third cause — voter **equivocation** (a voter signing both C and NC,
counting for neither) — is **not** witnessed as a liveness lasso here (scope limit #2 above); it
remains covered only as a reachable *state* by 13.41's `ProbeStalemate`. Within the two checked
break configs no OTHER stall mode appeared in the SCC search: with fairness and a decidable vote
set, `Resolves` held everywhere it should. The model tests and reports; whether
C13's prose should name the silent-*blocking-set* case (at unanimity any one voter blocks — C6
says "majority") is for the doc owners.

### 13.47 delivery tiers (R26–R32) — what a party beyond a silent participant sees

Everything above lets any node push to any peer (`Push` over `Peers`) — a sound
over-approximation for the safety invariants, but one that cannot model a silent node breaking
the propagation circuit. This section models `docs/lift-model.md` **§ Spreading the result**'s
three delivery tiers as they actually differ, and answers **R31**: *what does a party beyond a
silent participant learn, with and without a referee or a contact point?*

The three tiers, in plain words (R26: the signature block proves itself, so it is usable no
matter who delivered it):

- **Bound to propagate (R27, self-interest).** Each party records the result on the tally where
  it *receives* value, which discloses the block to the partner that gave it value — so the
  result flows **one direction** around the chain. Modelled as `DPush` over the directed
  `ResultEdges`.
- **Obliged to answer (R28, role).** An honest third-party voter (referee) answers anyone on the
  lift who asks. Modelled as `Pull` — a node unions in an answerer's merged copy, mirroring
  `fetchOutcome`/`serveRecord` (design.md § Record availability; union merge is idempotent, so a
  pull is always safe — the model's `Pull` is a guarded no-op on a copy already held).
- **May answer (R32, contact point).** A member that published a reachable address can be pushed
  to *and* pulled from by any record holder. Modelled as `ContactPoints` appearing both in
  `DPushTargets` and in `Pull`'s answerer set.

Setup shared by the three configs: ring `A–B–C–D`, `ResultEdges` the orientation
`A→B→C→D→A` (R27's "to the partner that gave it value": value flowed `D→C→B→A→D`, so each party
pushes the result one step the other way — documented in each module; with this orientation the
only node that ever sends to `D` is `C`, pinned by a startup `ASSUME`). `Crashed = {C}` — the
**silent participant**, free to crash at any point; the probes target the ordering where it
crashes **after promising** (silent = promised, then stopped pushing and answering; a crash
*before* promising leaves the promise set incomplete and nothing settles — `CorrectedCrash`'s
already-covered case). `D` is the **remote party** beyond the silence. Voters sit on the near
side (`{A, B}`, strict majority 2 — plus referee `R` in the referee config, majority 2 of 3) so
a deciding majority genuinely forms while `D` is cut off. `Byzantine = {}`,
`AllowVoteEquiv = FALSE`, corrected rule, deadline quiescent: no refusal or void exists, so the
findings are about delivery, not splits. All three `.cfg`s check the four safety invariants
under `DSpec`; all were clean (`DeliverSilentNoHelp` **exhaustive** — the directional model is
tiny next to the broadcast one — the other two bounded; TLC 2026-12-07, 4 workers,
`-fpmem 0.5`, local-disk `-metadir`).

| Config | Help available | What remote `D` sees | Verdict |
|---|---|---|---|
| `DeliverSilentNoHelp` | none (`AllowPull = FALSE`, no contact points) | **nothing** — stuck pending, no loss | no violation, **exhaustive** (77,819 generated / 22,580 distinct, depth 34, 2 s) incl. `RemoteStranded` |
| `DeliverSilentReferee` | referee `R` answers (R28; `R` also a published contact point — see below) | reaches the outcome by **pulling `R`** | no violation, bounded (BFS 120.5 M / 24.3 M distinct, frontier depth 20, 9 min; simulate 29.4 M states / 717 K traces, 4 min) |
| `DeliverSilentContact` | near-side voter `A` published a contact point (R32) | reaches the outcome by **pulling `A`** | no violation, bounded (BFS 113.4 M / 20.2 M distinct, frontier depth 23, 9 min; simulate 30.6 M / 1.26 M traces, 4 min) |

Reachability witnesses (`Probe*` violations from scratch `.cfg`s under `-simulate -depth 100`,
each found in under a second — so no verdict above is vacuous):

- **`DeliverSilentNoHelp` / `ProbeRemoteStuck` — R31 confirmed.** The 31-step trace: all four
  promise; `C` relays its promise to `D` (so `P_C` travels `C→D→A→B` and the near side can
  complete), then **crashes**; `A` and `B` vote commit; `B` assembles the majority and
  **finalises commit** — while `decision[D] = "pending"` and `D` holds no deciding block. The
  silent node broke the circuit; the party beyond it **loses nothing but stays pending** —
  never a wrong lock, since `Finalize` is gated on holding a deciding block. Sharpened to the
  invariant `RemoteStranded` — once `C` is down without itself holding a deciding block, `D`
  can never hold one — which held over the **complete** state graph. (Soundness of the
  `~HoldsOutcome(C)` discriminator: every message to `D` is a snapshot of `C`'s held set, and a
  held set containing a deciding vote pair always contains the complete promise set, because
  votes only exist after their voter saw it and messages carry whole held sets; argued in the
  module, leaning on whole-`held` snapshots and `Byzantine = {}`.)
  `ProbeNearSettles` (commit really settles) and `ProbeRemoteNeverOutcome` (violated only by a
  circuit-**intact** run: keep `C` up and the result does go all the way around to `D` — R31's
  positive half) both witnessed.
- **`DeliverSilentReferee` / `ProbeRemoteGetsOutcome` — R28 confirmed.** The 37-step trace: `C`
  promises, pushes its promise to `D`, crashes with `held[C] = {P_C}` (no outcome — so nothing
  `C` ever sent can contain one); promises and votes reach `R` by push; `A` even assembles its
  own majority by pulling `R` (its upstream `B` could only push toward the dead `C` and to `R`)
  and finalises commit; the final step is **`Pull(D)`** — the stranded `D` unions in `R`'s
  merged copy and now holds the deciding block (`HoldsOutcome(D)`), usable no matter who
  delivered it (R26). A referee answering reaches a party the self-interest path stranded.
- **`DeliverSilentContact` / `ProbeRemoteGetsOutcome` — R32 confirmed.** The 29-step trace: `C`
  crashes after promising (held copy still pending); `B`'s votes reach contact point `A` by the
  R32 **courtesy push** (`DPushTargets(B) = {C, A}`), `B` finalises commit; the final step is
  again **`Pull(D)`** from `A`. A published contact point routes around the silent node in both
  directions — pushed to by the near side, pulled from by the stranded side — matching
  design.md § Contact points ("for the single-non-cooperating-member guarantee … the originator
  and every voter must publish a contact point").

**A modelling decision to review** (recorded, not decided): the tiered model gives a bare
referee **no inbound channel** — `DPush` deliberately excludes referees (unlike `Settlement`'s
`Peers`, which reaches them automatically) and `Pull` only reads *from* answerers — so a
referee outside `ContactPoints` would hold nothing forever and could neither vote nor serve.
design.md resolves this: a voter-only referee rides no tally link and is reached at its
published address, and *every voter must publish a contact point*. `DeliverSilentReferee`
therefore puts `R` in `ContactPoints`; the R28 tier it tests is the **answer** (the pull from
the referee), the contact point is only how the referee was fed. The tier-3 config differs by
whose copy answers: a near-side *participant's* (R32 courtesy), with no referee at all.

**Scope limit.** These are **reachability** results: the rescued outcomes are witnessed
reachable, and `RemoteStranded` shows the no-help case can never be rescued. The
*always-eventually* strengthening — "the remote party **always** eventually obtains the outcome
under fairness" — is liveness: it belongs with the 13.46 discipline (tiny, constraint-free
exhaustive graphs) and would also need the recovery-loop retransmit driver (`onRecoveryTick`,
design.md § Record availability) that this model does not include. Not attempted here.

Bearing on `docs/lift-model.md`: **R26** (the block settles `D` regardless of deliverer — the
rescued traces end at `HoldsOutcome(D)` with `Finalize(D)` enabled), **R27** (the one-direction
flow is the modelled `ResultEdges`), **R28** (referee answer rescues), **R31** (**confirmed
exactly as written**: the stranded party "loses nothing but stays pending, unless a voter or a
contact point reaches them" — all three clauses exhibited), **R32** + design.md § Contact
points (contact point rescues; bidirectional reach exercised). The four safety invariants held
throughout — the directional restriction introduced no split (C8 unthreatened by delivery
shape, as expected with no byzantine node).

### 13.48 linear lift (R5/R31) — the model's first non-circular route

Every config above routes a lift around a **ring** (`Cycles`). This section activates the
`Polylines` machinery (`PolyEdges`/`PolyClosing`/`TallyEdges`, carried since 13.1 but
quiescent) and checks a **linear** (payment) route for the first time: payer `A` → interior `B`
→ payee `C`, written `<<A, B, C>>`. It answers **R5** (*"a linear lift runs the same protocol as
a circular one, minus the final chit back to the originator; in place of that tally, the payee's
word reaches the payer directly through a contact point or back along the route"*) and **R31**'s
linear half (*"a linear lift closes the same loop through the communication between its two
endpoints"*).

**The one structural fact that distinguishes a line from a ring.** The route `<<A, B, C>>` has
tally edges `{A,B}` and `{B,C}` but **no `{C,A}` tally**. The closing link `<<C,A>>` is a payee→
payer *message* path (it is in `PolyClosing` ⊆ `MsgEdges`, so promises and votes still flow over
it in the broadcast model) but it carries **no shared record to finalise** — `TallyEdges`
excludes it. So `EdgeAtomicity`/`EdgeContainment` range over **two** edges on this route, not the
three a ring of the same length would have. Both linear configs pin this at startup with
`ASSUME TallyEdges = {{A,B},{B,C}}` / `ASSUME {C,A} \notin TallyEdges` / `ASSUME <<C,A>> \in
MsgEdges`; TLC evaluates every `ASSUME` before model-checking, so **the runs below are
themselves the confirmation** that the closing link is excluded from the tally set (a false
`ASSUME` aborts TLC at startup). This is the single most important check of the ticket, and it
holds.

#### LinearBasic — the corrected rule on a linear route: NO VIOLATION (bounded; exhaustive deferred)

Config: the direct linear counterpart of `CorrectedRefusalSplit` — `Polylines = {<<A,B,C>>}`,
`Cycles = {}`, `Voters = Participants = {A,B,C}`, `Byzantine = {C}` (equivocates its promise
P/NP), strict majority `CommitNeed = VoidNeed = 2`, `RefusalRule = "corrected"`,
`AllowVoteEquiv = FALSE` (route **shape** is the new variable here, not the fault — vote
equivocation is covered on the ring), `AllowHonestRefuse = FALSE`, deadline beyond the tick
horizon, `NetGC = TRUE`, `CONSTRAINT ExploreFrontier` (same soundness argument as
`CorrectedRefusalSplit`). The `.cfg` checks all six invariants `TypeInvariant`, `Atomicity`,
`EdgeAtomicity`, `VoidSafety`, `Containment`, `EdgeContainment`.

Result (TLC 2026-12-07, 4 workers, `-fpmem 0.5`, local-disk `-metadir`): **no violation.** A
bounded BFS chunk (~6 min, stopped clean) cleared the complete frontier through depth 18 and
into depth 19 — 94,248,821 states generated, 16,738,861 distinct — and a random-trace pass
(`-simulate -depth 100`, ~4 min) checked 37,548,643 states across 543,926 traces (trace length
mean 18). Neither found a violation of any of the six invariants. Depth context: every violation
the *current* rule exhibits on the ring is shallow (`VoidSafety` at depth 4, `Atomicity` at depth
14), and this BFS cleared the complete frontier well past both. The route is one tally edge
smaller than the N=3 ring (`CorrectedRefusalSplit`, 184.7 M distinct exhaustive), so the state
space is near it; the **exhaustive finish is deferred out-of-band** exactly as the other N=3
corrected runs are (rerun fresh, local-disk `-metadir`, `-fpmem 0.5`; plausibly 2–3 h).

`Containment`/`EdgeContainment` are **vacuous-safe** at this size and listed anyway (so the
linear route is checked against the full invariant set). With `Byzantine = {C}` the byzantine
neighbourhood is `ByzNbhd = {B,C}` — on a line `C`'s *only* tally partner is `B` (the ring's
`{C,A}` edge is gone), so `RemoteEdges = {}` (pinned by `ASSUME`) and no tally edge is remote
from the byzantine node. The corrected rule holds on a linear route exactly as on the ring.
Bears on **R5** (linear runs the same protocol), **C8/C5** (`Atomicity`/`EdgeAtomicity` hold on a
linear route), **R20/R24** (`VoidSafety`).

#### LinearSilent — R5/R31 closing-path delivery with a silent interior: NO VIOLATION (exhaustive) + both tiers witnessed

Config (companion of `SettlementDelivery`, reusing its `DPush`/`Pull` — not forked):
`Polylines = {<<A,B,C>>}`, `Byzantine = {}`, deadline quiescent, corrected rule. The payee `C` is
the **sole voter** (`Voters = {C}`, `CommitNeed = VoidNeed = 1`) — the deciding word on a payment
is the payee's acceptance — and `Crashed = {B}`: the **interior** node may go silent at any point
(the probes target promise-then-crash). `A` is the **remote party**: the payer beyond the
silence, the one R5 says must still hear the payee's word. `.cfg` checks `TypeInvariant`,
`Atomicity`, `EdgeAtomicity`, `VoidSafety` and `PayerStranded` under `DSpec`.

**A deviation from the ticket sketch, with its reason (recorded, not decided).** The ticket
proposed orienting `ResultEdges` "along the polyline **including** the closing payee→payer link
`C→A`". That is incompatible with witnessing the stranding the same ticket asks for: a direct
`C→A` push edge delivers the payee's word *straight* to the payer, so `A` would hear the outcome
regardless of whether the interior `B` is silent — the R31 stranding could never arise. R5 names
**two** delivery mechanisms for a line, and the direct `C→A` link conflates them; this config
separates them, one per tier:
- **"back along the route"** → `ResultEdges = {<<A,C>>, <<C,B>>, <<B,A>>}`. The payee `C`'s word
  travels `C→B→A` to reach the payer, **through** the interior `B` (`A→C` closes the cycle so
  promises circulate and `C` can complete). `A`'s *only* inbound push path is from `B` (pinned by
  `ASSUME`), so a silent `B` genuinely strands `A`. This is the no-help committed tier.
- **"directly through a contact point"** → the rescue variant puts `C` in `ContactPoints` with
  `AllowPull = TRUE`, so the stranded `A` pulls `C`'s merged copy *around* the silent `B`.

So the closing payee→payer path is modelled as a directional result flow back along the chain
(the `C→A` broadcast message path of `Settlement`'s `Peers` is the over-approximation the
directional model deliberately refines away), and the "directly through a contact point" half is
the contact-point pull. Both are R5 as written.

Result (TLC 2026-12-07, 4 workers, `-fpmem 0.5`, local-disk `-metadir`): **no violation,
exhaustive** — 2,957 states generated, 1,108 distinct, complete state graph depth 21, 0 left on
queue (the directional model with a sole voter is tiny; **no state constraint**, so this is a
true exhaustive verification, stronger than `LinearBasic`'s bounded run). The four safety
invariants and **`PayerStranded`** — R31's linear half sharpened to an invariant: *once `B` is
down without itself holding a deciding block, the payer `A` can never hold one* — hold over the
complete graph. (`PayerStranded`'s `~HoldsOutcome(B)` discriminator is sound by the same
whole-`held`-snapshot + `Byzantine = {}` argument as `DeliverSilentNoHelp`'s `RemoteStranded`,
written out in the module header; a reviewer should confirm that argument, since it is what makes
a *passing* invariant meaningful rather than vacuous.)

Reachability witnesses (each a `Probe*` violation from a scratch `.cfg` under `-simulate -depth
80`, found in well under a second — so the green verdict is not vacuous):

| Witness | Tier | Trace end state | Bearing |
|---|---|---|---|
| `ProbePayerStuck` violated (814 states, 98 traces) | no-help (`AllowPull = FALSE`, no contact point) | `decision[C] = commit`, `down = {B}`, `decision[A] = pending` and `~HoldsOutcome(A)` | **R31 linear half** / design.md § Contact points: the payee's word settles the near side while the payer, beyond the silent interior, stays pending — **loses nothing** (no false lock; `Finalize` is gated on `HoldsOutcome`) but never hears |
| `ProbePayerGetsOutcome` violated (628 states, 58 traces) | rescue (`ContactPoints = {C}`, `AllowPull = TRUE`) | final step `Pull(A)` from contact point `C`; `down = {B}`, `~HoldsOutcome(B)`, `HoldsOutcome(A)` | **R5 "directly through a contact point"**: `A` obtains the outcome around the silent `B` |
| `ProbePayerNeverOutcome` violated (8,724 states, 956 traces) | no-help, **circuit intact** | `HoldsOutcome(A)` (B relays the vote back before any crash) | **R5/R31 positive half**: with the circuit intact the payee's word *does* reach the payer back along the route — so the stranding is about the silence, not an unreachable result |

The silent-node case studied is deliberately the **interior** `B` (R31 is about an interior node
breaking the circuit). A silent payer or payee is a different case — the endpoints' differing
incentives are R5 prose, not a safety split — and is **out of scope** here, as the ticket
directs. `PromiseComplete` quantifies over all `Participants` regardless of route shape, so a
linear lift still needs every participant's `P` to commit (confirmed: in every witness `C`
reaches commit only on the complete promise set `{P_A, P_B, P_C}`).

Bearing on `docs/lift-model.md`: **R5** (both delivery mechanisms exhibited — back along the
route, and directly through a contact point), **R31** (the linear half confirmed as an invariant
and witnessed reachable), **R26** (the pulled block settles `A` regardless of who delivered it),
**C8/C5** (the four safety invariants hold exhaustively on the linear route). The **ticket's
`C→A`-in-`ResultEdges` sketch is noted as incompatible with witnessing the stranding** and is the
one place the model diverged from the ticket; the divergence is argued in `LinearSilent.tla`'s
header and is the thing to scrutinise on review. `docs/lift-model.md` is not edited.

### 13.485 trusted referees — one honest referee, safety: NO VIOLATION (bounded)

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

### 13.485 trusted referees — one honest referee, liveness & silence

The liveness + delivery complement of the safety section above, same arrangement (one trusted
third party, off the route, is the sole decider: `Voters = {R}`, `CommitNeed = VoidNeed = 1`,
corrected rule, `AllowLoss = FALSE`). It answers two questions safety does not: does the lift still
**finish** when a *participant* goes quiet (liveness, under `LiveSpec` + `PROPERTY Resolves`,
`Settlement.tla`), and what the parties **learn** when the *referee* — the lone decider — goes
quiet, before vs. after it has decided (delivery, under `DSpec`, `SettlementDelivery.tla`). All
runs TLC 2026-12-07, 4 workers (8 for the one 7-minute run), 5 GB heap, `-fpmem 0.5`, local-disk
`-metadir`.

#### Liveness — a single honest referee keeps the lift live even when a participant goes silent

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

#### Delivery — what the parties learn when the sole referee goes silent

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

### 13.485 trusted referees — two referees: the rule binding them decides who they can split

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

#### TwoRefUnanimity — (2,2), both honest referees, refusal race: NO VIOLATION (bounded) + 1–1 stall reachable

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

#### TwoRefWeakDeadline — (1,1), all honest, honest deadline race: Atomicity VIOLATED (no malice)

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

#### TwoRefAsymEquiv — (2,1), one equivocating referee: Atomicity VIOLATED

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

#### The six cells cited from the bounds (one-line arguments)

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

#### Notes on the mechanics (for a reviewer)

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

### 13.485 trusted referees — summary & MyCHIPs

The synthesis of the three 13.485 sibling sections above (one honest referee — safety; one honest
referee — liveness & silence; two referees). It assembles the single summary table across **one
referee** and **two referees** × **referee honest / silent / equivocating**, then reads the old
MyCHIPs single-referee analysis against it. **No new runs** — every cell cites a config recorded
above (marked **exhaustive** | **bounded** | **simulate**) or a **closed-form** argument from the
13.41 quorum-intersection bounds. Terms: a **split** = two honest participants lock opposite
outcomes (one believes the lift happened, the other that it did not — a C8/C5 safety break); a
**stall** = participants hang pending forever (a liveness break, C13); the **rule** is the voter pair
`(CommitNeed, VoidNeed)` — how many distinct commit / void votes settle each side — over `N = |Voters|`.

#### The summary table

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

#### The four MyCHIPs issues under one honest referee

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
  checks decision consistency, not chip balances; the overlift is the downstream consequence of the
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
  benefit (removing the originator-trust assumption) via the referee rather than via downstream-only
  messaging.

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

### 13.486 commit-wins — a valid commit always wins once seen: commit is permanent, and a split heals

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

### 13.487 commit-wins analyses + void-wins mirror — cost of a flip, who gets stranded, what stays stuck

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

#### The mirror and the kernels (exhaustive)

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

#### Who is left short — crash and cut topologies (bounded + argued)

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

#### The cost of a flip, and who can time it — dishonest-voter topologies (bounded)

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

#### What stays stuck — the no-flip cells (bounded, full invariant list sound)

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

#### The intermediary on a linear route (bounded + argued)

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

#### Additivity — the `"voidwins"` edit changed nothing under the other rules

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

### 13.487 commit-wins — the side-by-side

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

#### Can a split be permanent? (two honest parties locked on opposite outcomes, forever)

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

#### Which outcome can reverse?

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

#### What a flip costs a cheater — and when it can land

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

#### What still gets stuck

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

#### The mirror's decision content (reported, not decided)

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

#### Transient vs permanent — which formalisation carries each claim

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

#### Bearing, by id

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

### 13.488 recovery — the offender's position decides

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
all-void outcome); a party's downstream tally can commit before its upstream one
(settlement is per-tally); and **mid-wave, the honest giver whose upstream tally was just
reversed is short until it reverses its own downstream tally** — which is exactly the
wave-order gate `WaveReached`, and the partial-recovery boundary: a party that stalls
there (offline or by choice) harms only itself; the payer and payee of this config are
structurally floored at their intended outcomes (one incident tally each), so no *remote*
honest party is ever the one left off-balance. The fuller silence analysis is the sibling
ticket `tallynet-formal-silence-recovery`.

#### RecoveryVoteEquiv — one equivocating intermediary: NO VIOLATION (bounded + simulate), damage lands on X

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

Open here, resolved downstream: byzantine recovery abuse (double reversal, reviving a
dead lift, `X` attaching chits) is § 13.4882; referee equivocators, the proof-strength
sweep (`"equiv-submajority"`/`"void-set"`), and **the side-by-side comparison** are
§ 13.4883 below. Cycles and multi-equivocator placement were owned by
`tallynet-formal-recovery-positions` and are § 13.4881 below.

#### 13.4881 recovery positions — payer, payee, rings, and two cheats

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
  upstream already reversed — the same relation as before, no longer giver-centric). The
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
| `RecoveryTwoEquiv` | **two equivocators**: upstream B (pos 2) + nearest-to-payee D (pos 4), non-adjacent | up to the **payee-most** boundary (`{A,B},{B,C},{C,D}`; `{B,C}` attached by its honest receiver — its giver is the other cheat) | the nearest-to-payee equivocator D (−1); **the upstream equivocator B ends even** (`UpstreamEquivEven`) — its own double vote adds nothing once D is produced (`GeometryInvTwo` pins the boundary per produced-set) | bounded (7.3 M / 2.1 M, depth 11, 4.5 min) + sim (0.9 M / 1.9 k traces) |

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

#### 13.4882 recovery — can it be abused?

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
`B` now holds the proof (`ColludeNoStrand`) and its own `{A,B}` is reversed upstream, so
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

#### 13.4883 recovery — the referee equivocator: the nominator pays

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

#### 13.4883 proof strength — what evidence should license a reversal?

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

#### 13.4883 the wave's law — direction, stops, and who is short (consolidated)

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
passed on** — the pending-wave transient, a giver short until it attaches downstream
(reachable and non-damaging, § 13.488's transient #3) — and **can never be passed on** —
a permanent silence/refusal boundary, or the `"equiv-submajority"` licence retraction
(`DeadLiftStrandProbe`), where quiescence never arrives; the conditioned invariants are
then vacuously green, and the stall itself is the silence ticket's. *bounded + sim +
witnessed strand.*

#### 13.4883 a recovery time limit — argued, against

Should recovery chits stop being accepted after some cut-off? **Argued (no run): a
cut-off does not retire the risk, it relocates the deadline race into the repair layer
and hands the cheat a clock.** Three recorded results compose into the answer:

- **The race reappears one layer up.** A mid-chain party whose upstream tally is
  reversed just before its cut-off cannot pass the reversal downstream after it: an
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

#### 13.4883 what recovery does not fix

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

#### 13.4883 either-endpoint attach — reported as a design seam, not decided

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

### 13.4883 recovery — the side-by-side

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

#### The companion table — the two "payee decides" candidates (§§ 13.489–13.4892)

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

### 13.489 payee decides — the payee is the only voter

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

### 13.4891 payee decides + referee timekeeper — the referee can end a hanging lift, never decide one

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

#### Is this just a voting referee renamed? No — the powers differ in kind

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

### 13.4892 payee + referee timekeeper — abuse: the referee's worst is priced, and one coalition can steal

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

### 13.48951 silence — timeout-and-recover: convergence and progress

The foundation of the silence-recovery study (plan 13.4895). When a party in the middle of
a lift stops answering, ratification cannot propagate and parties upstream are left holding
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

### 13.48952 silence — containment & bearing: who is short, false timeouts, what is never certain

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
same transient the recovery study already admits (a downstream tally committing before an
upstream one), pinned to one unit while it lasts. **This contradicts the ticket's expected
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
tally's giver is the upstream silence — so an isolated party's **reserved capacity stays
locked** unless the wave arrived before the cut. Reverse chits move no value, so this costs
nothing at the chit layer in this module; it is the capacity layer the overlift ticket owns.

**Scope note.** The witness-module soundness (a restricted, crash-gated next-relation whose
every step still implies `SSpec`'s `SNext`) is argued in the headers of
`SilenceTwoCutsWitness.tla` / `SilenceTwoCutsMajorityWitness.tla`; those scratch modules are
witness generators only, never verdict carriers. The cross-rule side-by-side with pure
recovery and the timekeeper remains the capstone's (`tallynet-formal-silence-recovery`), not
reproduced here.

### 13.48953 silence — overlift: withhold-then-reveal, the per-party cap, the re-assertion cut-off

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

### 13.48954 silence — frozen-wave fix: the double-sign pair licenses finishing the unwind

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
upstream reversal, but its base case (`RIdx = 2`) holds unconditionally — without the guard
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
intermediary *means* its upstream tally is reversed and its give-side tally is not — named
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

### 13.48961 local lift — L0 (two-party release): release outranks commit, the race, and who hangs on a silent receiver

The first layer of the local-lift study (plan 13.4896, body preserved in git as
`13.4896-tallynet-formal-local-lift.md`, commit `65fca8a`). The candidate under test — a
candidate, not a decision — asks whether a lift can be reduced to **local realities**: what
each party decides for itself (the payee alone signs the outcome — rule 1; it may void
early), the rights it has with its *direct* partners (commit propagates payee→payer, void
payer→payee — rules 2–3), and a **timeout release** (rule 5): past the deadline plus a
grace period, the giver of a still-pending tally may ask its receiver to sign a release
chit — the tally then moves no value, and a commit arriving *later* does **not** revive it
(release outranks commit — the exact opposite of § 13.48951's commit-outranks-timeout,
which is why `Local.tla` extends `Recovery` and builds a fresh ledger rather than reusing
`Silence.tla`). L0 pins the release as strictly **two-party**: only the receiver's
signature releases, so a silent receiver means no release, ever. The carried release (L1),
the originator's confirmation and its race (L2), cheating and collusion (adversarial), and
the cross-design writeup are the sibling tickets.

**Mechanism** (`Local.tla` EXTENDS `Recovery`; module-list entry above). One new variable,
the per-tally chit ledger `rel` (`orig` / `release` / `reassert`, append-only, `Len <= 2`
typed but in fact `<= 1` in every L0 state). `SignRelease(n)` is the new action — its
guards are the whole licence: `n = Receiver(e)` (two-party), `now >= Expire + Grace` (the
C11 bounded-skew window; `Grace` adds no state, it only gates within the clock range),
`edge[e] # "commit"`, one release per tally, `Classify(held[n]) # "commit"` (the duty's
"produce the commit" arm: a receiver *holding* the proof ratifies instead of signing away
its own receipt — a proof merely in flight does not block, which is the race), and the
optional `SeekFirstOK`. `FinalizeL`/`RefinalizeL` append `orig` **iff no release is
present** — a commit landing on a released tally appends *nothing*: the ledger's silence is
the ranking, the `edge` variable still records the ratification, and that is exactly where
the ledger net `BalL` and the release-blind digest `BalCP` part ways. Consequences checked
rather than assumed: release and ratification never share a tally
(`ReleaseCommitExclusiveL` — holds by construction), `HasOrigL ⟺ committed-with-no-release`
(`LedgerCommitConsistentL`), every release the receiver's (`ReleaseByReceiverL`), ledger
append-only, each kind at most once, no reassert ever. Recovery's equivocation layer stays
structurally dead in every L0 config (`RecoveryEnabled = FALSE`, pinned by `RecovInertL`;
how the release and equivocation licences *rank* is deliberately left to the adversarial
sibling). Every inherited action is wrapped `UNCHANGED rel` (the add-a-variable trap;
`scratch-LocalPinned.cfg` is the regression). No `ExploreFrontier`: `SignRelease` and
commit-wins `Refinalize` stay live after every node has decided, and the space is bounded
by the finite signature set + `TimeLimit` alone.

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer (`-depth 60` for the two steered witness generators). **NO VIOLATION
anywhere except the deliberate witnesses, each recorded as expected.** Holding set (every
committed cfg): INVARIANTS `TypeInvariantL`, `ConvergesL`, `LedgerCommitConsistentL`,
`KindOnceL`, `NoReassertL`, `ReleaseCommitExclusiveL`, `ReleaseByReceiverL`, `RecovInertL`,
`OneUnitFloorL`, `SettledNoHonestShortL`, `VoidEndEvenL`, `Atomicity`, `EdgeAtomicity`,
`VoidSafety`; PROPERTIES `RecoveryStable`, `CommitStable`, `LedgerAppendOnlyL`
(`LocalDirectOff` adds `PayerStrandedOff`).

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalConverge` | all-honest base `⟨A,B,C,D⟩`, `Voters = {D}`, 1/1, commit-wins, `Expire 1 + Grace 0 < TimeLimit 2` | **no violation** of the full holding set | bounded (27.9 M gen / 5.46 M distinct, depth 16) + sim (3.10 M / 34.7 k traces) |
| `scratch-LocalReleaseProbe` | `ProbeNoReleaseL`, deliberately FALSE | **VIOLATED** — a release really attaches | sim, 158 states / 22 traces, <1 s |
| `scratch-LocalReleaseWaveProbe` | `ProbeNoReleaseWaveL`, FALSE | **VIOLATED** — two tallies released: the ask moves a hop (each release still an independent two-party act) | sim, 351 / 26, <1 s |
| `scratch-LocalCommitProbe` | `ProbeNoCommitL`, FALSE | **VIOLATED** — the lift can complete at all | sim, 4.9 k / 56, <1 s |
| `scratch-LocalRaceProbe` | `ProbeNoCommitAfterReleaseL`, FALSE | **VIOLATED** — **the race**: a tally released first, ratified after (edge commit, ledger released, value 0) | sim, 5.2 k / 57, <1 s |
| `scratch-LocalDigestProbe` | `ProbeDigestsAgreeL`, FALSE | **VIOLATED** — `BalL ≠ BalCP` on the raced tally: a release-blind reader would move the killed value — **the ranking is load-bearing** | sim, 21.8 k / 248, <1 s |
| `scratch-LocalStrandProbe` | `ProbeNoStrandL`, FALSE | **VIOLATED** — **the L0 harm, skew alone** (finding 3): an honest intermediary short with its receive released, no break, no byzantine party | sim, 41.9 k / 466, <1 s |
| `LocalEarlyVoid` | `ProbeNoVoidEndL`, FALSE (over `LocalConverge.tla`) | **VIOLATED** — the payee's early NC voids every tally; `VoidEndEvenL` (green in the committed run) says that ending leaves everyone exactly even | sim, 1.4 k / 21, <1 s |
| `scratch-LocalCleanEndProbe` | `ProbeNoCleanEndL` (`~AllCommittedCleanL`), FALSE (over `LocalConverge.tla`) | **VIOLATED** — the clean all-committed-no-release ending is reachable, so the headline `SettledNoHonestShortL` (green in the committed run) is **non-vacuous** — the commit-ending partner of `LocalEarlyVoid`/`VoidEndEvenL` | sim, <1 s |
| `scratch-LocalGrace1` | `Grace = 1`: the window opens at exactly `Expire + Grace = TimeLimit` | **VIOLATED** (`ProbeNoCommitAfterReleaseL`) — the race is reachable **at the latest possible release instant**: Grace narrows the window, it cannot close it | sim, 4.1 k / 50, <1 s |
| `scratch-LocalSeek` | `SeekFirst = TRUE` leg | **all HOLD** — full holding set + `SeekOrderedL` (every release's signer already had its own give dealt with) | bounded (25.0 M / 5.64 M, depth 16) |
| `scratch-LocalSeekReleaseProbe` | `ProbeNoReleaseWaveL` under `SeekFirst = TRUE`, FALSE | **VIOLATED** — releases reachable (payee-side first) under the ordering: the Seek green is non-vacuous | sim, 1.6 k / 66, <1 s |
| `scratch-LocalPinned` | add-a-variable regression: `ReleaseEnabled = FALSE` | **all HOLD** — `ProbeNoReleaseL` positively, both consistency invariants, `LedgerAppendOnlyL`: every wrapped action pins `recov` **and** `rel` | bounded (36.8 M / 8.31 M, depth 17) |
| `LocalBreakSilent` | one break: `⟨A,B,C,D,E⟩`, `Voters = {E}`, `Crashed = {D}` (one seat from the payee) | **no violation** of the full holding set | bounded (24.6 M / 4.80 M, depth 14) + sim (2.47 M / 31.3 k) |
| `scratch-LocalDirectShortBS` | `ProbeNoDirectShortBS`, FALSE | **VIOLATED** — C short, the silence a **direct partner** (C3/C4): receive `{B,C}` released, give `{C,D}` ratified, D dark | sim, 76.4 k / 972, 2 s |
| `scratch-LocalRemoteShortBSW` | `ProbeNoRemoteShortBS` via the **steered generator** `LocalBreakSilentWitness` | **VIOLATED** — B short, the silence **remote** (C5 broken at the value layer; finding 4's 49-state trace).  Unsteered, the witness was NOT found: sim 15.5 M states / 196 k traces (180 s) and BFS 94.6 M / 17.3 M to depth 15 (7 min) both came up empty — the ordering is deep (~depth 24), not absent | steered sim, 3.29 M / 22.2 k, 18 s |
| `scratch-LocalStuckGiveBS` | `ProbeNoStuckGiveBS`, FALSE | **VIOLATED** — **the trap held open**: C surrendered its receipt while its give `{C,D}` sits pending, window open, its only releaser dark | sim, 382 / 11, <1 s |
| `scratch-LocalSeekBS` | `SeekFirst = TRUE` over the one-break config | **all HOLD** — incl. `ProbeNoStuckGiveBS` **as a positive invariant**: the free-mode trap state is unreachable under the ordering (finding 9) | bounded (26.9 M / 6.13 M, depth 15) |
| `LocalTwoBreaks` | two breaks: `Crashed = {B, D}`, honest C isolated | **no violation** of the full holding set | bounded (25.4 M / 5.03 M, depth 13) + sim (2.80 M / 76.9 k) |
| `scratch-LocalIsolatedShortTBW` | `ProbeNoIsolatedShortTB` via the steered generator `LocalTwoBreaksWitness` | **VIOLATED** — C short with both partners dark: unrepairable (no reassert, no live peer).  Unsteered sim: 18.0 M / 496 k (150 s), no hit | steered sim, 427 k / 2.9 k, 3 s |
| `scratch-LocalIsolatedStuckTB` | `ProbeNoIsolatedStuckTB`, FALSE | **VIOLATED** — the locked ending: outer tallies released, C even, its give `{C,D}` locked for good; its receive `{B,C}` stays its own to surrender | sim, 2.8 k / 70, <1 s |
| `LocalDropAfterRelease` | `⟨A,B,C,D⟩`, `Crashed = {B}` — the party that both signs and gets a release | **no violation** of the full holding set | bounded (28.5 M / 5.75 M, depth 15) + sim (3.21 M / 70.2 k) |
| `scratch-LocalFreedThenDarkDR` | `ProbeNoFreedThenDarkDR`, FALSE | **VIOLATED** — B freed on its give, then dark: A's tally `{A,B}` unreleasable **forever** | sim, 214 / 6, <1 s |
| `scratch-LocalSignedThenDarkDR` | `ProbeNoSignedThenDarkDR`, FALSE | **VIOLATED** — the repairable mirror: B signed A's release then went dark; live C remains `{B,C}`'s releaser | sim, 1.1 k / 27, <1 s |
| `LocalCircular` | ring `⟨A,B,C,D,E⟩`, originator A = payee = sole voter, `Crashed = {C}`, wrap edge `{E,A}` a tally | **no violation** of the full holding set (ring `Intended` = 0 for everyone) | bounded (22.5 M / 4.37 M, depth 13) + sim (2.05 M / 26.1 k) |
| `scratch-LocalCircularStrand` | generic `ProbeNoStrandL` on the ring | **VIOLATED** — a ring member short with its receive released: the harm is **route-shape-independent** | sim, 188 k / 2.4 k, 4 s |
| `LocalDirectOff` | `⟨A,B,C⟩`, `Voters = {C}`, `Crashed = {B}`, directional push only (`OffSpec`), **no payee→payer edge** | **no violation — EXHAUSTIVE**, incl. `PayerStrandedOff` (B dark without a deciding block ⇒ A never holds one, commit **or** void) | **exhaustive** (6.10 M gen / 894 k distinct, full depth 30, 41 s) + sim (4.13 M / 294 k) |
| `scratch-LocalPayerOutcomeOff` | `ProbeNoPayerOutcomeOff`, FALSE | **VIOLATED** — the intact contrast: with B relaying, A does obtain the outcome back along the route | sim, 1.7 k / 129, <1 s |
| `scratch-LocalFreedStrandedOff` | `ProbeNoFreedStrandedOff`, FALSE | **VIOLATED** — A freed by B's release yet never learning the outcome: **capacity repaired, knowledge not** | sim, 217 / 19, <1 s |
| `scratch-LocalLockedStrandedOff` | `ProbeNoLockedStrandedOff`, FALSE | **VIOLATED** — B dark before signing: A stuck on knowledge **and** capacity, repairable by nobody alive | sim, 49 / 11, <1 s |

**1. Convergence and ledger discipline (R22) — green.** `ConvergesL` holds in every
reachable state of every config: a tally's value is a function of (edge status, release
presence) alone, whatever order the evidence landed in — anyone replaying the append-only
shared records computes the same nets, the reconnection-safety claim § 13.48951 made for
the silence rule carried to the opposite ranking. The structure under it is pinned the same
way (exclusivity, consistency, kind-once, receiver-only — table above), and the ranking is
*load-bearing*, not a bookkeeping nicety: on the released-then-committed tally the ledger
net `BalL` and the release-blind digest `BalCP` genuinely diverge
(`scratch-LocalDigestProbe`) — a reader that ignores releases would move value the release
killed.

**2. The race (C11) — Grace narrows the window, it cannot close it (run).** `Vote` is
deliberately not clock-guarded (the bounded-skew abstraction), so a commit *in flight* when
the release window opens can always ratify afterwards: witnessed at `Grace = 0`
(`scratch-LocalRaceProbe`) and at the **latest possible release instant** (`Grace = 1`,
window opening exactly at `TimeLimit` — `scratch-LocalGrace1`). The raced tally ends edge
committed, ledger released, value dead. This is the rule's standing cost, reported not
fixed: any party pondering a release is betting the proof is *not* already on the wire.

**3. The strand — the L0 harm needs no break and no cheat (run,
`scratch-LocalStrandProbe`).** In plain words: the deadline passes with the payee's
decision still in flight; honest C, asked by its giver B, signs the release on its
*receive* tally `{B,C}` — surrendering its own receipt; the commit set then arrives anyway
and ratifies C's *give* tally `{C,D}`. C ends at `BalL = −1` with the receipt signed away,
and — release outranks commit — **no late proof can ever revive it**: short, final. Skew
alone produces this on the all-honest base. The probe deliberately conditions on the
released receive: an intermediary merely waiting for an upstream proof (downstream
committed first) is Recovery's admitted *transient*, which heals when the proof arrives —
that is NOT this. Contrast § 13.48951: under the silence rule exactly this state heals by
re-assertion; under L0's ranking it is the permanent loss the rule trades for its finality.

**4. One break — the shortfall reaches a REMOTE party: C5 is broken at the value layer
(run, steered witness).** With one silence D a seat from the payee (`LocalBreakSilent`):
the *direct*-partner short (C3/C4 — the risk a partner accepted on its own tally) is
witnessed at trivial depth, but so is the **remote** one, and that is the headline. The
49-state trace (`scratch-LocalRemoteShortBSW`): every promise circulates; the clock passes
the deadline with the payee E's vote still unmade; the receivers D, E and B each answer
their givers' asks — `{C,D}`, `{D,E}`, `{A,B}` all released; E then votes commit after all,
the set circulates over the closing link `⟨E,A⟩`, and **every edge ratifies** — three
raced tallies move nothing, but `{B,C}`, never released, moves value. End state: B at −1
(give ratified, receipt signed away), C at +1, D dark — **the harm landed two seats from
the silence, on a party with no tally to the silent node**. Delay anywhere turns honest
releases elsewhere into losses, and the break only pins the result permanent. Contrast the
containment principle (C5, design.md principle 5) and § 13.48952, where the silence rule's
re-assertion heals every such shape: under L0 the two-party release **breaks C5**. Also
witnessed: **the trap** (`scratch-LocalStuckGiveBS`) — C surrendered its receipt while its
own give `{C,D}` sits pending with its only possible releaser dark: a party can always
surrender its *receipts*, it can never free its own *gives*. That asymmetry is the shape of
everything below.

**5. Two breaks — the isolated party, short or locked (run).** Honest C between two
silences (`LocalTwoBreaks`): the **short** ending (receive released, give ratified, both
partners dark — `scratch-LocalIsolatedShortTBW`, steered) is permanent on two independent
grounds: no reassert exists, and C's held set can never grow (its only peers are down). The
**locked** ending (`scratch-LocalIsolatedStuckTB`): both outer tallies released — B freed A
before going dark, E freed D — C exactly even, and C's give `{C,D}` unreleasable for good,
while its receive `{B,C}` remains its own to surrender at any time. C loses nothing but
carries dead reserved capacity (H1) on the give side forever.

**6. Partial failure around the release — which stranding is repairable (run).**
`LocalDropAfterRelease` (`Crashed = {B}`, the party that both signs and gets releases):
**freed-then-dark** (`scratch-LocalFreedThenDarkDR`) — C releases B's give, B walks away
whole and goes dark, and A — who did nothing, and whose partner lost nothing — is left with
`{A,B}` unreleasable forever. **Signed-then-dark** (`scratch-LocalSignedThenDarkDR`) is the
mirror and is *repairable*: B freed A before going dark, and B's own give `{B,C}` stays
releasable by the live C. In L0 nothing "passes on": a release helps exactly one giver,
once. The unrepairable direction is precisely what L1's carried release exists to address —
the asymmetry to test there. **Modelling boundary (stated, not checked):** `rel` is a
shared per-tally record (the `edge` precedent), so "receiver signs, then crashes *before
the giver sees it*" is not representable — signature and mutual visibility are one atomic
step; what the config does explore is every ordering of sign/crash/ratify across
*different* tallies. A signature-delivery treatment needs the held-layer release first
(flagged for L1, where the release must travel).

**7. Circular — the harm is route-shape-independent (run).** On the ring
(`LocalCircular`, originator = payee = sole voter, wrap edge `{E,A}` a real tally —
`RIdx = Pos(Giver)+1` uniform, the `RecoveryCircular` wrap note) everyone's `Intended` is
0, and the *generic* `ProbeNoStrandL` is violated as-is (`scratch-LocalCircularStrand`): a
ring member whose receive was released while its give ratified ends short exactly as a
polyline intermediary does. Nothing about rule 5's failure modes is special to payments.

**8. The direct channel off (open choice (b), R5/R31) — the payer learns NOTHING, commit
or void, and the release does not help it learn (run, exhaustive).** `LocalDirectOff`
replaces the broadcast gossip with directional push back along the route and **removes the
payee→payer edge** (`REdgesOff`; `SettlementDelivery.DPush`'s shape inline — the module
cannot be co-extended past the Settlement diamond — with `ContactPoints`/`Pull`
deliberately absent: the committed no-help tier). The model is small enough to finish:
**`PayerStrandedOff` holds over the complete state space** (894 k states, depth 30) — once
the interior B is dark without itself holding a deciding block, the payer A never obtains
one, **commit or void**: the plan's "do payer-side parties learn of a void without the
direct channel?" is answered **no** by the same stranding as the commit case (the
soundness argument is LinearSilent's, re-derived in the module header for both outcomes
under the live clock: every outcome needs a payee signature, and every path for one runs
through B; unlike LinearSilent this leg has releases and the deadline NC live, so it is
its own model, not a citation — the shared parts are the geometry pins and the argument's
shape). What the release adds is the finding: **knowledge and capacity part ways**. A freed
by B's release yet never learning the outcome (`scratch-LocalFreedStrandedOff` — capacity
repaired, knowledge not); A stuck on **both** when B goes dark before signing
(`scratch-LocalLockedStrandedOff` — and with the channel off, nobody alive can repair
either). The intact contrast (`scratch-LocalPayerOutcomeOff`) pins that the stranding is
the silence, not an unreachable result. R5's rescue (a contact point) is the delivery
study's answer (§ 13.47/13.48) and is deliberately not armed here.

**9. SeekFirst — the honest ordering converts "short" into "stuck" (run + argument).**
With the "first seek the same release toward the payee" duty armed (`SeekFirst = TRUE`), a
receiver may release its giver only once its own give is released or committed; the full
holding set still holds and the order is pinned payee→payer (`scratch-LocalSeek` +
`SeekOrderedL`; non-vacuous by `scratch-LocalSeekReleaseProbe`). Over the one-break config
the free-mode trap state — receipt surrendered while the give sits locked — is
**unreachable**: `scratch-LocalSeekBS` checks `ProbeNoStuckGiveBS` *as a positive
invariant* and it holds (bounded, depth 15; the free-mode witness sat at trivial depth, 382
sim states). It also holds by argument: at sign time the gate requires the give released or
committed, releases are append-only and commits permanent, so the gate cannot be un-met in
any later state. The price is the conversion: while a dark receiver keeps one give pending,
**nobody payer-side of it may release at all** — the silence's lock spreads route-wide as
reserved capacity (H1) instead of landing on one party as a loss. Ordering trades "V short"
for "everyone payer-side stuck", it does not remove the harm.

**10. The early void (open choice (a)) — clean (run).** The payee's deadline NC before any
C ends the lift: every tally voids (`LocalEarlyVoid` witness) and that ending leaves every
party exactly even (`VoidEndEvenL`, green in every committed run — it also covers a
released tally that later voids: both are value-inert). Rule 1's early-void option costs
nobody anything at the value layer; what it costs at the *knowledge* layer with the channel
off is finding 8.

**11. Blame (C9) — argument, grounded in the runs.** At the signature layer a receiver
that *hides* and one that is *dead* produce the identical observable: no release, no
commit, a passed deadline. The ledger records who **did** act (`by` on every chit), so a
signed release is attributable evidence of cooperation — but absence of one proves nothing
against anyone (C9: silence and outage are indistinguishable; a timed-out lift is never
known dead — C13's face here is that the raced commit *does* still arrive and ratify, it
just moves nothing). L0 therefore has no blame story for the stuck-give trap: the giver
locked by a silent receiver cannot even demonstrate the silence. What evidence a *carried*
release or a confirmation adds is the L1/L2 siblings' question.

**Scope notes (the siblings).** Deliberately not asked here: the carried release — a
signed release voiding a give-tally unilaterally, the candidate repair for findings 4–6's
unrepairable strandings (`-l1`); the originator's confirmation and the L2a/L2b race
(`-confirm`); cheating alone, collusion and the blame ledger under malice (`-adversarial`
— including how the release licence ranks against Recovery's equivocation licence, flagged
in the module at `AttachRecoveryL`); and the cross-design side-by-side with the silence
rule and the timekeeper (`-writeup` — this section deliberately does not touch the
§ 13.4895 comparison table). All L0 verdicts here are bounded + sim except `LocalDirectOff`
(exhaustive) and the sub-second probe witnesses; the two steered witnesses are genuine
reachable states of their unsteered specs (restriction only removes behaviours — soundness
argument in each witness module's header).

### 13.48962 local lift — L1 (carried release): containment repaired, the loss runs to the payee or parks on the dark

The second layer of the local-lift study (plan 13.4896; mechanism in `Local.tla` behind the
`CarriedRelease` switch — module-list entry above). **Rule 5+**: once a party has *seen* a
release on the tally where it is RECEIVER — its own receipt is gone — it may append a
release chit to the tally where it is GIVER, **unilaterally, no receiver signature**, and
pass the token on; so on down the route to the payee, which has no give-tally and absorbs
the loss. This is the candidate repair for exactly what L0 reported broken: finding 3's
permanent skew strand, finding 4's remote short (C5 broken), findings 5–6's unrepairable
strandings behind a dark receiver. The headline, run: **it works at the value layer** —
`CarriedContainmentL` (at rest, no *live* honest party except the payee ends short) holds
in every carried config, bounded + sim, **containment (C4/C5) restored** where L0's
two-party release broke it. What the repair costs, also run: the loss has to land
somewhere — on the **payee** (its payment forfeited, exactly −1 of intention:
`PayeeSinkEvenL`) or on a **dark party** (the dropout sink), and the matching **+1
windfall rests wherever the first release was seeded, pinned by no invariant** (finding 4
below).

**Mechanism notes** (header of `Local.tla`, decisions pinned there). Two new variables
over L0: `rheld` (tokens delivered per node) and `rnet` (in-flight token messages), both
frozen `{}` with the switch off. **Visibility is held, not god's-eye** (the ticket's
central constraint): a chit is held by its *signer* from the signing instant
(`SignedRelsL`, derived from `rel`'s `by` field); everyone else — the tally's co-endpoint
included — holds it only after delivery (`SeenRelsL(n) = SignedRelsL(n) ∪ rheld[n]`), and
every carry-licence read goes through `SeenRelsL`. Contrast `PayeeReferee.tla`'s
receipt/`rexpired` NOTE, which declined exactly this and read its booleans god's-eye
(sound there — one honest signer, delivery schedule irrelevant): here *who has seen the
release* IS the question, so the signature travels — `CarryRelease` queues the new chit's
token to the give-tally partner atomically (appending to the shared record initiates its
sync; the partner's *visibility* still waits for `DeliverReleaseL`), and
`PushReleaseL`/`DeliverReleaseL` re-gossip in `Push`/`Deliver`'s exact shape. God's-eye
reads of `rel` remain only in the value layer (`BalL` — analyst's accounting), the dedup
guards, and property *antecedents*.

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer (`-depth 60` for the steered witness generator). **NO VIOLATION anywhere
except the deliberate witnesses, each recorded as expected.** The L1 holding set (every
committed carried cfg): INVARIANTS `TypeInvariantL`, `ConvergesL`,
`LedgerCommitConsistentCL`, `KindOnceL`, `NoReassertL`, `ReleaseByEndpointL`,
`TokenGenuineL`, `CarryOrderedChainL`, `CarriedContainmentL`, `PayeeSinkEvenL`,
`ReleaseFreesGiverL`, `RecovInertL`, `OneUnitFloorL`, `SettledNoHonestShortL`,
`VoidEndEvenL`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`,
`CommitStable`, `LedgerAppendOnlyL` (`LocalCarriedCircular` adds `RingCarriedEvenL`).
Note the deliberate swap against L0: the strict `ReleaseCommitExclusiveL` /
`LedgerCommitConsistentL` / `ReleaseByReceiverL` hold **only with the switch off** — the
reverse arm breaks them by design (finding 3).

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalCarriedPayee` | all-honest carried base `⟨A,B,C,D⟩` (= `LocalConverge` constants + carry, ordered licence) | **no violation** of the full L1 holding set | bounded (19.6 M gen / 4.20 M distinct, depth 14) + sim (1.58 M / 12.5 k traces) |
| `scratch-LocalCarryProbe` | `ProbeNoCarryL`, deliberately FALSE | **VIOLATED** — a unilateral giver-signed release really attaches: rule 5+ fires | sim, 2.1 k / 19, <1 s |
| `scratch-LocalCarryWaveProbe` | `ProbeNoCarryWaveL`, FALSE | **VIOLATED** — two tallies carried-released: the token moved a hop, the wave is real | sim, 6.9 k / 56, 1 s |
| `scratch-LocalPayeeSinkProbe` | `ProbeNoPayeeSinkL`, FALSE | **VIOLATED** — the loss runs **all the way to the payee**: its own receive `{C,D}` carried-released by its giver | sim, 366 / 7, <1 s |
| `scratch-LocalLateCommitProbe` | `ProbeNoLateCommitRevivesL`, FALSE | **VIOLATED** — a late commit lands on a carried-released tally: edge ratified, no `orig`, value stays 0 (finding 6 non-vacuous) | sim, 16.0 k / 123, 1 s |
| `scratch-LocalReverseCarryProbe` | `ProbeNoReverseCarryL`, FALSE | **VIOLATED** — the **reverse arm** fires: a carried release lands on an already-committed tally and zeroes it | sim, 125 k / 1.0 k, 2 s |
| `scratch-LocalCarriedUnordered` | `CarryOrdered = FALSE` sweep: holding set MINUS `CarryOrderedChainL` | **all HOLD** — unordered carrying reaches no per-tally-unsound state (finding 7) | bounded (20.3 M / 4.39 M, depth 14) + sim (1.68 M / 13.3 k) |
| `scratch-LocalCarriedUnorderedStart` | `CarryOrderedChainL` alone under `CarryOrdered = FALSE` | **VIOLATED** — **the payer-start escape**: a remote token licenses the payer to start a fresh unwind (finding 7) | sim, 508 / 8, <1 s |
| `LocalCarriedConverge` | one break `⟨A,B,C,D,E⟩`, `Crashed = {D}` (= `LocalBreakSilent` + carry) | **no violation** of the full L1 holding set | bounded (17.8 M / 3.79 M, depth 12) + sim (1.27 M / 10.7 k) |
| `scratch-LocalCarriedRepairedCC` | `ProbeNoRepairedCC`, FALSE | **VIOLATED** — **C repaired**: L0 finding 4's short party rests EVEN — receive `{B,C}` released, give `{C,D}` shed by its own carry, D dark | sim, 436 / 14, <1 s |
| `scratch-LocalCarriedDarkSinkCC` | `ProbeNoDarkSinkCC`, FALSE | **VIOLATED** — **the dark sink**: the loss moved ONTO the silent D (−1, its receive carried away, its give committed); 43-state trace, windfall rests at the payer A (finding 4) | sim, 333 k / 2.8 k, 6 s |
| `LocalCarriedTwoBreaks` | two breaks, `Crashed = {B, D}`, honest C isolated | **no violation** of the full L1 holding set | bounded (18.2 M / 3.99 M, depth 12) + sim (1.68 M / 33.3 k) |
| `scratch-LocalCarriedIsolatedCT` | `ProbeNoIsolatedRepairedCT`, FALSE | **VIOLATED** — the isolated C **repairs itself**: both partners dark, receive self-released (self-signed = self-seen), give self-carried, C even — the ending L0 could not reach | sim, 1.3 k / 41, <1 s |
| `scratch-LocalCarriedDarkShortCT` | `ProbeNoDarkShortCT`, FALSE | **VIOLATED** — loss on dark D again; 36-state trace: windfall rests at dark B this time (finding 4) | sim, 103 k / 2.0 k, 3 s |
| `LocalCarriedDropMid` | `⟨A,B,C,D⟩`, `Crashed = {B}` — the carrier drops mid-wave | **no violation** of the full L1 holding set | bounded (19.7 M / 4.32 M, depth 14) + sim (2.14 M / 36.5 k) |
| `scratch-LocalCarriedLossAtDropCDW` | `ProbeNoLossAtDropCD` via the **steered generator** `LocalCarriedDropMidWitness` | **VIOLATED** — the loss **ends at the dropout**: B freed its giver pre-crash, dropped before shedding its give, give ratified — B dark and short (25-state trace).  Unsteered: sim 150 s no hit (after B's release the walk usually carries `{B,C}`, killing the un-released conjunct); BFS saturates depth 14 at 5 min (51.0 M gen / 10.6 M distinct), witness at ~depth 17+ | steered sim, 58.1 k / 648, 1 s |
| `scratch-LocalCarriedHandoffCD` | `ProbeNoHandoffCD`, FALSE | **VIOLATED** — **the handoff survives the crash**: B carried `{B,C}` (token queued atomically) then dropped; C, holding the delivered token, carries `{C,D}` on (finding 2) | sim, 22.7 k / 394, 1 s |
| `LocalCarriedCircular` | ring `⟨A,B,C,D,E⟩`, originator A = payee = sole voter, **`Crashed = {}`** (deliberate deviation from L0's `{C}`: dropout geometry is DropMid's; this isolates the wrap-around) | **no violation** — full L1 holding set **+ `RingCarriedEvenL`** (the rest law: everyone exactly even at rest) | bounded (15.1 M / 3.36 M, depth 12) + sim (715 k / 3.2 k) |
| `scratch-LocalCarriedFullUnwindCR` | `ProbeNoFullUnwindCR`, FALSE | **VIOLATED** — the **full carried unwind**: all five ring tallies released, seeded by one two-party release and carried the rest of the way round | sim, 830 / 23, <1 s |
| `scratch-LocalCarriedWrapCarryCR` | `ProbeNoWrapCarryCR`, FALSE | **VIOLATED** — the **originator carries across the wrap**: its receive `{E,A}` released, its give `{A,B}` shed by its own hand — "finish, never start" does not special-case the originator | sim, 1.5 k / 10, <1 s |
| `scratch-LocalCarryPinned` | add-a-variable regression for the **token layer**: pure L0 constants over `LocalConverge.tla`, switch off | **all HOLD** — `CarryInertL` positively (`rnet`/`rheld` frozen), L0 ledger discipline, `LedgerAppendOnlyL`: every wrapped action pins the two new variables | bounded (33.2 M / 6.44 M, depth 16) |
| `LocalDirectOff` (re-run) | the L0 exhaustive leg, now carrying two frozen extra variables | **no violation — EXHAUSTIVE, EXACT match to the L0 run**: 6,099,717 generated / 893,658 distinct / full depth 30, `PayerStrandedOff` holds — the frozen token layer adds zero states | exhaustive, 42 s |

**1. The headline — containment repaired at the value layer (C4/C5, R30; run).** Every
shape L0 reported as a live honest party's permanent loss or lock now rests even, by that
party's *own unilateral act*: the one-break short (L0 finding 4's C — witnessed even,
`scratch-LocalCarriedRepairedCC`), the isolated two-breaks party (L0 finding 5 — it can
always release its own receive, and that self-signed chit is already *seen*, so the carry
on its give needs **no live partner at all**: `scratch-LocalCarriedIsolatedCT`), and the
freed-then-dark stranding (L0 finding 6 — the carried release is precisely the
"passes on" L0 lacked). `CarriedContainmentL` pins it as an invariant, conditioned on rest
(`AllDealtL ∧ CarryRestL` — a licensed carrier that has not yet carried is mid-wave,
Recovery's admitted transient #3, excluded exactly as `WaveDone` excludes it): **no live
honest non-payee below its committed intention, anywhere, in any carried config** —
bounded + sim, not exhaustive. R30's progress claim strengthens from L0's "frees its own
reserved credit" to "frees it even when every partner is dark or silent" (H1: the L0
stuck-give trap and the two-breaks lock both dissolve — no dead reserved capacity at rest
for live parties).

**2. The signature travels — and the handoff survives the carrier (R31; run).** The wave
is a chain of *held* facts: each carry is licensed by a chit the carrier signed itself or
a token delivered to it, never by a fact it cannot possess (the module-header contrast
with `PayeeReferee`'s god's-eye receipt). Because `CarryRelease` appends to the shared
two-party record *and* queues the token atomically, a carrier crashing immediately after
its carry does not break the chain: the next party still receives the token and carries on
(`scratch-LocalCarriedHandoffCD` — B carries, drops, C passes it on). The chit outlives
its carrier; `rel` stays append-only (`LedgerAppendOnlyL`, R31) and no token ever names an
unreleased tally (`TokenGenuineL`). The L0 modelling boundary ("receiver signs then
crashes before the giver sees it" unrepresentable) is now half-lifted: *carried* chits
have an explicit delivery schedule; the two-party `SignRelease` chit still appears to both
endpoints atomically — flagged for the adversarial sibling if signature withholding is to
be modelled.

**3. The two pinned guard decisions (module header; run).** (i) **Ordered licence, not
`WaveReached`** — the licence is "a seen release on the tally where *n* is receiver",
which has **no unconditional base case**: a chain must be seeded by a genuine two-party
release, and a polyline's payer (no receive-tally) can never start one ("finish, never
start" — the `PayeeReferee.FinishFrozenWave` lesson, whose `RIdx = 2` base case would have
licensed the payer; `CarryOrderedChainL` pins the chain grounding as an invariant).
(ii) **The reverse arm** — no `edge ≠ "commit"` guard: a carry may land on an
already-ratified tally and *reverse* it (rule 5+'s "void or reverse", witnessed
`scratch-LocalReverseCarryProbe` → `ProbeNoReverseCarryL`). Without it the C11 race
would re-strand whoever a commit outran and the loss would stop short of the payee.
Consequence, checked: `orig` and `release` may now share a tally, so the holding set
carries the weakened `LedgerCommitConsistentCL` (`orig` still only on a committed edge; a
committed edge with no release still carries its `orig`) and `ReleaseByEndpointL` (every
chit signed by one of the tally's own endpoints — receiver for rule 5, giver for rule 5+);
`ConvergesL` survives **unchanged** (R22 — the value law never cared which side signed,
and reconnection-replay convergence carries straight over from L0). No clock and no
`Classify` guard on the carry: a carry is only enabled once some release exists and
`SignRelease` is already clock-gated, so carries are inherently post-window; a holder of
the full commit set may still carry — that is the reverse arm, not an accident.

**4. Where the loss lands now — and where the windfall rests, unpinned (C13, H1; run).**
At rest the −1 sits on the **payee** (its payment forfeited, exactly: `PayeeSinkEvenL`,
reachability `scratch-LocalPayeeSinkProbe`) or on a **dark party** — the wave cannot cross
a break (a token queued to a down node waits forever, `Deliver`'s rule), so the loss parks
at whoever stopped passing it on: the silent D in one-break
(`scratch-LocalCarriedDarkSinkCC`), dark D behind isolated C in two-breaks
(`scratch-LocalCarriedDarkShortCT`), the dropout B itself in DropMid
(`scratch-LocalCarriedLossAtDropCDW` — B freed its giver then dropped before shedding its
own give: self-inflicted by its own pre-crash signature, C12's shape). The matching **+1
rests at the giver of the first-released (seed) tally, and no invariant pins that**: in
the dark-sink trace it is the *payer* A (its give raced — released, committed, value
dead — so A keeps its unit while the payee is still paid by D); in the two-breaks trace it
is the *dark B*. Read from witness traces, not proven as a law. Note what this means one
layer up: a party can profit from a lift completing against a released tally, and under L1
nothing claws that back — the originator's confirmation (L2) is the sibling that asks
whether the windfall can be prevented rather than just located. C13's L0 face persists
unchanged: the raced commit still arrives and ratifies, it just moves nothing.

**5. The ring — fully committed or fully unwound, nothing between (run + argument).** On
the no-crash ring the rest law `RingCarriedEvenL` holds as an invariant: **everyone
exactly even at rest, always**. The argument (module header): one released tally at rest
forces, receiver by receiver around the ring (`CarryRestL`'s closure — downstream closure
on a cycle is the whole ring), every tally released; so rest is full circulation or full
unwind, both value-even. Both endings witnessed: the full carried unwind
(`scratch-LocalCarriedFullUnwindCR`) and the originator itself carrying across the wrap
seam (`scratch-LocalCarriedWrapCarryCR` — the originator is just another finisher;
`CarryOrderedChainL` stays green because the wrap release grounds its chain). Bounded +
sim, plus the closure argument; `Crashed = {}` by design — a ring with a dropout is
DropMid's geometry wrapped, not re-run (deviation from L0's `LocalCircular` recorded in
the module header).

**6. A release stays final under L1 (R30/R31; run).** `ReleaseFreesGiverL` — the
`-writeup` claim "a release frees the giver for good" — holds in every carried config:
nothing in L1 revives a released tally's value; a late commit still ratifies the edge and
moves nothing (`scratch-LocalLateCommitProbe`). Definitionally immediate from the ranking
plus append-only, committed so the *absence* of any reviving mechanism is pinned where L2a
will add one (`reassert` sits unused in the kind set; `NoReassertL` still green). The
answer changes under L2a — that is the sibling's question, not this layer's.

**7. The unordered leg — per-tally sound, but the payer escapes (run; flagged for
`-adversarial`).** With the wave guard off (`CarryOrdered = FALSE`: *any* seen release
licenses *any* give) the holding set minus `CarryOrderedChainL` **still holds**
(`scratch-LocalCarriedUnordered`, bounded + sim): no unsound ledger state, no live honest
short at rest — the per-tally discipline and the value law are order-independent. What
breaks is exactly the chain law: `scratch-LocalCarriedUnorderedStart` violates
`CarryOrderedChainL` in a 508-state sim — **the payer, licensed by a remote token, starts
a fresh unwind of a tally whose giver was never freed by its receiver**. In honest hands
that is harmless here (the payer sheds a give it would otherwise pay — someone downstream
ends short or the payee does, and containment still holds at rest); in *byzantine* hands
"any token licenses my give" is a payer-escape primitive — mint or forward one token,
unwind your own payment while the lift completes elsewhere. The ordered licence is the
committed form; the unordered result is a report, and the escape shape is flagged for the
`-adversarial` sibling (R5's evidence question: a carried chit names its signer, so an
unordered carry is at least *attributable*).

**8. Regressions — L0 is byte-for-byte undisturbed (run).** The token layer adds two
variables to every L0 config's state vector; two pins certify nothing else moved:
`scratch-LocalCarryPinned` (pure L0 constants, switch off) holds `CarryInertL` positively
— `rnet`/`rheld` frozen at `{}` through every wrapped inherited action — alongside the L0
ledger discipline; and the `LocalDirectOff` **exhaustive** leg re-ran to the **exact**
L0 numbers (6,099,717 generated / 893,658 distinct / depth 30, `PayerStrandedOff` green),
so the frozen layer provably adds zero reachable states there. The L0 findings table
stands unmodified.

**Honest scope.** Every L1 verdict is **bounded BFS (depth 12–16) + sim**, except the
`LocalDirectOff` regression (exhaustive) and the sub-second probe witnesses; the ring rest
law adds the closure **argument**; the windfall location (finding 4) is **read from two
witness traces**, not an invariant; the steered `LocalCarriedDropMidWitness` run is a
genuine reachable state of the unsteered spec (restriction only removes behaviours —
soundness argument in the module header, the `LocalBreakSilentWitness` precedent). Resting
states deeper than the bounded frontiers are unchecked — in particular no exhaustive leg
exists for any *carried* config (the token layer's breadth puts even the 4-node base past
an agent-runnable exhaustive run; a human/CI batch could close that). Deliberately not
asked here: byzantine token forgery, withheld tokens, and the release-vs-equivocation
licence ranking (`-adversarial`); the confirmation and its race (`-confirm`); the
cross-design comparison (`-writeup`). The goods/capacity layer stays off-model (H1 enters
only as the freed-capacity reading in finding 1).

### 13.48963 local lift — L2 (confirmation; L2a vs L2b): the payer's sign-off, safe-to-ship, and the clash priced both ways

The third layer of the local-lift study (plan 13.4896; mechanism in `Local.tla` behind the
`ConfirmRace` switch — module-list entry above). **Rule 6**: the originator (payer) signs
a **confirmation** once its own give-tally is orig-good with no release attached
(`SignConfirm`'s guard; `ConfirmNeedsGoodChit` pins that it never attests anything less),
and the payee does not ship before the confirmation reaches it — goods are outside the
model, so "shipped" reads as `SeenConfL(Payee)` throughout. Like the L1 token, the
confirmation is a **held fact, never god's-eye**: the signer holds it from the signing
instant, everyone else only after a delivery (`SeenConfL(n) = signed-by-n ∨ cheld[n]`;
transport `PushConfL`/`DeliverConfL` in `Push`/`Deliver`'s shape; `ConfGenuineL` — no
counterfeit in flight; `ConfStableL` — signed once, never unsigned). L2 exists to answer
**when is it safe for the payee to ship**, and to price the one remaining clash — a
confirmation meeting a timeout release on the same tally — under **both** resolutions, as
a comparison, not a decision: **L2a**, confirmation wins (the released chit **re-asserts**
— `ReassertL`, the ledger's third kind, receiver-signed and licensed only by a *seen*
confirmation on a ratified, released tally: `ReassertNeedsConfirmL` /
`ReassertByReceiverL` / `ReassertOnCommitL`; the ranking becomes
confirmation-outranks-release-outranks-unconfirmed-commit —
`ReleasedDeadUnlessReassertL`, `Silence.RuleEffectS`'s shape licensed by the confirmation
instead of the bare commit), and **L2b**, release wins (no re-assertion exists; the
confirmation is value-inert information and a carried unwind runs to the payee even when
it already shipped). The L2a capacity price is measured with `SilenceOverlift.tla`'s H1
layer adapted (`lift2`, an abstract second lift reusing freed room; derived
`ReservedL = Exposure1L + Exposure2L` against the per-partner `BoundL`; both promise arms
honest-discipline-guarded, so mere over-promising can never be the culprit —
`OverliftShapeL`, `Lift2MonotoneL`).

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer (`-depth 60` for the steered witness generators). **NO VIOLATION anywhere
except the deliberate witnesses, each recorded as expected.** The **L2a holding set**
(`LocalConfirmPaid` / `LocalConfirmPartial` / `LocalConfirmN5`): INVARIANTS
`TypeInvariantL2` (the `rel` bound grows to 3 — orig + release + reassert can share a
committed-then-reversed-then-reasserted tally; L0/L1 keep the tight `TypeInvariantL`),
`ConvergesL2`, `LedgerCommitConsistentCL`, `KindOnceL`, `ReleaseByEndpointL`,
`TokenGenuineL`, `CarryOrderedChainL`, `ConfirmNeedsGoodChit`, `ConfGenuineL`,
`ReassertNeedsConfirmL`, `ReassertByReceiverL`, `ReassertOnCommitL`,
`ReleasedDeadUnlessReassertL`, `ConfirmedChitStandsL`, `ConfirmedEvenA`,
`CarriedContainmentNoConfL`, `ProbeNoLift2L` (positive — capacity layer frozen where the
overlift question is not asked), `RecovInertL`, `OneUnitFloorL`, `SettledNoHonestShortL`,
`VoidEndEvenL`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`; PROPERTIES `RecoveryStable`,
`CommitStable`, `LedgerAppendOnlyL`, `ConfStableL`, `CleanStaysCleanL`. Note the
deliberate swaps against L1: `NoReassertL`, `ReleaseFreesGiverL`, `ConvergesL`,
`CarriedContainmentL` / `PayeeSinkEvenL` and (on the ring) `RingCarriedEvenL` are **not**
checked under L2a — the re-assertion breaks each by design (mid-reassert states, or the
reassert arm itself); their successors are `ReleasedDeadUnlessReassertL`, `ConvergesL2`,
the `~conf` restrictions `CarriedContainmentNoConfL` / `RingCarriedNoConfEvenL`, and the
L2a headline `ConfirmedEvenA`. `LocalConfirmRaceA` swaps `ProbeNoLift2L` for
`OverliftShapeL` + `Lift2MonotoneL` (lift2 armed); `LocalConfirmRaceB` (L2b) instead
carries **L1's value layer pin for pin** — `NoReassertL`, `ReleaseFreesGiverL`, original
`ConvergesL`, unrestricted `CarriedContainmentL` / `PayeeSinkEvenL` — plus the
confirmation pins and `ProbeNoOverliftL` **positive with lift2 armed**;
`LocalConfirmCircular` drops `ConfirmedChitStandsL` (ring counterexample, finding 5) and
uses `RingCarriedNoConfEvenL`.

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalConfirmPaid` | all-honest L2a base `⟨A,B,C,D⟩` (= `LocalCarriedPayee` constants + confirmation, lift2 off) | **no violation** of the L2a holding set | bounded (22.1 M gen / 4.73 M distinct, depth 14) + sim (2.97 M / 23.2 k traces) |
| `scratch-LocalConfirmProbe` | `ProbeNoConfirmL`, deliberately FALSE | **VIOLATED** — a confirmation really signs and propagates beyond its signer: rule 6 fires | sim, 93.7 k / 735, 2 s |
| `scratch-LocalConfirmPaidProbe` | `ProbeNoConfirmPaidL`, FALSE | **VIOLATED** — the **clean confirmed ending**: everything committed, no release anywhere, payee holds the confirmation — the state the payee ships in | sim, 1.57 M / 12.2 k, 14 s |
| `scratch-LocalReassertProbe` | `ProbeNoReassertL` (= `NoReassertL`), FALSE | **VIOLATED** — a released chit really **re-asserts**: the third kind is produced, the confirmation outranks the release | sim, 689 k / 5.4 k, 8 s |
| `scratch-LocalConfirmHealedRest` | `ProbeNoConfirmHealedRestL`, FALSE | **VIOLATED** — the **healed rest** is reachable with a genuine reassert in it: `ConfirmedEvenA`'s antecedent met other than by the clean ending | sim, 1.58 M / 12.3 k, 14 s |
| `scratch-LocalPayeeHealA` | `ProbeNoPayeeHealA`, FALSE | **VIOLATED** — the shipped payee's own reversed chit comes back **by its own hand**: it holds the confirmation and its receive-tally carries a reassert | sim, 296 k / 2.3 k, 4 s |
| `scratch-LocalShipLossRaceA` | `ProbeNoShipLossL` under **L2a**, FALSE | **VIOLATED** — the **shared pre-heal race state** (payee shipped, receive released, not yet reasserted) is reachable under L2a too; there it heals, under L2b it is the loss | sim, 72.9 k / 570, 2 s |
| `scratch-LocalConfirmGrace1` | `Grace 1` boundary leg: `ProbeNoReassertL`, FALSE | **VIOLATED** — a release signed at the latest possible instant (window opens exactly at `TimeLimit`) is still outrun and re-asserted: Grace narrows the clash window, never closes it | sim, 283 k / 2.2 k, 4 s |
| `LocalConfirmRaceA` | L2a + **lift2 armed** (`AllowLift2L`), same constants | **no violation** — Paid set − `ProbeNoLift2L` + `OverliftShapeL` + `Lift2MonotoneL`: the only road past `BoundL` is a reassert stacked on a reused slot | bounded (20.8 M / 4.42 M, depth 13) + sim (2.76 M / 27.7 k) |
| `scratch-LocalOverliftProbe` | `ProbeNoOverliftL` over RaceA, FALSE | **VIOLATED** — **THE OVERLIFT**: 60-state trace — C's give `{C,D}` released (capacity freed), lift2 reuses the room, confirmation lands, D reasserts: `ReservedL({C,D}) = 2 = BoundL + 1` at honest C, the in-model worst (and the ceiling — finding 2) | sim, 2.95 M / 29.7 k, 37 s |
| `LocalConfirmRaceB` | **L2b** + the same armed lift2 — the contrast | **no violation** — L1's value layer pin for pin (`NoReassertL`, `ReleaseFreesGiverL`, `ConvergesL`, `CarriedContainmentL`, `PayeeSinkEvenL`) + confirmation pins + **`ProbeNoOverliftL` positive**: L2b never overlifts | bounded (20.9 M / 4.44 M, depth 13) + sim (2.61 M / 26.1 k) |
| `scratch-LocalShipLossProbe` | `ProbeNoShipLossL` over RaceB, FALSE | **VIOLATED** — **THE SHIP LOSS**: 41-state trace — payee D holds the confirmation (shipped), its receive `{C,D}` ratified then carry-reversed, and under L2b forever; windfall rests at B (finding 3) | sim, 4.34 M / 43.6 k, 41 s |
| `LocalConfirmPartial` | one break `⟨A,B,C,D,E⟩`, `Crashed = {D}`, L2a, lift2 off | **no violation** of the L2a holding set | bounded (19.9 M / 4.25 M, depth 12) + sim (2.32 M / 19.5 k) |
| `scratch-LocalConfirmNotProof` | `ConfirmIsNotGlobalProof`, FALSE | **VIOLATED** — **the headline coexistence**: the payer's confirmation stands while a released, un-reasserted chit sits elsewhere on the route (finding 4) | sim, 383 k / 3.2 k, 7 s |
| `scratch-LocalBlindConfirm` → `scratch-LocalBlindConfirmW` | `ProbeNoBlindConfirmL`, FALSE; unsteered no hit (130 s, ~80 k traces — commit gossip outruns the confirmation), steered via `LocalBlindConfirmWitness` (gossip frozen once `conf` signs; restriction-only, soundness in its header) | **VIOLATED** — a party holds the confirmation while **not holding the commit evidence it attests**: the two facts travel independently | steered sim, 3.8 k / 26, <1 s |
| `scratch-LocalConfLostDark` → `scratch-LocalConfLostDarkW` | `ProbeNoConfLostL` over `Crashed = {A}`, FALSE; unsteered no hit (130 s, ~78 k traces — the walk kills A long before `conf` signs), steered via `LocalConfLostWitness` (crash guarded on `conf`, push layer omitted) | **VIOLATED** — the payer signs then crashes before any push: the confirmation is held by nobody live, in flight to nobody, unlearnable forever — the payee never ships: **stuck, not short** (finding 6) | steered sim, 5.2 k / 37, <1 s |
| `LocalConfirmN5` | five nodes all honest, L2a, lift2 off | **no violation** of the L2a holding set (route-length-independent) | bounded (19.6 M / 4.17 M, depth 13) + sim (2.21 M / 10.3 k) |
| `scratch-LocalConfirmRemoteN5` | `ProbeNoRemoteClashN5`, FALSE | **VIOLATED** — **the remote clash**: the confirmation coexists with a released, un-reasserted MIDDLE tally `{C,D}`, adjacent to neither the payer's confirmed edge nor the payee's | sim, 1.44 M / 6.7 k, 15 s |
| `LocalConfirmCircular` | ring `⟨A,B,C,D,E⟩`, originator A = payer = payee, L2a, lift2 off | **no violation** — Paid set − `ConfirmedChitStandsL`, with `RingCarriedNoConfEvenL` | bounded (16.6 M / 3.67 M, depth 12) + sim (1.68 M / 7.5 k) |
| `scratch-LocalConfirmWrapRelease` | `ConfirmedChitStandsL` on the ring, FALSE there | **VIOLATED** — **the wrap carry**: the originator receives on the wrap `{E,A}`, so once it is released A itself carries onto its own **confirmed** give `{A,B}` (finding 5) | sim, 3.14 M / 14.0 k, 35 s |
| `scratch-LocalConfirmNone` | the `ConfirmRace <- "none"` byte-identity twin over `LocalConfirmPaid` | **all HOLD** — the L1 holding set (as `LocalCarriedPayee`) + `ConfInertL` + `NoReassertL` + `ReleaseFreesGiverL` + `CarriedContainmentL` + `PayeeSinkEvenL` + `ProbeNoLift2L`, positively | bounded (22.2 M / 4.74 M, depth 14) |
| `scratch-LocalConfirmPinned` | add-a-variable regression for the **L2 block**: pure L0 constants over `LocalConverge.tla`, all switches at defaults | **all HOLD** — `ConfInertL` positively (`conf`/`cheld`/`cnet`/`lift2` frozen through every wrapped action) + `CarryInertL` + the L0 ledger discipline | bounded (30.9 M / 6.02 M, depth 16) |
| `LocalDirectOff` (re-run) | the L0 exhaustive leg, now carrying six frozen extra variables | **no violation — EXHAUSTIVE, EXACT match to the L0/L1 runs**: 6,099,717 generated / 893,658 distinct / full depth 30 — after this very re-run first **caught `DPushOff` missing the `varsC` pin** (finding 9) | exhaustive, 46 s |

**1. Safe to ship — the question answered, differently per variant (R26/R27, C9, C4/C5;
run + argument).** The clean path works under both variants: the confirmation signs and
propagates (`scratch-LocalConfirmProbe`), and the all-committed-no-release ending with the
payee holding it is reachable (`scratch-LocalConfirmPaidProbe`) — that is the state the
payee ships in. The variants part on what the payee's shipping *rests on*. **Under L2a the
payee's own held confirmation suffices**: the payee is its tally's receiver and (rule 1)
its own sole outcome signer, so it can always self-produce the ratification and, holding
the confirmation, self-reassert a released receive (`scratch-LocalPayeeHealA` — healed by
its own hand; no live partner needed). Pinned at rest by **`ConfirmedEvenA`**, the L2a
headline: once every tally is dealt and every released tally re-ratified and re-asserted
(`ReassertRestA`), **everyone — payee included, no exemption — sits at exactly its
committed intention**; its non-vacuity is `scratch-LocalConfirmHealedRest`'s witness, and
the pre-heal race state is explicitly reachable and explicitly transient
(`scratch-LocalShipLossRaceA`). That strengthens L1's containment (C4/C5): the payee
stops being the designated loss sink wherever the confirmation can reach. **Under L2b no
fact the payee can hold suffices**: the ship-loss witness has the payee holding the
confirmation *and* the full commit proof and reversed anyway (finding 3). What does
suffice is god's-eye `AllCommittedCleanL` — permanent once true (**`CleanStaysCleanL`**: a
first release needs an unratified edge, a carry needs an existing release) — but that is
whole-route knowledge, exactly what a local-reality protocol denies any single party. So
L2b's honest answer to "when may I ship?" is **never on held evidence alone**; L2a's is
"on your own held confirmation" — at the price of finding 2.

**2. The L2a price — overlift, worst and ceiling `BoundL + 1` (H1, R30; run + argument).**
`scratch-LocalOverliftProbe`'s 60-state trace is the priced clash: C's give `{C,D}`
released (the release *frees the giver's reserved capacity* — R30, the whole point of rule
5), the abstract second lift reuses the freed room under honest discipline (both promise
arms are guarded by the then-visible exposure), the confirmation lands and D re-asserts —
the re-taken unit stacks on the reused slot and honest C sits at
`ReservedL = 2 = BoundL + 1`. `OverliftShapeL` (held in RaceA, bounded + sim) pins that
the re-assertion is the **only** road past `BoundL` — mere honest over-promising can
never do it. The ceiling is an argument, not just the witnessed worst: `Exposure1L ≤ 1`
and `Exposure2L ≤ 1` per tally by construction, so `ReservedL ≤ 2` — the overlift is
**at most one unit per tally**, the same one-unit shape as Silence's H1 finding. Whether
to cap re-assertable exposure per party, and what the cap costs, was priced in the
overlift sibling — see § *13.48953 silence — overlift* (the per-party cap and the cut-off
race); deliberately not re-run here.

**3. The L2b price — the ship loss, exactly the forfeited payment (C13; run).**
`scratch-LocalShipLossProbe`'s 41-state trace: payee D holds the confirmation — it
shipped — and its receive `{C,D}` is ratified (`orig` present, D's own commit) and then
carry-reversed by C; under L2b nothing ever revives it (`ReleaseFreesGiverL` green in
RaceB). The loss is priced exactly: `PayeeSinkEvenL` (unrestricted, green in RaceB) puts
the shipped-and-reversed payee at `BalL = 0`, i.e. short by precisely its `Intended = 1` —
the forfeited payment, nothing more (`OneUnitFloorL` caps everyone at −1 regardless).
The windfall geometry is L1 finding 4's unchanged: in the witness trace the +1 rests at B
(receiver of the still-good `{A,B}`, giver of the released `{B,C}`), unpinned by any
invariant. What L2b adds to L1 is not a new value outcome but a broken *promise*: the
payee relied on a signal the protocol itself told it to wait for.

**4. The confirmation is NOT a whole-route proof (R5, C11; run).** The payer confirms on
its own chit alone, and that is all the confirmation ever attests:
`scratch-LocalConfirmNotProof` violates `ConfirmIsNotGlobalProof` — the confirmation
stands while a released, un-reasserted chit sits elsewhere on the route — and the N5 leg
sharpens it (`scratch-LocalConfirmRemoteN5`): the coexisting release sits on the **middle**
tally, adjacent to neither the payer's confirmed edge nor the payee's, so the clash is not
an endpoint phenomenon — it lives anywhere a release can. The two facts even travel
independently: a party can hold the confirmation without holding the commit evidence it
attests (`scratch-LocalBlindConfirmW` — the steered witness; the confirmation is a claim
*about* evidence, not the evidence). So "the payee waits for the confirmation" is
**necessary but not sufficient** under both variants — and what else it must wait for is
exactly the variants' split: under **L2a, nothing more** (its own held confirmation
completes its position by its own hand — finding 1); under **L2b, whole-route knowledge**
(`AllCommittedCleanL`) **it cannot locally have**. R5's evidence reading: the
confirmation is one more *attributable signed fact* in the gossip layer, not a route-wide
settlement certificate.

**5. The polyline shield — and the ring seam where it fails (run).** On every polyline a
confirmed payer chit is unassailable: `ConfirmedChitStandsL` (green in Paid/RaceA/RaceB/
Partial/N5) — at sign time the edge is ratified with no release, a two-party release needs
an unratified edge, and a carried release onto `PayerEdgeL` would need the **payer itself**
to carry, which a polyline payer (no receive-tally) never can under the ordered licence.
On the **ring** the originator *does* receive — on the wrap `{E,A}` — and
`scratch-LocalConfirmWrapRelease` violates the same invariant by design: the wrap release
carry-licenses A onto its own confirmed give `{A,B}`. The confirmation's own ground can be
pulled out across the route's seam, so the ring keeps only the rest laws: the `~conf` ring
law `RingCarriedNoConfEvenL` plus `ConfirmedEvenA` (on a ring `Intended = 0` for everyone,
so the confirmed healed rest is everyone-even). Same lesson as L1 finding 5: the
originator is not special — here, not even to its own confirmation.

**6. The lost confirmation — stuck, not short (R31, C12; run, steered).**
`scratch-LocalConfLostDarkW`: the payer signs and crashes before any push — the
confirmation is held by nobody live, in flight to nobody, and `PushConfL` needs a live
holder, so no party can ever learn it. The value layer is untouched (no release is forced
by a lost confirmation; the lift simply rests unconfirmed), the payee never sees the
signal and never ships: a **liveness** cost, never a value cost — the exact mirror of
finding 3, where the signal arrives and still lies. Together they bound what the
confirmation can be: present, it is not proof (finding 4); absent, it is not loss. C12's
reading: the crash is the payer's own, and the stuck state is self-inflicted in the same
sense as L1's dropout sink.

**7. Order independence — the clash verdict is a function of the final held sets (R22;
run).** `ConvergesL2` (green in every L2a config): per-edge value is a function of
(edge status, release presence, reassert presence) alone — confirmation-then-release and
release-then-confirmation on the same tally land in the same place given the same final
chits, because the ledger is append-only (`LedgerAppendOnlyL`) and the confirmation
monotone (`ConfStableL`). The ticket's ordering pin: reconnection-replay convergence
(L0 finding 1, L1 finding 3) survives the third kind.

**8. L2b is L1 at the value layer — the confirmation as pure information (R22, R30;
run).** `LocalConfirmRaceB` holds L1's entire value-layer pin set **unchanged**
(`NoReassertL`, `ReleaseFreesGiverL`, original `ConvergesL`, unrestricted
`CarriedContainmentL` / `PayeeSinkEvenL`) *and* never overlifts even with lift2 armed
(`ProbeNoOverliftL` positive — freed capacity, once reused, is never re-taken, because
nothing re-takes it). So the L2a-vs-L2b choice is cleanly separable: L2b changes **no**
value semantics at all — it only adds a signal — while L2a changes exactly one thing (the
reassert arm) and pays exactly one price (finding 2). The comparison the plan asked for,
in one line: **L2a trades a bounded, per-tally, one-unit capacity excursion for making the
payee's held confirmation sufficient; L2b keeps capacity exact and makes no held fact
sufficient.** Reported, not decided.

**9. Regressions — and the trap caught a real omission (run).** Three pins certify the
earlier layers undisturbed: `scratch-LocalConfirmNone` (the `"none"` twin over the L2a
base constants) holds the full L1 set + `ConfInertL` positively;
`scratch-LocalConfirmPinned` (pure L0 constants) holds `ConfInertL` + `CarryInertL`
through every wrapped inherited action to depth 16; and the `LocalDirectOff` exhaustive
leg re-ran to the **exact** L0/L1 numbers (6,099,717 / 893,658 / depth 30,
`PayerStrandedOff` green) — the frozen L2 block provably adds zero reachable states
there. That last run earned its keep twice: the first attempt **failed immediately**
("successor state not completely specified") because `LocalDirectOff`'s own `DPushOff`
action — the one inherited action defined *outside* `Local.tla` — was missing the
`UNCHANGED varsC` conjunct; one-line fix, re-run exact. The add-a-variable discipline
(every action pins what it does not touch, and a regression re-runs the frozen layers) is
load-bearing, not ceremony.

**Honest scope.** Every L2 verdict is **bounded BFS (depth 12–14) + sim**, except the
`LocalDirectOff` regression (exhaustive) and the probe witnesses; no exhaustive leg exists
for any confirmation-armed config. `ConfirmedEvenA`'s antecedent (`ReassertRestA` — every
released tally re-ratified AND re-asserted) is deliberately strong: weaker antecedents
admit reachable mid-gossip states where the conclusion fails (the derivation is the module
header's SAFE TO SHIP paragraph), so the invariant speaks only where the healing wave
could finish — who is short at the *excluded* rests (a released receive whose receiver is
dark can never re-assert) is read from the Partial witness traces, the L1 dark-sink
geometry with the confirmation watching. The overlift ceiling is a witnessed worst plus a
two-line argument, not an exhaustive sweep; the two steered witnesses are genuine
reachable states of the unsteered specs (restriction-only `WNext`, soundness argued in
each module header — the `LocalCarriedDropMidWitness` precedent), and their *unsteered*
no-hit legs are recorded in the scratch cfg headers. Goods stay outside the model
("shipped" = `SeenConfL(Payee)`), so the ship loss is a reasoning about reliance, not
modelled inventory. Deliberately not asked here: byzantine confirmation forgery or
withholding, the confirmation-vs-equivocation ranking (`-adversarial`); a per-party cap
on re-assertable exposure (priced in § 13.48953, not re-run); the L2a-vs-L2b **decision**
(`-writeup` — this section is the comparison it will cite).

### 13.48964 local lift — adversarial: ten attacks, nobody beats walk-away, and what proof each cheat leaves

The attack study of the local-lift design (plan 13.4896, sub-ticket 4; mechanism in
`Local.tla`'s adversarial layer — module-list entry above). The question, per attack:
**who ends short, what does the cheat gain, who is hurt, and what proof remains?** The
yardstick for "gain" is the **structural walk-away ceiling** `UnitRangeA`, checked in
every config: on a one-unit lift every node has at most one receive-tally (+1 at best)
and one give-tally (−1 at worst), so `BalA(n) ∈ −1..1` in **every reachable state** — no
single cheat can net more than **+1, exactly one direct-partner default**, which is what
simply walking away from a committed give already yields. The coalition extension is a
two-line argument plus per-instance checked ceilings: a coalition's net is the sum over
its **external** edges (internal edges cancel), bounded by its incoming external edges =
the direct-partner defaults available to it — so no coalition beats walk-away in
magnitude either (`CoalitionCeilingA`, pinned and checked in each `LocalCollude*`
wrapper). Attack guards model only what the direct partner can verify on the shared
record; every licence a partner *cannot* check is dropped from the byzantine action, and
that unverifiability is itself the recurring C9 finding below.

All runs TLC 2026.12.08, 4 workers, `-fpmem 0.5`, local-disk `-metadir` under
`/var/tmp/tlc` (deleted after recording); "bounded" is a BFS chunk stopped on a 4-minute
timer with the frontier depth noted, "sim" a `-simulate -depth 80` sweep stopped on a
2-minute timer. **NO VIOLATION anywhere except the deliberate witnesses, each recorded as
expected — every witness fired unsteered** (no steered module was needed in this leg).
The holding sets are per-attack (each wrapper header + cfg states its own and names what
is deliberately OFF it); the recurring members are the L1/L2 ledger-discipline pins, the
`A`-form rest laws (`CarriedContainmentA` — containment over `BalA` with the honest
carve-out `CarryRestA`, so a live byzantine giver that refuses to carry cannot make the
conditioner vacuous exactly where it parks the harm), `UnitRangeA`, and
`SettledNoHonestShortL`. One modelling error was found and fixed during the runs:
`LocalByzRefuseRelease`'s committed `RemoteEdges` pin claimed `{{C,D}}`, but with the
cheat at B the neighbourhood `{A,B,C}` leaves only the payee D outside — no edge is
remote; the pin is now honestly `{}` (TLC rejected the false `ASSUME` on first run).

| Config | Shape | Outcome | Run stats |
|---|---|---|---|
| `LocalByzHideCommit` | `⟨A,B,C,D⟩`, byzantine payee D hides its C (`ByzQuietVote`), L1 | **no violation** — L1 holding set (A-forms) + `UnitRangeA` | bounded (17.5 M gen / 3.86 M distinct, depth 13) + sim (1.44 M / 9.3 k traces) |
| `scratch-LocalByzHiderForfeit` | `ProbeNoHiderForfeit`, deliberately FALSE | **VIOLATED** — the hider's forfeit ending: everything released, D's own receive late-ratified but value-dead, `BalA(D) = 0` (finding 2) | sim, 3.6 k / 26, <1 s |
| `LocalByzRelayHide` | `⟨A,B,C,D,E⟩`, byzantine interior relay C, **no switches** (withholding = scheduling), L1 | **no violation** — L1 holding set (A-forms) + `UnitRangeA` | bounded (15.2 M / 3.33 M, depth 12) + sim (1.13 M / 4.6 k) |
| `scratch-LocalByzRelayShort` | `ProbeNoRelayShort` (`BalA(B) ≥ 0`), FALSE | **VIOLATED** — honest B transiently short: released its receive pre-proof, give ratified when the commit came round the closing link; heals by carrying at rest (finding 3) | sim, 3.10 M / 12.7 k, 32 s |
| `LocalByzFalseSilent` | `⟨A,B,C,D,E⟩`, byzantine interior C: `ByzFalseCarry` + `ByzEarlyRelease`, L1 | **no violation** — L1 set **minus `CarryOrderedChainL`** (the attack's fingerprint, off by design) + `CarriedContainmentA` (HOLDS — the laundering exploits the payee sink, it does not break containment) | bounded (15.5 M / 3.50 M, depth 12) + sim (1.16 M / 4.8 k) |
| `scratch-LocalByzChitLands` | `ProbeNoByzChitA`, FALSE | **VIOLATED** — a byzantine-signed release chit lands on the record: form valid, licence absent | sim, 76 / 10, <1 s |
| `scratch-LocalByzFalseCarryFires` | `CarryOrderedChainL`, FALSE here | **VIOLATED** — the ungrounded giver-signed chit with no released tally upstream: the C2 fingerprint a chain audit names (finding 4) | sim, 98 / 6, <1 s |
| `scratch-LocalByzLaunder` | `ProbeNoLaunderA`, FALSE | **VIOLATED** — **the laundering**: the payee's receive carried-released by its honest giver while *no receiver-signed release exists anywhere* — nothing timed out (finding 4) | sim, 496 / 5, <1 s |
| `LocalByzRefuseRelease` | `⟨A,B,C,D⟩`, byzantine B = the payer's receiver, **no switches**, L1 | **no violation** — L1 holding set (A-forms) + `UnitRangeA` (the refuser's ceiling = the honest windfall geometry) | bounded (19.2 M / 4.19 M, depth 13) + sim (1.99 M / 13.5 k) |
| `scratch-LocalByzPayerStuck` | `ProbeNoStuckLiveRefuserA`, FALSE | **VIOLATED** — the payer stuck past grace on a pending give with a **live** partner: refusal = outage on the record (finding 3) | sim, 89 / 17, <1 s |
| `LocalByzNoConfirm` | `⟨A,B,C,D⟩`, byzantine **payer** A, `ConfirmRace = "L2a"` armed-and-inert, **no switches** | **no violation** — L1 set (A-forms) + **`ConfInertL` positive** (`SignConfirm` is honest-gated: L2a degenerates to L1) + `NoReassertL` positive | bounded (17.8 M / 4.02 M, depth 13) + sim (1.45 M / 8.9 k) |
| `scratch-LocalByzCleanUnshipped` | `ProbeNoCleanUnshippedA`, FALSE | **VIOLATED** — the clean all-committed ending with the confirmation never signed: the payee even and unshipped — **stuck, not short** (finding 6) | sim, 12.0 M / 73.0 k, 83 s |
| `LocalByzTerminusDouble` | `⟨A,B,C,D,E⟩`, byzantine payee E double-signs (`AllowVoteEquiv`), **recovery armed** (equiv-any), L1 | **no violation** — set minus `Atomicity`/`EdgeAtomicity` (commit-wins transient splits, § 13.487) and `RecovInertL` (recovery live); `RecoveredEvenA` + `CarriedContainmentA` green | bounded (9.99 M / 2.54 M, depth 12) + sim (650 k / 2.2 k) |
| `scratch-LocalByzBothFaces` | `ProbeNoBothFacesA`, FALSE | **VIOLATED** — some honest node holds E's C **and** NC: the C2 evidence, self-proving and attributable (finding 5) | sim, 265 / 10, <1 s |
| `scratch-LocalByzFullRecov` | `ProbeNoFullRecovA`, FALSE | **VIOLATED** — the full-recovery rest is reachable: proof produced, every tally recovered (`RecoveredEvenA` non-vacuous) | sim, 3.9 k / 16, <1 s |
| `LocalColludePayeeW` | `⟨A,B,C,D,E⟩`, **Byzantine = {D,E}**: payee + its witness, vote-equiv + `ByzQuietCommitOn`, recovery armed, L1 | **no violation** — `CoalitionCeilingA` (`BalA(D)+BalA(E) ≤ 1`), `CoalitionClawbackA` (≤ 0 at carried recovery-quiet rest once anything released), `CarriedContainmentA`, `RecoveredEvenA` | bounded (10.7 M / 2.79 M, depth 11) + sim (727 k / 2.1 k) |
| `scratch-LocalColludePeak` | `ProbeNoCoalitionPeak`, FALSE | **VIOLATED** — the +1 peak is reached (and on the clean ending it is just the payee's intended payment: the transient peak is not by itself a cheat) | sim, 59.8 k / 175, 2 s |
| `LocalColludeUV` | `⟨A,B,C,D,E,F⟩` (N6), **Byzantine = {C,D}**: two adjacent interior relays, `ByzFalseCarry` + `ByzEarlyRelease`, L1 | **no violation** — FalseSilent's set + `CoalitionCeilingA` (`BalA(C)+BalA(D) ≤ 1`): the second colluder buys **reach, not value** (finding 4) | bounded (13.0 M / 3.10 M, depth 11) + sim (918 k / 3.1 k) |
| `scratch-LocalColludeLaunderUV` | `ProbeNoLaunderA` over UV, FALSE | **VIOLATED** — the two-hop laundering: payee F's receive released by honest E, the chain bottoming through TWO byzantine hops in an ungrounded chit; nothing timed out | sim, 2.3 k / 11, <1 s |
| `LocalColludePayerPayee` | `⟨A,B,C,D⟩`, **Byzantine = {A,D}**: payer + payee, `ConfirmRace = "L2a"`, lift2 armed, `ByzQuietCommitOn` + `ByzBlindConfirmOn` + `ByzReassertOn` | **no violation** — L2a set minus `ConfirmNeedsGoodChit` (the blind confirmation IS the attack) and `ConfirmedChitStandsL`; **`OverliftShapeL` green**: the coalition can only TIME the known `BoundL + 1` overlift, not deepen it; `CoalitionCeilingA` (`BalA(A)+BalA(D) ≤ 1`), `ConfirmedEvenA` (non-vacuous — `scratch-LocalConfirmHealedPP`), `Atomicity` green (D single-faced) | bounded (16.7 M / 3.79 M, depth 12) + sim (1.38 M / 8.2 k) |
| `scratch-LocalByzTimedOverlift` | `ProbeNoByzTimedOverliftA`, FALSE | **VIOLATED** — **the byz-timed overlift**: exposure past `BoundL` where the reassert that did it is byzantine-signed — the coalition chooses when, and against whom (honest C) (finding 7) | sim, 6.9 k / 45, <1 s |
| `scratch-LocalConfirmHealedPP` | `ProbeNoConfirmHealedRestL`, FALSE | **VIOLATED** — `ConfirmedEvenA`'s antecedent is reached WITH a genuine reassert in it: the healed rest is reachable in this attack config, so the `ConfirmedEvenA` green above is **non-vacuous** (added in review) | sim, ~4 k / few, <1 s |
| `LocalByzCircular` | ring `⟨A,B,C,D,E⟩`, **byzantine originator A** = payer = payee = sole voter: vote-equiv + blind confirm + byz reassert, **recovery armed**, L2a | **no violation** — ring rest laws `RingCarriedEvenA` + `RecoveredEvenA` carry the self-harm verdict (finding 8); reassert form pins + `UnitRangeA` green; off: `Atomicity`/`EdgeAtomicity`, `ConfirmedChitStandsL` (ring), `ConfirmNeedsGoodChit`, `RecovInertL` | bounded (9.36 M / 2.39 M, depth 11) + sim (558 k / 2.1 k) |
| `LocalDirectOff` (regression re-run, from the layer's build) | the L0 exhaustive leg over the edited `Local.tla` (switches all FALSE) | **no violation — EXHAUSTIVE, EXACT match to the established L0/L1/L2 numbers**: the shared definitions are byte-stable under the adversarial additions | exhaustive, 6,099,717 gen / 893,658 distinct / full depth 30, 46 s |

**1. Nobody beats walk-away — the ceiling is structural, and coalitions don't stack
(R30, H1, C2; run + argument).** `UnitRangeA` holds in all ten attack configs: every
party, honest or byzantine, sits in `BalA ∈ −1..1` in every reachable state, so the best
any cheat extracts is +1 — **one direct-partner default**, available all along by just
walking away. Coalitions: internal edges cancel in the coalition sum, external edges
bound it (the two-line argument), and the three checked instances pin it —
`{D,E}` (payee+witness), `{C,D}` (two relays, N6), `{A,D}` (payer+payee): each
`CoalitionCeilingA ≤ 1`. The strongest coalition result is `LocalColludePayeeW`'s
**clawback**: at carried, recovery-quiet rest with anything released, the L1 wave has
necessarily run to the coalition's incoming edge and the coalition holds ≤ 0 — the +1 is
transient, and on the clean ending it is just the payment the payee was owed. **No
`ColludeShare` action was needed anywhere**: adjacent colluders are peers, and the
polyline closing link makes payer and payee peers — ordinary Push/PushConfL *is* the side
channel (contrast `RecoveryCollude`, where the colluders were not adjacent).

**2. Hide the commit — self-harm, and no proof (C9, C4/C5; run; L2a leg argued).** The
byzantine payee that signs C quietly only rearranges its own loss: while the commit is
hidden every honest receiver's window opens, the releases fire, the carried wave runs
payer → payee, and the hider's own receive is carried-released by its honest giver — a
late reveal ratifies edges but revives nothing (release outranks unconfirmed commit), so
the hider forfeits its own payment (`BalA(D) = 0`, witnessed). Honest parties are
contained (`CarriedContainmentA`). **Proof trail: none** — a withheld commit is
indistinguishable from a voter that never voted plus an outage; the late-revealed C is
attributable but proves only lateness, **which no record dates** (C9). The L2a leg is
argued, not run: a surfaced commit + confirmation heals *honest* parties via `ReassertL`;
the byzantine payee's own receive stays dead (honest reassert excludes byzantine
signers).

**3. Refusal IS outage — the C9 statement, three ways (C9, R26, C4/C5; run).** Three
attacks are pure withholding with **no switch at all** — the byzantine node simply lacks
its honesty-gated duties, and Push/Deliver being optional makes "never relays" just a
schedule TLC explores. (a) **Refuse-release** (`LocalByzRefuseRelease`, the worst seat:
the payer's receiver — the payer has no receive-tally, so no carried wave can ever free
it): the payer sits stuck past grace on a pending give with a **live** partner — at the
record layer a live refuser and a dark partner produce the same thing, nothing
(witnessed). The refuser gains nothing beyond the honest windfall geometry; the harm is
the payer's parked capacity, repaired by nothing but the refuser's own signature.
(b) **Relay-hide** (`LocalByzRelayHide`): a single relay cannot hide the commit — the
closing link routes the self-proving commit set around it (R26); honest B can be
*transiently* short (witnessed) but frees itself by carrying at rest; the dead tally
parks at the refuser's own edges. Total hiding would require cutting **every** path —
exactly the `LocalDirectOff` geometry, already studied exhaustively; its stranding
findings carry over, cited not re-run. (c) **Withheld confirmation** (finding 6). In all
three: **containment holds, the cheat gains nothing on the record, and no proof exists**
— because not signing produces no signature. The stuck party can document its asks only
outside the record.

**4. The false "he went silent" — laundering through the payee sink, and collusion buys
reach, not value (C2 with a C9 caveat, C4/C5, R31; run).** The one attack that moves
value without any timeout: byzantine C appends an **ungrounded** giver-signed release to
its own give-tally ("my receive was released" — nothing behind it), which licenses the
next *honest* carrier for real, and the wave runs to the payee — the payee pays though
nothing timed out (witnessed: no receiver-signed release exists anywhere in the trace).
Formally `CarriedContainmentA` **holds**: the loss lands on the payee, and the payee is
*exempt by design* — the finding is that the attack **exploits the payee-sink design**,
not that it breaks containment; wherever containment contains in this study, the
payee-sink exemption is doing the containing. The cheat's gain is the ceiling +1
(receive committed, give self-released), never more. **Proof**: the ungrounded chit is
attributable C2 evidence — `CarryOrderedChainL`'s violation names a giver-signed release
with no released tally upstream — **but only to a chain audit**: the direct partner sees
a well-formed chit it cannot locally refute (its licence reads only "a release exists on
my receive-tally") — the C9 caveat on an otherwise C2 proof. The two-colluder version
(`LocalColludeUV`, N6) deepens the audit, not the theft: the chain now bottoms through
two byzantine hops before the first honest carrier, the coalition still nets ≤ +1
(`CoalitionCeilingA`), and honest A, B, E are never short at rest. `ByzEarlyRelease`
alone is pure self-harm: the signer is the tally's receiver, forfeiting its own receipt.

**5. The double-sign — the one attack that leaves self-proving evidence, and recovery
answers it (C2, R22; run).** The byzantine payee that signs both C and NC
(`LocalByzTerminusDouble`, recovery armed) hands every honest node that assembles both
faces a **portable, attributable, self-proving** licence (`ProbeNoBothFacesA`
witnessed): the recovery layer (§ 13.488) reverses every tally behind the offender's
boundary — at the payee, that is *every* tally — and at the full-recovery rest every
honest party is exactly even (`RecoveredEvenA`): the forfeited payment lands on the
double-signer. Self-harm again, but **this** cheat is the only one that can be proven
from the record alone — the C2/C9 divide of this whole study: *signing two things proves
itself; signing nothing proves nothing.* This is also the first config pair to arm the
release ledger and the recovery layer together, which forced the ranking question:
`BalA` ranks a recovery chit above **everything** on its tally — above the orig, the
release, even an L2a reassert (a proven-equivocation unwind cannot be re-taken by a
confirmation). **Tested, reported, not decided** — the honest configs are untouched
(`BalA = BalL` wherever recovery is quiet).

**6. The withheld confirmation — the payer's only lever is hesitation (C9, C12, R31;
run).** The byzantine payer under L2a with no switches simply never signs
(`SignConfirm` is honest-gated), and the whole confirmation layer provably stays frozen
(`ConfInertL` checked **positively**: L2a with a byzantine payer degenerates to L1, no
reassert can ever be licensed). The clean all-committed ending is reachable with the
confirmation never signed — the payee ends **even and unshipped: stuck, not short**
(witnessed). On the record the withholder gains nothing (its give is committed:
`BalA(A) = −1`, the intention it signed); what it buys is the payee's hesitation —
priced outside the model as L2's finding 6 (signed-then-lost), cited not re-run. Proof:
none — an unsigned confirmation is indistinguishable from a slow one (C9). Note the
**schedule equivalence**: to the partner's held record, "byzantine withholds X" and
"honest X is merely late" are the same prefix — which is why every withholding verdict
here is also a statement about slow honest networks.

**7. The payer+payee coalition under L2a — collusion buys timing, not depth (H1, R30,
R5; run; L2b leg argued).** The sharp L2 attack (`LocalColludePayerPayee`): the payee
quiet-commits, releases fire, lift2 reuses the freed capacity, the payer **blind-confirms**
(no edge guard — `ConfirmNeedsGoodChit` is the deliberate violation of this config), the
confirmation reaches the payee through the ordinary transport (the closing-link pair are
peers — no side channel needed), and the payee's **byz-timed reassert** re-takes the
released unit on a reused slot. Verdict, run-backed: **`OverliftShapeL` holds** — the
only road past `BoundL` is still a reassert stacked on a reused slot, so the coalition
cannot overlift *more* than the honest L2a clash already priced (`BoundL + 1`, § 13.48963
finding 2); it can only choose **when**, and **against whom** (honest C — witnessed, the
byzantine-signed reassert past `BoundL`). The reassert's *form* cannot be counterfeited
(`ReassertNeedsConfirmL` / `ReassertByReceiverL` / `ReassertOnCommitL` all green under
attack). **The carriage asymmetry** (design note at `ReassertL`, priced here): honest
`ReassertL` does not carry the confirmation that licensed it; adversarial `ByzReassert`
deliberately does (`cheld'[Giver(e)] = TRUE` — validation is delivery). With carriage,
the honest giver handed the confirmation by the chit itself reasserts its **own** receive
and heals the chain onward — the selective-reveal *value* gain collapses to 0, leaving
timing as the coalition's only lever. An implementation where the reassert chit does
*not* carry its licence re-opens the selective-reveal window (the honest partner sits at
−1 until gossip catches up); carriage is therefore a **recommended design property**, not
an optimisation. The L2b leg is argued, not run: under L2b the confirmation is
value-inert — there is nothing to spring; suppressing it is just the walk-away unwind,
already priced. One honest caveat: `Exposure1L`'s void branch (NOTE at its definition)
warns that a void→re-commit flip could break `OverliftShapeL`'s *shape* without a
reassert; it stays unreachable here because the sole voter signs one face ever
(`ByzQuietVote` keeps `~HasVoteFace` as its guard), but a vote-equivocating voter with
lift2 armed must re-examine that branch — no committed config arms both.

**8. The circular originator — everything it does is self-dealing (R5, C11; run).** The
ring collapses terminus-double and payer+payee into one node: `LocalByzCircular` arms
*everything* at the originator (double-sign, blind confirm, byz reassert, recovery live)
and nothing breaks that the polyline versions didn't already price. On a ring
`Intended = 0` for everyone, and the ring rest laws carry the verdict: at carried
recovery-quiet rests every honest party is even (`RingCarriedEvenA`), at the
full-recovery rest likewise (`RecoveredEvenA`) — and since the per-edge contributions
sum to zero over the ring and every honest term is zero, **`BalA(A) = 0` at those rests
follows arithmetically**: the byzantine originator's give and receive cancel; whatever
it extracts on one side it owes on the other. Its double-sign hands every honest partner
the C2 licence to unwind everything (recovery outranking even its own reassert — the
tested ranking again). The ring's only genuine casualty is already known from the honest
study: `ConfirmedChitStandsL` fails on every ring by design (the wrap carry, § 13.48963
finding 5).

**9. Does a release free the giver for good? — the revive ladder (R22, R30; run,
consolidated).** The study's cross-cutting answer, now complete: under **L0/L1 nothing
revives a released tally** — not a late commit (`ReleaseFreesGiverL`, `NoReassertL`
positive in every L0/L1 attack config), not a byzantine chit (form-valid byzantine
releases only *kill* value, never move it to the cheat). Under **L2a exactly two things
revive**: a seen confirmation licenses an honest reassert, and (new here) a byz-*timed*
reassert — same form, same licence, chosen moment (finding 7). And **a recovery chit
kills even a reassert**: the tested ranking places proven-equivocation recovery above
the whole release ledger on its tally (finding 5). So the freed-capacity rule a giver
may rely on is conditional by layer: unconditional under L0/L1/L2b; under L2a,
conditional on no confirmation ever surfacing — which is exactly the overlift price
already accepted for L2a, neither widened nor deepened by any byzantine schedule tested.

**Honest scope.** Every attack verdict is **bounded BFS (depth 11–13, 4-minute timer) +
sim (2-minute timer)**; **no exhaustive leg exists for any attack config** (the honest
layers have one: `LocalDirectOff`), so these are breadth results, not proofs — the
structural claims (`UnitRangeA`, the coalition sums) carry the argument weight, the runs
the reachability and the rest-law weight. All ten configs reached their attack's
**resting shape** in the witnessed traces (forfeit rest, stuck-past-grace, laundered
rest, full-recovery rest, clean-unshipped rest, byz-timed overlift state); none of the
scratch witnesses needed steering. The **byte-identity caveat** on the regression:
`LocalDirectOff` checks `OffSpec`, whose `OffNext` does **not** contain the new byzantine
disjuncts — the byte-identity of `LNext` itself rests on the five switches defaulting
FALSE plus `Byzantine = {}` making the new disjuncts identically false in every honest
config; the exhaustive re-run (exact-match numbers in the table) guards the **shared
definitions** both specs use. `ByzEquivocate` (promise equivocation) is deliberately not
switch-gated — it is every byzantine participant's only way to promise at all, and under
commit-wins its NP face is near-inert; each attack cfg's header says so rather than
fighting it. Goods stay outside the model throughout ("shipped" = `SeenConfL(Payee)`),
and all signature facts are held-visibility, never god's-eye. Deliberately not asked
here: non-adjacent coalitions over the release layer (the adjacency cases turned out to
need no side channel; a remote coalition has *less* — it must gossip through honest
nodes), byzantine referees (no referee exists in payee-decides), a vote-equivocating
voter with lift2 armed (the `Exposure1L` void-branch caveat, finding 7), and the
L2a-vs-L2b **decision** (`-writeup`; this section is the attack half of the comparison
it will cite).

### 13.4895 silence — the side-by-side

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

### 13.4896 local lift — the side-by-side

The capstone of the local-lift study (plan 13.4896): the **local-reality** settlement design — a
lift reduced to what each party can decide and check for itself, with no referee and no voter
count — set beside every other settlement rule the model has run. The four studies behind it
(§§ 13.48961–13.48964) built the design in layers and attacked the finished thing; this section is
their index and the cross-rule contrasts, **no new runs**. Every cell cites a recorded verdict in
those subsections (by config name) and carries a tag; where a layer or a shape was not modelled,
the cell says so rather than inventing a run.

**The design, in one build.** Five pieces, each a layer of the study:

- **Payee-only decider** (rule 1): the payee is the lift's *only* voter — it alone signs the
  outcome (it may also void early), and there is no clock-driven vote, so no vote ties and no
  majority exist. The whole decision collapses to one party.
- **Directional settlement** (rules 2–3): a commit propagates payee→payer along the route, a void
  payer→payee — each party learns the outcome from the neighbour toward the decider.
- **Two-party release — L0** (rule 5): once a still-pending tally is past its deadline plus a grace
  window, its *giver* may ask its *receiver* to sign a **release** chit; the tally then moves no
  value, and a commit arriving **later does not revive it** — *release outranks commit* (the exact
  inverse of the silence rule's commit-outranks-timeout). Only the receiver signs, so a **silent
  receiver means no release, ever**.
- **Carried release — L1** (rule 5+): once a party has *seen* a release on the tally where it is
  receiver (its own receipt is gone), it may append a release to the tally where it is *giver*
  **unilaterally, no receiver signature**, and pass a token on — so the release runs hop by hop to
  the payee, which has no give-tally and absorbs the loss.
- **Confirmation — L2** (rule 6): the payer signs a **confirmation** once its own give-tally is
  committed with no release attached, and the payee does not ship before the confirmation reaches
  it. Goods are outside the model, so "shipped" reads throughout as *the payee holds the
  confirmation*. The one remaining clash — a confirmation meeting a timeout release on the same
  tally — is priced under **both** resolutions, as a comparison, not a decision: **L2a**
  (confirmation wins — the released chit *re-asserts*; the ranking becomes
  confirmation › release › unconfirmed commit) and **L2b** (release wins — the confirmation is
  value-inert information and the unwind runs to the payee even after it shipped).

**Tag convention** (same bar as § 13.4895). **witnessed** — a deliberately-false probe fired its
violation trace, or a steered generator reached a genuine reachable state (a reachability fact, not
a proof). **bounded + sim** — the standard two-leg treatment: a breadth-first chunk stopped on a
4-minute timer (frontier depth noted) plus a `-simulate` sweep stopped on a 2-minute timer; a
breadth result over the explored prefix, never exhaustive. **argued** — a mechanism or arithmetic
argument grounded in the runs (e.g. the walk-away ceiling's edge-sum, the overlift ceiling).
**reasoning** — a conclusion one layer *outside* the model: the goods / reserved-capacity (H1)
layer, or a party's reliance on an off-ledger signal. **exhaustive** attaches to a verdict TLC ran
to its complete state space — in this entire study that is **only** `LocalDirectOff` (893,658
distinct states, full depth 30), re-run byte-identical across L0/L1/L2/adversarial. Both route
shapes ran — **payment** (polyline `⟨A,B,C,D⟩`, whose closing link is a payee→payer message path,
not a tally) and **circular** (ring `⟨A,B,C,D,E⟩`) — and the all-honest and attack studies reached
**N = 5/N = 6**; where a variant ran on only one shape the cell says so.

**The standing line, read first.** The local-lift design buys **finality with no trusted third
party** — the payee alone decides, a timeout lets any giver free its own capacity, and (L2a) the
payee's own held confirmation tells it when it is safe to ship — and pays for it with a forfeit
that lands on the **payee or a dark party** rather than a referee (L1), a **bounded one-unit
overlift** (L2a only), and a lift that a **silent payee still strands**; no coalition anywhere beats
walking away, and equivocation is the one cheat the record can prove by itself. The model tests and
reports; adopting any rule is the doc owners' call.

#### The four variants, across the six axes

Every cell traces to §§ 13.48961 (L0) / 13.48962 (L1) / 13.48963 (L2a, L2b) / 13.48964
(adversarial). "Short" is at the resting shape unless marked transient; goods/capacity cells are
**reasoning** because the goods layer is off-model.

| Axis | L0 (two-party release) | L1 (carried release) | L2a (confirmation wins) | L2b (release wins) |
|---|---|---|---|---|
| **Who can be left short, and for how long** | **An honest intermediary, forever, with no break and no cheat**: skew alone releases its *receive* while its *give* ratifies (`scratch-LocalStrandProbe`, witnessed), and release outranks commit so no late proof revives it. The harm reaches a **remote** party two seats from a silence — **containment (C5) broken at the value layer** (`scratch-LocalRemoteShortBSW`, steered witnessed) — and is route-shape-independent (`scratch-LocalCircularStrand`, witnessed on the ring). | **No live honest non-payee, anywhere, at rest** — containment repaired (`CarriedContainmentL`, bounded + sim). The −1 instead lands on the **payee** (payment forfeited, exactly: `PayeeSinkEvenL` / `scratch-LocalPayeeSinkProbe`, witnessed) or parks on a **dark/dropped party** the wave cannot cross to (`scratch-LocalCarriedDarkSinkCC` / `scratch-LocalCarriedLossAtDropCDW`, witnessed). | As L1, **plus the payee rescued wherever the confirmation reaches**: holding its own confirmation it self-reasserts its released receive (`ConfirmedEvenA`; `scratch-LocalPayeeHealA`, witnessed) — at the healed rest **everyone, payee included, sits at committed intention**. Residual short only **behind a dark party** (a released receive whose receiver is dark can never re-assert — read from the Partial traces). Pre-heal shortfall is transient (`scratch-LocalShipLossRaceA`, witnessed). | **The payee, forever, even after it shipped**: it holds the confirmation *and* the full commit proof, its receive is ratified then carry-reversed, and nothing revives it (`scratch-LocalShipLossProbe`, witnessed; `PayeeSinkEvenL` green in RaceB) — short by exactly its forfeited payment. Live honest intermediaries even (containment holds). |
| **How many colluders, and what they gain** (vs walk-away) | **Nobody beats walk-away**: `UnitRangeA` pins every party in `BalA ∈ −1..1` in every reachable state (bounded + sim), so the best any cheat nets is **+1 = one direct-partner default**, exactly what walking away yields. The one value-moving cheat is the **laundering** — an ungrounded giver-signed release runs the wave to the payee though nothing timed out (`scratch-LocalByzLaunder`, witnessed) — still ≤ +1, exploiting the payee-sink, not breaking containment. | Same ceiling; coalitions **do not stack** — internal edges cancel, external edges bound (`CoalitionCeilingA` ≤ 1 at `{D,E}`, `{C,D}`-N6, `{A,D}`; `CoalitionClawbackA` ≤ 0 at carried recovery-quiet rest; argued + checked). A second colluder buys **reach, not value** (`LocalColludeUV`, N6, witnessed). No side channel is ever needed (adjacent / closing-link colluders are peers). | The payer+payee coalition (`LocalColludePayerPayee`) buys **timing, not depth**: it can only *time* the known `BoundL + 1` overlift and choose its honest victim (`scratch-LocalByzTimedOverliftA`, witnessed), never overlift more (`OverliftShapeL` green under attack). With the reassert licence **carried**, even the value gain collapses to 0 — timing is all that is left (argued). | Nothing to spring — the confirmation is value-inert, so suppressing it is just the walk-away unwind, already priced (**argued**; the L2b attack leg is not separately run). |
| **What proof remains** (self-proving / attributable / nothing) | A signed release is **attributable cooperation evidence** (every chit carries its signer in `by`), but its **absence proves nothing** — a silent receiver and a dead one are the same observable (C9); the giver locked by a silent receiver **cannot even demonstrate the silence** (§ 13.48961 finding 11). Nothing self-proving. | Same, and the carried chit **outlives its carrier** (`scratch-LocalCarriedHandoffCD`, witnessed). The **laundering** leaves attributable C2 evidence **but only to a chain audit** (`scratch-LocalByzFalseCarryFires` / `CarryOrderedChainL`) — the direct partner sees a well-formed chit it cannot locally refute (the C9 caveat on an otherwise-C2 proof). | The confirmation is **not a whole-route proof** (`scratch-LocalConfirmNotProof`; the remote-clash sharpener `scratch-LocalConfirmRemoteN5`, witnessed) — one more attributable signed fact, which can even travel *without* the evidence it attests (`scratch-LocalBlindConfirmW`, steered witnessed). | Same as L2a — the confirmation is a claim *about* evidence, not a settlement certificate. **The one self-proving cheat (any variant, recovery armed): the double-sign** — a byzantine payee signing both C and NC hands any honest node a portable, attributable, self-proving licence (`scratch-LocalByzBothFacesA`, witnessed); recovery reverses onto the offender (`RecoveredEvenA`). *Signing two things proves itself; signing nothing proves nothing.* |
| **What still gets stuck** | **The stuck-give trap**: a party can always surrender its own *receipts*, it can never free its own *gives* — a give pending with its only releaser dark is locked **forever** (`scratch-LocalStuckGiveBS` / `scratch-LocalIsolatedStuckTB`, witnessed), carrying dead reserved capacity (H1, **reasoning**). `SeekFirst` converts "one party short" into "everyone payer-side stuck" (§ 13.48961 finding 9) — it relocates the harm, never removes it. | The trap **dissolves for live parties**: the carried release frees a giver with **no live partner at all** (a self-signed release is self-seen — `scratch-LocalCarriedIsolatedCT`, witnessed; R30 strengthened to "frees even when every partner is dark"). What stays stuck: the loss **parked on a dark party** the wave cannot cross to. | The **lost confirmation**: the payer signs then crashes before any push, the confirmation is unlearnable forever, the payee never ships — **stuck, not short** (`scratch-LocalConfLostDarkW`, steered witnessed); a liveness cost, never a value cost. | As L2a, **plus**: "when may I ship?" has **no held-evidence answer at all** — the sufficient fact is god's-eye `AllCommittedCleanL` (`CleanStaysCleanL`), whole-route knowledge the payee cannot locally have — so an honest payee can wait forever on a route it cannot certify. *(All variants inherit payee-decides' standing stall: a silent payee strands every participant; the decision layer adds no new stall, one decider having no ties.)* |
| **The worst overlift** | **None** — nothing revives a released tally's value (`ReleaseFreesGiverL` / `NoReassertL` positive). Capacity stays exact. | **None** — unchanged from L0 (`ReleaseFreesGiverL` / `NoReassertL` positive in every carried config). | **`ReservedL = 2 = BoundL + 1` at an honest giver** (`scratch-LocalOverliftProbe`, 60-state witness): a released give frees capacity, a second lift reuses the room, the confirmation lands, the payee reasserts, and the re-taken unit stacks on the reused slot. `OverliftShapeL` pins the reassert as the **only** road past `BoundL` (bounded + sim); the ceiling **excess ≤ 1 per tally** is **argued** (`Exposure1L, Exposure2L ≤ 1`) — the same one-unit shape as the silence rule's H1 overlift. The per-party cap and the cut-off race are priced in § 13.48953, cited not re-run. **Ran payment shape only** (the ring confirm config kept lift2 off). | **None** — `ProbeNoOverliftL` holds *positively* with lift2 armed (`LocalConfirmRaceB`): freed capacity, once reused, is never re-taken because nothing re-takes it. Capacity stays exact; the price is paid instead as the ship-loss (row 1). |
| **Who must be trusted or online** | The **payee alone** decides (sole voter — no majority, no referee of any kind), and the **payer** must be online to sign the confirmation (a lost one strands the ship — L2). **Also the receiver**: the release is two-party, so a release needs the receiver online (a silent receiver is the stuck-give trap). | As L0, **minus the receiver dependence**: a giver frees its give **unilaterally** once it has seen a release on its receive — self-release needs **no live partner at all**. Decider and payer only. | As L1. **Safe to ship rests on the payee's own held confirmation** — no live partner needed (§ 13.48963 finding 1). | As L1. **Safe to ship rests on whole-route knowledge the payee cannot locally have** — effectively it must trust the route is clean without being able to verify it (§ 13.48963 finding 1). |

#### Beside the six rules already studied

The same six axes over the alternatives, terse — each cell is a pointer into that rule's own section
(today / commit-wins: § 13.487; recovery: § 13.4883; payee-decides and payee+referee: the § 13.4883
companion table + §§ 13.489–13.4892; silence: § 13.4895), not a re-derivation.

| Axis | today (`current`) | commit-wins | recovery | payee-decides (cand. 1) | payee + referee (cand. 2) | silence (timeout-and-recover) |
|---|---|---|---|---|---|---|
| **Short, how long** | Any honest party **forever**, with **zero** byzantine voters — one equivocator splits the route permanently (`SettlementRefusalSplit` / `CurrentHonestRefuse`, witnessed) | Parties the **proof cannot reach** — a crashed party, a segment behind two cuts (`CommitWinsTwoCuts`, bounded); everyone reached **heals** (`CommitWinsConverge`, exhaustive) | **Nobody honest at recovered quiescence** (`SettledNoHonestShort`, bounded + sim); edges: a cheating referee's honest **nominator** (witnessed), proof-unreached parties (argued), a self-staller (C12) | **No honest party** in any checked case (`SettledNoHonestShort`, bounded + sim); a cheating payee forfeits (`XPayeeGetsNothing`, witnessed). Failure is **stranding**, not shortness | **The payee, by design** (forfeits an expired-un-receipted commit); a byzantine referee can force that on a clean lift (witnessed); the **ordering theft** pinned an honest intermediary at −1 until § 13.48954's licence healed it (`FullUnwindEvenPR`, bounded + sim) | During silence **nobody** (H1); one permanent silence strands a partner **−1 transiently, then heals** (`ProbeNoStrandSS` / `ProbeNoSilentRatifySS`, witnessed); two silences pin one honest unit **forever** (`ProbeNoIsolatedShortW`, witnessed) |
| **Colluders / gain** | **One participant, `f = 0`** — the refusal split is *free*; the wrong-side partner bears it, permanent (argued) | `f_flip = max(0, CommitNeed+VoidNeed−V)` equivocating voters to time a late flip; gain = **timing**, not chit value (closed-form + witnessed) | Every checked abuse nets **≤ walk-away** (`ColludePinned` = −1, bounded + sim) — except a byzantine **referee** moving −1 onto its nominator at zero cost (witnessed) | **No one to collude with** at the decision layer — cheating alone costs the payee its own payment (witnessed); the lever is timing | referee+payer = walk-away (`ColludePayerBal`, bounded + sim); **referee+payee = the study's one theft, +1 off an honest intermediary** (witnessed) — closed to 0 by § 13.48954 | **No coalition beats walk-away** once the frozen-wave fix is armed (`FullUnwindEvenPR` / `ColludePayerBal`, § 13.48954) |
| **Proof remains** | **Nothing** — a void lock may stand with zero `NC` votes behind it (`VoidSafety` violated, witnessed) | The **self-proving commit block** (R25/R26) on every committed tally (exhaustive kernels) | Commit-wins' block **plus the double vote as permanent attributable evidence** (`RecoveryStable`, bounded + sim) | The commit block and **nothing else** — the payee holds the only pens, so a hung lift leaves **no evidence of death** (C9, argued) | The commit block **plus the referee's two dated facts** — a receipt makes commit permanent, an expired is **evidence of death** (C9 improved); god's-eye caveat | A reverse chit **never proves a lift dead** — a timed-out tally re-asserts when the commit returns (`ProbeNoSilentReassertSS`, witnessed); only a signed void settles death, and the rule keeps none (C9) |
| **Still stuck** | Honest ties / silent voters / deadline stalemates — **plus** the permanent splits, worse than stuck | `stuck(commit-wins) ⊆ stuck(corrected)` — honest ties / silent voters / stalemates only (exhaustive lassos) | Commit-wins' decision-layer residue unchanged, plus one value-layer stall (the `equiv-submajority` stranded wave, witnessed) | **Everything the payee ignores, forever** — a silent payee strands every participant (`LivePayeeSilent` / `NothingEverLocks`, witnessed / bounded) | **Strictly less when the referee answers** (expired ends hung lifts); a *silent* referee degrades to candidate 1 (bounded) | A timed-out lift is **never known finished** without a signed void (C9); **no re-assertion cut-off** (it would reintroduce the deadline straddle, witnessed) |
| **Worst overlift** | **None** — every lock is final, so no late flip and no overlift window | **The late-flip exposure** — a lift treated as cancelled turns committed at the cheat's chosen time; H1 damage is **reasoning** (witnessed flip). This is what motivated recovery | Lets the payer side **claw back** commit-wins' late-flip value (bounded + sim) — the H1 damage repositioned onto the offender | Commit-wins' late-flip window (timing lever), H1 damage **reasoning**; no new overlift of its own | Commit-wins' timing lever; the referee adds timekeeping, not an overlift | `ReservedO = Bound + 1` at an honest giver (withhold-then-reveal, witnessed), bounded by the per-party `Cap` (`SilenceOverliftCap`, bounded + sim) — the cap trades overlift risk for stall risk |
| **Trusted / online** | A **voter set** (majority or whoever the tally named) — today's `settlesUnder` | A **voter set**; a dishonest voter majority keeps full C6 power under every rule | A **voter set**, and whoever **nominated** a referee bears its misbehavior (the one honest-short edge) | The **payee alone** — must be online or everyone strands | The payee **and a trusted referee** — the referee's solo worst is priced to the payee that chose it | The **voter base** (ran both payee-decides and strict majority); **commit outranks timeout** — the exact inverse of local lift's ranking |

#### Where the local-lift design leaves the whole study

It is the first design to collapse the trusted set to **the payee alone** *and* give a giver a
unilateral way out from under a silent partner (the carried release) *and* — under L2a — make the
payee's **own held confirmation** a sufficient signal that it is safe to ship, all with **no
referee and no voter count**. Its defining choice is the inversion of the silence rule: here
**release outranks commit** (a timeout frees the giver for good), where silence had **commit
outranks timeout** (a late commit revives) — the *same* reachable strand state, opposite verdict
(§ 13.48961 finding 3 against § 13.48951). On the walk-away axis it reaches the standing the
recovery, payee-decides and fixed-silence rules reach — **no coalition beats walking away**
(`UnitRangeA`, `CoalitionCeilingA`, bounded + sim across all ten attack configs) — and it reaches
it with no referee, so the payee+referee candidate's one theft (§ 13.4892, +1 off an honest
intermediary) has **no analogue here**: the sole decider has no co-decider to bribe.

What it costs that the siblings do not: the **two-party release alone (L0) breaks containment** —
an honest party two seats from a silence ends short with no tally to the silent node
(`scratch-LocalRemoteShortBSW`, C5 broken), a regression today's rule and recovery do not have on
that shape — and **only the carried release (L1) repairs it**, by routing the loss onto the payee
(the design's sink) or a dark party rather than a referee. **L2a** then buys the payee a held
ship-signal at a **bounded, one-unit, L2a-only overlift** (`BoundL + 1`, the silence rule's H1
shape licensed by a confirmation rather than a bare commit); **L2b** keeps capacity exact but
leaves the payee with **no sufficient held signal** and a ship-loss that is final. The irreducible
residue, the price of local reality with no referee: a **silent payee still strands the lift**
(inherited from payee-decides), a **lost confirmation strands the ship** (L2 finding 6), and a loss
**parked behind a dark party** is unrepairable by anyone alive. Reported, not decided.

**Bearing, by id.** **R5** — the closing link is a payee→payer *message* path, not a tally; with
the direct channel off the payer learns **nothing, commit or void** (`LocalDirectOff` /
`PayerStrandedOff`, **exhaustive**), and the confirmation is one more attributable signed fact, not
a route-wide certificate. **R22** — convergence: a tally's value is a function of (edge, release,
reassert) alone, order-independent, and reconnection-replay convergence carries L0→L1→L2
(`ConvergesL` / `ConvergesL2` green everywhere). **R26** — the self-proving block proves itself; a
single relay cannot hide the commit, the closing link routes it around (§ 13.48964 finding 3b).
**R27** — bound to propagate: the carried release/token and the confirmation re-gossip in
`Push`/`Deliver`'s exact shape, and the chit outlives its carrier. **R30** — progress: a stalled
giver frees its own reserved credit (L0), and L1 strengthens this to *even when every partner is
dark*; that freeing is the whole point of the release — and exactly what L2a's reassert exploits.
**R31** — the ledger is append-only (`LedgerAppendOnlyL`), chits are evidence-ranked, and every
carried chit names its signer (attributable). **C2** — consequences on the actor: the double-sign
is self-proving and recovery reverses onto the offender (`scratch-LocalByzBothFacesA` /
`RecoveredEvenA`); the laundering is attributable **only to a chain audit** (the C9 caveat).
**C4/C5** — containment: **broken by L0** (the remote short), **restored by L1**
(`CarriedContainmentL`); the loss then lands only on the payee (exempt by design) or a dark party,
and the laundering exploits that payee-sink exemption rather than breaking it. **C6** — the "voters
are the exception" warning has no bite: the payee is the *only* voter, so there is no voter majority
to turn byzantine (contrast every voter-set rule, and candidate 2's referee). **C7** — the party
that chose the voter set bears its misplaced reliance: the payee is its own sole nominator, so the
ship-loss (L2b) and forfeit (L1) landing on the payee is C7 exactly. **C8** — a committed outcome
vs a released one is settled by the ranking (release › unconfirmed commit under L0/L1; confirmation
› release under L2a), the inverse of silence's commit › timeout. **C9** — silence and outage are
indistinguishable, withholding leaves no signature, and only the double-sign escapes this gap — the
recurring finding of the adversarial study. **C11** — the race: `Vote` is not clock-guarded, so a
commit in flight when the window opens always races the release; **Grace narrows the window, it
cannot close it** (`scratch-LocalRaceProbe`, `scratch-LocalGrace1`, `scratch-LocalConfirmGrace1`,
witnessed). **C12** — a party that stalls or drops the wave itself is short by its own hand (the
dropout sink, the lost-confirmation crash). **C13** — the raced commit still arrives and ratifies,
it just moves nothing; no decision-layer stall is added. **H1** — the capacity layer
(reserve / free / reuse / re-take): the release frees capacity, the L2a reassert re-takes it
(`BoundL + 1`), the L0 stuck-give lock carries dead reserved capacity, and L1 dissolves that for
live parties — all **reasoning** where it touches goods, since goods are off-model.

**Argued vs run.** Every verdict above is a **bounded BFS (depth 11–16) + sim** leg or a
**witnessed** probe — breadth results over the explored prefix, never exhaustive — with the single
exception of `LocalDirectOff` (**exhaustive**, 893,658 distinct states, full depth 30,
`PayerStrandedOff` holding; re-run byte-identical across L0/L1/L2/adversarial, which is itself the
regression that the frozen layers add zero reachable states). Both **route shapes** ran — payment
(`LocalConverge` / `LocalCarriedPayee` / `LocalConfirmPaid` and the attack polylines) and circular
(`LocalCircular` / `LocalCarriedCircular` / `LocalConfirmCircular` / `LocalByzCircular`) — and the
study reached **N = 5** (`LocalBreakSilent` / `LocalConfirmN5` / the N5 attacks) and **N = 6**
(`LocalColludeUV`). A handful of deep witnesses needed a **steered** generator
(`LocalBreakSilentWitness`, `LocalTwoBreaksWitness`, `LocalCarriedDropMidWitness`,
`LocalBlindConfirmWitness`, `LocalConfLostWitness`); each is a genuine reachable state of its
unsteered spec (restriction only removes behaviours — soundness in each witness module's header),
and the unsteered no-hit legs are recorded in the owning subsections. The **argued / reasoning**
cells, called out where they appear: the walk-away coalition ceiling (an edge-sum argument plus
three checked instances), the L2a overlift ceiling (a witnessed worst plus a two-line
`Exposure ≤ 1` argument), the windfall location (read from witness traces, pinned by no invariant),
and all of the "safe to ship" and reserved-capacity conclusions (one layer outside the model, since
"shipped" = the payee holds the confirmation and goods are off-ledger). **No exhaustive leg exists
for any carried, confirmation, or attack config** (the token/confirmation breadth puts even the
4-node base past an agent-runnable exhaustive run — a human/CI batch could close that); and the L2a
overlift ran the payment shape only. No run was invented for any cell: where a shape or a layer was
not modelled, the cell says so.

## Notes for extension

Mechanisms exercised somewhere above: referee (non-participant) voters
(`CorrectedSoleReferee`/`CorrectedMixedVoters`/`CorrectedThreeReferees`), crashed nodes
(`CorrectedCrash`), message loss (`CorrectedLoss`), deadline voids (live in the crash and loss
configs), and — since 13.48 — **linear (payment) routes** (`Polylines`, whose closing link is a
payee→payer message path, not a tally: `LinearBasic` checks the corrected rule on
`<<A,B,C>>`, `LinearSilent` the R5/R31 closing-path delivery with a silent interior). `Polylines`
is **no longer quiescent**; `TallyEdges` excludes the closing link, so `EdgeAtomicity`/
`EdgeContainment` range over one fewer edge than a ring of the same length (each linear module
pins its edge set with a startup `ASSUME`). Byzantine vote equivocation (`AllowVoteEquiv` /
`ByzVoteEquivocate`) is live in `CorrectedVoteEquiv` (it splits),
`CorrectedAsymmetric`/`CorrectedSoleRefereeEquiv` (13.41) and
`ContainN5Equiv`/`ContainN5Tolerant` (13.45). With it enabled, the
current-rule config also violates Atomicity, via a hybrid witness whose commit majority
includes the equivocator's own `C` (12.7 M states, 53 s).
The **N = 5 ring** (`ContainN5*`) is the smallest topology carrying a tally edge remote from a
single byzantine node (`{E,A}` with `Byzantine = {C}`) — the shape any future containment check
needs; on N ≤ 4 the `Containment`/`EdgeContainment` invariants pass **vacuously**
(`RemoteEdges = {}`), so reusing them on a smaller ring proves nothing (each ContainN5 module
pins the topology with a startup `ASSUME` as a guard). N = 5 is also "state-space heavy": all
ContainN5 verdicts are bounded BFS + `-simulate`, and the NFS `-metadir` the 13.45 disk rule
forces costs BFS roughly two orders of magnitude of throughput versus local disk — budget for
that or a local disk when extending.
Asymmetric and sub-majority thresholds — expressible via the `CommitNeed`/`VoidNeed` counts
(13.40 replaced the single symmetric `ThreshNum/ThreshDen` fraction) — are swept in the 13.41
voting-rules findings above (`CorrectedAsymmetric`, `CorrectedSubMajority`,
`CorrectedSoleRefereeEquiv`), with the three closed-form bounds that govern exclusivity,
equivocation tolerance and honest stalemate. Open from there: whether `settlesUnder` /
`ConsensusMethod` should be widened to accept asymmetric or sub-majority rules at all (a developer
decision — the `tallynet-formal-findings-to-code` follow-up), and exhaustive confirmation of the
closed-form-only table cells (N=5 and the higher-symmetric rules), deferred with the 13.22 and
`CorrectedHonestRefuse` exhaustive runs.

**Liveness configs must stay small and constraint-free.** A temporal `PROPERTY` needs TLC's SCC
search over the *entire* reachable graph: `-simulate` cannot check it, a `CONSTRAINT`
(`ExploreFrontier`) under it is unsound (can both miss and fabricate counterexamples), and
checkpoint-resume is not a safety net. Budget from the 13.46 measurements: 2 nodes ≈ 10³ states,
the quiescent-deadline triangle ≈ 1.5 × 10⁵, and **any** 3-node config with a live vote race
(deadline or equivocation) ≈ 10⁷–10⁸ — past what a liveness run finishes. Extend liveness only on
2-node carriers or quiescent-race topologies; shrink, never constrain. `NetGC = TRUE` is safe with
liveness (it collapses only protocol-irrelevant lingering messages); `AllowLoss` is not meaningful
under `LiveSpec` until a retransmit action exists (see the 13.46 scope limits).

**`ExploreFrontier` is unsound under `RefusalRule = "commitwins"` — even for safety runs.** The
frontier prunes expansion once every honest node has decided, on the argument that decisions and
edges are then frozen; `Refinalize` (13.486) keeps a void-decided node live, so the flip — and
anything downstream of it — lies beyond the pruned frontier. Commit-wins configs bound the state
space by the finite signature set + `TimeLimit` alone (the three committed ones do), and any new
commit-wins config must not reuse a corrected-rule module's `ExploreFrontier`. The commit-wins
analogue of `Atomicity` is the pair `CommitStable` (action property, simulate-safe) +
`ConvergesCommit` (leads-to, exhaustible only on 2-node carriers — same budget as 13.46).

**Broadcast `Push` is an over-approximation; `SettlementDelivery` is the directional
refinement.** `Settlement`'s `Push` lets any node send to any peer (`Peers`), which is sound for
the safety invariants (more reachable deliveries, never fewer) but says nothing about *who gets
the result* — for that, extend `SettlementDelivery.tla` (13.47): `DPush` over the directed
`ResultEdges` + contact points, `Pull` from referees/contact points, `DSpec`. Its three
constants deliberately live outside `Settlement.tla` so the ~15 existing `.cfg`s never assign
them. Two cautions for extenders: a bare referee has **no inbound channel** under the tiered
model (put it in `ContactPoints`, as design.md requires of every voter — see the 13.47 findings);
and `ByzEquivocate`/`ByzVoteEquivocate` still inject over the broadcast `Peers`, so a
byzantine-under-tiered-delivery config must first decide what injection reach a byzantine node
gets (the DeliverSilent* configs keep `Byzantine = {}`). The directional model is also far
smaller than the broadcast one (`DeliverSilentNoHelp` is exhaustive in seconds), so it is the
cheaper carrier for delivery-shaped questions.

Do **not** add TLC symmetry sets over `Participants`: the route ring is ordered and the
byzantine node is distinguished — a symmetry declaration here would be unsound. Symmetry over
interchangeable referees is sound and measured (`CorrectedThreeReferees`, § Findings).
