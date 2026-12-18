# Containment: does harm stay with the cheater and its direct partners?

**Question.** When one participant misbehaves, can honest parties that never share a tally with it end up
settling the lift differently? This tests C5 ("harm should not propagate beyond a direct partner") as its own
check, separate from "no honest parties disagree at all".

**Setup.**
- Route: five-party ring A–B–C–D–E; all five participants are voters; C misbehaves. C's direct partners are B
  and D, so the tally E–A is the one tally with no endpoint at or next to C. At four or fewer parties every
  tally touches C's neighbourhood and the check would pass trivially; each config pins this at startup.
- Rule: the corrected rule (see [refusal-rule](refusal-rule.md)); refusal race only (deadline quiescent).
- Misbehaviour: C double-signs its promise in every config; in two configs C also double-signs its vote.
- Thresholds: 3 of 5 to commit and 3 to void (strict majority), or 4 to commit and 3 to void (hardened).
- New checks: `Containment` (no two honest parties settle opposite ways if either one is outside C's
  neighbourhood) and `EdgeContainment` (the remote tally E–A settles one way). A stall is allowed by both.
- Left out: crashes, message loss, more than one misbehaving node, rings larger than five.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| A promise double-signer cannot push a split onto remote parties | holds | bounded + simulation | ContainN5Promise |
| One vote double-signer of five cannot split anyone (strict majority) | fails — expected | simulation | ContainN5Equiv |
| …cannot split a remote party (A or E) | fails — expected | simulation | ContainN5Equiv (scratch, Containment only) |
| …cannot split the remote tally E–A | fails — expected | simulation | ContainN5Equiv (scratch, EdgeContainment only) |
| Hardened 4-to-commit / 3-to-void restores containment against one vote double-signer | holds | bounded + simulation | ContainN5Tolerant |
| The hardened rule can leave honest voters stalemated | witness found | simulation | ContainN5Tolerant (scratch probe) |
| Remote parties A and E really do settle (both commit, and both void) in each config | witness found | simulation | scratch probes on all three |
| Each split is traceable to C: the splitting node holds both of C's vote signatures | argued | argued | ContainN5Equiv |

**How it fails.**
- *ContainN5Equiv, remote party (Containment).* (1) C double-signs its promise. A and B see the refusal
  first and vote void; D and E see every promise and vote commit. (2) C signs both a commit and a void vote.
  (3) D, C's partner, holds commit votes from D, E, C and settles commit. (4) A, two tallies from C, holds void
  votes from A, B, C and settles void.
- *ContainN5Equiv, remote tally (EdgeContainment).* Same shape; E settles void first and records the E–A
  tally as void; A then settles commit. Two honest partners, neither dealing with C, hold one tally two ways.

**Lift-model statements.**
- C5 — held under promise double-signing (bounded); contradicted under one vote double-signer at strict
  majority; held again under the hardened 4/3 rule (bounded).
- C6 / C7 — the stated exception is a deciding voter majority causing a stall; here one voter, a minority,
  causes a split. Outside the exception as written.
- C8 / R24 — at commit-need + void-need = voters + 1, the one forced overlap voter splits parties remote from it.
- R20 — "a refusal at worst stalls" held out to a party two tallies from the double-signer (bounded).
- C13 / R24 — the hardened rule that restores containment also admits an honest stalemate.

**Caveats.**
- All green verdicts are bounded: BFS only to depth 11–12 (about 0.6 M distinct states each, slow because state
  files were on NFS) plus about 5 minutes of random runs. Exhaustive runs deferred.
- One ring size, one misbehaving node, no crash or loss.
- In ContainN5Promise, C is a voter that never votes (silent), not a vote double-signer.
- Which honest pair splits varies with the random seed; some seeds split only C's neighbours. The remote breach
  is shown by the separate Containment-only and EdgeContainment-only scratch runs.
- "Attributable" is argued from the trace (both signatures held), not checked as a property.
- Scratch `.cfg` files (single-invariant runs, reachability and stalemate probes) are not in the tree.

## Configurations

  The 13.45 **containment sweep** adds two invariants and three corrected-rule configs on the
  **N = 5 ring** `A–B–C–D–E` (`Voters = Participants`, `Byzantine = {C}`) — the smallest ring
  where containment separates from atomicity: `C`'s direct tally partners are `B` and `D`
  (`ByzNbhd = {B,C,D}`), so `{E,A}` is the one tally edge **remote** from the byzantine node
  (at N ≤ 4 every edge touches the neighbourhood and the containment invariants pass vacuously
  — pinned per config by a startup `ASSUME`). `Containment` forbids a split in which either
  locking node is outside `ByzNbhd`; `EdgeContainment` is its shared-record view over
  `RemoteEdges` (see below):
  - `ContainN5Promise` — promise equivocation only (`AllowVoteEquiv = FALSE`), strict majority
    `CommitNeed = VoidNeed = 3`: all six invariants hold (bounded).
  - `ContainN5Equiv` — vote equivocation on (`f = 1`), strict majority 3/3: `Atomicity` AND
    `Containment`/`EdgeContainment` VIOLATED — the split reaches the remote parties (run with
    `-simulate`).
  - `ContainN5Tolerant` — vote equivocation on (`f = 1`), hardened `CommitNeed = 4` /
    `VoidNeed = 3`: no split, containment restored; an honest stalemate is reachable and
    allowed (bounded).

---

*The sections below are the detailed records written with each run.*

## 13.45 containment sweep — does harm stay on the byzantine node's own and its partners' edges?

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

### ContainN5Promise — promise equivocation only, strict majority 3/5: NO VIOLATION (bounded)

`AllowVoteEquiv = FALSE` (`C` is a voter but `ByzVoteEquivocate` is gated off — `C` never signs
any vote face; its only byzantine action is equivocating its promise), `CommitNeed = VoidNeed = 3`.
Result: **no violation** — BFS chunk to frontier depth 12 (2,267,387 generated / 624,118 distinct,
8 min) plus simulation of 31.4 M states / 124,284 traces (5 min), all six invariants clean.
Promise equivocation by a byzantine participant leaves pending or one-sided state only within
`C`'s neighbourhood; the remote edge `{E,A}` settles consistently whenever it settles at all.
Bears on **C5** (held under promise equivocation) and **R20** (a refusal at worst stalls — here
verified out to a party two hops from the equivocator).

### ContainN5Equiv — one equivocating voter, strict majority 3/5: Containment VIOLATED (the headline)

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

### ContainN5Tolerant — one equivocating voter, hardened 4/3: NO VIOLATION (bounded) — containment restored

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

### The standalone statement

Under the corrected rule with a strict-majority threshold, **one equivocating voter out of five —
a minority, not C6's deciding majority — breaks C5 at parties remote from it**: honest nodes two
tally hops from the byzantine voter lock opposite outcomes, and the one tally record between two
honest, byzantine-remote partners splits. Hardening the threshold to
`CommitNeed + VoidNeed ≥ N + 2` (here 4/3 over 5) restores containment at the cost of a reachable
honest stalemate. Promise equivocation alone never breaks containment in these runs. The model
tests and reports; whether C5/C6's prose should be reworded to scope the voter exception to *any*
equivocating voter under non-`f`-tolerant thresholds is for the doc owners.
