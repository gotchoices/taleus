# Voting in numbered ballots: can one liar still split the lift?

**Question.** Every multi-voter settlement design modelled before this study lets each voter sign once:
commit, or void. Two honest voters can then disagree with nobody lying (the deadline race, lift-model R24),
and the [voting-rules study](voting-rules.md) showed the price as arithmetic: a one-vote rule either lets one
lying voter split the lift or can leave honest voters in a permanent stalemate — never neither. This study
tests the developer's 2026-12-14 idea: keep ChipNet's shape (participants promise, voters decide by quorum)
but replace the wall-clock deadline with a logical clock established by exchange. Votes are bound to a
numbered **ballot**; a voter whose deadline passes does not cast a final void — it gives up on the current
ballot and moves to the next, carrying what it saw. "Expired" becomes "ballot 0 ended without a quorum", a
fact read from signatures, not from any clock. The hypothesis under test (the shape of Paxos Commit / PBFT /
Tendermint): with 4 voters and a quorum of 3, one lying voter can no longer split the lift even when the
honest voters are divided by the deadline race. Whether the lift then always finishes is the next ticket
(`tallynet-formal-ballot-voting-liveness`), not this one.

**Setup.**

- `Ballot.tla`, a **standalone** module (it does not extend `Settlement.tla`): voters only, no participants,
  no delivery, no balances. One global grow-only set of signed facts; no message bag — an honest action may
  fire whenever the facts it needs exist, and need never fire.
