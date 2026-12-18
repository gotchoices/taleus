---
name: Corrected majority
slug: corrected-majority
status: explored
base: chipnet-today
short-name: tr0:ym24-jh51
cid: bafyreigen3v6alwlpbxkhjf3pekdfwio52wuprc2iwokbkv3ld2qiskeue
evidence: complete
profile:
  honest-short: "Not from a double-promising participant (complete, 3 parties); yes from one vote-equivocating voter at a strict majority — harder counts stop the split but can stall"
  stays-locked: "ties, silent voters, and honest deadline stalemates"
  needs-person: "no"
  known-flaw: "one vote-equivocating voter splits a strict majority for good; hardening the counts to tolerate it admits an honest full-turnout stalemate"
missing-terms: []
findings:
  - file: refusal-rule.md
    section: "CorrectedRefusalSplit — the corrected rule on the splitting case: NO VIOLATION (exhaustive)"
  - file: voting-rules.md
    section: "CorrectedVoteEquiv — corrected rule + byzantine vote equivocation: Atomicity VIOLATED"
  - file: voting-rules.md
    section: "13.41 voting-rules sweep — asymmetric rules, small voter sets, and honest stalemate"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Corrected majority

The lift model's **corrected** version of [ChipNet's rule](chipnet-today.md). A refusal is only **grounds for
voters to vote void** — it no longer voids the lift by itself — and the lift settles on a **plain count of
votes**: the distinct voters who signed each face. A deciding count of commit votes commits, a deciding count
of void votes voids. A voter who signs both ways counts on both sides, so a count only ever grows as votes
arrive — no later fact can take away an outcome a node already holds. Two whole-number thresholds set the
design, `commitNeed` (votes to commit) and `voidNeed` (votes to void), over a voter set of size `|voter|`, and
a third parameter `equivocators` (default 0) declares how many two-way voters the thresholds must tolerate.
The rule set's constraints pin the thresholds to exactly that tolerance:
`commitNeed + voidNeed = |voter| + equivocators + 1` (written as `> |voter| + equivocators`,
`≤ |voter| + equivocators + 1` and `equivocators ≥ 0`). The first of these is what the rule language's
*quorum-safe counts* rule ([`../docs/rule-language.md`](../docs/rule-language.md) § 4, rule 21) demands of
any rule set that counts both faces of a vote.

