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

---

# A group of timekeepers (13.93): does replacing the one trusted timekeeper with a quorum remove the single point of trust?

**Question.** The "payee decides + timekeeper referee" candidate
([payee-decides](payee-decides.md) § 13.4891, § 13.4892, § 13.61; `lift-rules.md` Appendix A5) lets the payee
alone commit, and one referee sign a **receipt** (it saw the payee's commit before the deadline) or an
**expired** (the deadline passed with no receipt); a commit without a receipt gives way to expired and the
route unwinds at the payee's cost. Every measured weakness of that design comes from the referee being one
party: a lying referee signs a bogus expired and the payee forfeits a good lift (`PayeeRefereeAbuse`); a
referee colluding with the payee signs expired first and a receipt later, freezing the unwind half-way and
leaving an honest relay short (closed by the § 13.48954 fix and, independently, by A5's order-free licence,
§ 13.61); a silent referee leaves the design no better than plain payee decides, where a silent payee stalls
everyone (`PayeeRefereeSilent`, `LivePayeeSilent`). This study tests the replacement: a **group of four
timekeepers** produces the receipt or the expired **by ballot voting** (the machinery of the two sections
above), so the deadline stops being one party's reading of its own clock and becomes "a quorum did not see the
payee's commit in ballot 0". The payee stays the only party that can commit, so a cheating payee still hurts
only itself.

**Approach: two halves, each checked, joined by a stated argument.** One model composing timekeeper ballots
with the balance layer of `PayeeReferee.tla` is far out of search reach (`PayeeReferee` alone is bounded-only
at 17.9 M distinct states), so:

- **Half 1 — the group behaves like one referee that cannot lie about both.** `Ballot.tla` read as
  timekeeping, no module change, new configs only: the evidence = the payee's commit; `hasEvidence[w]` = w saw
  it; `gaveUp[w]` = w's own deadline passed; a `yes` vote/certificate = the receipt side; a `no`
  vote/certificate = the expired side.
- **Half 2 — such a referee keeps everyone but the payee whole, whatever its timing.** `PayeeReferee.tla` with
  a referee that signs at most one of receipt and expired, signs a receipt only having seen the payee's
  commit, but is **not bound to any clock** (new switch-gated actions, below).
- **The join (argued).** Half 1's guarantees are exactly Half 2's assumptions — the obligation-by-obligation
  mapping is stated below, each with the run that discharges it.

**The reading modelled, and the one described.** Two readings of "a group produces the certificate" exist.
The one **modelled** here keeps the payee's commit standing on its own, with the group only timekeeping, as
in the single-referee design: value flows on the commit, and an expired certificate claws it back. The other
reading — tallies settle **only on the group's certificate**, the payee's commit being part of the evidence
the timekeepers vote on — is not modelled again, because it *is* the plain ballot-voters design of 13.91/13.92
with the payee holding a veto (no commit, no evidence, no yes certificate). For the profile ticket, its row
reads (**argued**, from the 13.91/13.92 runs re-read with evidence = the payee's commit): a tally waits for
the decision certificate and nothing settles before it, so there is **no unwind at all** — an expired
certificate means the lift never settled, the walk-away default with no reversal wave; there is **no payee
that commits on time yet forfeits** — a receipt certificate contains the proof the commit was seen, and
without one no value ever moved; its failure budget is the ballot budget — a corrupt quorum's worth of liars
(2 of 4) **splits the lift** (`TimekeeperTwoLiars`, and every over-budget 13.91 control); and the 13.91/13.92
runs carry over wholesale — `BallotLiar`/`TimekeeperLiar` (safety with one liar, flooded),
`LiveTimekeeperDarkPayee` (a silent payee's lift ends void with no person involved),
`LiveTimekeeperDark`/`LiveBallotDarkQuorum` (one silent timekeeper harmless, two stall), the proposer-variant
delay results of 13.92. Its cost relative to the modelled reading: every lift pays the voting round-trips
before any value is final, not only the hung ones.

**Setup, Half 1** (new configs of `Ballot.tla` / `LiveBallot.tla`; both modules untouched — `git`-clean):

- `TimekeeperLiar` — 3 honest timekeepers + 1 liar, Q = 3, **proposer variant** (the variant 13.92 showed
  bounds a liar's stalling), the liar proposing ballot 1, `ByzFlood` over the liar's full menu, proposals
  included. `MaxBallot = 1` so the search completes; the same carrier at `MaxBallot = 2` is
  `BallotLiarProposer` (bounded + simulation over `SafetyAll`, a superset of the three invariants here), and
  the leaderless `MaxBallot = 2` headline `BallotLiar` is complete.
- `TimekeeperTwoLiars` — the over-budget control: 2 honest + 2 liars, Q = 3 of 4, leaderless,
  `MaxBallot = 1`, flooded vote-and-confirm menus (the `BallotTwoLiars` carrier as its own recorded run).
- `LiveTimekeeperDarkPayee` — the silent payee: `EvidenceMay = FALSE` (the payee's commit never exists),
  3 honest + 1 liar, proposer variant, `SyncFrom = 1`, `MaxBallot = 2` — `LiveBallotNoEvidence`'s exact
  carrier re-read as timekeeping.
- `LiveTimekeeperDark` — one silent timekeeper holding the hardest seat: 3 honest + 1 dark, **proposer
  variant with the dark timekeeper the scheduled proposer of ballot 1**, `SyncFrom = 1`, `MaxBallot = 2`
  (a dark proposer is not live, so the live guards let honest voters time out of its ballot — the
  `LiveBallotLiarDark` edge case, here within the liveness budget). `HonestNeverBreaksLock` is deliberately
  not checked in the proposer configs (the 13.92 correction: it is not a sound invariant of that variant).

**Setup, Half 2** (`PayeeReferee.tla`, additive and switch-gated in the module's own style): one new switch
`UntimedRefOn` (FALSE by default — no pre-13.93 cfg names it, so every existing config's state graph is
unchanged by construction) and two new `PRNext` disjuncts, `SignReceiptUntimed` (= `SignReceipt` without
`now < Expire`; keeps `PayeeHasCommitted`, `~receipt`, `~rexpired`) and `SignExpiredUntimed` (= `SignExpired`
without `now >= Expire`; keeps `~receipt`, `~rexpired`), every variable they do not write held `UNCHANGED`
(the module's add-a-variable trap). New config `PayeeRefereeUntimed.cfg`: everyone honest, the timed actions
still live beside the untimed ones (their steps are strict subsets — each boolean fires at most once, so the
pair never races). Two new action-property probes, `ProbeNoUntimedReceiptStep` / `ProbeNoUntimedExpiredStep`
(stated on the signing **step**, not the state: the booleans are monotone and `now` ticks, so "receipt while
`now >= Expire`" is a reachable *state* even in the timed model — only the step tells the untimed action
apart).

**Results.** Search strengths per the [summary legend](summary.md). All runs TLC 2026-12-17/18, 12 workers
except the two-liar control (4), `-fpmem 0.5`, local-disk `-metadir` (deleted after recording); "bounded" is
a BFS chunk stopped on a timer with the frontier depth noted; "sim" a `-simulate -depth 80` sweep.

| Claim tested (plain words) | Result | How searched | Config |
|---|---|---|---|
| Half 1: one lying timekeeper of four, flooded full menu, liar proposing ballot 1 — receipt and expired never both (`Agreement`), receipt only if the payee committed (`Validity`), expired only with ≥ 2 honest timekeepers' deadlines passed (`VoidHasCause`) | **holds** | **complete** (4.20 M gen / 581 k distinct / depth 23, 25 s) | `TimekeeperLiar` |
| Half 1, over budget: two lying timekeepers — both certificates form (the frozen-unwind theft's precondition) | **fails — expected** (`Agreement`, 8-step trace) | witness found (BFS, 2.3 k gen / 940 distinct, <1 s) | `TimekeeperTwoLiars` |
| Half 1, liveness: a silent payee's lift ends EXPIRED with no person involved (`EventuallyVoid`), beside one lying timekeeper | **holds** (+ `Terminates`, `TypeOK`, `SafetyAll`) | complete, temporal (202,609 / 40,288 / depth 32, 20 s — byte-identical counts to its `LiveBallotNoEvidence` twin, as expected) | `LiveTimekeeperDarkPayee` |
| Half 1, liveness: one silent timekeeper — even as scheduled proposer of ballot 1 — stops nothing (`Terminates`) | **holds** (+ `TypeOK`, `SafetyAll`) | complete, temporal (208,024 / 44,528 / depth 33, 11 s) | `LiveTimekeeperDark` |
| Half 2: byte-identity gate — the two single-worker violation-terminated probes give identical counts on the module at HEAD and edited (40 gen / 30 distinct; 231 / 132 — also equal to the 13.61 recorded values) | **passed** | single-worker BFS ×2 ×2 | `scratch-PayeeReferee{Expired,Reversal}Probe` |
| Half 2: regression re-runs after the edit — honest, abuse, pinned configs, verdicts unchanged | **no violation** (all three) | bounded chunks, 12 workers, ~2.5 min each (honest 56.3 M gen / 12.4 M distinct, depth-15 frontier; abuse 56.6 M / 11.7 M, depth 14; pinned 91.2 M / 18.5 M, depth 16) | `PayeeReferee`, `PayeeRefereeAbuse`, `scratch-PayeeRefereePinned` |
| Half 2: the untimed, single-answer, commit-sighted referee — the whole honest holding set (headlines `SettledNoHonestShortPR`, `FullUnwindEvenPR`; `ReceiptBranchPaid`, `ReceiptNoReversal`, `ReceiptBlocksExpired`, `ReceiptOnlyWithCommit`, `RecovOnlyByExpired`, `Atomicity`, `EdgeAtomicity`, `VoidSafety`, the rest of the § 13.4891 list; PROPERTIES `RecoveryStable`, `CommitStable`, `MonotonePR`) | **holds as far as searched** | bounded (276.1 M gen / 53.9 M distinct, depth-17 frontier, 8.5 min) + sim (43.2 M states, 4 min, 0 violations) | `PayeeRefereeUntimed` |
| Half 2: `PayeeNeverShortOnGoodLift` — the ticket predicted it FAILS untimed | **holds — prediction wrong, see the divergence note** | same runs | `PayeeRefereeUntimed` |
| Witness: an expired really signed BEFORE the deadline (`now < Expire`) — a step no timed honest referee can take | **violated — expected** | BFS, 27 / 24, depth 3, <1 s | `scratch-PayeeRefereeUntimedExpiredStep` |
| Witness: a receipt really signed AT/AFTER the deadline (`Expire = 0`: the deadline pre-passed, the timed receipt dead) — the late-forming certificate | **violated — expected** (15-state trace ending in `SignReceiptUntimed`) | BFS, 191.3 M gen / 38.0 M distinct, depth 15, 4.5 min | `scratch-PayeeRefereeUntimedReceiptStep` |
| Witness: the full expired unwind really runs under the untimed referee | **violated — expected** | `-simulate`, 276 k states | `scratch-PayeeRefereeUntimedFullUnwind` |
| Witness — **the remaining price**: the payee's tally committed AND reversed at `now < Expire`, everyone honest (40-state trace, whole prefix at `now = 0`) | **violated — expected** | `-simulate`, 893 k states | `scratch-PayeeRefereeUntimedEarlyForfeit` |

**The counting table.** How many of the 4 timekeepers must misbehave before each single-referee abuse becomes
possible (Q = 3; the split budget is `|Byz| < 2Q − N = 2`):

| Single-referee abuse (§ 13.4891/13.4892) | Liars/silent needed of 4 | Backed by |
|---|---|---|
| Receipt and expired both exist (the frozen-unwind theft's precondition, `PayeeRefereeBoth` / the § 13.4892 ordering finding) | **2 liars** | `TimekeeperTwoLiars` (fails at 2); `TimekeeperLiar`, `BallotLiar`, `BallotLiarProposer` (holds at 1) |
| An expired with NO honest timekeeper's deadline passed (the `PayeeRefereeAbuse` bogus expired) | **3 liars** | stated count from `VoidHasCause` (checked at |Byz| = 1): an expired certificate needs ≥ Q − |Byz| honest gave-ups, so zero honest cause needs |Byz| ≥ 3 — a liars-only quorum and certificate |
| An expired with only ONE honest timekeeper's deadline passed | **2 liars** | the same count: Q − |Byz| ≤ 1 needs |Byz| ≥ 2 |
| Stalling the lift by silence (the `PayeeRefereeSilent` floor) | **2 silent** | `LiveBallotDarkQuorum` (2 dark of 4 stall — 13.92); `LiveTimekeeperDark` / `LiveBallotDark` (1 dark stops nothing); `LiveBallotLiarDark` (1 dark + 1 liar: safe but never finishes) |
| Any of the above with **one** liar or one silent timekeeper | **none possible** | `TimekeeperLiar` (complete, flooded), `LiveTimekeeperDark`, `LiveTimekeeperDarkPayee` |

One honest qualification from 13.92 carries over: one lying timekeeper, while unable to stall the lift
forever under the proposer variant with timely ballots, can still **delay** it — one wasted ballot per
well-timed reveal (`LiveBallotLiarProposer`, bounded; the leaderless variant's delay is unbounded, argued).
Delay is the one single-party nuisance the group does not remove; it removes the splits, the bogus expired
and the permanent stall.

**The join, stated** (argued — the two halves are separate models; each obligation is named with the run
that discharges it):

1. *The referee signs at most one of receipt and expired.* Group form: `Agreement` — no receipt certificate
   and expired certificate ever both exist (`TimekeeperLiar` complete at the flooded carrier;
   `BallotLiar` complete at `MaxBallot = 2`). Half 2 assumes exactly this in the untimed actions' mutual
   `~receipt`/`~rexpired` guards.
2. *A receipt only on sight of the payee's commit.* Group form: `Validity` — a yes certificate implies the
   evidence (= the payee's commit) exists (`TimekeeperLiar`). Half 2 keeps `PayeeHasCommitted` on
   `SignReceiptUntimed`.
3. *An expired only for cause.* Group form: `VoidHasCause` — an expired certificate needs at least
   `Q − |Byz|` = 2 honest timekeepers' own deadlines passed (`TimekeeperLiar`). Half 2 has no analogue guard
   to carry — this is what replaces the single referee's `now >= Expire`, and is why the untimed referee may
   sign expired "at any time": the time is the group's, not any one party's.
4. *Certificates are monotone facts.* Counting in `Ballot.tla` is defined by existence and never revokes
   (the 13.91 setup; `scratch-BallotLiarLateCount`), matching Half 2's monotone booleans (`MonotonePR`).
5. *The referee is bound to no clock.* The group's certificate completes whenever the quorum completes it —
   which is why Half 2 drops both `now` guards and must still keep everyone but the payee whole
   (`PayeeRefereeUntimed`, the holding set).

**Does the join depend on delivery order?** `PayeeReferee.tla` reads `receipt`/`rexpired` god's-eye (the
`NOTE:` at their declaration), and a certificate assembled from four signers reaches parties at different
times, so the question is sharper here than for one signer. Within the budget it does **not** depend on
order, by this argument: the unwind licence `TimekeeperReverses == rexpired ∧ ¬receipt` tests one existence
and one absence. The existence half is delivery-sound as always (a party acting on a certificate it holds
acts on a monotone fact). The absence half is discharged by `Agreement` + monotonicity: once an expired
certificate exists, a receipt certificate can never exist (never both, and facts never uncount), so
`¬receipt` is **stable** the moment `rexpired` holds, and a stale view of `receipt` can never license a
reversal that a fresh view forbids. In effect the licence degenerates, within budget, to "the expired
certificate exists" — A5's order-free form (§ 13.61), whose whole point was removing the absence test. Over
budget (2 liars) both certificates can exist (`TimekeeperTwoLiars`) and delivery order matters again —
exactly the single-referee both-signed geometry, measured in § 13.4892 and healed two ways (§ 13.48954,
§ 13.61). **Limit:** this is an argument over the god's-eye abstraction, not a run with per-party views; a
config where certificate *delivery schedules* matter must first move the facts into the `held`/`Signature`
layer (the module's standing `NOTE:`).

**A certificate that forms late** (edge case, confirmed). A receipt certificate may complete long after any
wall-clock deadline — `scratch-PayeeRefereeUntimedReceiptStep` witnesses the signing step with the deadline
already passed (`Expire = 0`, the timed receipt action structurally dead). No unwind can then have started:
the unwind is licensed only by an expired certificate, which `Agreement` (Half 1) / the `~receipt` guard
(Half 2) says can then never form — pinned by `ReceiptNoReversal` holding in `PayeeRefereeUntimed`.

**The remaining price, in plain words.** What the group does *not* remove: an expired certificate that
completes before the quorum saw the payee's commit still costs the payee its payment.
`scratch-PayeeRefereeUntimedEarlyForfeit`'s 40-state witness prices it sharply — the payee's tally committed
**and** reversed while `now < Expire`, with **everyone honest**: the payee committed on time by its own
clock, but a quorum of timekeepers' own deadlines had already passed. In the single-referee design this
state was reachable only through a byzantine referee (`scratch-PayeeRefereeEarlyForfeitProbe`); here it is
honest behaviour, because the deadline is now the group's and no single clock — the payee's included —
gates it. By `VoidHasCause` this is no longer one party's lie: it takes a **quorum** (at least 2 honest
timekeepers of 4 past their deadlines, or over-budget lying). It is the group form of "the prudent payee
waits for the receipt" (§ 13.4891's C12 discipline, unchanged): commit, then wait for the receipt
certificate, then rely on the payment.

**Divergence from the ticket, recorded.** The ticket predicted `PayeeNeverShortOnGoodLift` **fails** in
`PayeeRefereeUntimed.cfg`. It holds, and should: its antecedent carries `¬(Ref ∈ Honest ∧ rexpired)`, which
with an honest referee excludes every expired — and without an expired no reversal is ever licensed
(`RecovOnlyByExpired`), so a fully committed, unreversed lift pays the payee. The invariant was built
(§ 13.4892) to isolate a *byzantine* expired; an honest-but-untimed expired is exempt by its wording. The
price the ticket meant is real and is witnessed by the two probes above instead
(`scratch-PayeeRefereeUntimedEarlyForfeit`, `scratch-PayeeRefereeUntimedFullUnwind`); reported at that
strength rather than forced into an invariant violation.

**Who learns the outcome** (not re-modelled). A certificate held by the timekeepers still has to reach the
route's parties; that is the delivery study's subject (lift-model R28, R31 — pull from a referee or a
published contact point), unchanged by making the timekeeper plural. The delivery runs
([delivery](delivery.md)) carry over with "the referee" read as "any of the four timekeepers", which can
only widen the set of pull sources.

**Over budget.** With 2 lying timekeepers of 4 both certificates form (`TimekeeperTwoLiars`), and from there
the single-referee results apply unchanged: the both-signed state is self-defeating alone
(`PayeeRefereeBoth`), sequenced around a running wave it is the frozen-unwind theft, closed by the
§ 13.48954 completion licence or by A5's order-free licence (§ 13.61). **The worst a fully corrupt group can
do is what one corrupt referee could already do** — and it now costs two colluding parties instead of one,
leaves ballot signatures behind (`SplitAttributable`, complete over budget in 13.91), and the repairs built
for the single referee already cover it.

**The nominator (open).** In the single-referee study the referee's cost geometry falls on its nominator,
and under candidate 2 the payee *is* the nominator (§ 13.61 scope note). With a group, who answers for one
lying timekeeper — whoever nominated that member, the payee who accepted the panel, or nobody — is **not
modelled** here; no run assigns a lying timekeeper's cost to anyone (within budget there is no cost to
assign, and over budget the single-referee geometry bills the payee/nominator as before). Open, as it was
for the single referee.

**Caveats.**

- The join is **argued**, not model-checked: no composed model exists, and the two halves abstract each
  other (Half 1 has no balances; Half 2's group is one referee variable). The mapping above is the full
  obligation list as understood; a composed model would be the check.
- Half 2 is **bounded + simulation**, like every `PayeeReferee` verdict — no complete search exists at this
  carrier size. Half 1's `TimekeeperLiar` is complete at `MaxBallot = 1`; its `MaxBallot = 2` strength is
  inherited from `BallotLiar` (complete, leaderless) and `BallotLiarProposer` (bounded + simulation,
  proposer).
- One carrier size throughout (4 timekeepers, Q = 3; the N = 4 route). Other sizes are the voting-rules
  closed forms (`f < 2Q − N` to split; Q live honest to finish), not runs.
- The liveness holds are against the 13.92 named-strategy menus (the flood is unsound under live guards);
  the single-liar delay nuance above is 13.92's, restated.
- `Expire = 0` in the receipt-step scratch changes the carrier (the deadline pre-passed); it witnesses the
  signing step, not the `Expire = 1` state space — the other three untimed witnesses run the unmodified
  carrier.
- The timekeeper reading renames model parts, not rules: nothing in `Ballot.tla` changed, so the 13.91/13.92
  caveats (MaxBallot bounds, menu scope, `QuiescentDecided` equivalence) apply verbatim under the new names.

## Configurations (13.93)

Run from `packages/tallynet/formal/`; every run is listed in [runs.md](runs.md).

- `TimekeeperLiar` — Half 1 headline: 3 honest + 1 liar, Q = 3, proposer (liar proposes ballot 1),
  `MaxBallot = 1`, flooded full menu. `./bin/tlc TimekeeperLiar.tla`.
- `TimekeeperTwoLiars` — over budget: 2 + 2, leaderless, `MaxBallot = 1`, flooded. Expected `Agreement`
  violation.
- `LiveTimekeeperDarkPayee` — the silent payee (`EvidenceMay = FALSE`), proposer, `SyncFrom = 1`.
- `LiveTimekeeperDark` — one dark timekeeper as ballot-1 proposer, `SyncFrom = 1`.
- `PayeeRefereeUntimed.cfg` — Half 2: `UntimedRefOn`, everyone honest, on `PayeeReferee.tla`
  (`-config PayeeRefereeUntimed.cfg PayeeReferee.tla`; `-simulate -depth 80` for the sim leg).
- `scratch-PayeeRefereeUntimed{ExpiredStep,ReceiptStep,FullUnwind,EarlyForfeit}.cfg` — the four witnesses
  (ReceiptStep overrides `Expire = 0`; FullUnwind and EarlyForfeit need `-simulate`).

---

# Ballot voting beside the other candidates (13.94): is the idea worth carrying further?

**Synthesis only — no new modelling and no new runs.** This closing section gathers what the three sections
above found and sets the round-based voting idea beside the settlement candidates already in
[`summary.md`](summary.md), so a developer who has not run the model checker can weigh it. It **reports; it does
not decide**. Every cell carries its search strength — *complete* / *bounded* / *simulation* / *argued* (the
[summary legend](summary.md)); a bounded or simulated pass is never written as a proof. Three vocabulary terms
are fixed on first use: a **ballot** is a numbered round of voting; a **quorum** (written `Q`) is `Q` votes for
one value in one ballot; a **decision certificate** is `Q` matching **confirms** in one ballot — the
self-proving block that settles the lift. Direction words are "toward the payer" / "toward the payee".

## Where this leaves the idea

Under ballots the **headline held at full strength**: with four voters and a quorum of three, one lying voter
can no longer split the lift even when the honest voters are divided by the deadline race (`BallotLiar`,
**complete**). This is the **first several-voter design in these findings that one lying voter cannot split** —
where the one-vote strict-majority rule splits under the same race and the same liar (`CorrectedVoteEquiv`,
[voting-rules](voting-rules.md), simulation). **Liveness held too**, within the liar budget and with ballots
timely from some point on: a divided ballot always re-converges (`LiveBallotHonest`, `LiveBallotDark`,
**complete** as `QuiescentDecided`), and a single lying voter can then only **delay** the finish, never force a
wrong outcome.

What **failed** was in every case a deliberate control or an over-budget case, not a finding against the idea:
two lying voters of four split (`BallotTwoLiars`, witness), a thin quorum of two-of-three splits
(`BallotThinQuorum`, witness), two silent voters stall everyone (`LiveBallotDarkQuorum`, witness). What is
**only argued** must be read as argued: the *unbounded* leaderless delay (read off a repeating period-2
schedule, since TLC cannot check an unbounded ballot sequence); the join between the two timekeeper
half-models (no composed model exists); and **everything about value** in the two voter-only designs below,
because no balance layer was ever built for them — only the timekeeper design's Half 2 modelled balances.

Three distinct designs came out of the four tickets, and they must be stated separately because they trust
different parties and fail in different ways:

- **(a) Ballot voters** — a group of voters decides commit or void in numbered ballots. This is the design the
  safety (13.91) and liveness (13.92) sections modelled directly.
- **(b) Payee decides + a group of timekeepers** — the payee's commit settles the tallies by itself; the
  group's **expired** certificate unwinds a commit that has no **received** certificate, at the payee's cost.
  This is the reading the timekeeper section (13.93) modelled (Half 1 = the certificate as ballot voting; Half
  2 = the balance consequences on `PayeeReferee.tla`).
- **(c) Payee decides, certificate-gated** — the payee's commit is only *part* of what the group must see.
  **Nothing settles without the group's received certificate, and nothing is released without its expired
  certificate.** The timekeeper section named this reading and did **not** model it. It is **design (a) with the
  payee's commit added to the evidence** (no commit → no evidence → no received certificate), so its voting
  results simply *are* design (a)'s runs re-read with "evidence = the payee's commit" (`BallotLiar`,
  `TimekeeperTwoLiars`, `LiveTimekeeperDarkPayee`, `LiveTimekeeperDark`, the proposer-variant delay results).
  Design (c) earns its own row because it is the form in which a group's certificate would **replace the
  per-tally deadlines** of the four current candidates in `summary.md` § "Where we stand".

**Designs (b) and (c), set against each other plainly.** Design (c) has **no unwind** (an expired certificate
means the lift simply never settled — the walk-away default, no reversal wave toward the payee) and **no payee
who commits on time yet forfeits** (a received certificate *contains* the proof the commit was seen, and
without one no value ever moved) — but **two lying voters of four can split the lift** (`TimekeeperTwoLiars`,
witness). Design (b) **keeps the unwind and keeps the forfeit** (a payee that commits on time can still lose its
payment when a quorum of timekeeper deadlines passed first — `scratch-PayeeRefereeUntimedEarlyForfeit`,
witness), but with two lying timekeepers it is **no worse than one corrupt referee already was** — one unit from
an honest relay toward the payee, closed by the § 13.48954 fix / A5's order-free licence. Design (c) trades the
forfeit away for a lower split budget; design (b) keeps the single-decider split-immunity and pays for it with
the forfeit and the unwind.

## The three designs in the two `summary.md` formats

Rows a developer can lift into `summary.md`. **Balances were modelled only in design (b)'s Half 2**
(`PayeeRefereeUntimed`, bounded + simulation, marked `[run]`); every value claim for designs (a) and (c) is
**reasoning** over the signature model and is marked so. "not modelled" means a quantity the earlier tickets
did not measure, not a guess.

### The candidate designs side by side (columns as `summary.md` § "The candidate designs side by side")

| Design | Can an honest party end short? | Most a cheater gains | Evidence left behind | What can stay stuck | Must be trusted / online |
|---|---|---|---|---|---|
| **(a) Ballot voters** (a group decides commit/void in numbered ballots) | No **decision** split within the liar budget (`\|Byz\| < 2Q − N` = 1 of 4): two honest voters never lock opposite certificates (`BallotLiar`, **complete**). Over budget (2 of 4) a split exists (`BallotTwoLiars`, witness). Value shorting **not modelled** — no balance layer; a split is a disagreement, not a transfer (**reasoning**) | Within budget, only **delay** — one wasted ballot per well-timed reveal under the proposer variant (`LiveBallotLiarProposer`, bounded; the next ballot decides, `...3` **complete**), **unbounded** under leaderless (**argued** from a period-2 schedule). Over budget, a split. No value taken at this layer (**reasoning**) | A within-budget delay leaves **no provable fault** (`LiarNoFault` held; C9) — the liar's votes are all justified and never doubled. The certificate is self-proving (`ConfirmsImplyQuorum`, **complete**, even at 2 liars). Over budget every split stays provable — a same-slot double or a lock-break pair (`SplitAttributable`, **complete**) — **but only while each vote's citation is checked** (`BallotTwoLiarsChecked`/`Unchecked`, complete/witness) | With ballots timely from some point, a divided ballot always re-converges (`LiveBallotHonest`/`LiveBallotDark`, **complete**). Two silent voters of four stall everyone (`LiveBallotDarkQuorum`, **complete**, C6); one silent + one liar is safe but never finishes (`LiveBallotLiarDark`); with no timely ballot nothing is guaranteed to finish (`LiveBallotNeverTimely`). Credit held while pending (**reasoning**, H1) | Every participant must trust that **fewer than a third** of the voters lie (< 2 of 4); **finishing** needs `Q` = 3 live honest voters and timeliness from some point on. No single decider |
| **(b) Payee decides + group of timekeepers** (payee's commit settles; the group's expired certificate unwinds a receipt-less commit at the payee's cost) | Only the **payee**, by design (`SettledNoHonestShortPR`/`FullUnwindEvenPR`, **bounded + simulation** `[run]`). **Remaining price:** a payee that commits on time still forfeits when a *quorum* of timekeeper deadlines passed before the quorum saw its commit — now reachable with **everyone honest** (`scratch-PayeeRefereeUntimedEarlyForfeit`, witness `[run]`). No honest **relay** short within budget | Within budget (one lying timekeeper), only **delay** (the 13.92 proposer result, carried over) — no bogus expired, no split, no frozen-wave theft. A bogus expired with no honest cause needs **3** liars; a split / frozen-wave theft needs **2** (`TimekeeperTwoLiars`, witness). Over budget the worst is one corrupt referee's worst — one unit from an honest relay toward the payee — now costing **two** colluding parties, closed by the § 13.48954 fix / A5's order-free licence (**bounded** `[run]`) | Receipt/expired are self-proving certificates (`Q` confirms; `ConfirmsImplyQuorum`). Over budget a split leaves ballot signatures (`SplitAttributable`, **complete**). A within-budget delay leaves none (C9) | A **silent payee's lift ends expired with no person involved** (`LiveTimekeeperDarkPayee`, **complete**, temporal) — unlike plain payee-decides, where a silent payee stalls everyone forever (`LivePayeeSilent`). One silent timekeeper stops nothing (`LiveTimekeeperDark`, **complete**); two stall (`LiveBallotDarkQuorum`); one silent + one liar is safe but never finishes (`LiveBallotLiarDark`) | The **payee** (sole committer) and the **group of timekeepers**, trusting fewer than a third lie; finishing needs `Q` live honest timekeepers. Who answers for a lying timekeeper is **open** (the nominator question; **argued** = single-referee geometry) |
| **(c) Payee decides, certificate-gated** (nothing settles without the received certificate, nothing releases without the expired one) — **not modelled**; = design (a) + the payee's commit as evidence | No **decision** split within budget (**argued**, = `BallotLiar` re-read with evidence = the payee's commit); two lying voters of four split (`TimekeeperTwoLiars` + 13.91 over-budget controls). **No payee-forfeit** — a received certificate contains the proof the commit was seen, without one no value moved (**argued**). Value shorting **not modelled** | Within budget, **delay**; over budget, a split (**argued** from (a)). No value taken (**reasoning**) | As (a): over budget `SplitAttributable` (**complete**), within budget none (C9); certificate self-proving (**argued** under the new names) | As (a). A payee that never commits yields no evidence and no received certificate, so the lift ends on the expired/void side with no person (`LiveTimekeeperDarkPayee`). **No unwind at all** (**argued**). Every lift pays the voting round-trips before any value is final (**reasoning**) | The **payee** (holds a veto: no commit → no received certificate) and the **group**, trusting fewer than a third lie; finishing needs `Q` live honest voters **and** the payee's commit |

### The shorter format (columns as `summary.md` § "Where we stand")

| Design | When a commit arrives late | What stays locked | Needs a person | Known flaw |
|---|---|---|---|---|
| **(a) Ballot voters** | A late or withheld vote divides a *ballot*, not the lift; a later ballot re-decides (`DividedAtZero` probes; `LiveBallotHonest`, complete). Nobody short at this layer — **not modelled** (no balances) | Everyone's credit while the lift is pending; nothing is locked *wrong* within budget (**reasoning**) | No — "expired" is a signed ballot-0 fact ("ballot 0 ended without a quorum"), never a clock or an absence (C9/C11) | Two lying voters of four split (`BallotTwoLiars`); one liar can still **delay** — unbounded leaderless (**argued**), one wasted ballot proposer (`LiveBallotLiarProposer`) |
| **(b) Payee + group of timekeepers** | A commit later than the quorum's deadline gives way to the expired certificate and the route unwinds at the **payee's** cost (`scratch-PayeeRefereeUntimedEarlyForfeit`, witness); no honest relay short within budget | Until the receipt/expired certificate forms; a divided ballot re-decides | No, within budget — the deadline is the *group's*, not any one clock; the nominator-for-a-lying-timekeeper question is **open** | The payee that commits on time yet forfeits (now honest-reachable); two lying timekeepers → the single-referee frozen-wave theft (closed by its fix) |
| **(c) Payee decides, certificate-gated** | Nothing settles until the received certificate forms, so a late commit only delays settlement; **no unwind, no forfeit** (**argued**) | Everyone's credit until the certificate forms — on **every** lift, not only hung ones (**reasoning**) | No | Two lying voters of four split (`TimekeeperTwoLiars`); every lift pays the voting round-trips before any value is final |

## The trade against the single-decider family

The current leading candidates in `summary.md` are the **single-decider family**: the payee alone votes, and a
cheating payee hurts only itself — **no participant has to trust any voter**. Ballot voters give that up. Every
form above needs each participant to trust that **fewer than a third of the voters lie** — precisely the split
budget `f < 2Q − N` (at `N = 4`, `Q = 3` that is `f < 2`, i.e. at most one liar; for a PBFT-shaped
`N = 3f + 1`, `Q = 2f + 1` it is the familiar "fewer than a third").

**What lift-model C7's test becomes under a 3-of-4 quorum.** C7 says a prudent participant refuses a voter set
in which voters *it does not trust* could form a deciding majority without any voter it does trust. Under a
quorum rule the sharper test is the **split budget**, not the deciding-majority count: two lying voters of four
can split the lift (`BallotTwoLiars`), so **a prudent participant refuses any voter set in which the voters it
does not trust number 2 or more.** The trust is per-participant — **different participants trust different
voters** (C7's "voters *it* does not trust") — so a set one participant accepts another may refuse, and the
route needs a set every participant can accept.

**Whether such a voter set can usually be found for a real route is not measured.** That is the subject of the
simulator study **`tallysim-voter-set-acceptance`**; `packages/tallysim/experiments/voter-set-acceptance/` does
not exist (the study is still only the plan ticket `13.95-tallysim-voter-set-acceptance`), so the headline
"how often a route admits a voter set every participant accepts" is **not measured** here.

**What the idea buys in return — two separate gains, each with its run:**

1. **Ending the stalemate of honest voters divided by the deadline.** This needs **no outside voter**: with the
   lift's own three participants as the voters and unanimity required, voting again in later ballots ends the
   honest deadline stalemate that stalls a one-vote unanimity rule forever (`LiveBallotThree`, **complete** —
   a divided ballot 0 ends void but it *ends*; where the one-vote rule's `LiveStalemate` is a permanent lasso).
2. **Surviving one lying or one silent voter.** This needs **at least four voters** and the trust above. One
   liar is survived safely (`BallotLiar`, **complete**); one silent voter is survived (`LiveBallotDark`,
   **complete** — 3 honest + 1 dark still resolves).

**Which silences each form survives that a single decider does not.** The four-voter form survives **one silent
voter** (`LiveBallotDark`), where a single decider does not — the payee's own silence stalls everyone
(`LivePayeeSilent`). But the three-participant unanimity form is **worse** on silence, not better: it stalls on
**any one** silent participant (`LiveBallotThreeDark`, witness — a 3-of-3 quorum can never form), where payee
decides stalls only on the **payee**. So the two gains come apart: ending the honest stalemate needs no outside
voter; surviving a silence or a liar needs four voters *and* the voter trust — and buying that trust is the
whole cost the single-decider family avoids.

## What it does not fix

Each with the run or the argument behind it:

- **More liars or silent voters than the budget.** Two lying voters of four split (`BallotTwoLiars`, witness;
  `TimekeeperTwoLiars` under the timekeeper reading). Two silent voters of four stall everyone
  (`LiveBallotDarkQuorum`, witness, C6). These are the controls; they bound the claim, they are not findings
  against it.
- **A participant cut off from the outcome.** Who *learns* the result is the delivery question (lift-model
  R27–R32), **not re-modelled** here and unchanged by making the decider plural; the delivery runs
  ([delivery](delivery.md)) carry over with "the referee" read as "any of the voters/timekeepers", which only
  widens the set of pull sources (**argued**).
- **Credit held while the lift is pending.** Reserved capacity is outside every model here (H1,
  **reasoning**); design (c) makes this worse by paying the voting round-trips on **every** lift, not only hung
  ones.
- **A late payee forfeiting under the timekeeper form (design (b)).** A payee that commits on time still
  forfeits when a quorum of timekeeper deadlines passed first — honest-reachable
  (`scratch-PayeeRefereeUntimedEarlyForfeit`, witness). The group form of "the prudent payee waits for the
  received certificate" (§ 13.4891's C12 discipline).
- **Whether silence can be told from an outage (lift-model C9).** It cannot: a within-budget delay leaves no
  provable fault (`LiarNoFault` held), and the leaderless liar's indefinite delay is unattributable — silence
  and timing prove nothing, exactly as C9 says.

## Evidence left by a split, and how it compares

**Does an over-budget split always leave signatures that prove a fault *by being present*?** The safety section
(13.91) checked two fault shapes — a **same-slot double** (one voter's two votes in one ballot/value slot) and a
**lock-break pair** (a confirm of one value beside a later vote of the other that cites below the lock) — and
three two-liar runs:

- A split with **no same-slot double** anywhere (`BallotTwoLiarsNoDouble`): the split is still reached, and
  `SplitAttributable` holds **complete** through the lock-break fault alone — a split need not leave a double,
  but it leaves *a* fault.
- The **same two liars unable to split while the citation is checked** (`BallotTwoLiarsChecked`, **complete**):
  their fake-citing votes never count, the opposing quorum never reaches `Q`.
- A split with **no provable fault at all once the citation is not checked** (`BallotTwoLiarsUnchecked`,
  `SplitAttributable` violated, witness).

Read together these three are the controlled experiment: **the citation is what makes a fault present at every
over-budget split.** What a party must *carry* to show the fault is the certificate-size reasoning (13.91,
**reasoning**): within budget the `Q` confirms are the whole proof (`ConfirmsImplyQuorum`), `O(Q)` signatures;
to prove a fault after an over-budget split, both certificates' vote quorums plus, for every vote at a ballot
`≥ 1`, the quorum it cites, down to ballot 0 — `O(Q·b)` signatures per side for a split at ballot `b`, growing
**linearly in the number of divided ballots**.

**Against the one-vote designs and lift-model A20.** In the one-vote designs every split was attributable
through a double signature — the equivocator's `C` and `NC` held by the splitting nodes
(`CorrectedVoteEquiv`, `ContainN5Equiv`; summary.md § "Split"). The ballot design keeps attributability but
widens the fault menu (a double *or* a lock-break) and makes it conditional on the citation check. One A20
caveat must travel with this: 13.91's A20 bullet reads "every over-budget split leaves a provable fault", and
read alone it overstates the *consequence* — 13.92's correction showed the **lock-break pair can accuse an
honest voter** (`scratch-LiveBallotProposerLockBreakBase`), so the fault names *a fault*, not necessarily *the
cheater*, until the developer settles the exculpation clause. `SplitAttributable` itself is untouched (it
claims only that *some* voter shows a fault at a split, and that held in every run).

## The `summary.md` claim this bears on

`summary.md` § "Where we stand" opens: *"Every design that lets several voters decide can be split by one lying
voter."* The ballot runs **contradict that sentence as written**: `BallotLiar` (**complete**, one liar, Q = 3 of
4) is a several-voter design that one lying voter cannot split, where the one-vote strict-majority rule under the
same race splits (`CorrectedVoteEquiv`, simulation). The runs therefore **support adding a qualifier** — for
example "Every *one-vote* design that lets several voters decide…", or "…with a strict-majority or single-vote
rule…". The exact wording is the developer's; this section only reports that the unqualified sentence no longer
matches the runs, and names the two runs that bear on it. (`summary.md` is developer-owned; flagged in the
handoff, not edited.)

## Vocabulary the rule-set language would need

[`lift-rules.md`](../../docs/lift-rules.md) is the draft language every candidate is written in. Below, designs
(a) and (b) are written in it **as far as it goes** (here, in this findings file, **not** in `lift-rules.md`),
and design (c) as its difference from (a); then what the language lacks. Each expected item is checked against
`lift-rules.md` § Vocabulary and § "Facts form a set" (nothing below may depend on arrival order) before being
called missing.

**Design (a), sketch** (exceeds the current language — see "what it lacks"):

```yaml
facts:
  vote(b):    { ballot: int, value: [commit, void], cites: ballot }   # (new) ballot-indexed, self-citing
  confirm(b): { ballot: int, value: [commit, void] }                  # (new) ballot-indexed
deciders:
  commit: exists b: count(confirm(b).commit, voter) >= Q   # Q confirms of one value in one ballot
  void:   exists b: count(confirm(b).void,   voter) >= Q
# a vote(b) counts only if the quorum its `cites` names exists (defined ballot-by-ballot from 0 up)
```

**Design (b)** = A5 (payee decides + timekeeper referee) with the single `receipt`/`expired` facts replaced by
design (a)'s certificate — `yes` certificate = `receipt`, `no` certificate = `expired`, evidence = the payee's
`vote.commit` — plus the reversal `reverse(e)` (already A3). So (b) needs **A5's vocabulary (present) and design
(a)'s ballot/citation vocabulary (the gap below).**

**Design (c)** = design (a) **plus the payee's commit as a gate on the received side**:
`and(any(vote.commit, payee), <design-(a) received certificate>)`. The `any(vote.commit, payee)` gate is already
in A4 (payee decides), so **(c) adds nothing to (a)'s vocabulary gap** beyond that gate, which is expressible.

**The five expected items, confirmed or dropped:**

1. **Facts indexed by a ballot number** — **partly present.** `slot(i)` / `link(i)` already index a *fixed*
   signing order, and `abandon(e)` keys a fact by a tally; what is **new** is a fact keyed by an *unbounded,
   growing* ballot counter. Order-free (a ballot number is data in the fact, not arrival order).
2. **A decider that counts signers of the same ballot and value** — **mostly present.** `count(fact, role) >=
   expr` exists and already counts distinct signers (`countx` excludes double signers); what is new is scoping
   the count to one `(ballot, value)` — a grouped count, a mild extension of `count`.
3. **A per-ballot proposer role taken from a fixed order** — **present.** `slot(i)` is exactly "the member at
   position `i` of a signing order the rule set fixes", and § Time and parameter expressions gives the integer
   arithmetic, so `slot(ballot mod size(voter))` expresses the rotation. Confirm — not new.
4. **A licence condition that reads the signer's own earlier facts (the lock)** — **present.** `holds(self,
   fact)` is in § Conditions (`self` = the signing member; `holds(member, fact)` = what a member holds, never
   "exists somewhere"), and A3/A6 already use `holds(self, …)` in `requires`. The lock — a later vote must
   match the signer's own earlier confirm — is `holds(self, confirm(b, x))`. Confirm — not new.
5. **A fact that cites an earlier ballot and counts only if the quorum it cites exists, with a decider that
   counts only such facts (a definition that refers to itself one ballot down)** — **missing, and
   load-bearing.** `extends:` chains a fact to a *single* predecessor by hash, but the ballot citation is
   "count this vote only if the *quorum* it names (Q votes for one value) exists" — a decider defined
   **ballot-by-ballot from 0 upward**, each ballot's count referring to the count one ballot down (a stratified
   recursion). The current `deciders` and § Conditions are **flat** (`count`, `all`, `any`, `present`, `holds`,
   `decided`, `state`); there is no recursive or stratified count. It is order-free (counting is by existence,
   defined 0-upward, so it respects § Facts form a set), but it is genuinely new — and the 13.91 runs show it is
   what keeps a fault present at an over-budget split (`BallotTwoLiarsUnchecked` loses the proof without it).

So of the five, three are present (items 2–4, with item 2 a mild extension), one is partly present (item 1 —
the index shape exists, the unbounded ballot counter is new), and one is missing (item 5 — a stratified,
self-citing count). The missing one is the whole mechanism the design rests on.

## What it would cost to build (reasoning — no code changes in this ticket)

From [`design.md`](../../docs/design.md) § Canonical encoding and § "Lift proposal and
settlement", the present implementation assumes:

- **each voter signs once per face** over one **record digest** a tally's database check (`CHECK`) can recompute
  (the framed digest + salted set commitments);
- the record **merges by union**;
- **settlement is a count of one face** — a strict majority of `C` over the digest.

The idea changes all three (**reasoning**):

- a voter signs **many** facts, not once per face — a **vote and a confirm per ballot** — each vote carrying a
  ballot index and a citation; the recomputable digest would have to cover a *growing, ballot-indexed,
  self-citing* fact set, a different shape from today's flat field list a `CHECK` rebuilds;
- settlement becomes **`Q` confirms of one value in one ballot** (a decision certificate), not a single count of
  one face.

**Message cost, normal case vs today.** Today: one face (`C`) per voter, `~N` signed messages to settle. Ballot
fast path (ballot 0 undivided): a vote **and** a confirm per voter — `~2` signed facts per voter, roughly
**twice** today's, plus the extra round-trip to gather the confirms. **A divided ballot 0** adds a whole ballot
(another vote + confirm per voter per extra ballot), so the cost grows by **one round per division** — and a
lying voter can force one extra round per ballot (the delay above), bounded under the proposer variant,
unbounded in principle under leaderless.

**Size of the block a tally must store and check.** Within the liar budget, the `Q` confirms **alone**
(self-proving — `ConfirmsImplyQuorum`): `O(Q)`. If a fault must stay provable (over budget), the confirms
**plus the chain of cited quorums behind them**: `O(Q · b)` signatures for a split at ballot `b` (the
certificate-size reasoning above). All of this is reasoning, not a run.

## Open questions for the developer

Each one line, with a recommended default where one is defensible:

- **Leaderless or proposer variant?** *Default: proposer* — it bounds a lying voter's delay to one wasted
  ballot (`LiveBallotLiarProposer`) where leaderless is unbounded (argued), **but** only after the
  fault-predicate exculpation clause is settled (13.92's correction: a bare lock-break pair can accuse an honest
  voter in the proposer variant).
- **Which of designs (a), (b), (c), if any, joins the candidates in `summary.md`?** *Default: none yet* — the
  whole family needs voter trust the single-decider candidates do not, and whether a trustworthy voter set
  exists for a real route is unmeasured until `tallysim-voter-set-acceptance` (13.95) runs; if one is adopted
  after that, **(c)** is the cleanest competitor to the four current candidates (it replaces their per-tally
  deadlines, with no unwind and no forfeit), at the price of voting round-trips on every lift.
- **Are the `Settlement.tla` embedding and a balance layer for designs (a) and (c) worth a further study?**
  *Default: defer* — every value claim for (a)/(c) is currently reasoning; a balance layer is worth building
  only once the developer puts (a) or (c) forward as a serious candidate.
- **Who answers for a lying timekeeper in a group?** *Default: the single-referee geometry* — bill whoever
  nominated the member (under candidate 2 the payee *is* the nominator, § 13.61); within budget there is no cost
  to assign, over budget it is the frozen-wave theft the existing fix already covers. A composed model would be
  the check; **open**.

---

# Exculpation clause (13.96): making the lock-break fault honest-safe, and what that costs attribution

**Question.** The 13.92 correction (§ liveness above) showed the lock-break fault shape — `confirm(b, X)`
beside a later vote for ¬X citing below b — can be produced by an **honest** voter re-locking in the
proposer variant, so reading the pair as proof of cheating can convict the innocent. This study amends the
fault predicate with the exculpation clause that correction suggested, model-checks that honest voters are
then never accused, and records what the amendment costs the "a split names the cheater" reading.

**The amended predicate** (`Ballot.tla`). The old `LockBreak` is split into three operators:

- `RawLockBreak(w)` — the unamended 13.91 shape, kept under its own name for the probes.
- `ExculpatedBreak(w, c, f)` — the raw pair `(c, f)` is cleared when the voter also signed a confirm for
  the vote's value at a ballot in `(c.b, f.b]` **backed by a real vote quorum** (`VoteQuorum(e.b, e.x)`,
  mirroring the `Confirm` action's own guard — a bare liar confirm with no quorum behind it cannot forge an
  exculpation). The lower bound is strict (a same-ballot second confirm is already a same-slot double,
  never an honest need); the upper bound is inclusive, which is **forced**: the honest witness re-locks and
  votes in the *same* ballot, so a strict bound would fail to clear it and defeat the clause.
- `LockBreak(w)` — fault (b) amended: a raw pair with no exculpation.

New invariants: `HonestNeverFaulted` (no honest voter shows *any* fault under the amended predicates — the
honest-safety requirement) and `SplitAttributableToLiar` (at a split the attributable voter is a liar).
`SplitAttributable` and `SafetyAll` are structurally untouched — `SafetyAll`'s split conjunct calls the
global, now-amended `LockBreak`, but every `SafetyAll` config is within budget, where no split occurs, so
the antecedent short-circuits and no recorded `SafetyAll` verdict or throughput changes.
`HonestNeverBreaksLock` now calls the amended predicate and is equivalent to `HonestNeverFaulted` for
honest voters; the configs check the clearer name.

**The honest cure holds (complete).** `BallotLiarProposerOne` — the flooded proposer carrier
(3 honest + liar D, Q = 3, liar proposes ballot 1) at `MaxBallot = 1`, the same shrink `TimekeeperLiar`
uses, so the search completes: `TypeOK`, `SafetyAll`, `HonestNeverFaulted`, `SplitAttributableToLiar` —
**no violation, complete** (4,202,916 generated / 581,222 distinct / depth 23, 2 min — the state counts
byte-match `TimekeeperLiar`, the same carrier under fewer invariants). Non-vacuity
(`scratch-BallotProposerExculpated`, `ProbeNoHonestRawLockBreak` VIOLATED, BFS 25 s, 17-step trace):
honest C confirms the ballot-0 yes quorum, re-locks on the real ballot-1 no quorum (`confirm(1, no)`),
follows the liar's justified `(no, −1)` proposal, and ends holding `confirm(0, yes)` beside
`vote(1, no, −1)` — the raw pair, really reached and really exculpated by its own re-lock confirm. On the
carrier that produced the 13.92 refutation, `LiveBallotLiarProposer` with `HonestNeverFaulted` added:
checked over the full explored space up to the recorded `QuiescentDecided` violation — **holds**
(23.9 M generated / 3.41 M distinct explored in 3 min 13 s; the hit is the known hypothesis-3 refutation,
not a fault accusation), and `scratch-LiveBallotProposerLockBreakBase`, repointed at
`ProbeNoHonestRawLockBreak`, still violates in 2 s of simulation — the old witness is an exculpated honest
raw pair now, not a fault. The leaderless side is structural as before (later votes follow `seen`, which
never falls below the lock): `BallotTwoLiars` and `BallotTwoLiarsNoDouble` check `HonestNeverFaulted`
complete (below).

**The cost: over budget, the sound predicate lets liars launder — and no signature-level predicate can
avoid it.** On `BallotTwoLiarsNoDouble` (2 honest + 2 liars, Q = 3 of 4, liar menu with no same-slot
double — the "lock-break strategy") the 13.91 record held `SplitAttributable` *through fault (b) only*.
Under the amended predicate that is **refuted**: `scratch-BallotNoDoubleLaunder` — `SplitAttributable`
**VIOLATED**, BFS < 1 s, 9-step trace. The launder: yes certificate at ballot 0 (confirms B, C, D over
the yes-quorum {A, C, D}), no certificate at ballot 1 (confirms A, C, D over the no-quorum {A, C, D});
honest A voted yes(0) then no(1, −1) but never confirmed yes — clean; honest B only confirmed yes(0) —
clean; liars C and D each hold `confirm(0, yes)` + `vote(1, no, −1)` — the raw pair — **and**
`confirm(1, no)` backed by the real ballot-1 no quorum → exculpated. No voter, honest or lying, shows an
unexculpated fault at the split. This is not a weakness of this particular clause: the laundering liar's
signature set is **byte-identical** to the honest re-lock witness's (confirm the first quorum, confirm the
second real quorum, vote it), so *any* signature-level predicate that clears the honest voter clears this
liar — the inclusive upper bound that cures the honest witness is exactly what admits the launder.
Honest-safety and over-budget attribution are not jointly achievable from signatures alone.

**What survives over budget.** `BallotTwoLiarsNoDouble`'s must-pass set minus `SplitAttributable`
(regressions + `HonestNeverFaulted`): **no violation, complete** — 5,743 / 1,657 / depth 15, state counts
identical to the 13.92 record (pure invariant swap). `BallotTwoLiars` (full flooded menus): the full set
*including* `SplitAttributable` **and** `SplitAttributableToLiar` still holds, complete — 26,515 / 6,757 /
depth 16, counts again identical — because the full flood always leaves same-slot doubles, and fault (a)
is untouched by the clause. So over budget, attribution survives exactly when the liars are careless
enough to double-sign; a liar pair that sticks to the no-double lock-break strategy splits the lift and
walks away unaccusable.

**Edge cases, by argument.**

- An exculpating confirm at the lock's own ballot (`e.b = c.b`) is excluded by the strict lower bound; it
  is a same-slot double instead, and no honest voter produces one (`HonestOneFace`).
- A liar's bare `confirm(¬X)` with no real quorum fails the `VoteQuorum` backing, so it does not
  exculpate and the lock break stands; no new "confirm without quorum" fault is needed — an unbacked
  confirm simply fails to launder (and within the `ConfirmsImplyQuorum` budget, Q confirms imply the
  quorum anyway). Honest voters never sign one (`HonestVotesCount`). Not separately witnessed: on the
  no-double carrier the liars' `confirm(1, no)` is backed in every reachable split (their own flooded
  `vote(1, no, −1)` completes the quorum the moment two honest ballot-1 no votes exist, and the
  certificate itself needs counted confirms), so a split with an *unbacked* liar exculpation attempt is
  not reachable there; the claim rests on the predicate's `VoteQuorum` conjunct directly.
- A re-lock flip-flop X → ¬X → X (needs `MaxBallot ≥ 2`) cannot reuse a stale confirm: the clause
  quantifies per pair with `e.b > c.b`, so each lock is released only by a confirm after *its own*
  ballot. Out of reach at `MaxBallot = 1`; argued, not run (the `MaxBallot = 2` complete carriers are not
  agent-runnable — see runs.md).
- Dark voters never sign, so are never faulted.
- `Timekeeper*` configs (13.93): `TimekeeperLiar` checks Agreement/Validity/VoidHasCause,
  `TimekeeperTwoLiars` checks Agreement only, and the two `LiveTimekeeper*` configs check `SafetyAll`
  within budget (split antecedent false) — by inspection of their invariant lists, **no 13.93 verdict
  changes**; none re-run.
- `CountUnjustified = TRUE` would make `VoteQuorum` count everything and the exculpation unconditional —
  by design (the control disables the whole citation check); no safety config checks the amended
  predicate under it.

**Verdicts not re-run, by dependency.** The 13.92 live configs that still list `HonestNeverBreaksLock`
(the leaderless carriers, `LiveBallotLiarDark`, `LiveBallotNoEvidence`, …) keep their holds **a
fortiori**: the amended `LockBreak` is strictly weaker than the raw shape, so wherever the raw invariant
held the amended one holds. The four cheap complete carriers touching the predicates were re-run as a
regression: `BallotDarkLiar`, `BallotOneShot`, `BallotTwoLiarsChecked` hold with state counts
byte-identical to their records, and `BallotTwoLiarsUnchecked` (`CountUnjustified = TRUE`) still fails
`SplitAttributable` as recorded — one step earlier (9 vs 10), since with every confirm counting the
exculpation clears faults sooner; the control's lesson (unchecked citations leave a split with no provable
fault) is unchanged. The amended `LockBreak` appears only in `SplitAttributable`,
`SplitAttributableToLiar`, `HonestNeverFaulted`, `HonestNeverBreaksLock` and the probes. `Agreement`,
`Validity`, `YesStartsAtBallotZero`, `VoidHasCause`, `HonestOneFace`, `HonestVotesCount`, `LockBacked`,
`ConfirmsImplyQuorum` are untouched, so no headline Agreement or liveness verdict moves. The two long
carriers (`BallotLiar`, `BallotLiarProposer`, both `MaxBallot = 2`) were not re-run: both are within
budget, where the only conjunct reading `LockBreak` is vacuous; the `MaxBallot = 1` complete runs above
carry the new invariants. The temporal `LiveBallotLiarProposer` run (55 min on record) was attempted and
time-capped at ~18 min undecided (15.5 M generated / 2.18 M distinct explored, no violation); its carrier verdict here rests
on the Quiescent (invariant) form, the convention the 13.92 record already uses for this graph.

**Bearing on the developer's documents** (reported, not edited — `docs/lift-model.md` A20/C9 and
`summary.md` are the developer's):

- The honest-safety requirement is met and is non-negotiable: a fault certificate for a lock break must
  carry the exculpation test — the breaking voter holds no quorum-backed opposing confirm in
  `(lock ballot, vote ballot]` — or it can convict the innocent (the 13.92 defect).
- Once the predicate is honest-safe, "a split names the cheater" is **not achievable at the signature
  level**, and even "a split is attributable to *some* voter" fails over budget when liars avoid
  same-slot doubles. The sound framing: **attribution of a lock break is a within-budget property;
  outside the budget (where safety is already lost by design) a split may leave no convictable fault.**

## Configurations (13.96)

- `BallotLiarProposerOne` — `BallotLiarProposer` at `MaxBallot = 1` (liar proposes ballot 1, flooded full
  menu, no symmetry): the complete carrier for the amended fault. Probe:
  `scratch-BallotProposerExculpated` (`ProbeNoHonestRawLockBreak` — the honest raw pair really reached).
- `scratch-BallotNoDoubleLaunder` — `SplitAttributable` on `BallotTwoLiarsNoDouble`: the launder witness.
- Changed configs: `BallotTwoLiars` (+`SplitAttributableToLiar`, `HonestNeverBreaksLock` →
  `HonestNeverFaulted`), `BallotTwoLiarsNoDouble` (same rename; `SplitAttributable` moved out to the
  launder probe), `LiveBallotLiarProposer` / `...Quiescent` (+`HonestNeverFaulted`),
  `scratch-LiveBallotProposerLockBreakBase` (repointed at `ProbeNoHonestRawLockBreak`).

---

# Certificate-gated balance (13.98): does design (c) keep every honest party whole?

**Question.** Design (c) — "payee decides, certificate-gated" (§ 13.93 "the reading described", § 13.94) — lets
only the payee commit, and a group of four timekeepers produce one of two self-proving certificates by ballot
voting: **received** ("the group saw the payee's commit in time") or **expired** ("the deadline passed with no
such sighting"). Its rule: **nothing settles without the received certificate, and nothing is released without
the expired certificate** — the certificate is the only trigger for either transition. The design's selling
points over the four `summary.md` candidates — no release race, no unwind wave, no forfeit for an on-time
payee — were until now **argued only**; no balance layer existed for it (the
[debate](ballot-voting-debate.md) § 5, gate 1: the case ends here if this check fails). This study builds that
layer and answers: on a 4-party route, does any honest party ever end short — within the liar budget (one lying
timekeeper of four), and, priced exactly, over it (two liars)?

**Approach: the abstract certificate oracle** (`GatedBalance.tla`, new; every config a `-config` run on it).
The module `EXTENDS Recovery` **only to borrow the tested value layer** (`Bal`, `Intended`, `Contribution`, the
route geometry) with `RecoveryEnabled = FALSE`, so the recovery layer is dead and `Contribution` collapses to
exactly design (c)'s no-reversal semantics: a committed tally transfers one unit giver → receiver, full stop.
The route is the linear lift `<<A, B, C, D>>` (payer `A`, payee `D`), `Voters = {D}` — the payee is the sole
base voter and there is **no referee node**: the certificate is the oracle, not a voting party. Two
module-local monotone god's-eye booleans, `received` and `expired` (the `PayeeReferee.tla`
`receipt`/`rexpired` idiom), stand for the group's two certificates; `edge` — the per-tally settlement
record — is written **only** by two new actions, `GatedCommit(n)` (an honest endpoint holding the received
certificate flips its incident pending tallies to commit) and `GatedRelease(n)` (the expired twin, to void),
each first-write-wins in `Finalize`'s edge-write shape. The base `Finalize`/`Refinalize` are deliberately
**not** `GBNext` disjuncts — settling on the payee's commit alone *is* design (b) — and `decision` stays
`"pending"` everywhere (`GeometryInvGB` pins it). The base `Promise`/`Vote(D)`/`Push`/`Deliver` actions stay
live (wrapped to pin the new booleans and `recov`), so the promise set and the payee's commit evidence are
honest; `NetGC = TRUE`; no clock gates anything (`TimeLimit = 0` — the 13.93 untimed lesson: the deadline is
the group's, not any one party's).

**The oracle, justified against `Ballot.tla`.** The oracle **assumes** Half 1's checked guarantees instead of
re-deriving them — the same "Half 1 guarantees are Half 2's assumptions" composition the 13.93 study uses:

- `CertReceived` is guarded on the payee's commit existing (`PayeeHasCommitted`) ⟺ **`Validity`** (a yes
  certificate implies the evidence — the payee's commit — exists; `TimekeeperLiar`, complete).
- The mutual `~expired` / `~received` guards ⟺ **`Agreement`** (no received and expired certificate both
  exist) — complete at one liar of four (`BallotLiar` 6.28 M distinct; `TimekeeperLiar`).
- `CertExpired` carries **no** commit-evidence guard and no clock: the expired side is a quorum of the group's
  own deadlines passing (**`VoidHasCause`**, abstracted), which may complete at any time — firing at depth 1
  is the degenerate all-deadlines-passed timing.
- The one switch **`OverBudget`** (FALSE by default) drops both mutual guards ⟺ the **`TimekeeperTwoLiars`**
  witness: two liars of four make both certificates form (`Agreement` violated) — the budget boundary.
- Reading a global certificate boolean god's-eye is sound because **`ConfirmsImplyQuorum`** holds complete
  *even at two liars*: an assembled certificate proves itself, so a party acting on one it holds acts on sound
  evidence without re-deriving the quorum. Within budget the 13.93 monotonicity argument adds: `~expired` is
  **stable** the moment `received` holds (Agreement + monotone facts), so a stale view can never license a
  settlement a fresh view forbids. A config where certificate **delivery schedules** differ per party (a
  withheld or stale certificate) is out of scope — it would need the facts moved into the `held`/`Signature`
  layer (the standing `PayeeReferee.tla` `NOTE:`). Over budget, the nondeterministic
  `GatedCommit`/`GatedRelease` interleaving *is* the per-party delivery difference, for free.

**Results.** Search strengths per the [summary legend](summary.md). All runs TLC 2026-12-19, 8 workers except
the headline bounded leg (4), `-fpmem` 0.25–0.5, local-disk `-metadir`. The headline's complete finish is out
of agent-runtime reach (the 10-minute output discipline; the space is a multi-hour batch job) and is
**deferred to a human/CI** — recorded as bounded + simulation, with the structural argument below; every
witness and the two smaller configs are complete verdicts.

| Claim tested (plain words) | Result | How searched | Config |
|---|---|---|---|
| **The headline, within budget:** everyone honest, one certificate at most (Agreement kept) — once every tally settles, no honest party short (`NoHonestShortGated`), both gates (`NoValueWithoutReceived`, `NoReleaseWithoutExpired`), `AgreementGated`, `UniformSettlement`, `NoForfeit`, `GeometryInvGB`, `TypeInvariantGB`; PROPERTIES `MonotoneGB`, `RecoveryStable` | **holds as far as searched** | **bounded** (BFS 432.3 M gen / 59.5 M distinct, depth-24 frontier, 23 min, 4 workers — terminals reached from depth 14, so the settled antecedent is exercised massively) + **sim** (`-depth 80`, 167.5 M states, 18 min, 0 violations) + **argued** (the uniformity argument below); complete finish deferred | `GatedWithinBudget` |
| The two gates, over budget: with both certificates able to form, value still moves only behind a received certificate and credit releases only behind an expired one | **holds as far as searched** | bounded (BFS 294.4 M gen / 42.8 M distinct, depth-23 frontier, 20 min) + sim (`-depth 80`, 124.2 M states, 16 min, 0 violations) | `scratch-GatedOverBudgetGates` |
| **Over budget, the priced split:** two liars of four (`OverBudget`) — `NoHonestShortGated` | **VIOLATED — expected** (16-step trace; balances read off below) | witness found (BFS 5.80 M gen / 1.13 M distinct, 16 s) | `GatedOverBudget` |
| Over budget: both certificates really form (`AgreementGated`) | **VIOLATED — expected** (14-step trace) | witness found (BFS 1.35 M / 286 k, 5 s) | `scratch-GatedOverBudgetAgreement` |
| Over budget: a fully-settled lift whose tallies disagree (`UniformSettlement`) | **VIOLATED — expected** (16-step trace) | witness found (BFS 5.93 M / 1.16 M, 15 s) | `scratch-GatedOverBudgetUniform` |
| Over budget: the mixed terminal really reached — a committed tally beside a voided one (`ProbeNoMixed`) | **VIOLATED — expected** (16-step trace) | witness found (BFS 5.78 M / 1.13 M, 15 s) | `scratch-GatedOverBudgetMixed` |
| **The silent payee:** `Byzantine = {D}` (no byzantine action exists in `GBNext`, so a byzantine payee is a fully silent one) — no commit evidence, `CertReceived` never fires (`ProbeNoReceived` and `ProbeNoCommitValue` must HOLD), only expired forms, all-void, nobody short (the full within-budget invariant set) | **holds** | **complete** (5.26 M gen / 626 k distinct / depth 29, 15 s) | `GatedSilentPayee` |
| **The late commit** — the (c)-vs-(b) contrast: expired forms first, the payee commits anyway (too late), the lift walks away all-void with **every balance 0: no value moved, no forfeit** (`ProbeNoLateCommitWalkAway`) | **VIOLATED — expected** (15-step trace: `CertExpired` at step 7, the payee's `C` at step 15, terminal all-void) | witness found (BFS 2.54 M / 544 k, 8 s) | `scratch-GatedLateCommit` |
| Add-a-variable regression: oracle off (`OracleOn <- SwitchOff`) — `received`/`expired`/`edge`/`recov` never move (`ProbeNoReceived`, `ProbeNoExpired`, `ProbeNoCommitValue`, `ProbeNoRelease`, `GeometryInvGB` all HOLD; `MonotoneGB`, `RecoveryStable`) — every wrapped base action pins the new booleans | **holds** | **complete** (324.4 M gen / 35.3 M distinct / depth 40, 17 min 43 s) | `scratch-GatedPinned` |
| Vacuity, within budget: a received certificate really forms | **VIOLATED — expected** (13-step) | witness found (BFS 639 k / 148 k, 3 s) | `scratch-GatedReceivedProbe` |
| Vacuity: an expired certificate really forms | **VIOLATED — expected** (2-step: the degenerate instant deadline) | witness found (BFS 51 / 42, <1 s) | `scratch-GatedExpiredProbe` |
| Vacuity: value really flows behind a received certificate | **VIOLATED — expected** (14-step) | witness found (BFS 1.25 M / 281 k, 5 s) | `scratch-GatedCommitValueProbe` |
| Vacuity: credit really releases behind an expired certificate | **VIOLATED — expected** (3-step) | witness found (BFS 350 / 205, <1 s) | `scratch-GatedReleaseProbe` |
| Vacuity: the full PAID terminal really reached — every tally committed, the exact state `NoForfeit` and the commit side of `NoHonestShortGated` condition on | **VIOLATED — expected** (15-step) | witness found (BFS 2.05 M / 448 k, 6 s) | `scratch-GatedAllCommitProbe` |

**The within-budget headline, stated.** Within the budget, no honest party on the 4-party route ever ends
short — `NoHonestShortGated` **holds as far as searched** (bounded + simulation; the complete finish is
deferred, not skipped silently). The mechanism is uniformity, and it also gives the deferred complete run its
expected outcome at **argued** strength: with `OverBudget = FALSE` each oracle action fires only while the
other certificate is absent and both booleans are monotone, so `AgreementGated` holds by a one-step induction;
with at most one certificate in existence, at most one of `GatedCommit`/`GatedRelease` is ever enabled, so a
fully-settled lift is **all-commit** (payer −1 = its intention, relays 0, payee +1 — `ProbeNoAllCommit`'s
witnessed terminal) or **all-void** (everyone 0 — `ProbeNoLateCommitWalkAway`'s and the silent-payee run's
terminals). Nobody honest is short either way. The argument is why the runs were expected green; the runs are
the mechanical check that the module says what the argument assumes.

**The payee exemption hides no short.** `NoHonestShortGated` quantifies over `Honest \ {Payee}`, mirroring
`NoHonestShortPR` (§ 13.4891's recorded deviation). On this route the payee is an endpoint only of `{C, D}`,
where it is the **receiver**, so `Bal(Payee)` is structurally 0 or +1 — the payee never gives value and so can
never be "short" in the checked sense (gave value and lost it). A payee denied payment is the walk-away
non-outcome — no value moved anywhere — covered by the separate `NoForfeit` invariant (a lift settled with no
expired certificate pays the payee in full, held in every run). Over budget the short always lands on a relay
or the payer, both non-payee (the witness below lands it on relay `B`).

**The over-budget split, priced.** With `OverBudget = TRUE` both certificates can form, the two gated actions
race, and the 16-step `GatedOverBudget` witness ends at `{A,B} = void`, `{B,C} = {C,D} = commit`: the expired
certificate formed first (a deadline race), `A`/`B` released their tally on it; the payee's commit then arrived,
the received certificate formed (over budget — Agreement broken), and `C` settled both its tallies on it.
Terminal balances: **payer `A` = 0** (its give-tally voided: it keeps its unit against an intention of −1),
**relay `B` = −1** (it paid `C` on the received certificate but was never paid by `A`, whose shared tally
released on the expired one — the seam), **relay `C` = 0**, **payee `D` = +1** (paid). The damage is **exactly
one unit per lift, leaked honest→honest across the seam**; *which* honest party bears it depends on where the
seam falls (a seam one edge further toward the payee lands it on `C`; at `{C,D}` on `C` with `B` the
windfall). Meanwhile **both gates still hold over budget** (`scratch-GatedOverBudgetGates`): the split is two
*valid* certificates driving contradictory settlements, never a gate failure — which is exactly why no
signature-level fault need exist at the seam (the 13.96 launder lesson, carried over). This prices the number
the debate left unpriced: design (c)'s failure mode at 2 of 4 liars is a one-unit honest→honest transfer per
lift, plus the structural split itself.

**The silent payee, and liveness.** A payee that never commits yields no evidence, so `CertReceived` never
fires (`ProbeNoReceived` HOLDS — the silence pin), only the expired certificate can form, and the lift ends
all-void with **every party at 0 and no person involved** — complete at this carrier. The *temporal*
counterpart (the lift **eventually** reaches that terminal under fairness) is recorded as **argued** only:
once `expired` holds, `GatedRelease` stays enabled while any pending tally has an honest endpoint, and `edge`
writes are monotone toward settled, so any fair schedule drains the route; a checked version needs a fairness
layer and a 3-node shrink per the README liveness budget ("shrink, never constrain") — not cheap, skipped. The
decision-layer analogue was already checked complete in 13.93 (`LiveTimekeeperDarkPayee`).

**The late commit — the (c)-vs-(b) contrast, witnessed.** In design (b) a payee that commits on time by its
own clock still *forfeits a payment it was already owed* when a quorum of timekeeper deadlines passed first
(`scratch-PayeeRefereeUntimedEarlyForfeit`, § 13.93 "the remaining price"). Here the same geometry —
expired certificate first, the payee's commit after — ends in the all-void walk-away with **every balance 0**
(`scratch-GatedLateCommit`'s witness): the late commit is inert evidence, no received certificate can ever
form (within budget), no value ever moved, so there is nothing to claw back and nothing to forfeit. The payee
loses the *sale*, never a *payment* — design (c) converts design (b)'s value-layer forfeit into a
goods-layer non-event. (`NoForfeit` and `NoHonestShortGated` hold across these states in the headline run.)

**Caveats.**

- **The oracle abstracts the group.** No composed ballots-plus-balances model exists (the 13.93 caveat,
  inherited): the mapping above is the full obligation list as understood, each obligation named with the
  `Ballot.tla` run that discharges it. A composed model would be the check.
- **God's-eye certificates.** Per-party certificate *delivery schedules* (withheld or stale certificates) are
  not modelled — within budget the monotonicity argument covers them, over budget the action interleaving
  stands in for them; a config where who-holds-what matters must move the facts into the `held`/`Signature`
  layer. A dishonest relay withholding a certificate from its neighbour can therefore delay that neighbour's
  settlement but — within budget — can never make it settle *wrong*: there is only one certificate, and
  settlement on it is the same whenever it happens.
- **The headline is bounded + simulation + argued, not complete.** The complete finish (est. multi-hour; the
  oracle-off sub-space alone is 35.3 M distinct states, complete) is deferred to a human/CI batch run —
  `./bin/tlc -workers <N> -fpmem 0.5 -metadir <local-disk> -config GatedWithinBudget.cfg GatedBalance.tla`.
- **H1 (credit held while pending)** is unmodelled here as everywhere — and design (c) makes the exposure
  *worse* in practice: every lift, not only a hung one, holds reserved credit through the voting round-trips
  until a certificate forms (`NOTE:` at the oracle declaration).
- One carrier (4 parties, 4 timekeepers, Q = 3) throughout; other sizes are the voting-rules closed forms.
  Whether an acceptable voter set exists on real routes is the 13.95 result and the debate's gate 2 —
  unchanged by this study.

**Beside the four `summary.md` candidates** (rows as § "Where we stand"; their flaws quoted from the
developer-owned table, this design's now `[run]`-backed):

| Candidate and its known flaw | What design (c) does on the same point | Design (c)'s own price |
|---|---|---|
| **1 Final release** — an honest relay can lose a unit with no one to blame (the deadline race alone) | Within budget there is **no release race to lose**: release happens only behind the expired certificate, which cannot coexist with the received one — nobody short (`[run]` bounded + sim + argued) | Over budget (2 of 4 liars) the race returns as the seam: one unit, honest→honest (`GatedOverBudget`, witness) |
| **2 Repairable release** — a released tally is never strictly final; the re-assert path overlifts the giver who re-lent by one unit | Nothing is provisional: a tally settles **once**, behind whichever certificate exists — no re-assert, no overlift at this layer (`[run]` within budget; `UniformSettlement`) | The finality now rests on the group: two liars make both certificates valid, and the settled states disagree (`scratch-GatedOverBudgetUniform`, witness) |
| **3 Partition unwind** — at 4+ parties the payer pays for a failed sale and the confirmation is not a safe ship signal | **No unwind exists**: a failed (expired) lift moved no value on any tally, so there is no wave, no mid-route hole, and the payer keeps its unit (`[run]`: every expired terminal is all-void, everyone 0). The ship signal is the received certificate itself — self-proving (`ConfirmsImplyQuorum`), and value is already settled behind it (**argued** under the new names) | Every lift pays the certificate round-trips before any value is final (H1, **reasoning**) |
| **4 Human stall** — a partner that won't co-sign leaves no stall, so no override is allowed; finality can hang on a person forever | **No person and no co-signature**: a quiet lift ends by the group's expired certificate with nobody involved (`GatedSilentPayee`, **complete**) — silence by any single party, payee included, cannot hold the lift | The group replaces the person: participants must trust that fewer than 2 of the 4 timekeepers lie, and finishing needs Q = 3 of them live (13.92/13.93 liveness, carried over) |

**The `summary.md` sentences this bears on** (reported, not edited — `summary.md` is developer-owned; exact
wording proposed in the review handoff): § "Where we stand" opens with *"Every design that lets several voters
decide can be split by one lying voter"* — 13.94 already contradicted that at the decision layer
(`BallotLiar`, complete); this study now backs design (c) at the **value** layer too, within budget
(`[run]`, bounded + sim + argued), so the requested qualifier stands, reinforced. Design (c)'s rows in
§ "The candidate designs side by side" / § "Where we stand" (drafted in § 13.94 as **argued**) can now cite
runs for: no honest party short within budget, no forfeit, the all-void silent-payee ending, and the
over-budget one-unit seam price.

**Gate 1 of the [debate](ballot-voting-debate.md) § 5, answered.** The pass condition was *"no honest party
ends short, bounded at 4 parties"*. **Design (c) survives it** — `NoHonestShortGated` holds at 4 parties at
bounded + simulation strength (with the uniformity argument for the deferred complete finish), the two gates
hold in every config including over budget, the silent-payee and pinned runs are complete, and the design's
three argued selling points (no release race, no unwind, no forfeit) are now run-backed within budget. The
budget itself is now priced: at 2 of 4 liars the lift splits and exactly one honest party ends exactly one
unit short, the bearer set by where the seam falls. Gates 2–4 (voter-set policy, `all-participants` at 5–7,
the 13.96 variant choice) are untouched by this study.

## Configurations (13.98)

Run from `packages/tallynet/formal/` as `-config <cfg> GatedBalance.tla`; every run is listed in
[runs.md](runs.md). No `ExploreFrontier` in any config.

- `GatedWithinBudget.cfg` — the headline: everyone honest, `OverBudget` off; the full invariant set.
  Bounded + simulation here; the complete finish is the deferred batch run.
- `GatedOverBudget.cfg` — `OverBudget <- SwitchOn`: `NoHonestShortGated` expected VIOLATED (the priced seam).
- `GatedSilentPayee.cfg` — `Byzantine <- SilentPayeeValue` (= `{D}`; `GBNext` has no byzantine action, so a
  byzantine payee is a silent one): all-void, nobody short, `ProbeNoReceived`/`ProbeNoCommitValue` HOLD.
- `scratch-GatedPinned.cfg` — `OracleOn <- SwitchOff`: the add-a-variable regression (all four probes HOLD).
- `scratch-GatedOverBudget{Gates,Agreement,Uniform,Mixed}.cfg` — over budget: the gates (hold), and the
  expected `AgreementGated` / `UniformSettlement` / `ProbeNoMixed` violations, one per run.
- `scratch-Gated{Received,Expired,CommitValue,Release,AllCommit}Probe.cfg`,
  `scratch-GatedLateCommit.cfg` — the within-budget vacuity witnesses, each expected VIOLATED.

---

# Leaderless raw attribution (13.99): the unamended lock-break fault, honest-safe without exculpation

**Question.** The 13.96 exculpation clause (§ above) made the lock-break fault honest-safe at a price:
over budget, two liars **launder** their lock breaks past the amended predicate and a split leaves no
convictable fault (`scratch-BallotNoDoubleLaunder`). But the honest voter that forced the amendment only
exists in the **proposer** variant — the 13.92 defect was an honest proposer-follower re-locking and
copying the proposer's citation below its own lock. The 13.96 debate (`ballot-voting-debate.md` § 6, last
bullet) flagged, *by reasoning only, no run checking it*: the **leaderless** variant may never produce that
honest raw pair, so it could keep the stricter **unamended** `RawLockBreak` predicate — catching the launder
(a split over budget still names a liar) at the price of unbounded delay. This study runs that check.

Here "raw pair" is the lock-break shape `RawLockBreak(w)` (`Ballot.tla`:436–442): voter `w` holds a
`confirm(c.b, X)` beside a `vote(f.b, ¬X, f.pol)` for the *other* value at a later ballot (`f.b > c.b`)
citing a ballot *below the lock* (`f.pol < c.b`). The amended `LockBreak` clears such a pair when the voter
also signed a quorum-backed re-lock confirm for `¬X` in `(c.b, f.b]` (the exculpation); the **raw**
predicate does not — it reads the pair alone.

**The structural argument (confirmed by the runs).** A leaderless honest voter `w` signs votes only via
`Vote0` (ballot 0, always `pol = −1`; `Ballot.tla`:225–231) and `VoteLater` (ballot ≥ 1;
`Ballot.tla`:277–286). `RawLockBreak(w)` needs `confirm(c.b, X)` and `vote(f.b, ¬X, f.pol)` with
`f.b > c.b` and `f.pol < c.b`.

- The breaking vote cannot be a `Vote0` (`f.b = 0` cannot exceed `c.b ≥ 0`), so it is a `VoteLater`, whose
  value is `seenV[w]` and whose citation is `f.pol = seenB[w]` at signing time.
- `Confirm` (`Ballot.tla`:238–247) sets `lockB[w] = ballot[w]` and raises `seenB[w]` to the same; `ballot`
  is non-decreasing (`Advance`, `Ballot.tla`:264–269) and `Confirm` fires only at the current ballot, so
  once `w` confirms `X` at `c.b`, `lockB[w] ≥ c.b` forever. `LockBacked` (`Ballot.tla`:412–416) gives
  `seenB[w] ≥ lockB[w] ≥ c.b`, and `seenB` never falls.
- So any later `VoteLater` cites `f.pol = seenB[w] ≥ c.b`, contradicting `f.pol < c.b`. No honest leaderless
  raw pair exists. ∎

Contrast the proposer variant: `FollowProposal` (`Ballot.tla`:307–321) lets an honest voter copy the
proposer's `(¬X, pol)` citation directly, which *can* sit below its lock — the 13.92 defect. Leaderless has
no such action.

**The configs run the leaderless rule (confirmed, not assumed).** Every 13.99 carrier sets
`UseProposerValue == FALSE` (`BallotLiar.tla`:33 — the deferred carrier; `BallotLiarOne.tla`:32,
`BallotTwoLiars.tla`:38, `BallotTwoLiarsNoDouble.tla`:45, `BallotDarkLiar.tla`:28), so `Propose` /
`FollowProposal` / `TimeoutVote` — each guarded on `UseProposer` (`Ballot.tla`:292, 308, 329) — are
disabled, and every later honest vote comes only from `VoteLater`. The structural argument therefore
applies to each carrier as run.

**The new predicates** (`Ballot.tla`, additive — nothing recorded was touched):

- `HonestNeverRawLockBreak` (`Ballot.tla`:524) — `∀ w ∈ HonestVoters : ¬RawLockBreak(w)`. The invariant
  form of the existing probe `ProbeNoHonestRawLockBreak` (`Ballot.tla`:509, same formula): the probe is the
  expected-VIOLATED non-vacuity check on the proposer carrier (an honest raw pair really forms there); this
  is the expected-HOLD invariant on the leaderless carriers (no honest raw pair can form).
- `SplitAttributableRaw` (`Ballot.tla`:531) — at a split, *some* voter shows a same-slot double
  (`SameSlotDouble`, `Ballot.tla`:428–430) or a raw lock break.
- `SplitAttributableToLiarRaw` (`Ballot.tla`:536) — the stronger reading: the raw-attributable voter at a
  split is a **liar**.
- `ProbeNoLiarRawAtSplit` (`Ballot.tla`:678) — the expected-VIOLATED witness: at a no-double over-budget
  split, some liar's raw pair really is present.

**Results.** All runs TLC 2026-12-19, 4 workers, `-deadlock`. Search strengths per the
[summary legend](summary.md).

| Claim tested (plain words) | Result | How searched | Config |
|---|---|---|---|
| Three active honest voters, leaderless, at the cheapest complete bound: no honest voter ever shows the raw pair (`HonestNeverRawLockBreak`), plus `TypeOK`, `SafetyAll` | **holds** | **complete** (295,933 gen / 56,003 distinct / depth 23, 6 s) | `BallotLiarOne` |
| Over budget, full flooded menus: `HonestNeverRawLockBreak`, `SplitAttributableRaw`, `SplitAttributableToLiarRaw` beside the existing must-pass set | **holds** | **complete** (26,515 / 6,757 / depth 16, 4 s — counts byte-identical to the record; pure invariant addition) | `BallotTwoLiars` (13.99 set) |
| **The headline — over budget, no-double menu:** the raw split-attribution the launder defeated under the amended predicate (`SplitAttributableRaw`, `SplitAttributableToLiarRaw`), plus `HonestNeverRawLockBreak` and the regressions | **holds** | **complete** (5,743 / 1,657 / depth 15, 1 s — counts byte-identical to the record) | `BallotTwoLiarsNoDouble` (13.99 set) |
| The raised bound `MaxBallot = 2`, 2 active honest + 1 dark + 1 liar: no honest raw pair (`HonestNeverRawLockBreak`) | **holds** | **complete** (40,563 / 11,753 / depth 22, 6 s — counts byte-identical to the record) | `BallotDarkLiar` (13.99 set) |
| Over budget, no-double split: some liar's raw pair really is present there (`ProbeNoLiarRawAtSplit`) | **VIOLATED — expected** (9-step trace: yes certificate at ballot 0 {B,C,D}, no certificate at ballot 1 {A,C,D}; liars C and D each hold `confirm(0,yes)` + `vote(1,no,−1)` = the raw pair) | witness found (BFS 1,545 gen / 568 distinct, 1 s) | `scratch-BallotNoDoubleRawFault` |
| `MaxBallot = 2`, **three** active honest, leaderless: no honest raw pair at the flip-flop bound | **deferred (argued + carried)** — not agent-runnable (~23 min) | see the deferral below | `BallotLiar` + `HonestNeverRawLockBreak` |

The over-budget split antecedent is reachable (so the two `SplitAttributable*Raw` holds and the
`SplitAttributableToLiarRaw` hold on `BallotTwoLiarsNoDouble` are non-vacuous): `Agreement` fails on this
carrier by design (`scratch-BallotTwoLiarsNoDoubleSplit`, recorded), and `scratch-BallotNoDoubleRawFault`
above makes the liar-raw-pair-at-split witness explicit. The launder split and this witness are the **same
state** (`scratch-BallotNoDoubleLaunder`'s 9-step split, byte-for-byte): where the amended predicate finds
no fault, the raw predicate finds a liar's raw pair.

**The clean trade — stated for the developer as two options.** Over-budget attribution of a lock break is a
**variant choice**; within budget no split occurs in either variant, so the choice only governs behaviour
past the one-third-liar budget (where safety is already lost by design).

- **Leaderless + raw fault** (`RawLockBreak`): honest-safe — `HonestNeverRawLockBreak` holds complete on the
  carriers (`BallotLiarOne`, `BallotTwoLiars`, `BallotTwoLiarsNoDouble`, `BallotDarkLiar`) and is argued
  bound-independent, carrying the one three-active-honest `MaxBallot = 2` case that is deferred. A split over
  budget is attributable to a liar — `SplitAttributableToLiarRaw` holds complete on `BallotTwoLiarsNoDouble`
  (the carrier where the raw pair is the *only* fault), and the liar's raw pair really is present there
  (`scratch-BallotNoDoubleRawFault`). **Price: delay is unbounded** — a lone liar can stall the lift for
  arbitrarily many ballots without ever deciding (the leaderless liveness result, § liveness hypothesis 2;
  `LiveBallotLiarLeaderless`).
- **Proposer + exculpated fault** (`LockBreak`): honest-safe — `HonestNeverFaulted` holds complete (13.96,
  `BallotLiarProposerOne`). **Delay is bounded** to one wasted ballot (13.92 hypothesis 3 amended,
  `LiveBallotLiarProposer3`). **Price: no attribution over budget** — two liars launder their lock breaks and
  a split leaves no convictable fault (`scratch-BallotNoDoubleLaunder`), and no signature-level predicate can
  avoid it (the laundering liar's signatures are byte-identical to the honest re-lock).

So the two honest-safety requirements can each be met, but **honest-safety + bounded delay + over-budget
attribution are not jointly achievable**: the proposer variant buys bounded delay by amending the fault,
which costs attribution; the leaderless variant keeps attribution with the raw fault, which costs bounded
delay. The same-slot double-signature fault (`SameSlotDouble`) is sound in both variants regardless
(`HonestOneFace`), so a careless liar that double-signs is always caught; the trade is only about the
lock-break shape.

**The three-active-honest `MaxBallot = 2` case: deferred, argued, and carried.** The only `MaxBallot = 2`
carrier with three *active* honest voters, leaderless, is `BallotLiar`, whose complete search is ~23 min —
outside the agent-runnable window (the 10-minute output discipline). It was **not** re-run in-ticket. Its
verdict rests on three legs: (a) the structural argument above, which is bound-independent — a re-lock
flip-flop `X → ¬X → X` (the only new behaviour `MaxBallot = 2` opens over `MaxBallot = 1`) cannot help,
because `VoteLater` still cites `seenB ≥ lockB`, so the argument holds unchanged at any bound; (b)
`BallotDarkLiar` gives a *complete* `MaxBallot = 2` leaderless check at **two** active honest voters; (c)
`BallotLiarOne` gives a *complete* **three**-active-honest check at `MaxBallot = 1` (a full single re-lock).
The deferred complete finish is a human/CI batch run: add `HonestNeverRawLockBreak` to `BallotLiar.cfg`'s
`INVARIANTS` list, then `./bin/tlc BallotLiar.tla` (the 13.98 precedent for deferred complete finishes). As
a pure holding-invariant addition it does not change `BallotLiar`'s recorded state graph (35.6 M gen /
6.28 M distinct / depth 32), so the expected outcome is no violation with those counts unchanged.

**No surprises.** Every carrier held and the probe violated, exactly as the structural argument predicted
(the raw predicate here *is* the pre-13.96 `LockBreak`, which held complete on these carriers — runs.md
safety record). Had any carrier *not* held, or the probe *not* violated, the trade would be void and
over-budget attribution unavailable in both variants; that branch did not occur.

**Bearing on the developer's documents** (reported, not edited — `summary.md` and `docs/lift-model.md` are
developer-owned; exact wording proposed in the review handoff): the unqualified claim "every split the model
produces is attributable" (`summary.md` ~287, ~527) now has a precise qualifier — attribution over budget is
a **variant choice**, kept by the leaderless variant (this study) at the cost of unbounded delay, traded
away by the proposer variant (13.96) for bounded delay. Within budget no split occurs in either.

## Configurations (13.99)

- `BallotLiarOne` — `BallotLiar` at `MaxBallot = 1` (3 honest + 1 liar, Q = 3, leaderless, flooded
  vote-and-confirm menu, symmetry over the three honest voters): the cheapest complete three-active-honest
  carrier. Invariants `TypeOK`, `SafetyAll`, `HonestNeverRawLockBreak`.
- `scratch-BallotNoDoubleRawFault` — `ProbeNoLiarRawAtSplit` on `BallotTwoLiarsNoDouble`: the liar's raw pair
  at a no-double split (the mirror of `scratch-BallotNoDoubleLaunder`).
- Changed configs (invariants added, all existing kept; state counts unchanged): `BallotTwoLiars`
  (+`HonestNeverRawLockBreak`, `SplitAttributableRaw`, `SplitAttributableToLiarRaw`), `BallotTwoLiarsNoDouble`
  (same three), `BallotDarkLiar` (+`HonestNeverRawLockBreak`).
- Deferred: `BallotLiar` + `HonestNeverRawLockBreak` at `MaxBallot = 2` (three active honest) — the complete
  finish is the human/CI batch run above.

---

# Nominator liability (13.991): transitive trust that carries its own risk

**Prose only — no model and no runs in this section.** It states the chosen design for letting a party rely on
a voter it has no tally with, written so a reader who has not followed 13.91–13.99 can follow it. The formal
model (13.991.2) and the acceptance sweep (13.991.3) are its evidence and append their results beneath it. It
is the canonical written answer to the parent plan's **question 1** — *what does a nomination promise, and to
whom?* — and it closes out the question left open by § 13.93's "**The nominator (open)**" paragraph and
§ 13.4883's referee finding (`findings/recovery.md`): **who answers for a lying voter?**

**Terms used below.** A **lift** is a chained payment along a line of parties; the **payer** is one end, the
**payee** the other, and the parties between them are **relays**. A **voter** (a **referee** when it sits off
the route) is a party the lift asks to decide the outcome; the whole set of them is the **panel**. The
**proposer** is the party that names the panel. A **split** is the over-budget failure mode where two lying
voters of four make the group emit two contradictory certificates — one "received/commit", one
"expired/void" — so the route settles inconsistently and one honest party ends short (the priced seam,
`GatedOverBudget`, 13.98). **Within budget** means at most one lying voter of four, where — by `BallotLiar`,
complete — no split can form.

## The problem this solves

Group voting on a lift is safe but almost never *available*.

It is **safe**: with four voters and a three-of-four quorum, one lying voter cannot force a split — the first
several-voter design in these findings to survive a liar (`BallotLiar`, complete, 6.28 M states; 13.91).

It is almost never **available** because of A4: a party opens a tally only with someone it trusts, so a party
trusts only its own tally partners, and a panel has to be acceptable to **every** party on the route. On
routes of four or more hops almost no outsider is a tally partner of both ends, so almost no fixed panel
clears. Measured on the realistic profiled population under partners-only trust, split acceptance is **4.5 %**
for a fixed `3-of-4` panel and **21.8 %** for `all-participants` — the same 21.8 % a single referee reaches
(debate § 5). Group voting buys a safety property that almost no real route can actually use.

The two escapes already on the table were both unattractive. **Give up group voting** — and lose the
one-liar-of-four safety. Or **add a recognised-hub tier** — let parties also accept a handful of
well-connected "notary" nodes as voters, tally or not — which concentrates every lift on the same few hubs,
lets two colluding hubs break every lift they sit on, and exposes route membership to those hubs (the
recommendation's open problems; `ballot-voting-recommendation.md`).

Plain **two-hop trust** — "trust my partner's partner" — was ruled out for a sound reason (debate § 5,
*Decided: no*). A tally **caps and owns** its risk: a party chose its partner and chose the credit limit, so
the worst a partner can do is bounded and lands where the party knowingly accepted it (C4). A voter a party
has *no* tally with can cost it value with no limit and no recourse, and nothing ties the partner who
suggested that voter to the harm. Transitive *trust* breaks the model. What follows keeps the **reach** of
two-hop trust while keeping the **risk** where A4 and C4 require it.

## The chosen shape: nomination is a bond that rides the route tallies

A nomination is **not** a vouch — not "trust my friend". It is a **bond** — "I will pay for my friend's
mistakes" — and the bond travels pairwise along the route, the way credit already does. Four rules.

**1. Who may nominate, and what it promises.** The proposer names the panel (R17: participants may nominate
voters as the route forms). By default the proposer is the **payee** — matching the single-referee precedent,
where under candidate 2 the payee *is* the nominator (§ 13.93's "nominator (open)" paragraph; `Recovery.tla`'s
`Nominator` map). The proposer may name **only voters it holds a tally with.** By nominating a panel, the
proposer promises — along the route — to make whole any route party that panel leaves short.

**2. The guarantee rides the route tallies, back-to-back.** When each party promises the lift, it extends to
its route neighbour *on the side away from the proposer* a guarantee: "if the panel splits this lift and
leaves you short, I cover it." That same party is itself covered by the identical guarantee from its route
neighbour *on the side toward the proposer*. So the guarantee is a chain of back-to-back promises laid over
the route tallies, and **every party's guarantee counterparty is one of its own two route-tally neighbours** —
a party it already extends credit to and already trusts. An honest intermediary takes on no net-new
counterparty and no net exposure: what it promises outward (away from the proposer) is exactly covered by what
it holds inward (toward the proposer). The risk does not vanish — it flows along the chain and **collects at
the proposer**, the one party that holds no inward guarantee.

**3. Trust stays rooted in each party's own tallies (A4 holds).** Because a party's guarantee counterparty is
its own tally neighbour, **no party need trust the voters at all** — it needs only the guarantee from the
partner it already trusts. This is the whole point, and the crux of the design: it delivers the *reach* of
two-hop trust (a party can rely on a voter it has no relationship with) without the *transitive trust* the
debate ruled out (the party is not trusting the stranger — it is trusting its own partner's bond). A4 is
satisfied exactly as before: every trust relationship a party leans on is still one of its own tallies.

**4. Liability and recovery on a split.** A split is over-budget behaviour — two lying voters of four, past
the budget where safety is guaranteed. The group emits two conflicting certificates and one honest relay ends
exactly one unit short (the seam; on route ⟨A,B,C,D⟩ the `GatedOverBudget` witness comes to rest A 0,
**B −1**, C 0, D +1; 13.98). On a **provable split** the harmed party claims up the guarantee chain toward the
proposer — each hop a charge-back along an existing route tally, settled by the valid chits already in hand
(A21: honest parties reach the same view of the facts, and valid chits carry the cost back toward the
offender). The proposer, once the cost reaches it, recovers from the **specific** cheating voter along its own
tally with that voter — *when the cheat is attributable*. Whether that last step is possible is the sharp
point, next.

## Enforceability: honest parties made whole in both variants; voter recovery only leaderless

Two different proofs are at play, and they are not equally strong. This is the answer to the parent plan's
**question 2** — *does liability force the leaderless variant?* — and the answer is **no**.

**Making an honest party whole needs only that the two conflicting certificates be *verifiable*** — not that
any voter be convicted. Each certificate is self-proving on its face (`ConfirmsImplyQuorum`, **complete even at
two liars**; 13.91), so once a split exists the harmed party shows its guarantor the two certificates and
proves it settled short, without naming which voter lied. This does **not** rest on fault attribution — and
must not, because `SplitAttributable` ("some voter is at fault") is itself *violated* over budget under the
proposer variant's exculpation clause, where two liars launder the split (`scratch-BallotNoDoubleLaunder`,
13.96). So the guarantee chain works under the **proposer variant too, with its bounded delay** (13.96): no
per-voter fault is needed anywhere along the chain.

**Pushing the residual onto the specific cheating voter needs per-voter attribution** — that some voter's
signatures convict *it* of the double vote. That is `SplitAttributableToLiarRaw`, which holds in the
**leaderless variant only** (13.99). In the proposer variant two liars can *launder* the split: their
signatures at the seam are byte-identical to an honest re-lock, so no signature-level predicate can convict
them (13.96, `scratch-BallotNoDoubleLaunder`). There the chain still makes every honest party whole, but the
cost reaches the proposer and **stops** — there is no convictable voter to pass it to, so the **proposer bears
the residual.**

That residual is not a defect; it is the **incentive**. A proposer that must bear the cost of its panel's
splits will nominate only voters it would stand behind — the same discipline a referee's nominator already
accepts in the single-referee study, where the honest nominator bears the −1 (`NominatorBears`,
`RecoveryReferee`, § 13.4883; C6: a referee "answers only to its reputation and to whoever nominated it").

So liability forces the leaderless variant **only if** the design additionally insists the loss come to rest
on the cheat rather than on the proposer. If the proposer bearing a laundered split's residual is acceptable —
and it is the party that chose the panel — then the proposer variant's bounded delay is available, and
honest-whole still holds. 13.991.2 checks both readings.

Both legs are **arguments over the existing abstract value layer**: no composed model yet runs ballots,
balances, and guarantee chits together (the standing 13.93/13.98 caveat). So *that every honest, non-nominating
party nets to whole and the residual lands only on the proposer* is the claim 13.991.2 must establish — not a
result already in hand. What is already run is narrower and is cited above: the one-unit `GatedOverBudget` seam
(13.98), the self-proving certificates (`ConfirmsImplyQuorum`, 13.91), and the per-voter attribution split
between the variants (13.96 / 13.99).

## Is this just "payee decides" under another name?

Partly, and it is worth saying plainly. When the proposer is the payee and names a panel it controls, it does
effectively control the outcome: a quorum of its own voters can certify whatever it wants. In that case group
voting adds no safety over plain "payee decides" — the panel is the payee's puppet.

What the bond changes is the **externality**. Under plain payee-decides, a dishonest payee can split the lift
and leave an honest relay holding the one-unit loss with no recourse — the payee keeps the upside and an
honest stranger eats the downside. Under the bond, the chain charges every unit of that harm back to the
proposer: it **cannot profit from a split and cannot externalise it.** So the shape is **payee-decides *plus* a
proposer bonded for the outcome** — a real, reportable difference, not an alias.

And when the panel is *not* the proposer's puppets — genuinely independent voters it merely named — group
voting's one-liar-of-four safety is bought on top, at no cost to the trust model. The bond is what makes an
independent panel *reachable* (parties accept it because they rely on their own partner's guarantee, not on
the strangers); the independence is then what buys the safety.

## Edge cases and interactions

- **Proposer identity is a parameter.** This note fixes proposer = payee by default (the single-referee
  precedent). The mirror — payer-as-proposer, with the guarantee chain running the other way — is equally
  well-formed; 13.991.3 sweeps both. The only structural requirement is that the proposer be a route
  *endpoint* (see the next point).

- **The intermediary-nets-zero claim is checkable, not merely asserted.** Each honest relay has exactly two
  route-tally neighbours. Its **inward** guarantee (from the neighbour toward the proposer) and its
  **outward** guarantee (to the neighbour away from the proposer) are held with those two neighbours, and with
  no one else. On a split the relay collects on the inward one and pays out on the outward one, so its net
  guarantee balance is zero. 13.991.2's value question is precisely whether the model bears this out — whether
  every honest, non-nominating party ends whole.

- **Proposer-not-an-endpoint is out of scope here.** If a future design lets a *middle* party propose, the
  guarantee chain has two arms — one running to each end — and the back-to-back argument has to be restated for
  a party that holds *two* inward guarantees. This note covers only the **endpoint-proposer** case; the
  middle-proposer case is flagged **unmodelled**.

- **Within budget the bond is dormant.** With at most one lying voter of four, no split can form, so no party
  is ever left short, so no guarantee ever fires and no charge-back ever happens. The bond is a standing
  *promise*, not a standing *cost*: it adds nothing to the ordinary cost of a lift until the budget is
  exceeded. It is not a per-lift fee.

## Open questions handed to the evidence tickets

- **Value (→ 13.991.2).** Does billing the proposer leave every honest, non-nominating party whole over
  budget? And does the unit come to rest on the proposer (proposer variant) or on the specific voter
  (leaderless variant)?

- **Caps (→ 13.991.2).** Is the proposer's worst-case exposure exactly one lift-amount, or can a longer route
  — or a non-contiguous split with two seams — multiply it? The answer sets how much credit a proposer must
  reserve before it may nominate a panel.

- **Availability (→ 13.991.3).** Under nomination-backed trust, acceptance depends on the *proposer's* tally
  degree, not on every party's neighbourhood simultaneously. Measure split acceptance at 4–6 hops and the
  resulting voter concentration, against partners-only, partners-of-partners, and the recognised-hub tier.

- **Sybil (reported here, not resolved).** Nomination requires a *real* tally between the proposer and each
  voter it names, and the proposer's exposure is capped by its own tally limits, so a puppet panel costs the
  proposer real reserved credit — the same Sybil resistance the rest of the system already has (a fake
  identity is only as useful as the real tallies standing behind it). The formal model's dishonest-proposer
  probe (13.991.2) is the check; nothing new is opened here.

- **Privacy (unchanged; cross-reference only).** `Vote0` still needs the complete promise set, so voters still
  see route membership (debate § 3). Nomination-backed trust does not change this either way, and opens no new
  work item — the existing debate note stands.

## The liability chit, checked (13.991.2)

The formal evidence for the section above (parent questions 2–4): `GatedLiability.tla` (new, `EXTENDS
GatedBalance`) adds the guarantee chain and the recovery leg to the 13.98 certificate-gated value layer, and
re-asks "who is short now?" on the exact carrier that priced the seam (`GatedOverBudget`). All runs in
[runs.md](runs.md) § 13.991.2.

**The model shape.** The guarantee chain is one monotone per-tally chit, `liab` — `Recovery.tla`'s `recov`
construction with its direction swapped. Attaching `liab` to a committed route tally zeroes its value effect,
which *is* the guarantee payment on that tally: the receiver (the neighbour on the proposer's side) hands the
unit back to the giver. A settled-short honest party attaches the chit to its own committed giving tally; that
makes it whole and moves the −1 one hop proposer-ward, so the charge waves toward the proposer — Recovery's
wave pointed the other way — and stops at a party that is no longer short or at the proposer, which holds no
inward guarantee (`Recovery.tla`'s `Nominator`/`BoundaryPos` anchoring — "the harm lands at the nominator's
position" — restated as a chain terminus; the literal `AttachRecovery` machinery cannot carry it, because under
the certificate oracle no equivocation face is ever produced). The licence is the *certificate pair*
(`received ∧ expired`, each self-proving) plus the claimant's own settled shortfall — no per-voter fault
anywhere along the chain, as the design note requires. The panel is one explicit voter `V` nominated by the
payee/proposer `D`; the `{D,V}` tally is carried as a second monotone chit, `vrecov` (one unit `V`→`D`), gated
on an `Attributable` switch that mirrors `SplitAttributableToLiarRaw` (13.99): on in the leaderless variant,
off in the proposer variant, where the launder (13.96) convicts nobody.

**Question 2 — does billing the proposer leave every honest, non-nominating party whole over budget? Yes
(as far as searched).** `NoHonestShortLiable` — once every tally is settled and no claim is outstanding, no
honest party other than the nominator ends below its bargain, *over budget included* — holds in both
over-budget configs (bounded BFS to a depth-21 frontier, ~140 M generated / ~22 M distinct each, plus
depth-80 simulation; the complete finish is deferred to CI like every Gated* over-budget green). The chain
guarantee repairs the `GatedOverBudget` seam: the same carrier whose mixed terminal left B at −1 now ends with
every honest non-nominator at or above its intention.

**Question 3 — where does the unit come to rest? Proposer variant: on the proposer. Leaderless variant: on
the cheating voter.** `NominatorBearsResidual`: at the fully-charged terminal with no recovery leg run, the
nominator ends *exactly one unit* below its bargain (witness `scratch-GatedLiabilityResidualProbe`, 17 steps:
tallies void/void/commit, `liab` on {C,D}; balances A 0, B 0, C 0, D 0 against D's intended +1 — the direct
analogue of `RecoveryReferee`'s `NominatorBears`). `CheatRecovered`: in the leaderless config the nominator
passes the unit on — after `vrecov` the nominator is whole and `V` ends at −1 (witness
`scratch-GatedLiabilityRecoveredProbe`, 18 steps). Within budget the bond is **dormant**: `LiabilityDormant`
holds in the within-budget config — no chit ever fires, because the licence needs both certificates and
`AgreementGated` forbids exactly that — so the bond adds no per-lift cost, as the design note claims.

**Question 4 — the cap. One lift-unit at L = 4, checked; ⌈(L−2)/2⌉ units on longer routes, extrapolated — not
one.** `LiabilityWithinCap` (a state invariant, not just a terminal claim) holds in every config: the
nominator is never more than one unit below its bargain at L = 4. The non-contiguous split
(commit/void/commit) *is* reachable at L = 4 and does not break the cap: it has two commit-void boundaries but
still only one short party (C), while B keeps a one-unit *windfall* — the payer's unit, which no guarantee
claws back because nobody is short by it. The general bound does **not** stay at one: a relay is short exactly
when its payer-side tally voided while its payee-side one committed, two consecutive relays cannot both
satisfy that (they share the middle tally), so simultaneous shorts form an independent set among the L−2
relays — worst case ⌈(L−2)/2⌉ units, reachable from L = 5 up (void/commit/void/commit leaves two relays short
at once; windfall parties sitting between a short relay and the proposer absorb part of the charge, so the
proposer's *net* exposure can be less, but the reserve must cover the worst case). **This k-unit bound is an
argument, not a run** — the 4-party carrier cannot exhibit it — so: a proposer must reserve ⌈(L−2)/2⌉
lift-amounts for a route of L parties, established by model check only at L = 4 (k = 1) and by the
independent-set argument beyond.

**The dishonest proposer cannot profit.** `NominatorNeverAhead` — `BalGL(D) ≤ Intended(D)` in *every reachable
state*, both variants — holds. A proposer colluding with its own panel is exactly the `OverBudget` oracle
nondeterminism (the two liars are its puppets, and `GLNext` gives D no further action), so the pin says:
engineering a split never nets the proposer more than honest completion, and once the chain charges it,
exactly one unit less. The Sybil note in the design section stands: a puppet panel costs real reserved credit
and returns nothing.

**Found while modelling, parked as tripwires:**

- **The recovery leg needs capacity on the voter tally.** `vrecov` assumes the `{D,V}` tally has room for the
  charge; an exhausted nominator↔voter tally leaves the residual stuck at the nominator *even in the
  leaderless variant*. Folded into the cap: the nominator must reserve on **both** its route tally and its
  voter tally before nominating (NOTE at the `vrecov` declaration in `GatedLiability.tla`).
- **The windfall is real and uncompensated.** In every non-contiguous terminal some relay ends *above* its
  bargain with the payer's unit while the proposer pays the short relay's unit; the guarantee chain makes the
  short whole but moves no value off the windfall party. Fine now (no honest party is short; the proposer
  chose the panel); if a future design wants the windfall clawed back toward the proposer, that is a new chit
  direction, not this one.

**Standing limits.** Same carrier and same abstractions as 13.98: the certificate pair is read god's-eye (the
`GatedBalance` NOTE); `V` is a value-layer counterparty only — its voting stays abstracted inside the oracle,
so "the panel" has no explicit members beyond the one recovery counterparty; proposer = payee (the exemptions
are by the nominator's *name*, so a proposer ≠ payee config stays meaningful, but none is run); the
middle-proposer case stays unmodelled, per the design note. The three headline configs are bounded + simulation
with the complete finish deferred to CI (runs.md); the six witnesses are complete BFS to the hit.

# Nominator liability: bonding against stalls (13.992): paying for a panel that goes silent

**Prose only — no model and no runs in this section.** § 13.991 made the proposer pay when its panel *lies*
and the route *splits*. This section makes the proposer pay when its panel *goes silent* and the route
*stalls* — a different harm that the split bond does nothing about. It is written so a reader who has not
followed 13.91–13.991 can follow it. The formal model (13.992.2) and the stall-column re-read of the
acceptance sweep (13.992.3) are its evidence and append their results beneath it; the user-facing explainer
update is 13.992.4. It is the canonical written answer, for the *stall* bond, to the same four questions
§ 13.991 answered for the *split* bond: its **shape**, its **licence** (what proves a claim), its **cap**, and
which **ballot variant** it forces.

**Terms used below** (building on § 13.991's terms, restated where they matter). A **lift** is a chained
payment along a line of parties; the **payer** and **payee** are its two ends, the **relays** are the parties
between them, and the route is written ⟨A, B, C, D⟩ with **L** the number of parties on it. A **voter** is a
party the lift asks to decide the outcome; the whole set is the **panel**; the **proposer** (by default the
payee) is the party that names the panel and bonds for it. The panel decides by emitting a self-proving
**certificate** — *received* (the payee committed in time, so tallies may commit) or *expired* (the deadline
passed with no commit, so tallies may release). A **split** is the over-budget failure where two lying voters
of four make *both* certificates exist, so the route settles inconsistently and one honest party ends short
(the seam the split bond repairs; `GatedOverBudget`, 13.98). New here:

- **Stall** — the panel emits *neither* certificate (neither *received* nor *expired*). Nothing settles, so no
  value moves, but every route party goes on holding the credit it reserved for the lift until the stall ends.
- **Holding window** — the span, from the moment the panel first falls silent to the moment a party stops
  reserving credit for the stuck chit, over which that party is kept out of its own credit.
- **Stall rate** — the price per unit of (logical) time at which held credit is compensated. It is a term of
  the lift (R17), not a protocol constant; its unit of value is itself a parameter this design does not fix.
- **Stall compensation** — what a party is owed for a holding window: its stall rate times the window's length.
- **Unreserve** (lift-model H1) — a party stops holding capacity for the stuck chit, accepting that a late
  commit may push its balance past its own `Bound` for a while. Unreserving ends that party's holding window.
- **Give-up attestation** — the signed ballot facts a voter already produces when its deadline passes and it
  moves to the next ballot: "by my ballot `b` I had seen no deciding certificate." These are the positive
  signatures a stall claim is built from.
- **Rebuttable claim** — a claim that stands unless a specific counter-fact is produced. The stall claim is
  rebuttable (by a certificate); it is **not** a settlement of the lift and never decides the lift itself.

## Why a second bond — what a stall costs that a split does not

A split and a stall are the two ways a panel can hurt the route, and they hurt it in opposite coin.

A **split** moves value wrongly: both certificates exist, the route settles inconsistently, and one honest
relay is left exactly one unit short — a **one-off** loss of a fixed size, charged back to the proposer by the
split bond. A **stall** moves no value at all. With neither certificate, no tally settles (design (c): a tally
commits only on *received*, releases only on *expired*), so — in lift-model C6's words — a stalled panel
"cannot take value." What it *can* do, also C6, is "hold everyone's credit indefinitely": every party on the
route has reserved capacity for this lift and must keep reserving it for as long as the panel stays silent.
That is a cost too — the party cannot use that credit elsewhere — but it is a **rate over time**, not a unit,
and it grows the longer the silence lasts (C6, and the H1 "credit held while pending" note). The split bond
is sized and shaped for a one-off unit and does nothing for a cost that accrues. Closing that gap is this
section.

## Q1 — Shape: the harm is a rate, so the bond is a rate

**The bond accrues per unit of time, and is owed to every route party except the proposer.** Where the split
bond pays one fixed unit to the one short party, the stall bond pays each still-holding party its **stall
compensation** — its **stall rate** times its **holding window**. On a route of L parties that is `L − 1`
parties owed (everyone but the proposer, which bears the cost rather than collecting it).

**The rate is a term of the lift, not a protocol constant.** Each party agrees the stall rate when it promises
the lift, carried in the lift's terms the same way credit limits and the other trading variables are (R17;
R18: each participant judges the terms before promising). Stating it as a per-lift term — rather than deriving
it or fixing it in the protocol — is what makes the proposer's exposure *knowable before it nominates*, which
is what Q3's reserve rule needs. How a party prices its own held credit, and in what unit of value, is left to
the party and the terms; this design fixes only that a rate exists and is agreed up front.

**It rides the route tallies back-to-back, inward toward the proposer — the same chain shape as the split
bond, so trust stays in each party's own tallies (A4).** Each party claims its stall compensation from its
**inward** neighbour, the one toward the proposer; that neighbour claims its *own* compensation plus the
pass-through of everyone further out, from *its* inward neighbour; and so on until the wave reaches the
proposer, which holds no inward guarantee and so pays the whole sum. As in § 13.991, every party's only
counterparty is one of its two route-tally neighbours — a partner it already trusts — so no party ever has to
trust the voters or any stranger (A4 unchanged, C4 respected).

**The wave is additive, not cancelling — a relay keeps its own compensation.** This is the one place the stall
bond's accounting differs from the split bond's, and it is worth stating exactly because the direction is easy
to get backwards (the § 13.991 sign-error check). On a split, only *one* relay is genuinely short; a relay
between it and the proposer collects on its inward guarantee and pays out the identical amount on its outward
guarantee, netting to its bargain of **zero** — it is a conduit. On a stall, *every* party is genuinely harmed
(all of them hold credit), so a relay is not a mere conduit: its inward charge equals what it must pay outward
(the pass-through of the parties further from the proposer) **plus** its own compensation, so after it pays
outward it **keeps exactly its own**. The sum therefore *grows* as it waves inward — additive — and terminates
in full at the proposer. "Every honest, non-proposer party ends compensated for exactly its own holding, and
the proposer bears the total" is the stall analogue of § 13.991's "intermediary nets zero," and the property
the formal model (13.992.2) is asked to check.

**What bounds the rate is H1 unreserve, not a second payment.** A rate with no end is an unbounded cost, which
no reserve can cover. The bound is lift-model **H1**: after a deadline, a still-holding party may **unreserve**
— stop holding capacity for the stuck chit, accepting that a late commit may push its balance past its own
`Bound` for a while, a risk it chooses for itself like any trading-variable change. Unreserving closes that
party's **holding window**, so the bond pays the rate only from stall-onset to the unreserve deadline, not
forever. **H1 is provisional and unmodelled** (lift-model § "Healing a broken lift" is marked *Provisional*;
the `GatedBalance` H1 note records that reserved capacity is not modelled anywhere in these findings). This
section therefore names H1 as the mechanism that makes the exposure finite but treats it as an **assumption**:
it does **not** design or implement unreserve or secession, which stay out of scope.

## Q2 — Licence: a give-up attestation, rebuttable by any certificate

A split proves itself: the two conflicting certificates are self-proving, so the split bond's claim needs no
trusted witness. A stall has no such proof, because **a stall is the *absence* of a certificate**, and nothing
in this system settles on an absence — C9 ("no party can safely conclude a lift is void from silence or from
its deadline passing"), and the rule-set principle that facts only accumulate and *absence is agreed, never
tested* (lift-rules § "Facts form a set"). So the stall bond is built to avoid ever testing an absence.

**The stall bond is not a settlement of the lift.** The lift still settles only by certificate (design (c),
unchanged); the stall claim is a **separate, rebuttable side-claim** on one bilateral tally, and it never
decides the lift. This keeps the two mechanisms cleanly apart: the certificate decides the lift, the claim
compensates for delay.

**The claim is a signed give-up attestation.** A claimant does not assert "no certificate exists" (an untestable
absence). It presents its own **give-up attestation** — the positive ballot facts it already signs when a
deadline passes and it advances: "by my ballot `b` I had seen no deciding certificate" (the ordinary give-up /
advance facts the ballot machinery emits, 13.91/13.92). Every test stays a **presence** test over signed facts,
never a raw absence, exactly as C9 and the rule-set language require.

**The inward guarantor rebuts by producing a certificate at a ballot ≤ `b`.** The claim is **rebuttable**: the
party being claimed against can defeat it by showing *either* certificate dated at a ballot no later than `b`.
If it can, the lift was *decided*, not stalled, through ballot `b` — the claim is void, and that same
certificate settles the lift normally. "Later" here is the ballot's **logical clock, not wall-clock time**: a
certificate at ballot **≤ `b`** rebuts a claim scoped to ballot `b`; a certificate at ballot **> `b`** does
**not**, because the stall up to `b` genuinely happened and the compensation for that elapsed window stands.

**A late certificate settles the lift but does not refund the delay.** Whenever a certificate eventually
appears, the lift chit settles by it (C8: a lift's outcome is fixed the moment it exists in signatures; C9:
only evidence settles). That happens **orthogonally** to any compensation already paid: a delay that actually
occurred is not un-occurred by a late commit, so there is **no refund** of stall compensation and therefore no
refund or reversal machinery to design. Compensation pays for time out of credit; the certificate decides the
money; the two do not interact.

**Safety against a withholding guarantor.** A guarantor that *holds* a ≤ `b` certificate to avoid paying gains
nothing: withholding it only forfeits the free rebuttal and leaves the guarantor owing the stall compensation.
Producing the certificate is always at least as good for it, so withholding is never profitable.

**Safety against a hiding claimant, and the one residual limit.** A claimant that files a give-up attestation
while itself holding a ≤ `b` certificate — and later relies on that certificate — has produced two facts that
contradict each other: provable fraud, which reverses the payment. The only case left is a claimant that hides
a certificate the guarantor *genuinely never received*. That is not new to the stall bond: it is the same
**per-party delivery (god's-eye) limit** design (c) already carries — the `GatedBalance` module header records
that a configuration where certificate *delivery schedules differ per party* (a withheld or stale certificate)
is out of scope and would need the facts moved into the signature layer. Here, as there, the harm lands inside
one bilateral tally the guarantor itself chose (A4/C4), and is recorded as a documented limit, not solved.

## Q3 — Cap and reserve: a bounded pot, never drawn together with the split pot

**The proposer's worst-case stall exposure is `rate × deadline × (L − 1)`.** The rate comes from the lift
terms (Q1), the deadline is the H1 unreserve deadline (Q1), and `L − 1` is the number of parties owed. With no
deadline the product is unbounded and no reserve could cover it — which is precisely why H1 is load-bearing
here: it is the term that makes the cap finite.

**A split and a stall are disjoint outcomes of the same lift, so the proposer never pays both for one lift.**
A split is *received ∧ expired* (both certificates); a stall is *¬received ∧ ¬expired* (neither). The two
certificate-oracle states are mutually exclusive, so a single lift is at most one of them. The proposer
therefore holds **two separate reserve pots in different denominations** — the split reserve of
⌈(L − 2)/2⌉ *lift-units* (§ 13.991.2) and the stall reserve of `rate × deadline × (L − 1)` *rate-units* — but
it **draws at most one per lift.** State it as "one reserve or two": both pots are held before nominating,
but only one can ever be spent on any given lift.

**No voter-tally draw for a stall.** The split bond's optional recovery leg needs room on the proposer↔voter
tally to push a convicted voter's unit back to it (§ 13.991.2). A stall is unattributable (Q4) — there is no
convictable voter — so there is **no recovery leg** for a stall, and the proposer's voter tally is not drawn
on for stalls at all.

## Q4 — Variant: the stall bond forces the proposer variant (the split bond's trade reverses)

§ 13.991 found that the *split* bond does **not** force a choice between the leaderless and proposer ballot
variants: honest parties are made whole in both, and the variant matters only for whether a convicted voter
can be made to bear the residual. The *stall* bond reverses that trade. **With a stall bond, the proposer
variant is the only viable one** — and the reason is written directly into the 13.92 liveness runs.

**Leaderless is non-viable with a stall bond.** In the leaderless variant a *single* lying voter can hold the
lift open **without any bound and without leaving provable fault** (`LiveBallotLiarLeaderless`: the one-liar
stall where `LiarNoFault` held, and the unbounded version argued from a sustainable period-2 reveal schedule).
A single liar is *within* what safety tolerates (the budget is one liar), yet here it produces an unbounded
stall. A stall bond would then fire on **ordinary, in-budget one-liar behaviour**, and — because the delay is
unattributable (C9) — its cost could **never** be charged to a voter. A bond that routinely fires on tolerated
behaviour and can convict no one is not a workable bond.

**The proposer variant bounds a single liar to a few wasted ballots, not a stall.** In the proposer variant
one liar can at worst **waste** a bounded number of ballots — one wasted ballot per well-timed reveal — after
which the next ballot led by an honest proposer decides (`LiveBallotLiarProposer`, refuted-and-amended: the
first honest-proposer ballot can be wasted, but the next one decides). A *true* stall under the proposer
variant needs **two silent voters of four** (`LiveBallotDarkQuorum`: two dark voters stall everyone, C6) —
which is **over the stall budget** (`n − Q = 1` for `3-of-4`). So within budget the stall bond is **dormant**,
and it fires only when the panel is over budget, exactly as a bond should.

**The stall cost is a pure proposer residual, and that is the incentive.** A stall is silence, and silence is
unattributable (C9) — a dark-voter stall convicts no one, and even a leaderless single-liar stall leaves no
fault to prove. So, just like a laundered split's residual in § 13.991, the stall cost reaches the proposer
and **stops there**: it can be passed to no voter. That is acceptable, and intended, as the incentive. A panel
that stalls is one whose picker chose two or more voters that then went silent; the proposer bears the delay
it imposed on everyone by that choice, and will nominate only voters it would stand behind. This is the same
discipline as the split residual (§ 13.991) and consistent with the proposer-by-default choice the design
already carries (§ 13.991, where the proposer is the payee by default; the ballot-voting candidate it rests
on is § 13.94).

## Edge cases and interactions

- **Split and stall are disjoint per lift.** The two reserves are held together but never drawn together: a
  lift is *received ∧ expired* (split) or *¬received ∧ ¬expired* (stall), never both. Nothing in this design
  lets the proposer be charged for both a split and a stall on one lift.

- **The wave is additive, not cancelling — get the direction right.** A relay claims on its **inward**
  guarantee (from the neighbour toward the proposer) and pays on its **outward** one (to the neighbour away
  from the proposer). On a stall its inward charge is its outward pass-through **plus** its own compensation,
  so after paying outward it keeps its own. A relay with *both* neighbours stalled and claiming still keeps
  only its own compensation and passes the rest inward; it does not net to zero as in the split case. This is
  the § 13.991 sign-error check, re-run for an additive wave.

- **A late certificate after compensation is paid changes nothing about the compensation.** A certificate at
  ballot ≤ `b` rebuts the claim before it pays; a certificate at ballot > `b` arrives too late to rebut and
  does not claw back compensation for a delay that already occurred. The lift chit settles by that late
  certificate orthogonally (C8/C9) — there is no refund wave.

- **Withholding guarantor, hiding claimant, and the one god's-eye limit.** Withholding a ≤ `b` certificate
  only forfeits the free rebuttal and costs the guarantor the payment. A claimant that hides a certificate it
  later relies on commits provable, reversible fraud. The residual case — a claimant hides a certificate the
  guarantor truly never received — is the pre-existing per-party-delivery limit of design (c) (the
  `GatedBalance` delivery note), landing inside a tally the guarantor chose; it is documented, not solved
  here.

- **Within budget the bond is dormant.** Under the proposer variant, one or fewer silent or lying voters of
  four never produces a stall (only a few wasted ballots at most), so no holding window accrues and no
  compensation is ever owed. The stall bond, like the split bond, is a standing *promise* that adds nothing to
  the cost of an ordinary lift — it is not a per-lift fee.

- **Proposer-not-an-endpoint stays unmodelled.** As with the split bond (§ 13.991), the guarantee chain is
  argued only for a proposer at a route *endpoint*. A middle proposer would make the chain into two arms, one
  toward each end, and both the additive-wave accounting and the cap would need restating for a party holding
  two inward guarantees. This note covers only the endpoint-proposer case.

- **H1 is an assumption, not something this design builds.** The cap rests entirely on the unreserve deadline
  existing and being honoured. Unreserve and secession as protocol mechanisms are out of scope (lift-model
  § "Healing a broken lift" is provisional); if H1 does not hold, the stall exposure is unbounded and the
  reserve rule has nothing finite to reserve against.

- **The rate's denomination is a parameter.** This section does not fix how a party prices a unit of held
  credit, nor in what unit of value the rate is quoted. It fixes only that the rate is a term of the lift,
  agreed before promising, from which the proposer's worst-case exposure is computable.

## Open questions handed to the evidence tickets

- **Value and cap (→ 13.992.2, formal).** Does charging the proposer leave every honest, non-proposer party
  compensated for exactly its own holding window, with the additive wave terminating in full at the proposer?
  And is the worst-case exposure exactly `rate × deadline × (L − 1)`, or can a route shape multiply it? These
  are the stall analogues of § 13.991.2's value and cap questions, to be checked on a carrier that models the
  stall oracle state (neither certificate) and the per-party holding window.

- **Availability (→ 13.992.3, simulator).** The acceptance sweep's `stall` column (nomination-backed trust)
  already counts bonded voters as trusted against stalls — that is, it *assumes* this bond. 13.992.3 re-reads
  that column now that the bond is designed, confirming the assumption it was computed under is the one written
  here, and reporting the `stall`-test acceptance it yields.

- **User-facing synthesis and owner wording (→ 13.992.4).** The plain-language explainer
  (`docs/nominator-liability.md`) currently lists "A stalled payment is not covered" as a known gap and marks
  "Stall is not bonded" under *What is not yet established*. 13.992.4 synthesises this section into that
  explainer and proposes any owner-facing wording; this note adds only the forward pointer.

Forward pointer: the formal results for the stall bond (13.992.2) and the stall-column re-read (13.992.3)
append their evidence beneath this section, as § 13.991.2 and § 13.991.3 did for the split bond; and the
"Stall is not bonded" / "A stalled payment is not covered" items in `docs/nominator-liability.md` are resolved
by the explainer update (13.992.4).

## The stall bond, checked (13.992.2)

The formal evidence for the section above (Q1–Q4): `GatedStall.tla` (new, `EXTENDS GatedLiability`) adds a
bounded logical clock, the H1 unreserve flag and the stall-compensation chit to the 13.991.2 liability layer,
and checks the value claims on the same four-party carrier. Like 13.93 and 13.991.2 the evidence is **two
halves joined by a stated argument**, because no single model composes ballots + balances + a bounded clock +
guarantee chits — the abstract certificate oracle has no voters in it to go dark. Half A (new runs) checks the
*value* claims over an abstract stall oracle; Half B (no new runs) reads *who can cause a stall* — and which
ballot variant survives the bond — off the existing 13.92 liveness runs. All runs in [runs.md](runs.md)
§ 13.992.2.

**The model shape.** Three additions over `GatedLiability`:

- **A bounded logical clock.** Every config re-enables the inherited clock (dead since 13.98:
  `TimeLimitValue = 0` killed `Tick`) with `TimeLimit = Dl = 2` ticks, `Dl` being the H1 unreserve deadline.
  The clock is logical (ballot/exchange time, C11), and the bound is a model bound, not a protocol claim: the
  clock stops at the deadline, so every holding window is exactly `Dl` ticks — H1 ("a party unreserves at the
  deadline, ending its accrual") is built into the bound as an assumption, exactly as the design section
  treats it.
- **The stall oracle is a switch, `PanelDark`** — needed because a safety model cannot tell "the panel has not
  decided *yet*" from "the panel can *never* decide": the oracle's two certificate actions are
  nondeterministic disjuncts, so "no certificate at the deadline" is reachable even within budget (the oracle
  simply has not fired), and a licence reading that bare state would charge a merely-slow panel in the
  within-budget config. The distinction is liveness — Half B's content — imported as a switch the way
  `OverBudget` imports `TimekeeperTwoLiars`: `PanelDark` is the `LiveBallotDarkQuorum` fact (two dark voters
  of four leave no 3-of-4 quorum on either side, so *neither* certificate can ever assemble), under which both
  certificate actions decline, nothing ever settles, and the licence is god's-eye like the certificates
  themselves: `StallProven == PanelDark ∧ (now ≥ Dl) ∧ ¬received ∧ ¬expired`. Note the dark quorum is a
  *different* over-budget fault than `OverBudget`'s two liars: two liars make both certificates (the split), a
  dark quorum makes neither (the stall).
- **The two stall variables, both monotone.** `sliab` — the stall-compensation chit, per route tally, an
  accrued *amount* (rate 1 per tick) rather than `liab`'s boolean: `sliab[e]` is how much compensation has
  moved across tally `e` from the inward party (nearer the proposer) to the outward one. An under-compensated
  honest non-proposer raises `sliab` on its own inward tally one unit at a time while its net compensation is
  below `rate × Dl`; the proposer holds no inward tally (it gives on no route tally), so it is the chain's
  terminus, structurally and by name. `unreserved` — the per-party H1 flag, settable once the stall is proven.
  Its accrual-ending effect is degenerate at this bound (the clock already stops at `Dl`), so what is checked
  is its reachability, justification and monotonicity; the balance consequence of a late commit *after*
  unreserve is not modelled (see the standing limits). The add-a-variable regression is
  `scratch-GatedStallPinned`: stall layer off over the leaderless over-budget base with the live clock, so
  every wrapped inherited action — `LiabCharge` and `VoterRecover` included — fires while provably pinning
  both new variables.

**Q1/Q2 (value) — the additive wave pays everyone and terminates in full at the proposer. Yes (as far as
searched).** In the dark-quorum config (`GatedStallProposer`): `NoPartyUncompensatedStall` — at a proven-stall
terminal with no claim outstanding, every honest non-proposer ends with stall compensation at least its own
accrued holding cost — and `ProposerBearsStall` — at that terminal the proposer is out *exactly*
`rate × Dl × (L − 1)` — together pin "each keeps exactly its own, the proposer pays the total" (the
telescoping additive wave; both hold bounded + simulation, complete finish deferred to CI like every Gated*
over-budget green). The wave is witnessed, not just aggregated: `scratch-GatedStallWaveProbe` reaches
`sliab{B,C} = 1 < sliab{C,D} = 2` — two adjacent route tallies charged with the inner one strictly larger, the
charge *accumulating* inward (the § 13.991 "intermediary nets zero" sign check, re-run for the additive
direction) — and `scratch-GatedStallResidualProbe` reaches the full fixpoint terminal:
`sliab = (Dl, 2Dl, 3Dl) = (2, 4, 6)`, every tally still pending (a stalled lift settles nothing — C6's
"cannot take value"), balances A +2, B +2, C +2, D −6 = −(rate × Dl × 3).

**Q3 (cap) — `rate × deadline × (L − 1)` holds as a state invariant; nothing at this carrier multiplies it.**
`StallWithinCap` — the proposer never below −(rate × Dl × (L − 1)) at *any* reachable state — holds in every
config, and `StallProposerNeverAhead` pins the incentive side: `StallBal(D) ≤ 0` everywhere, so a proposer
colluding with silent voters (which *is* the `PanelDark` oracle — the model gives D no extra action) cannot
profit from a stall it caused. The `L − 1` generalisation is argued, not run: every non-proposer route party
holds credit and is owed, and the inward telescoping sum pays each exactly its own — the same status as the
split cap's ⌈(L − 2)/2⌉, checked only at L = 4 (here L − 1 = 3). The disjointness Q3 needs ("one reserve or
two" — never both drawn on one lift) is checked three ways: `StallSplitDisjoint` (no run ever carries both a
`liab` and a `sliab` charge) in every config; `LiabilityDormant` holding *in the stall config* (a stall never
wakes the split bond — `SplitProven` needs both certificates, a stall has neither); and `StallDormant` holding
*in the within-budget config* (no stall, no charge, no unreserve: the bond is a standing promise, not a
per-lift fee) — under the live clock, with `scratch-GatedStallEarlyCertProbe` witnessing that a certificate
really can form before the deadline there.

**Q4 (variant) — Half B, the argued join (no new runs).** Half A's value model does not distinguish the ballot
variants: the oracle is variant-agnostic (a stall is a stall; `PanelDark` says nothing about who made the
panel dark). Which variant can reach a stall, and inside or outside the budget, is read off the 13.92
liveness rows:

- **Proposer variant, within the stall budget (at most one silent or lying voter of four): no stall, bond
  dormant.** `LiveBallotLiarProposer` (refuted-and-amended): one liar can at worst *waste* a bounded number of
  ballots — the first honest-proposer ballot can be wasted, the next decides — so the lift always eventually
  decides and `Stalled` is never reached. Half A's matching value verdict is `StallDormant`.
- **Proposer variant, over budget (two silent voters of four): the stall forms, unattributably, and the cost
  is a pure proposer residual.** `LiveBallotDarkQuorum`: two dark voters stall everyone (C6) — over the stall
  budget `n − Q = 1`. Silence is unattributable (C9), so the cost can be passed to no voter; Half A's
  `GatedStallProposer` headline is exactly this case's value accounting.
- **Leaderless variant: non-viable with a stall bond.** `LiveBallotLiarLeaderless` (with `LiarNoFault`): a
  *single* liar — within what safety tolerates — stalls the lift unbounded and leaves no provable fault. A
  stall bond would fire on ordinary, in-budget one-liar behaviour, and — the delay being unattributable —
  its cost could never be charged onward: the formal statement of the design section's Q4 verdict ("the stall
  bond forces the proposer variant"). No Half A run differs by variant.

The budget boundary per variant is Half B's argument over those existing runs, not a composed model — the
standing caveat of 13.93 and 13.991.2.

**Found while modelling.** A bare "deadline passed, no certificate" state does **not** license a charge. In
the model that state is reachable within budget (the oracle just has not fired yet), and a licence built on it
would tax a slow-but-live panel — the model needs the god's-eye `PanelDark` conjunct to stay sound. This
sharpens Q2's reading for any implementation: the give-up-attestation / rebuttal exchange is not an
optimisation on top of the claim, it is the only thing that separates *slow* from *stalled* — a claim must
remain rebuttable for long enough for a live panel's certificate to arrive, or the bond charges proposers for
ordinary latency. Recorded as a NOTE at `StallProven` in `GatedStall.tla`.

**Standing limits.** Same carrier and abstractions as 13.98/13.991.2, plus the stall-specific ones: the oracle
*and the stall licence* are god's-eye — the per-party give-up-attestation / rebuttal mechanics of Q2 are
delivery-layer and unmodelled, so the late-certificate cases (a certificate at ballot > `b`, the no-refund
rule) are not exercised (under `PanelDark` no certificate ever forms); H1 is assumed, not designed — the
unreserve flag is justified, monotone and reachable, but its accrual-ending effect is carried by the clock
bound (every holding window is exactly `Dl`), and a late commit after unreserve (a balance pushed past its own
`Bound`) is unmodelled, as reserved capacity is everywhere in these findings; the cap's `L − 1` is argued,
checked only at L = 4; the clock is a bounded *logical* clock (`Dl = 2` ticks), a model bound; and there is no
composed model — Half A's oracle has no voters to go dark, so the variant/budget boundary is entirely Half B.
The two holding configs and the pinned regression are bounded BFS + simulation with the complete finish
deferred to CI (runs.md); the six witnesses are complete BFS to the hit.