- Signed facts: `vote(b, x, pol)` (`x` is yes = commit or no = void; `pol` cites the earlier ballot whose
  vote quorum for `x` licenses the vote, or −1), `confirm(b, x)` (I saw a vote quorum for `x` in ballot `b`),
  and, proposer variant only, `propose(b, x, pol)`. A fact **counts** only if justified (a later vote's cited
  quorum must exist; a confirm's quorum must exist); counting is defined ballot-by-ballot from 0 upward, asks
  only that facts *exist*, and never revokes. A **vote quorum** is `Q` counted votes for one value in one
  ballot; a **decision certificate** is `Q` counted confirms for one value in one ballot — the self-proving
  block that settles the lift (R25/R26).
- Honest voters: at ballot 0, yes only while holding the complete promise set and before giving up, no only
  after giving up; confirm a seen quorum and hold it as a **lock**; leave ballot 0 only after giving up,
  later ballots at will, never return. Later votes follow the highest quorum seen (leaderless) or a
  justified, lock-permitted proposal from the ballot's rotation proposer, falling back to the lock vote.
- Liars (`Byz`) may sign anything in a menu of facts bearing their id; `ByzFlood` puts the whole menu in the
  initial fact set — the maximal adversary, **sound for safety only** (every honest guard is monotone in the
  fact set; argument in the `Ballot.tla` header). Honest `Dark` voters never act.
- All liar configs here run flooded, so every "holds" verdict covers every reveal schedule of that menu.
  TLC symmetry over interchangeable voters is declared in leaderless configs only.
- Left out: participants and delivery (argued below), message loss as a distinct mechanism (subsumed by
  "need never fire"), voter crash mid-ballot (a crashed voter is a voter that stops acting — covered by
  actions being optional), ballots past `MaxBallot` (2 in the main configs, 1 in the over-budget controls),
  liveness.

**Results.** Search strengths use the [summary legend](summary.md): complete / bounded / simulation / argued.

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| 4 honest voters, Q = 3, 3 ballots: the deadline race alone never splits (plus the full holding set below) | holds as far as searched | bounded (clean through depth 33, 145.7 M distinct, checkpoint kept) + simulation (15.3 M states) | `BallotHonest` |
| **The headline:** 3 honest + 1 liar, Q = 3, flooded full menu: no split, no unjustified honest fact, every lock backed | holds | **complete** (35.6 M gen / 6.28 M distinct / depth 32, 23 min) | `BallotLiar` |
| Same with a proposer rotation, the liar proposing ballot 1 (lying proposals included) | holds as far as searched | bounded (clean through depth 23, 47.0 M distinct, checkpoint kept) + simulation (3.15 M states) | `BallotLiarProposer` |
| 2 honest + 1 dark + 1 liar, Q = 3: safety still holds (the lift may stall — next ticket) | holds | complete (40,563 / 11,753 / depth 22) | `BallotDarkLiar` |
| One ballot only (`MaxBallot = 0`) is the hardened one-vote rule: safe, and the voting-rules stalemate is reachable | holds; stalemate witnessed | complete (17,103 / 2,627 / depth 18) + probe | `BallotOneShot` (+ scratch) |
| Thin quorum (Q = 2 of 3, 1 liar): ballots do not repair the intersection bound — splits | fails — expected | witness found (BFS, 8-step trace) | `BallotThinQuorum` |
| Over budget (2 liars, Q = 3 of 4): splits | fails — expected | witness found (BFS, 8-step trace) | scratch-BallotTwoLiarsSplit |
| Over budget: every split stays provable from signatures alone (`SplitAttributable`) | holds | complete (26,515 / 6,757 / depth 16) | `BallotTwoLiars` |
| Over budget, menu without any same-slot double: still splits — a split with NO double signature anywhere | fails — expected | witness found (BFS, 9-step trace) + probe | `BallotTwoLiarsNoDouble` (+ scratch) |
| ...and that split is provable through the lock-break fault (b) only | holds | complete (5,743 / 1,657 / depth 15) | `BallotTwoLiarsNoDouble` |
| Citation UNCHECKED (`CountUnjustified`), fault-free menu: splits with NO provable fault left | fails — expected (both `Agreement` and `SplitAttributable`) | witness found (BFS, 9-step traces) | `BallotTwoLiarsUnchecked` |
| Same menu, citation CHECKED: the same two liars cannot split | holds | complete (2,541 / 822 / depth 14) | `BallotTwoLiarsChecked` |
| `ConfirmsImplyQuorum` (Q confirms, counted or not, imply the quorum) survives even TWO liars — **contradicts the ticket's hypothesis** | holds | complete (52,731 / 13,429 / depth 16) | scratch-BallotTwoLiarsConfirms |
| Non-vacuity: division then a late decision (each outcome), the ballot-0 fast path, decided-but-unseen, liar counted on both sides, citing votes left out then counting late, proposal followed / lock-rejected, MaxBallot reached undecided, yes-then-unlocked-no | all witnessed | simulation / BFS, seconds each | scratch-Ballot* (one per probe) |

**The headline, in words.** Within the budget (liars strictly fewer than the quorum overlap `2Q − N`, here
1 < 2), no run found two conflicting certificates — where the one-vote strict-majority rule splits under the
same race and the same liar (`CorrectedVoteEquiv`, [voting-rules](voting-rules.md)). The three consequences
the ticket asked to confirm all hold by run: `yes` enters only at ballot 0 (`YesStartsAtBallotZero`), every
honest-signed fact counts the moment it is signed (`HonestVotesCount`), and no honest voter ever holds the
lock-break pair (`HonestNeverBreaksLock`, checked complete in every small config including both two-liar
pressure carriers; on the big carriers it is structural — every honest later vote cites seen, which never
falls below the lock, the lock fallback votes the lock's own value, and a followed proposal's citation
passes the lock guard). What a
one-vote design pays for safety in stalemate risk (voting-rules bound 3), this design pays in **later
ballots**: `BallotOneShot` shows the same model with `MaxBallot = 0` *is* the hardened one-vote rule,
stalemate and all, and the divide probes show a later ballot really converting the divided state into a
decision — each way.

**How the controls fail.**

- *BallotThinQuorum (Q = 2 of 3, liar C, 8-step BFS trace).* A learns the evidence, votes yes at ballot 0 and
  confirms with C's flooded yes vote and confirm: a yes certificate `{A, C}`. B gives up, votes no, confirms
  with C's flooded no facts: a no certificate `{B, C}`. The two certificates overlap only in the liar — the
  single-point split of `CorrectedSoleRefereeEquiv`, reproduced under ballots. Quorum arithmetic, not the
  ballot machinery, is what was missing.
- *scratch-BallotTwoLiarsSplit (2 liars C, D; 8-step BFS trace).* Same shape: the liars' flooded double votes
  complete a yes quorum with A and a no quorum with B in ballot 0, and both certificates form. Both liars
  show same-slot doubles, so `SplitAttributable` holds (checked complete in `BallotTwoLiars`).
- *scratch-BallotTwoLiarsNoDoubleSplit (menu = one vote and one confirm per ballot per liar: vote(0, yes, −1),
  confirm(0, yes), vote(1, no, −1), confirm(1, no); 9-step BFS trace).* One honest voter votes yes at ballot
  0 → a real yes quorum with the two liars; one honest confirm beside the liars' flooded `confirm(0, yes)`
  completes the yes certificate. The other honest voter never observes that quorum, gives up, advances, and
  votes `(1, no, −1)` — which, with the liars' `vote(1, no, −1)` (a no vote citing −1 always counts), makes a
  real no quorum at ballot 1; its confirm plus the liars' completes the no certificate. Both certificates
  exist with no same-slot double anywhere; the liars' `confirm(0, yes)`
  beside `vote(1, no, −1)` (citing −1 < 0) is fault (b), and `SplitAttributable` holds through it alone
  (probe: a split with no double is really reached; complete run: every split stays attributable).
- *BallotTwoLiarsUnchecked / Checked (menu vote(0, yes, −1), confirm(0, yes), vote(1, no, 0), confirm(1, no);
  the ballot-1 no vote cites a NO quorum at ballot 0 that never exists — pol = 0 is not < 0, so beside
  confirm(0, yes) it is not fault (b), and nothing doubles a slot).* Unchecked (`CountUnjustified = TRUE`):
  the fake-citing votes count anyway, the no quorum at ballot 1 completes, both certificates form, and **no
  pair of signatures proves any fault** — `SplitAttributable` itself is violated (10-step BFS trace).
  Checked (`CountUnjustified = FALSE`), same liars, same menu: the fake-citing votes never count, the no
  quorum never reaches Q, no honest voter can confirm no, and `Agreement` holds — **complete**. Side by
  side with `BallotTwoLiarsNoDouble`, the three runs show exactly what the citation buys: without it an
  over-budget split can be unprovable; with it, a split needs a fault, and the fault is two signatures that
  are both present.

**ConfirmsImplyQuorum: the hypothesis was wrong, in the good direction.** The ticket expected `Q` raw
confirms to stop implying the quorum at two liars. They do not: the invariant holds in a **complete** search
of `BallotTwoLiars`. The reason is structural — it needs `|Byz| < Q`, not the split budget `|Byz| < 2Q − N`:
any `Q` distinct confirms include at least one honest voter, and an honest voter signs `confirm(b, x)` only
on seeing the vote quorum, which, once counted, never uncounts. So a participant holding `Q` confirms may
settle on them alone even in a two-liar world where `Agreement` itself fails; what two liars break is
exclusivity (two such certificates can conflict), not the certificate's internal soundness. It would fail
only at `|Byz| >= Q` (an all-liar certificate), which no configured carrier reaches. Reported as a
divergence from the ticket's hypothesis, with this argument in place of the expected red run.

**What a party must hold to check a certificate (reasoning, not a run).** Within the liar budget,
`ConfirmsImplyQuorum` says the `Q` confirms are the whole proof: a participant need not check what they rest
on. To *prove a fault* after an over-budget split a party needs more: both certificates' vote quorums, and
for every vote at a ballot ≥ 1 the quorum it cites, down to ballot 0 or a −1. Each divided ballot adds at
most one cited quorum of `Q` votes per side, so the evidence a party must hold grows **linearly in the
number of divided ballots** — `O(Q · b)` signatures per side for a split at ballot `b`, against `O(Q)` for
settling within budget. The citation is what keeps that chain finite and checkable: every link is an
existence test against facts in hand, never an absence test (lift-rules § facts form a set, gap 2).

**Composition (argued).** A participant settles only on a decision certificate (R25), which proves itself no
matter who delivered it (R26). Two participants can therefore settle opposite ways only if two conflicting
certificates exist. Within the budget, `Agreement` says they cannot — so participant-level atomicity follows
from certificate-level agreement without modelling participants. Not examined here: delivery (who *learns*
the outcome — the R27–R32 propagation question, unchanged by this design), and any embedding into
`Settlement.tla`. Refusals are also not modelled as facts: a participant signing promise + refusal makes
some voters give up early, and `GiveUp` is already a free action, so the refusal race is subsumed.

**Lift-model statements.**

- **R20** ("at worst stall, not split") — under one-vote rules this held only with no lying voter
  ([voting-rules](voting-rules.md)); under ballots with Q = 3 of 4 it holds *with* one lying voter
  (`BallotLiar`, flooded). The refusal path is subsumed in `GiveUp`.
- **R22** — reinterpreted by the design under test: "votes void at expiration" becomes "gives up on the
  current ballot and moves on"; the model's `GiveUp`/`Advance`. A final void still exists — it is a no
  certificate, and `VoidHasCause` shows it needs `Q − |Byz|` honest voters to have given up, so one liar
  cannot void a lift whose honest voters all saw the promises in time.
- **R23** — kept exactly: yes at ballot 0 only while holding the complete promise set (`Vote0`), and
  `YesStartsAtBallotZero` extends it to every later ballot: a commit at any ballot still means a quorum saw
  the complete promise set before giving up. `Validity` (a yes certificate implies the evidence exists)
  holds in every config, the two-liar ones included.
- **R24** — the deadline race (two honest voters disagreeing) is real here (`DividedAtZero` probes), but it
  divides a *ballot*, not the lift: a later ballot re-converges (both divide-then-decide probes). The open
  question R24 leaves ("rules must make both majorities impossible") is answered by quorum intersection
  *plus* the ballot/lock/citation machinery; the intersection bound alone still governs
  (`BallotThinQuorum`).
- **R25 / R26** — the decision certificate (Q counted confirms) is the deciding signature block; within the
  budget it is self-proving on its face (`ConfirmsImplyQuorum`), strengthening R26's "proves itself":
  the holder need not verify the quorum behind it.
- **C8** (outcome fixed in signatures) — holds at certificate level (`Agreement`), which is stronger than
  the node-level atomicity of the one-vote models.
- **C9** (silence proves nothing) — the design is built on it: "expired" is now a signed fact pattern
  ("ballot 0 ended without a quorum"), never an absence. No guard or invariant in the model reads an
  absence (also the flood-soundness condition).
- **C11** (clocks need not agree) — the model has no clock at all: deadlines appear only as each voter's own
  free `GiveUp`/`Advance`, so every verdict holds under arbitrary clock disagreement by construction.
- **C13** (a fully-promised lift breaks only when votes cannot reach a majority) — the one-vote stalemate
  (`BallotOneShot`, the voting-rules bound-3 state) is converted into "ballot ends, next ballot votes
  again": reaching `MaxBallot` undecided is a **model bound**, not a protocol stalemate (the probe witnesses
  the state; whether ballots terminate in practice is the liveness ticket).
