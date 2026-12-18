# Vote thresholds: how many votes commit, how many void, and what each choice costs

**Question.** For a given number of voters, which pairs of thresholds (votes needed to commit, votes needed
to void) keep honest parties from splitting, how many vote double-signers each pair survives, and when it
can leave honest voters stuck with neither side reaching its threshold. This answers the three questions
R24 leaves open: may the two thresholds differ, how do tiny voter sets behave, when can honest voters stalemate.

**Setup.**
- Rule: the corrected rule throughout (see [refusal-rule](refusal-rule.md)); a node settles only on a
  deciding count of votes. Thresholds are absolute counts, not fractions.
- A vote double-signer signs both commit and void and sends them apart; it then counts for neither side,
  but stays in the voter total.
- Route: three-party ring A–B–C in every TLC run here, with voter sets of 1 (one referee), 3 (the
  participants) or 4 (two participants plus two referees).
- Misbehaviour per run: C double-signs its promise and its vote (`CorrectedVoteEquiv`, `CorrectedAsymmetric`);
  C double-signs its promise only (`CorrectedSubMajority`); the lone referee double-signs its vote
  (`CorrectedSoleRefereeEquiv`).
- Deadline quiescent in these runs: the honest split comes from the refusal race (one voter sees the refusal
  first and votes void, another sees every promise first and votes commit).
- Three arithmetic bounds are stated with one-line proofs and checked against a small set of TLC runs, not
  one run per table cell. Left out: message loss, crashes, sizes above four voters.

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| Strict majority of 3 survives one vote double-signer | fails — expected | simulation | CorrectedVoteEquiv |
| Bound 1: no single view holds both outcomes iff commit-need + void-need > voters | argued (arithmetic re-checked by enumeration, N=1..7) | argued | — |
| Bound 2: no split with f double-signers iff commit-need + void-need − voters > f | argued (same enumeration) | argued | — |
| Bound 3: a full honest turnout always decides iff commit-need + void-need ≤ voters + 1 | argued (same enumeration) | argued | — |
| Exclusive, no honest stalemate, and surviving one double-signer cannot all hold at once | argued (follows from bounds 1–3) | argued | — |
| Unanimous commit / 2-of-3 void survives one vote double-signer | holds | bounded + simulation | CorrectedAsymmetric |
| That rule can still commit, void, and stall with every honest vote cast | witness found | simulation | CorrectedAsymmetric (scratch probes) |
| Stalemate with all voters honest, same 3/2 rule | witness found | simulation | scratch variant (not in tree) |
| 2-of-4 commit / 2-of-4 void splits with no vote double-signer at all | fails — expected | simulation | CorrectedSubMajority |
| A lone voter that double-signs splits honest parties | fails — expected | simulation | CorrectedSoleRefereeEquiv |
| Every rule the code's `settlesUnder` accepts is exclusive; it cannot express unequal thresholds | argued (code reading) | argued | — |
| Same fraction gives different tolerance at different voter counts (e.g. "2/3" of 3 tolerates none) | argued | argued | — |

**How it fails.**
- *CorrectedVoteEquiv (3 voters, 2 to commit, 2 to void, C double-signs).* (1) C sends promise and refusal
  apart; A and B promise. (2) B sees C's refusal first and votes void. (3) C signs both a commit vote and a void
  vote. (4) B holds void votes from B and C: 2 of 3, B settles void. (5) A sees every promise and C's commit
  vote, votes commit: 2 of 3, A settles commit. A and B, both honest, disagree on their shared tally.
- *CorrectedSubMajority (4 voters, 2 and 2, nobody double-signs a vote).* (1) C double-signs its promise.
  (2) A and R1 see every promise and vote commit; B and R2 see the refusal first and vote void. (3) A holds 2
  commit votes and settles commit; B holds 2 void votes and settles void. Honest race alone.
- *CorrectedSoleRefereeEquiv (one referee voter R, 1 and 1).* (1) All participants honest and promise.
  (2) R signs both a commit and a void vote and sends them apart. (3) C gets the commit vote and settles commit;
  B gets the void vote and settles void, on the honest B–C tally.

**Lift-model statements.**
- R20 — held only while no voter double-signs its vote; contradicted when a voter does (`CorrectedVoteEquiv`).
- R24 — "deciding majority" as plain strict majority does not survive one double-signer of three; unequal
  thresholds are well defined and obey the same bounds; `settlesUnder` cannot express them.