Short name **`tr0:ym24-jh51`** · CID `bafyreigen3v6alwlpbxkhjf3pekdfwio52wuprc2iwokbkv3ld2qiskeue`. This is
expressible today; the typed rule set is `correctedMajorityRuleSet` in
[`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). It is **order-free**: it declares no `order`, because
its two thresholds already guarantee no view — one node's or the union of all — can support both outcomes at
once while at most `equivocators` voters signed both ways. Past that tolerance the union view can hold both; the
evaluator picks one deterministically (`commit`, alphabetical, flagged as a tie) and every two-way voter is on
record as a `double-signer` alarm.

## The multi-voter headline

**This is the one finding that parks the whole multi-voter family, so it is stated here once and the other
multi-voter entries link back to it.** *Every settlement design that lets several voters decide can be split by
one lying voter unless its vote counts are hardened past a strict majority — and the only hardening that stops
the split also admits a stalemate among honest voters.* You cannot have all three of: exclusivity (no view
holds both outcomes), zero honest stalemate, and tolerance of even one vote-equivocating voter. The entries
that inherit this base — [commit wins](commit-wins.md), [void wins](void-wins.md), [recovery](recovery.md),
[trusted referees](trusted-referees.md) — each add something on top of it, but none removes it; and the
not-yet-expressible ideas [sequential signing](sequential-signing.md) and [closed step](closed-step.md) run into the
same wall from a different direction. The single-decider family ([payee decides](payee-decides.md) and the
local lifts) exists precisely because it has *no* voter split to cause.

### The three closed-form bounds

The voting-rules sweep ([`../formal/findings/voting-rules.md`](../formal/findings/voting-rules.md) § 13.41)
proves three facts arithmetic in `commitNeed`, `voidNeed`, `|voter|` and `f` (the number of voters that
equivocate their vote), each confirmed by an enumerated set of TLC runs. Recorded here exactly as the findings
state them:

1. **Exclusivity** — no single view holds both majorities iff `commitNeed + voidNeed > |voter|`.
2. **Equivocation tolerance (no split)** — no two views hold opposite majorities iff
   `commitNeed + voidNeed − |voter| > f`; the largest tolerated `f` is `commitNeed + voidNeed − |voter| − 1`.
   (Bound 1 is the `f = 0` case of bound 2.)
3. **No honest stalemate at full turnout** — a full honest turnout always decides iff
   `commitNeed + voidNeed ≤ |voter| + 1`.

Exclusivity and no-stalemate together force `commitNeed + voidNeed = |voter| + 1`, which by bound 2 tolerates
only `f = 0`. To survive even one equivocating voter a rule must reach `commitNeed + voidNeed ≥ |voter| + 2`,
which by bound 3 **necessarily** admits an honest full-turnout stalemate. The `+1` of slack can buy either a
full-turnout decision *or* `f`-tolerance, never both — the choice is a per-proposal one for the participants,
and the model shows the tradeoff without picking a point on it. The fixture makes the choice a declared
parameter: `equivocators` **is** `f`, and the constraints spend exactly `f + 1` of slack on it. At the default
`equivocators = 0` it sits at the sweet spot (`commitNeed + voidNeed = |voter| + 1`: exclusive, no stalemate,
`f = 0`) — a strict majority at odd `|voter|`.

**Counting.** The findings state and prove these bounds under the formal model's *exclusion* counting (a
voter holding both faces counts for neither side). The fixture counts plainly (such a voter counts for both),
which changes only bound 1: in one view a two-way voter now adds to both counts, so single-view exclusivity
also needs `commitNeed + voidNeed > |voter| + f` — bound 2's inequality, the one the fixture's constraint
enforces. Bounds 2 and 3 carry over unchanged (the overlap argument and honest one-face turnout do not depend
on how a two-way voter is counted). The TLC confirmations below were all run under exclusion counting;
re-running them under plain counting is tracked in backlog `debt-tallynet-formal-corrected-plain-count`.

### Liveness cost by voter count and tolerance

What each declared tolerance costs, for small voter sets — closed form only, from the bounds above (`N` =
`|voter|`, `f` = `equivocators`; rows with `f ≥ N` are skipped):

| N | f | (commitNeed, voidNeed) | smallest symmetric need | honest full-turnout stalemate? | silent voters a commit survives | honest voters alone can decide? |
|---|---|---|---|---|---|---|
| 1 | 0 | (1, 1) | 1 | no | 0 | yes |
| 2 | 0 | (2, 1) | 2 — declares `f = 1` | no | 0 | yes |
| 2 | 1 | (2, 2) | 2 | yes | 0 | **no** (pure stall †) |
| 3 | 0 | (2, 2) | 2 | no | 1 | yes |
| 3 | 1 | (3, 2) | 3 — declares `f = 2` | yes | 0 | yes |
| 3 | 2 | (3, 3) | 3 | yes | 0 | **no** |
| 4 | 0 | (3, 2) | 3 — declares `f = 1` | no | 1 | yes |
| 4 | 1 | (3, 3) | 3 | yes | 1 | yes |
| 4 | 2 | (4, 3) | 4 — declares `f = 3` | yes | 0 | **no** |
| 5 | 0 | (3, 3) | 3 | no | 2 | yes |
| 5 | 1 | (4, 3) | 4 — declares `f = 2` | yes | 1 | yes |
| 5 | 2 | (4, 4) | 4 | yes | 1 | **no** |
| 7 | 0 | (4, 4) | 4 | no | 3 | yes |
| 7 | 1 | (5, 4) | 5 — declares `f = 2` | yes | 2 | yes |
| 7 | 2 | (5, 5) | 5 | yes | 2 | yes |

The formulas, per column:

- **(commitNeed, voidNeed)** — the pair whose sum is `N + f + 1`, commit taking the larger half:
  `commitNeed = ⌈(N + f + 1) / 2⌉`, `voidNeed = ⌊(N + f + 1) / 2⌋`.
- **Smallest symmetric need** — the least `s` with `2s > N + f`: `s = ⌊(N + f) / 2⌋ + 1`. Where `N + f` is
  even, `2s = N + f + 2`, so the symmetric rule buys `f + 1` and, under the fixture's equality, must declare
  `equivocators = f + 1` — it is then exactly the `f + 1` row's pair.
- **Honest full-turnout stalemate** — bound 3: possible iff `N + f + 1 ≥ N + 2`, i.e. iff `f ≥ 1`.
- **Silent voters a commit survives** — `N − commitNeed`: how many voters may never vote while everyone else
  committing still commits.
- **Honest voters alone can decide** — `N − f ≥ min(commitNeed, voidNeed)`: with the `f` suspect voters silent,
  can the rest still reach either threshold? (A two-way voter adds to both counts, so this is the worst case.)

† As in the findings' Rule × N table: at `N = 2`, `f = 1` the tolerance buys no split and no progress — the
one honest voter can never reach a need of 2.

Spot checks against the findings' Rule × N table (§ 13.41): `N = 3`, (3, 2) tolerates `f = 1` with a
stalemate; `N = 5`, (4, 3) tolerates `f = 1` with a stalemate; `N = 3`, (3, 3) tolerates `f = 2` with a
stalemate — each matching the rows above.

## What was measured

From [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side, the
corrected-rule run in [`../formal/findings/refusal-rule.md`](../formal/findings/refusal-rule.md), and the
vote-equivocation run and sweep in [`../formal/findings/voting-rules.md`](../formal/findings/voting-rules.md).

- **Can an honest party end short?**
  - **Not from a double-promising participant** — the bug that splits [ChipNet's rule](chipnet-today.md) is
    gone. A complete search on the splitting ring found no split (`CorrectedRefusalSplit`, 184.7 M states,
    exhaustive within its stopping constraint).
  - **Yes from one vote-equivocating voter at a strict majority.** At three voters, two to commit and two to
    void, one voter signing both `C` and `NC` sits in the forced overlap and splits two honest parties
    permanently — and the harm reaches parties two tally-hops from the cheat, remote parties included
    (`CorrectedVoteEquiv`, simulation; containment broken in `ContainN5Equiv`).
  - **Harder counts stop the split but can stall.** A rule like four-to-commit / three-to-void of five
    tolerates one equivocator, at the cost of a reachable honest stalemate (per the bounds above).
- **Most a cheater gains:** a split, with one lying voter.
- **Evidence left behind:** both of a liar's votes, if they are kept (value questions here are reasoning, not
  measured — the model tracks signed faces, not balances).
- **What can stay stuck:** ties, silent voters, and honest deadline stalemates.
- **Must be trusted / online:** a voter majority.

## Parameter-only variants (same rule, different counts)

Different `commitNeed` / `voidNeed` over the same voter set are **not new designs** — they are this rule set at
different parameter values, so they belong under this entry rather than as separate catalog pages. The sweep
measured several, each reducible to the bounds above:

- **Strict majority** (sweet spot at odd `|voter|`): exclusive, no stalemate, tolerates `f = 0`. The pinned
  fixture.
- **Asymmetric** (e.g. three-to-commit / two-to-void of three, or three/two of four): reaches the sweet-spot
  sum at even `|voter|` that symmetric strict majority overshoots — still `f = 0`.
- **Hardened** (sum `≥ |voter| + 2`, e.g. four/three of five, or unanimity): buys `f ≥ 1` tolerance and takes
  the honest stalemate. The fixture accepts it only with `equivocators = commitNeed + voidNeed − |voter| − 1`
  declared.
- **Sub-majority** (sum `≤ |voter|`): **not exclusive** — it splits even with nobody lying
  (`CorrectedSubMajority`). Recorded as the rule that fails, not a candidate; the fixture's constraints refuse
  it.

## Known flaws

- **One vote-equivocating voter splits a strict majority, for good.** This is the multi-voter headline above:
  at the sweet-spot counts the rule tolerates zero equivocators, so a single two-faced voter divides two
  honest parties with no in-protocol reconciliation.
- **The only cure costs liveness.** Hardening the counts to survive an equivocator (sum `≥ |voter| + 2`)
  guarantees a reachable state where a full honest turnout still decides neither way — the lift stalls. Safety
  against a liar and progress under honest division are the same `+1` of slack, spent on one or the other.