- **A20** (make bad behavior evident and documentable) — the citation is the instrument: `SplitAttributable`
  shows every over-budget split leaves a provable fault — a same-slot double or a lock break, both pairs of
  present signatures — *because* votes cite their justification; `BallotTwoLiarsUnchecked` shows the same
  liars splitting with no proof left when the citation is not checked. Without the citation the fault could
  be shown only by the absence of a quorum, which the rule-set language never tests (lift-rules gap 2).

**Caveats.**

- `BallotHonest` and `BallotLiarProposer` are **bounded + simulation**, not complete: both searches were
  stopped with growing queues; the kept checkpoints (paths in the records; resume with `-recover` and the
  SAME `-workers` count that wrote the checkpoint — 8 for Honest, 6 for Proposer) support an out-of-band
  finish. The headline (`BallotLiar`) and every over-budget control are complete. All liar configs are
  flooded, which covers every reveal schedule of the configured menu but only that menu: the full menus here
  are every vote and confirm (and proposal, proposer variant) bearing the liar's id over the configured
  ballots — there is nothing else a liar *can* sign in this model, so "flooded full menu" is the maximal
  adversary at the carrier size, not a named strategy. The over-budget strategy menus (NoDouble, Unchecked,
  Checked) are deliberately *restricted* menus — named strategies by design, chosen to isolate the fault
  shapes.
- Carrier sizes: N = 4, Q = 3 (and the N = 3, Q = 2 control). Larger voter sets and other quorum sizes are
  closed-form extrapolation (the voting-rules bounds, with `f < 2Q − N` the split budget), not runs.
- `MaxBallot = 2` in the main configs, 1 in the over-budget controls: enough ballots to exercise divide,
  re-vote, lock, lock-break and late counting, but a bound all the same. Nothing suggests ballot 3 differs
  from ballot 2 (the rules are uniform from ballot 1 up), but that uniformity is argued, not model-checked.
- The ballot-0 counting rule is a modelling choice the ticket text left open for malformed facts: a ballot-0
  vote counts iff it cites −1 (an honest ballot-0 vote always does; a liar's ballot-0 vote citing a ballot
  is ignored). The alternative (every ballot-0 vote counts regardless of `pol`) would only ADD liar votes to
  quorums liars already join via `pol = −1`, so no verdict here turns on it; noted for the record.
