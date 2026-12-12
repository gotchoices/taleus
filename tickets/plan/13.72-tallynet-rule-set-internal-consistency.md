description: A lift rule set can name a parameter or an outcome that it never declares, and nothing currently catches it — the document still hashes to a valid name, so the mistake only surfaces much later. Add a check that a rule set refers only to things it actually declares.
prereq:
files: packages/tallynet/src/ruleset/canonicalize.ts, packages/tallynet/src/ruleset/values.ts, packages/tallynet/src/ruleset/eval.ts, packages/tallynet/docs/lift-rules.md
----

## What is missing

A lift rule set (`packages/tallynet/docs/lift-rules.md`) is a small document whose only name is its content hash
(CID). Today two kinds of internal self-reference go unchecked:

- **A reference to a parameter the rule set never declares.** Expressions inside `deciders`, `licences`, `rank`
  and `limits` may use `param(name)` nodes. Nothing verifies that `name` appears in the rule set's `params` map.
  (The one place a dangling parameter reference *is* caught today is inside a `constraints` expression, because
  the value validator — `src/ruleset/values.ts` → `src/ruleset/eval.ts` — actually evaluates constraints and
  reports an undeclared reference. Every other position is never evaluated, so its references are never checked.)
- **A tie-break outcome that names no declared outcome.** `deciders.order` is a list of outcome names used to
  break ties when several `deciders.conditions` hold. Nothing verifies that each entry of `order` is actually one
  of the keys of `conditions`.

Neither mistake is detected at structural-validation time (`validateStructure` in `canonicalize.ts` checks shapes
only), so an ill-formed rule set still canonicalises and produces a perfectly valid, stable CID. The error would
only surface much later — when something finally tries to resolve the dangling name — and by then it is far from
its cause.

## Why it is worth doing

The rule-set encoding review (ticket `tallynet-rule-set-encoding`, now in `complete/`) recommended these two
checks, and the value-validation work (`tallynet-rule-set-value-validation`) deliberately did **not** absorb them:
"are these *values* legal?" is a different question from "is this rule set internally well-formed?". Catching a
self-reference error at the moment the rule set is authored — rather than when a lift tries to use it — is the
whole point of having a single structural gate in front of the CID.

## Expected behaviour

A rule set that references, anywhere in its expressions, a parameter it does not declare is **rejected** with a
reason that names the offending parameter and where it was used. A `deciders.order` entry that is not one of the
declared outcome names is **rejected** with a reason that names it. A well-formed rule set is unaffected, and the
check must not change the CID of any rule set that already passes (it only rejects ones that should never have had
a CID). Decide during planning whether this lives alongside `validateStructure` (so every CID computation gates on
it) or as a distinct pass — the former is the natural home, since the guarantee a reader wants is "a rule set with
a CID is internally consistent".

## Scope note

This is purely about a rule set referring only to names it declares. It is **not** about whether a proposer's
parameter *values* are legal (that is the shipped value validator) and **not** about evaluating a lift outcome
from a fact set (that is `feat-tallynet-rule-set-proposal-acceptance`). If that proposal-acceptance work is
planned first and ends up resolving these references anyway, fold this check in there instead of duplicating it.
