# Liveness: does a fully promised lift always finish?

**Question.** If every participant has promised, does every honest participant eventually settle, assuming
honest parties keep acting and their messages keep arriving? And when it does not finish, is the cause one of
those C13 names (votes cast cannot reach a deciding count on either side)?

**Setup.**
- Property: `Resolves` — eventually every honest participant has settled (commit or void).
- Fairness: an honest party that can act eventually acts (promise, vote, deadline vote, refusal vote, push,
  settle); the clock eventually ticks; every message to each honest party is eventually delivered. Misbehaving
  parties are assumed nothing: they may stay silent forever.
- Routes: three-party ring A–B–C (all honest, deadline quiescent) and two-party ring A–B (deadline live).
  Larger shapes with a live deadline were too big (≈10⁸ states) and were shrunk, not cut short.
- Rules: 2 of 3 each side; 2 to commit / 1 to void (two parties); 2 and 2 (unanimity of two).
- Misbehaviour: in one config B double-signs its promise and then never votes. No vote double-signing anywhere.
- Left out: message loss (no retransmit in the model), crashes, vote double-signing, no state cap
  (a cap would make the liveness check unsound).

**Results.**

| Claim tested (plain words) | Result | How searched | Configs |
|---|---|---|---|
| All honest, 2-of-3, no deadline race: everyone settles | holds | complete | LiveResolve |
| All honest, two parties, live deadline race, 2-commit/1-void: everyone settles | holds | complete | LiveResolveRace |
| The race really splits votes and both outcomes occur in LiveResolveRace | witness found | not stated in body | LiveResolveRace (probes) |
| A silent voter that every quorum needs cannot block the lift | fails — expected | complete | LiveBreakSilent |
| All honest, two parties, unanimity, live deadline: everyone settles | fails — expected | complete | LiveStalemate |
| Three-party ring with a live deadline also resolves | argued | argued | — |
| A vote double-signer can leave a lift stuck forever | untested (only a reachable stuck state, see [voting-rules](voting-rules.md)) | — | — |

**How it fails.**
- *LiveBreakSilent.* (1) B double-signs its promise and then never votes. (2) A promises; past the deadline,
  A votes void. (3) Everything delivers. A's one void vote is short of 2; no commit votes. (4) Nothing else can
  ever happen: both parties stay pending forever.
- *LiveStalemate.* (1) Both promise. (2) A's view is incomplete at its deadline, so A votes void. (3) B then sees
  every promise and votes commit. (4) Everything delivers: one commit vote, one void vote, each short of 2.
  Every honest action has fired; both stay pending forever.

**Lift-model statements.**
- C13 — positive half held (complete) where the rule obeys commit-need + void-need ≤ voters + 1, at N=3
  (quiescent deadline) and N=2 (live race). Two of its three named stall causes witnessed as permanent stalls:
  a silent voter set, and an honest stalemate under a hardened rule. The third (vote double-signing) not
  witnessed as a permanent stall.
- C6 — the silent-voter stall is the stall C6 allows; at unanimity one voter already blocks, though C6 says "majority".
- R24 — the two-party pair (LiveResolveRace vs LiveStalemate) shows the tradeoff from
  [voting-rules](voting-rules.md): sum ≤ voters + 1 always resolves, sum ≥ voters + 2 can stall honestly.

**Caveats.**
- Very small: two or three parties. The three-party live-deadline case is argued only.
- Results depend on the fairness assumptions; in particular "every message eventually arrives" stands in for
  the real retry loop, which is not modelled. With loss allowed `Resolves` would fail for a modelling reason.
- LiveResolve is vacuous on the void side: commit is its only reachable outcome.
- The body says every safety verdict "carries over" to the live configs because the live spec only removes
  behaviours. That holds per config; the live configs use different, smaller shapes than the safety ones.
- "No vote double-signing under liveness" still allows promise double-signing (LiveBreakSilent uses it).
- "No other stall mode appeared" covers only the two failing configs checked.
- Scratch probe `.cfg` files are not in the tree.

## Configurations

  The 13.46 **liveness configs** check a temporal property instead of invariants: `Resolves`
  (every honest participant eventually finalises — lift-model C13) under `LiveSpec`
  (`Spec` + `Fairness`: weak fairness on every honest action and on per-target delivery to
  every honest node; byzantine nodes get **no** fairness). These run in **model-checking mode
  only** (`-simulate` cannot check temporal properties) and carry **no state constraint**
  (unsound with liveness), so they must stay tiny (see below):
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

---

*The sections below are the detailed records written with each run.*

## 13.46 liveness (C13) — under fairness, a fully promised lift finishes unless the votes cast cannot decide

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