- The leaderless later-vote rule (and the proposer's propose/timeout fallback) is disabled while the voter's
  seen/lock sits at its *current* ballot — the voter's moves there are Confirm or Advance. This is forced by
  "every honest vote counts" (a citation must point strictly earlier); the ticket's prose does not spell the
  corner out. It matters only to liveness (an extra Advance may be needed), not to any safety verdict.
- `ProbeNoLockReject` reads the signature shape (a justified proposal beside an honest same-ballot vote the
  other way citing a higher ballot), not the voter's lock at voting time; the shape is only producible by
  the lock fallback, so the witness stands, but it is an approximation.
- `SafetyAll` in the three big configs is the LET-factored conjunction of the nine named invariants
  (semantically identical by construction, see the module comment); the small configs check the named list
  directly, and the controls confirm `SafetyAll` catches the known violations. `HonestNeverBreaksLock` is
  NOT in `SafetyAll` (it was added after the big searches launched): on the big carriers it is carried by
  the structural argument in its module comment, on the small ones by their complete runs.
- `ConfirmsImplyQuorum`'s two-liar verdict relies on honest confirms being quorum-guarded; a future variant
  where confirms can be signed on hearsay would need the check rerun.

## Configurations

Each is a companion `<Name>.tla` + `<Name>.cfg`; `scratch-Ballot*.cfg` are the probes (one per file). All
run from `packages/tallynet/formal/` as `./bin/tlc <Name>.tla` or
`./bin/tlc -config scratch-<X>.cfg <Name>.tla`. Every run is also listed in [runs.md](runs.md).

- `BallotHonest` — 4 honest, Q = 3, `MaxBallot = 2`, leaderless. The honest baseline; symmetry over all four.
- `BallotLiar` — 3 honest + liar D, Q = 3, `MaxBallot = 2`, leaderless, flooded vote+confirm menu (proposals
  omitted as inert — leaderless reads none; conservative for `SplitAttributable`). **The headline.**
- `BallotLiarProposer` — same, proposer variant, rotation `<<D, A, B, C>>` (the liar proposes ballot 1),
  flooded FULL menu including every lying proposal. No symmetry (the rotation orders voters).
- `BallotDarkLiar` — 2 honest active + 1 dark + 1 liar, Q = 3: no quorum without both active honest voters.
- `BallotOneShot` — 4 honest, `MaxBallot = 0`: the hardened one-vote control (sum 6 = N + 2 → the
  voting-rules bound-3 stalemate, witnessed by its probe).
- `BallotThinQuorum` — 2 honest + 1 liar, Q = 2 of 3, `MaxBallot = 1`: quorums overlap in the liar only;
  the expected-fail intersection control.
- `BallotTwoLiars` — 2 honest + 2 liars, Q = 3 of 4, `MaxBallot = 1`, full vote+confirm menus: over budget.
  The config checks the surviving set (`SplitAttributable` etc.); `Agreement`'s expected violation and
  `ConfirmsImplyQuorum`'s verdict run from scratch configs so neither masks the other.
- `BallotTwoLiarsNoDouble` — same, menu without any same-slot double (the lock-break strategy).
- `BallotTwoLiarsUnchecked` / `BallotTwoLiarsChecked` — the fault-free fake-citation menu with the citation
  check off / on. The citation's controlled experiment, reported side by side above.

## Detailed records

### BallotHonest — 4 honest, Q = 3, MaxBallot = 2: NO VIOLATION

Config: leaderless, no liar, symmetry over `{A, B, C, D}`. Invariants `TypeOK` + `SafetyAll` (= Agreement,
Validity, YesStartsAtBallotZero, VoidHasCause, HonestOneFace, HonestVotesCount, LockBacked,
SplitAttributable, ConfirmsImplyQuorum).

Result (TLC 2026-12-17, 8 workers, `-checkpoint 20`, local-disk metadir): **no violation — bounded +
simulation.** A 2-hour BFS cleared frontier depth 33 cleanly — 854.5 M states generated, 128.0 M distinct,
queue 25.3 M at the time cap — and a checkpoint-recovery continuation pushed the search to 145.7 M distinct
(queue 47.7 M, still growing) with nothing found. The all-honest 4-voter space at `MaxBallot = 2` is past a
complete finish on this box — four *active* voters multiply the space more than one flooded liar beside
three (which is why the smaller `BallotLiar` carrier completed while this baseline did not). Checkpoint kept
at `states/26-12-17-16-40-44` (2026-12-17 19:06) for an out-of-band finish, the runs.md precedent. Two
simulation passes added 8.7 M random-trace states at depth 60 and 6.6 M at depth 100, 0 violations.

Non-vacuity probes (each `-simulate`, seconds, violation = witness):

- `scratch-BallotHonestFastCert` — a ballot-0 certificate really forms (the fast path).
- `scratch-BallotHonestDivideYes` / `DivideNo` — honest voters really divide at ballot 0 (one yes vote and
  one no vote both signed) and a LATER ballot then decides, once each way.
- `scratch-BallotHonestDecidedUnseen` — a certificate exists while an honest voter has already voted the
  other value in a later ballot: the C8/C9 "decided but unseen" state the lock rule exists for. The decided
  outcome stands; the unseen voter's later votes can never complete an opposing certificate.
- `scratch-BallotHonestMaxUndecided` — every active voter sits at `MaxBallot`, has voted there, and no
  certificate exists: the model really reaches its ceiling undecided. A model bound, not a protocol
  stalemate: the protocol would open ballot 3, the model has none.
- `scratch-BallotHonestYesThenNo` — a voter that voted yes at ballot 0 but never saw the quorum stays
  unlocked and really votes `(no, −1)` later; the confirmed-vs-merely-voted distinction is exercised on both
  sides (the locked side by the divide probes, where confirmed voters re-vote their quorum value).

### BallotLiar — 3 honest + 1 liar, Q = 3, MaxBallot = 2, flooded: NO VIOLATION (the headline)

Config: leaderless, `Byz = {D}`, flooded menu = every `vote(b, x, pol)` and `confirm(b, x)` bearing D's id
(b ∈ 0..2, x ∈ {yes, no}, pol ∈ {−1, 0, 1, 2}): 30 liar facts from the initial state. Symmetry over
`{A, B, C}`.

Result (TLC 2026-12-17, 8 workers, `-checkpoint 20`, local-disk metadir): **no violation — COMPLETE** —
35,612,607 states generated, 6,275,726 distinct, depth 32, 23 min (symmetry over the three honest voters;
invariants `TypeOK` + `SafetyAll`). The headline hypothesis stands at full strength: within the budget, one
lying voter — given every signature it can ever produce from the start — cannot make two conflicting
decision certificates exist, even with the honest voters divided by the deadline race.

Probes:

- `scratch-BallotLiarBothSides` — one vote quorum counts the liar on the yes side and another counts it on
  the no side (both quorums real): the liar really plays both faces, and still no split.
- `scratch-BallotLiarUncounted` — violated in the flooded initial state, by design: the liar's citing votes
  (`pol >= 0`) exist and count nothing while no cited quorum exists.
- `scratch-BallotLiarLateCount` — a liar vote citing a ballot starts to count the moment its cited quorum
  forms (violation lands one step after the quorum completes): "counts" really is retroactive-proof —
  defined by existence, never by when the fact arrived.

### BallotLiarProposer — proposer variant, the liar proposing ballot 1: NO VIOLATION

Config: `UseProposer`, `VoterSeq = <<D, A, B, C>>`, flooded FULL menu (46 liar facts: votes, confirms, and
every `propose(b, x, pol)` for b ∈ {1, 2} — two proposals per slot exist, lying ones included: citing a
quorum that does not exist, citing `pol >= b`, yes with `pol = −1`). Honest voters follow only a justified
proposal their lock permits, else vote their lock.

Result (TLC 2026-12-17, 6 workers, `-checkpoint 20`, once checkpoint-recovered): **no violation — bounded +
simulation.** The BFS cleared frontier depth 23 cleanly and was stopped at 46.98 M distinct states (queue
14.3 M, still growing, ~2.3 h in all); the flooded proposal menu (46 liar facts) makes this the largest
carrier in the study. Checkpoint kept at `states/26-12-17-16-40-47` (2026-12-17 19:04) for an out-of-band
finish. Simulation: three passes at depths 60, 80 and 120 — 3.15 M random-trace states, 0 violations.

Probes: `scratch-BallotProposerFollow` (an honest non-proposer vote byte-matches a justified proposal — the
variant really follows) and `scratch-BallotProposerLockReject` (beside a justified proposal, an honest vote
goes the other way citing a higher ballot — the lock really overrides a proposal). Both violated in seconds
of simulation.

### BallotDarkLiar — 2 honest + 1 dark + 1 liar: NO VIOLATION (complete)

Result (TLC 2026-12-17): complete, **no violation** — 40,563 generated / 11,753 distinct / depth 22, ~3 s.
Any quorum needs both active honest voters, so the liar can complete nothing alone; the first honest
confirm's lock then blocks the opposing side exactly as in the headline. Liveness (the lift plainly can
stall here) is out of scope.

### BallotOneShot — MaxBallot = 0 is the hardened one-vote rule: NO VIOLATION + the stalemate

Result (TLC 2026-12-17): complete, **no violation** — 17,103 / 2,627 / depth 18, 3 s.
`scratch-BallotOneShotStalemate` violated (10-step BFS trace): all four honest voters voted at ballot 0,
2 yes / 2 no, neither side can ever reach 3 — exactly the voting-rules bound-3 stalemate
(`CommitNeed + VoidNeed = 6 = N + 2`), reproduced in the ballot model's own terms as the cross-check the
ticket asked for. With `MaxBallot = 0` that state is terminal; with ballots it is merely "ballot 0 ended
without a quorum".

### BallotThinQuorum — Q = 2 of 3, 1 liar: Agreement VIOLATED (expected)

Result (TLC 2026-12-17): BFS hit in <1 s — 1,631 generated / 616 distinct, an 8-step trace (recorded under
"How the controls fail"). The intersection bound (`2Q − N = 1`, tolerates f = 0) governs ballots exactly as
it governed one-vote rules.

### BallotTwoLiars — 2 liars, Q = 3 of 4: the split exists, and stays attributable

- `scratch-BallotTwoLiarsSplit`: `Agreement` VIOLATED — BFS <1 s, 2,551 / 1,034, 8-step trace (above).
- `BallotTwoLiars` (holding set incl. `SplitAttributable`): **no violation, complete** — 26,515 / 6,757 /
  depth 16, ~4 s.
- `scratch-BallotTwoLiarsConfirms`: `ConfirmsImplyQuorum` **holds, complete** — 52,731 / 13,429 / depth 16,
  ~5 s (run without symmetry masking: same carrier, invariant alone). The hypothesis said fail; see the
  divergence note above.

