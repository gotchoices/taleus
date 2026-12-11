description: Model a partition unwind whose reversal wave runs toward the payer as well as toward the payee, so a mid-route release no longer leaves the payer paying for a failed sale (13.64's hole at 4+ parties), and measure what the payer side loses in finality. Parked: the seal + escalation ladder covers the same hole with less automatic attack surface.
prereq: tallynet-formal-escalation-ladder
files: packages/tallynet/formal/Local.tla, packages/tallynet/formal/findings/partition-unwind.md
----

## Why

13.64 (`packages/tallynet/formal/findings/partition-unwind.md`, HEADLINE 1): at ≥ 4 parties a relay releases its
receive at its deadline while the payer-side tally is already committed; the wave runs only toward the payee, so
the payer ends −1 and its neighbour +1 for a sale that failed. A reversal licensed by the *next* tally toward the
payee being released or reversed (`state(next(e)) ∈ {released, reversed}`) would refund the payer.

## What to measure (when promoted)

- All-or-none at 4–5 parties with the two-way wave; who is short in transit and whether one own signature cures it.
- The cost: the payer side is no longer final at the release; when is it final?
- The ship signal: the confirmation fails at 4+ (13.64); does any signal short of 13.67's seal suffice?
- Attack surface added by the payer-ward licence (spiteful releases, timing).

Report, do not decide. Promote only if the ladder results leave a reason to keep an automatic unwind candidate.
