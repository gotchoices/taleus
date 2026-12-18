description: The formal model checks the corrected-majority voting rule with voters who vote both ways dropped from the count, but the code now counts them on both sides with a declared tolerance. Add that counting mode to the model and re-confirm the published bounds under it, so the evidence matches the rule set that ships.
prereq: tallynet-countx-monotone-quorum
files: packages/tallynet/formal/Settlement.tla, packages/tallynet/formal/findings/voting-rules.md, packages/tallynet/formal/findings/runs.md, packages/tallynet/catalog/corrected-majority.md
tradeoffs: The closed-form proofs of the two bounds that matter (no split iff the needs' sum exceeds voters plus tolerance; honest stalemate iff the sum reaches voters plus two) do not depend on the counting mode, so the TLC runs would only confirm arithmetic already proven, at hours of model time.
----

## What this is

`formal/Settlement.tla` counts votes under `equivocation = "neither"`: a voter holding both `C` and `NC` is
removed from both tallies (`CommitCount = |Cset \ Equiv|`, `VoidCount = |NCset \ Equiv|`). That matched the
code's old `countx` op. Ticket `tallynet-countx-monotone-quorum` retires `countx`: the corrected-majority
rule set (A1) now uses plain `count` (a two-way voter counts on both sides) plus a declared `equivocators`
tolerance `f` and the constraint `commitNeed + voidNeed > |voter| + f` (bound 2 of
`findings/voting-rules.md` § 13.41).

So the model's TLC confirmations of the § 13.41 Rule × N table (`CorrectedVoteEquiv`, `CorrectedAsymmetric`,
`CorrectedN4`, `CorrectedSubMajority`, …) were run under a counting mode the code no longer uses.

## Expected behaviour

- A plain-count mode in the model (`CommitCount = |Cset|`, `VoidCount = |NCset|`), selectable beside
  "neither", without changing existing configs' results.
- Re-run the enumerated § 13.41 configs under it and add the results as a new section of
  `findings/voting-rules.md` (topic files take added results; earlier sections are not rewritten) and rows
  in `findings/runs.md`. Expected per the closed form: bound 2 and bound 3 unchanged; bound 1 (no single
  view holds both) now holds only while two-way voters in the view are ≤ `f`.
- A monotonicity check worth adding while there: under plain count, a node's classification never moves
  away from a decided outcome as it receives more signatures (the property `countx` broke).