### BallotTwoLiarsNoDouble — the split with no double signature

- `scratch-BallotTwoLiarsNoDoubleSplit`: `Agreement` VIOLATED — BFS <1 s, 1,914 / 778, 9-step trace.
- `scratch-BallotNoDoubleLockBreak`: `ProbeNoSplitWithoutDouble` VIOLATED — a full split reached while no
  same-slot double exists anywhere; fault (b) (each liar's `confirm(0, yes)` + `vote(1, no, −1)`) is the
  only proof. (The bare lock-break pair exists from the flooded initial state by construction, so the probe
  targets the split, not the pair.)
- `BallotTwoLiarsNoDouble` (holding set): **no violation, complete** — 5,743 / 1,657 / depth 15.

### BallotTwoLiarsUnchecked / Checked — what the citation buys

- `BallotTwoLiarsUnchecked` (`CountUnjustified = TRUE`): `SplitAttributable` VIOLATED — BFS <1 s,
  1,577 / 590, 9-step trace: both certificates exist, no voter shows a same-slot double or a lock break.
  `scratch-BallotUncheckedSplit`: `Agreement` VIOLATED on the same carrier (9-step trace).
- `BallotTwoLiarsChecked` (same menu, `CountUnjustified = FALSE`): **no violation, complete** — 2,541 / 822 /
  depth 14. The liars' `vote(1, no, 0)` cites a no quorum at ballot 0 that never exists, so it never counts,
  the ballot-1 no quorum never reaches 3, and no honest voter can confirm no.
- Read with `BallotTwoLiarsNoDouble`, these three runs are the citation experiment the ticket asked for,
  side by side: over budget a split need not leave a double signature (NoDouble); with the citation
  unchecked it need not leave ANY provable fault (Unchecked); with it checked, liars that sign neither
  fault cannot split at all (Checked).

---

# Liveness (13.92): once messages arrive on time, does the lift always finish — and who can still hold it up?

**Question.** The sections above show ballots keep the lift *safe* within the budget. This study tests what
they buy in *liveness*: with ballots timely from some point on, does voting in numbered ballots always reach
a decision, and exactly who can still stall it — a silent voter, a lying voter, or too many of either? The
ticket posed seven hypotheses; five are confirmed, one is confirmed with its mechanism corrected, and one —
that the proposer variant decides at the *first* timely ballot with an honest live proposer — is **refuted**
and replaced by a measured amendment. The runs also forced one correction to the 13.91 record.

**Setup.**

- `LiveBallot.tla` **extends** `Ballot.tla`; the base module and every 13.91 config are untouched
  (byte-identical, `git`-clean). Each live action is its base action **plus a guard** (`LiveX == X /\ G`),
  so `LiveNext => Next` and `LiveSpec => Spec`: every live behaviour is a base behaviour and every 13.91
  safety verdict carries over to every live config. Six 13.91 configs were re-run as a regression gate:
  identical verdicts, and identical state counts on the five that hold (`BallotDarkLiar` 40,563 / 11,753;
  `BallotOneShot` 17,103 / 2,627; `BallotTwoLiars` 26,515 / 6,757; `BallotTwoLiarsChecked` 2,541 / 822;
  `BallotTwoLiarsNoDouble` 5,743 / 1,657; `BallotThinQuorum` still violates `Agreement`).
- **Timeliness** is one constant, `SyncFrom`: ballots numbered `SyncFrom` and above are timely
  (`MaxBallot + 1` = never). In a timely ballot an honest, non-dark voter *leaves* only when every live
  voter has reached and voted in it, it has seen the highest vote quorum existing at ballots ≤ its own, and
  it has confirmed any quorum in its own ballot; a *proposer* first sees the highest quorum at earlier
  ballots; a leaderless *voter* first sees the highest quorum at ballots strictly below its own; and in the
  proposer variant the fallback (lock) vote is disabled under a live proposer **until that proposer's
  proposal is visible and this voter cannot follow it** (unjustified, or forbidden by the voter's lock) —
  the voter waits *for* the proposal, not *on* it. A liar or dark proposer is not live, so voters can
  always time out of its ballot. (A first version of this guard dropped the fallback whenever the proposer
  was live; TLC turned that into a genuine deadlock — see hypothesis 3 below.)
- **Fairness**: weak fairness on every live voter's `Learn`, `GiveUp`, `Vote0`, live vote, live propose,
  `FollowProposal`, `Observe`, `Confirm` and live advance. **None** on `ByzSign` — a liar may stay silent
  forever or reveal any menu fact at any moment — and none on `EvidenceAppears`; `EvidenceMay = FALSE`
  removes that action entirely (the promise set never completes). Fairness on `GiveUp` means every live
  voter's ballot-0 deadline eventually passes — that is what frees a voter stuck in ballot 0, and no config
  below passes or fails for want of it.
- **The 13.91 flood is unsound here**: the live guards test the *absence* of unseen quorums, which flooded
  facts falsify — the flood would disable honest actions a staged reveal leaves enabled. Every live config
  runs `ByzFlood = FALSE` with a small **named-strategy** menu revealed through `ByzSign`; liar-config
  "holds" verdicts are against those named strategies, not against every menu.
- Properties: `Terminates == <>(Decided("yes") \/ Decided("no"))`; where the evidence never appears, also
  `EventuallyVoid == <>Decided("no")`. Model-checking mode only; no constraint, no symmetry, no flood.
  Probes run under `LiveReachSpec` (the live actions without fairness — same reachable states).
- **`Terminates` as an invariant, where TLC's temporal search is out of reach.** The live state graph is a
  DAG — every action strictly grows facts, ballot or seen, or flips a one-way flag — so every fair
  behaviour ends stuttering at a state where no fair action is enabled, and `Terminates` is equivalent to
  the invariant `QuiescentDecided`: *every reachable state where no fair honest action is enabled is
  decided* (argument in `LiveBallot.tla`). The two forms agree everywhere both ran (`LiveBallotLiar-`
  `Leaderless` both-form at `MaxBallot = 2` implicitly — the temporal violation's final state is exactly a
  quiescent undecided state — and `LiveBallotLiarProposer`, where both report the waste). The plain BFS
  completes carriers the SCC search cannot.

**Results.** Search strengths per the [summary legend](summary.md). A temporal/invariant *violation* is a
complete verdict (the counterexample is the result) even where exploration stopped at it; "complete
exploration" means the queue had emptied.

| Hypothesis / claim (plain words) | Result | How searched | Config |
|---|---|---|---|
| 1. 4 honest, Q = 3, leaderless: a divided ballot 0 is always resolved by a later ballot | **holds** | complete as `QuiescentDecided` (147.3 M gen / 23.3 M distinct / depth 42, 30 min; the temporal SCC search was stopped out of reach at 5.2 M distinct) | `LiveBallotHonest(Quiescent)` |
| 1. One silent voter (3 honest + 1 dark): still always resolves | **holds** | complete, temporal (348,691 / 78,275 / depth 32, 40 s) | `LiveBallotDark` |
| 2. Leaderless, one liar: undecided to the last ballot, no provable fault | **fails — as hypothesised**; `LiarNoFault` and `AllLiarVotesCount` held | temporal violation (28-state trace; 2.80 M gen / 572 k distinct explored, 4 min 42 s) | `LiveBallotLiarLeaderless` |
| 2. Same at the raised bound (`MaxBallot = 3`) | **fails — as hypothesised**; all three liar votes count in the witness, `LiarNoFault` held | `QuiescentDecided` violation (36-step witness; 11.84 M / 2.47 M explored to depth 37, 17 min 38 s; the temporal run was stopped as redundant at 2.1 M) | `LiveBallotLiarLeaderless3(Quiescent)` |
| 3. Proposer variant: the FIRST timely honest-proposer ballot decides | **fails — hypothesis REFUTED**: the liar wastes that ballot (below) | violations in both forms, agreeing: `QuiescentDecided` (28-step waste witness; 24.5 M / 3.49 M explored, 5 min 22 s) and temporal `Terminates` (29-state trace; 25.9 M / 3.71 M, 55 min 13 s) | `LiveBallotLiarProposer(Quiescent)` |
| 3 (amended). One waste is all this strategy buys: the NEXT honest-proposer ballot decides | **holds** — against the named strategies | complete as `QuiescentDecided` (48.4 M / 7.19 M / depth 48, 11 min 34 s) | `LiveBallotLiarProposer3` |
| 4. Two dark voters (2 of 4): stall for everyone (lift-model C6) | **fails — expected** | temporal violation (15-step stutter; complete exploration, 1,502 / 605, 1 s) | `LiveBallotDarkQuorum` |
| 4. One dark + one liar: SAFE but over budget for finishing | **fails — expected**; safety invariants held | temporal violation (16-step stutter; 10.7 k / 3.5 k explored, 5 s) | `LiveBallotLiarDark` |
| 5. Promise set never completes: ends void with no person involved | **holds** (`EventuallyVoid` and `Terminates`) | complete, temporal (202,609 / 40,288 / depth 32, 85 s) | `LiveBallotNoEvidence` |
| 6. No timely ballot: nothing guaranteed to finish; safety untouched (C11) | **fails — expected**; safety invariants held | temporal violation (20-step stutter; complete exploration, 132,713 / 28,951, 24 s) | `LiveBallotNeverTimely` |
| 7. Three participants, all must agree: ballots end the honest unanimity stalemate | **holds**, with the full safety set (no 13.91 config has this 3-of-3 shape) | complete, temporal (348,691 / 78,275 / depth 32, 44 s) | `LiveBallotThree` |
| 7. ...but one silent participant stalls it | **fails — expected** | temporal violation (15-step stutter; complete exploration, 1,502 / 605, 1 s) | `LiveBallotThreeDark` |
| **Correction to 13.91**: `HonestNeverBreaksLock` is FALSE in the proposer variant | **refuted** (witness below) | witness under `LiveSpec` (19 steps), reproduced under plain `Spec` by simulation (42.7 k states, 2 s) | `scratch-LiveBallotProposerLockBreakBase` |
| Non-vacuity: both outcomes reached; ballot 0 divided then a later ballot decides (each way); an honest lock formed in the liar-led ballot while undecided; the unanimous 3-of-3 fast path | all witnessed | BFS under `LiveReachSpec`, 2 s – 5 min 47 s each | 13 `scratch-LiveBallot*` probes |

**Hypothesis 2, in plain words** (`LiveBallotLiarLeaderless`, the 28-state trace: honest A, B, C, liar D,
Q = 3, ballots timely from 1, liar menu `vote(0, yes, −1)` and `vote(1, no, −1)` — one vote per ballot,
each always-counting, no confirm):

1. C gives up early; D reveals its ballot-0 yes vote **early**. B (holding the evidence) votes yes at
   ballot 0, gives up, advances, and — no quorum existing anywhere yet — votes `(no, −1)` at ballot 1; C
   advances and does the same.
2. A then votes yes at ballot 0, completing the yes quorum {A, B, D} *while still in ballot 0*: A confirms
   it and locks `(0, yes)`. B and C have already left ballot 0 — too late for them to confirm.
3. A advances, voting `(yes, 0)` at ballots 1 and 2 (the quorum it holds). D now reveals its ballot-1 no
   vote, completing the no quorum {B, C, D} at ballot 1 — after A left ballot 1, while B and C still sit
   there: they confirm `(1, no)`, lock, advance, and vote `(no, 1)` at ballot 2.
4. Final state: ballot 2 holds one yes and two no votes; the confirms are one `(0, yes)` and two `(1, no)`;
   nothing reaches Q anywhere; no action is enabled. Undecided at the last ballot.

The liar signed exactly two votes, both counting (`AllLiarVotesCount` held as an invariant), no confirm, no
same-slot double, no lock break (`LiarNoFault` held): the stall leaves **no provable fault** — the delay is
unattributable (lift-model C9). Both quorums completed **after** some voters had left their ballots,
changing what later voters must *see* while locking nobody who had left — the exact gap the proposer
variant exists to close. The engine is a *split lock*: one honest voter parked on a yes lock, two on a no
lock, rather than the ticket's predicted strict per-ballot alternation — the same late-reveal mechanism in
a cheaper shape. At `MaxBallot = 3` the witness is the same mechanism one reveal longer (B parked on
`(1, no)`, A and C parked on `(2, yes)` by the liar's third vote `(2, yes, 0)` — a *justified citation*,
counting through the ballot-0 quorum — with ballot 3 divided 2–1 and every liar vote counting).

**Reading the failure at the bound, and the unbounded argument.** `MaxBallot` is a model bound, so TLC
reports "undecided at the last ballot", not an infinite run, and a bound-limited witness may even be
unsustainable (the `MaxBallot = 3` witness would decide at a hypothetical ballot 4 — all three voters'
seen converges on `(2, yes)`). The same undecided-at-the-bound shape appears at bounds 2 and 3; the
**unbounded** stall is argued from this sustainable period-2 schedule, read directly off the
`MaxBallot = 2` trace's engine. Keep the honest voters as a pair (A, B) and a third (C). In each ballot b:
the pair votes first, citing the highest quorum existing at that moment — which is the two-ballot-old
quorum of their own previous pair of votes; the liar then reveals exactly one vote, completing the quorum
formed by the pair's two votes **in the previous ballot** plus its own (the value *opposite* what the pair
just voted) — too late for anyone to confirm it, since everyone has left that ballot; the third voter,
obliged to see this newest quorum before voting, votes that opposite value. Every ballot ends two against
one, with the majority value alternating, so no ballot ever holds Q same-value votes and no confirm is ever
signed. The liar spends one vote per ballot, each justified (its no votes cite −1, its yes votes cite the
previous yes quorum), never two in one slot, never a confirm — the fault-free menu grows one vote per
ballot, exactly the `LiveBallotLiarLeaderless3` menu extended. Argued, not model-checked: TLC cannot check
an unbounded ballot sequence.

**Hypothesis 3, refuted and amended** (`LiveBallotLiarProposer`, rotation `<<D, A, B, C>>`: liar D proposes
ballot 1, honest A ballot 2, honest B ballot 3). The ticket expected the first timely ballot with an honest
live proposer to decide. It does not — the liar can **waste** it:

1. B and C vote yes at ballot 0; D's early ballot-0 yes vote completes the yes quorum; A confirms it (lock
   `(0, yes)`). All time out of liar D's ballot 1 (B, C unlocked vote `(no, −1)`; A votes its lock).
