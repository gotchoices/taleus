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