- C8 — contradicted under vote double-signing at strict majority and under any non-exclusive rule; held for
  `CorrectedAsymmetric` (bounded).
- C5 — the `CorrectedVoteEquiv` split lands on an honest–honest tally (see [containment](containment.md)).
- C6 / C7 — harm here comes from one voter, a minority, not a deciding majority; lone-voter risk exhibited.
- C13 — bound 3 states exactly when honest voters can stalemate; one reachable stalemate state witnessed.
- R18 — the choice of where to spend the one vote of slack is a per-proposal choice; the model does not pick.

**Caveats.**
- The three bounds and the R24/C13 answers are arithmetic, not TLC results. Only six table cells are backed by
  runs; the rest are closed-form only.
- Every failing run is a simulation hit; every passing run here is bounded (CorrectedAsymmetric BFS to depth 14,
  8.9 M distinct states).
- `CorrectedN4` and `CorrectedMixedVoters` back their table cells only at f = 0 (no vote double-signing).
- The N=2 "tolerates one" cell means no split, but also never any outcome: safety without progress.
- The stalemate witnessed here is a reachable state, not a proven permanent stall; see [liveness](liveness.md).
- The body says the deadline race produces the same split as the refusal race, citing `CorrectedCrash`/
  `CorrectedLoss`; those runs use a sum = N+1 rule and do not show a stalemate.
- The opening scope note ("every corrected-rule result above … covers promise equivocation only") refers to
  results now in [refusal-rule](refusal-rule.md).
- Scratch probe and variant `.cfg` files are not in the tree.

## Configurations

  The 13.41 **voting-rules sweep** adds three corrected-rule configs that vary the vote counts
  (`CommitNeed`, `VoidNeed`) and the voter-set size instead of the topology, to exhibit
  asymmetric, sub-majority and single-voter rules (see below):
  - `CorrectedAsymmetric` — ring `A–B–C`, `Voters = {A,B,C}`, asymmetric rule `CommitNeed = 3`
    (unanimous commit) / `VoidNeed = 2` (bare-majority void), one equivocating voter (`f = 1`):
    no split, but a reachable honest stalemate (`ProbeStalemate`).
  - `CorrectedSubMajority` — ring `A–B–C` (`C` byzantine) + two referees, `Voters = {A,B,R1,R2}`,
    sub-majority rule `CommitNeed = VoidNeed = 2` over `N = 4`, `f = 0`: the rule that fails
    `NotBoth` — `Atomicity` VIOLATED by the honest refusal race alone (run with `-simulate`).
  - `CorrectedSoleRefereeEquiv` — ring `A–B–C`, lone referee voter `R` byzantine and equivocating
    its vote (`Voters = {R}`, `N = 1`, `f = 1`): the single-point-of-trust split, `Atomicity`
    VIOLATED (run with `-simulate`).

---

*The sections below are the detailed records written with each run.*

## CorrectedVoteEquiv — corrected rule + byzantine vote equivocation: Atomicity VIOLATED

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

## 13.41 voting-rules sweep — asymmetric rules, small voter sets, and honest stalemate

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

### CorrectedAsymmetric — N=3, CommitNeed=3 / VoidNeed=2, f=1: NO VIOLATION (bounded) + stalemate reachable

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

### CorrectedSubMajority — N=4, CommitNeed=VoidNeed=2, f=0: Atomicity VIOLATED (the rule that fails NotBoth)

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

### CorrectedSoleRefereeEquiv — N=1, CommitNeed=VoidNeed=1, f=1: Atomicity VIOLATED (single point of trust)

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

### Enumerated cells reused from existing configs

- **N=3 strict, f=0 → no split.** `CorrectedRefusalSplit` (corrected rule, no vote equiv) — exhaustive,
  184.7 M distinct, no violation. Bound 2: `2 + 2 − 3 = 1 > 0`. ✓
- **N=3 strict, f=1 → SPLIT.** `CorrectedVoteEquiv` — re-confirmed here (`-simulate -depth 60`,
  `Atomicity` violated in 14 s, 46,979 states, a 30-step trace: `A` voids, `B` commits). Bound 2:
  `2 + 2 − 3 = 1`, tolerates `f = 0`, splits at `f = 1`. ✓

### The `settlesUnder` findings (bearing on R24 / C8)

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

### Audit additions to the 13.41 sweep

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

### R24 / C13 answers, by id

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