2. A — now at ballot 2, its *seen* still `(0, yes)`, the highest quorum existing at that moment — proposes
   `(yes, 0)` and votes for it. **Then** D reveals its ballot-1 no vote: the no quorum {B, C, D} completes
   at ballot 1, and B and C, still there, confirm it and lock `(1, no)`.
3. B and C arrive at ballot 2 holding locks *above* A's proposal citation and for the other value: the lock
   guard forbids following, so they fall back to their lock votes `(no, 1)`. Ballot 2 ends one yes against
   two no — the honest proposer's ballot is spent, no quorum, undecided at the `MaxBallot = 2` bound.

One ballot is all this buys: wasting a ballot needs the liar to complete a quorum for the value *opposite*
the proposal, citable above the proposal's citation, in the window between the proposal and the followers'
votes — and after the waste the honest votes sit one against two, so no opposite quorum can ever complete
again. At `MaxBallot = 3`, B's ballot-3 proposal cites the new highest quorum, every lock permits it, and
the lift decides: **complete** (as `QuiescentDecided`, 7.19 M distinct). So the proposer variant converts
the leaderless *unbounded* unattributable delay into a *bounded* one — here one wasted ballot per such
reveal, each costing the liar a counted vote on the eventually-winning side's opposite — at the price of
the rotation machinery. Note the waste is also unattributable: the liar's facts in it are the same
justified, never-doubled votes.

**A modelling rule the runs enforced.** The first version of the live voting guard read the ticket's
"a voter waits for its proposal (no timeout vote)" literally — fallback disabled whenever the ballot's
proposer is live. TLC found the liar weaponising that: the same waste trace, but with B and C able neither
to follow (lock-forbidden) nor to fall back — a **genuine deadlock** of ballot 2, permanent even with more
ballots (leaving a timely ballot requires everyone to have voted in it). The 13.91 base model already
documents `TimeoutVote` as covering "a timeout, or an unjustified / lock-forbidden proposal", so the guard
was corrected to disable the fallback only *until the live proposer's proposal is visible and unfollowable
by this voter*; the deadlock disappears and the waste remains. Recorded because the distinction matters
beyond the model: an implementation that waits unconditionally on a live proposer's proposal can be
deadlocked by this reveal schedule; the fallback-on-forbidden-proposal is load-bearing for liveness.

**The over-budget stall, in plain words** (`LiveBallotLiarDark`: honest A, B, dark C, liar D, proposer
variant, dark C the scheduled proposer of ballot 1 — the dark-proposer edge case: not live, so voters time
out of its ballot; no deadlock). A and B time out of ballot 1 voting `(no, −1)`; D's ballot-1 no vote
completes the no quorum; A and B confirm it — two confirms, and the certificate needs three. Ballot 2's
honest proposer proposes `(no, 1)`, both follow, and the ballot-2 quorum again needs D. The lift is
**safe** (all 13.91 invariants held) but can never finish: with only two live honest voters, *quorums* can
form — the liar's votes count — but *certificates* cannot, because a certificate needs Q **confirms** and a
liar never owes one. "Safe" and "finishes" come apart exactly here: finishing needs Q live honest voters
(the budget arithmetic), a strictly tighter budget than safety's `|Byz| < 2Q − N`.

**No timeliness, in plain words** (`LiveBallotNeverTimely`, shrunk — see caveats): all three voters vote
yes at ballot 0 and the yes quorum exists (one even confirms it), but another advances and votes `(no, −1)`
at ballot 1 *without ever observing it* — nothing obliges a voter to look when no ballot is timely. Divided
1–2 at the last ballot, it stops. Side by side with `LiveBallotThree` (same voters and rules,
`SyncFrom = 1`, holds complete), timeliness is the one difference; and the safety invariants held in the
free-running config, so losing all timeliness costs liveness only (lift-model C11).

**Three participants voting for themselves** (hypothesis 7, `LiveBallotThree` / `LiveBallotThreeDark`).
With the voters just the lift's own three participants and unanimity required, voting again in later
ballots ends the honest deadline stalemate that stalls the one-vote unanimity rule forever
(`LiveStalemate`, and the "unanimity" rows of [voting-rules](voting-rules.md)): a divided ballot 0 can only
end void — a yes needs all three at ballot 0 — but it **ends** (complete, 78 k states). The probes show
both shapes: ballot 0 unanimous with the certificate forming *at* ballot 0, and ballot 0 divided with a
later ballot deciding void. One silent participant, though, stalls the lift forever (`LiveBallotThreeDark`:
a 3-of-3 quorum can never form) — where payee-decides is stalled only by the payee's own silence
(`LivePayeeSilent`, [payee-decides](payee-decides.md)). That no number of liars short of all three can
*split* such a lift is arithmetic (any two 3-of-3 quorums share every voter) — **argued**, since no run
here puts a liar among three. So the two things ballots buy come apart: ending the honest stalemate needs
no outside voter; surviving one silence or one liar needs at least four voters — and trust in them.

**Correction to the 13.91 record: `HonestNeverBreaksLock` is false in the proposer variant.** The 13.91
section above carries this invariant on the big carriers by a structural argument ("every honest later vote
cites seen ≥ lock; the lock fallback votes the lock's own value; a followed proposal's citation passes the
lock guard"). The 13.92 runs refute it. Witness (first found under `LiveSpec`, whose every step is a base
action; reproduced on the base `Spec` in 2 s of simulation, `scratch-LiveBallotProposerLockBreakBase`):
honest C confirms the ballot-0 yes quorum and locks `(0, yes)`; the liar's ballot-1 no vote beside two
honest timeout votes completes a no quorum at ballot 1; C — still in ballot 1 — **confirms that quorum
too** (`Confirm` carries no lock guard: seeing a quorum in your current ballot re-locks you, the lock rule
working as designed) and then follows the liar's justified `(no, −1)` proposal, which the lock guard admits
through its `lockV = x` disjunct. C now holds `confirm(0, yes)` beside `vote(1, no, −1)` — **exactly fault
(b)'s shape** — having followed every honest rule. The structural argument's hole: it covers the vote
rules but misses that a later `Confirm` *replaces* the lock, stranding the older confirm as half of a
lock-break pair. Consequences, reported and not resolved here:

- Fault (b) as defined **can accuse an honest voter**: a bare lock-break pair is not sound evidence of
  dishonesty (A20). An exculpation clause suggests itself — the pair is void when the voter also signed a
  confirm at some ballot in `[c.b, f.b)` for the vote's value, which C did — but that is a fault-predicate
  design decision for the developer.
- `SplitAttributable` is **untouched**: it claims only that *some* voter shows a fault at a split, held in
  every run here, and the 13.91 over-budget results stand. What weakens is reading the fault as *naming the
  cheater*.
- No recorded 13.91 **run** is invalidated: the complete checks of this invariant were on leaderless or
  second-quorum-free carriers (where it is structurally immune — leaderless later votes follow *seen*,
  which never falls below the lock), and the flooded proposer run checked `SafetyAll`, which never
  contained it. Only the argued proposer-variant claim falls.

**What the timeliness abstraction assumes and hides.** `SyncFrom` says: from some ballot on, every honest
voter waits for what a timely network would have delivered before voting, proposing or moving on — an
abstraction of a synchrony bound (a known delay after some global stabilisation, in Paxos/PBFT terms), not
of any clock. It hides *how* a voter knows a ballot is timely (locally measured timeouts; nothing compares
clocks across voters, so C11 keeps holding); it hides retransmission (the grow-only fact set plus fairness
on `Observe` stand in for "what exists is eventually seen"); and it gives the liar a global reveal switch —
a revealed fact is visible to all, so the liar can only *order* its reveals between honest steps, not show
two voters different worlds at one moment. A per-voter-visibility refinement could only help the liar, so
the leaderless and proposer **fails** here are conservative; the **holds** (`LiveBallotLiarProposer3`,
`LiveBallotNoEvidence`) additionally assume reveals reach everyone promptly once made.

**Lift-model statements touched** (reported; the documents are the developer's):

- **R24** — the question it leaves open is answered for this design: the deadline race divides a *ballot*,
  and with ballots timely from any point on, 4 honest voters — or 3 + 1 dark, or the lift's own 3 under
  unanimity — always re-converge (complete), where the hardened one-vote rule stalls forever
  (`LiveStalemate`).
- **C6** — confirmed unchanged (`LiveBallotDarkQuorum`, `LiveBallotThreeDark`), with a refinement: the
  budget for *finishing* is Q live honest voters, strictly tighter than the safety budget
  (`LiveBallotLiarDark` is safe yet never finishes — quorums form, certificates cannot, because a
  certificate needs confirms and a liar never owes one).
- **C9** — sharpened in both directions: the leaderless liar's indefinite delay leaves *no* provable fault,
  and the lock-break fault shape can accuse an *honest* voter (the correction above). Silence and timing
  prove nothing, and the fault predicates need the developer's attention before they are used to accuse.
- **C11** — losing all timeliness costs liveness only; every safety invariant held in the free-running
  config.
- **C13** — the positive half holds under timeliness within the budget (five complete holds); but its named
  stall causes do not include the two measured here: the leaderless single liar's unattributable delay
  (unbounded, argued) and the proposer-variant single liar's one-ballot waste (bounded, complete at the
  carrier size). Its "votes cast cannot reach a deciding count" wording also misses the
  `LiveBallotLiarDark` shape, where the deciding count that fails is *confirms*, not votes.

**Caveats.**

- One carrier size (N = 4, Q = 3, plus the 3-of-3 shape); `MaxBallot` 2 and 3. The unbounded leaderless
  stall is argued from the repeating step, not model-checked, and the TLC witnesses at a bound need not be
  sustainable schedules (the `MaxBallot = 3` one is not — noted above).
- Liar menus are small named strategies (2–5 facts, listed in the companion modules). Fails stand at full
  strength (a witness is a witness); the liar-config holds (`LiveBallotLiarProposer3`,
  `LiveBallotNoEvidence`) are against those strategies only — the flood that made 13.91's holds maximal is
  unsound under the live guards, and a full staged menu is out of search reach.
- Two holds (`LiveBallotHonest`, `LiveBallotLiarProposer3`) and one fail (`LiveBallotLiarLeaderless3`) rest
  on the `QuiescentDecided` equivalence (DAG + weak fairness, argued in `LiveBallot.tla`) rather than TLC's
  own temporal verdict — their graphs defeated the SCC search. The two forms agreed wherever both ran.
- `LiveBallotNeverTimely` was shrunk twice (4 honest / `MaxBallot = 2` → 3 honest / `MaxBallot = 1`): the
  unguarded free-run space passed 1.9 M and 2.3 M distinct states respectively with queues still growing.
  The hypothesis (a stall exists without timeliness) needs only the small carrier; its timeliness pair is
  `LiveBallotThree`.
- Verdicts rest on the stated fairness; `Observe` fairness stands in for the real gossip/retry loop, which
  is not modelled. In failing configs the safety invariants are verified only over the states explored up
  to the violation (complete exploration where a row says so).
- `LiveBallotDark` and `LiveBallotThree` explore byte-identical state counts (348,691 / 78,275): a dark
  voter contributes nothing but its name — a coincidence to expect, not an error.

## Configurations (13.92)

Each is a companion `<Name>.tla` + `<Name>.cfg`; `<Name>Quiescent.cfg` is a second configuration of the
same module checking `QuiescentDecided` under `LiveReachSpec`; `scratch-LiveBallot*.cfg` are the probes
(one per file), run as `./bin/tlc -config scratch-<X>.cfg <Module>.tla`. Every run is listed in
[runs.md](runs.md).

- `LiveBallotHonest` (+ `Quiescent`) — 4 honest, Q = 3, leaderless, `SyncFrom = 1`, `MaxBallot = 2`.
- `LiveBallotDark` — 3 honest + 1 dark, otherwise the same.
- `LiveBallotLiarLeaderless` / `...3` (+ `3Quiescent`) — 3 honest + 1 liar, leaderless, menu of one
  always-counting vote per ballot (plus one justified citing vote at the raised bound), `MaxBallot` 2 / 3.
- `LiveBallotLiarProposer` (+ `Quiescent`) — proposer variant, rotation `<<D, A, B, C>>` (liar proposes
  ballot 1, honest A ballot 2), 5-fact menu incl. a double proposal (the liar-proposer edge case) and an
  unjustified-when-early proposal. `LiveBallotLiarProposer3` — the same at `MaxBallot = 3` (honest B
  proposes ballot 3), the amended hypothesis-3 carrier.
- `LiveBallotDarkQuorum` — 2 honest + 2 dark. `LiveBallotLiarDark` — 2 honest + 1 dark + 1 liar, proposer
  variant, rotation `<<C, A, D, B>>` (the dark voter proposes ballot 1 — the dark-proposer edge case).
- `LiveBallotNoEvidence` — 3 honest + 1 liar, proposer variant, `EvidenceMay = FALSE`.
- `LiveBallotNeverTimely` — 3 honest, Q = 3, `MaxBallot = 1`, `SyncFrom = 2` (shrunk twice).
- `LiveBallotThree` / `LiveBallotThreeDark` — the lift's own three participants, Q = 3.
- Probes: `scratch-LiveBallotHonest{Yes,No,DivideYes,DivideNo}`, `scratch-LiveBallotDark{Yes,No,DivideNo}`,
  `scratch-LiveBallotProposer{Yes,No,DivideNo,LiarLock}`, `scratch-LiveBallotThree{FastYes,DivideNo}`, and
  `scratch-LiveBallotProposerLockBreakBase` (the 13.91 correction's witness under plain `Spec`,
  `-simulate -depth 60`).
