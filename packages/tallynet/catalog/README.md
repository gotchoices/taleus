# The lift settlement catalog

A browsable list of every lift settlement design the formal model has studied, each with a stable
name, its variants and its standing. The measurements behind the entries live in
[`../formal/findings/`](../formal/findings/); this catalog gathers them into one place so a design can
be found, named and compared without re-reading the studies.

## Report, do not decide

The catalog **records** each design's measured profile and its status. It never picks a winner. A
design's status is the developer's call (recorded in the entry); the profiles are copied faithfully
from the findings and are never strengthened. "This design is safer" is not a sentence the catalog
writes — it reports what was measured and leaves the choice to the reader. (This mirrors the formal
model's own rule; see [`../formal/findings/summary.md`](../formal/findings/summary.md).)

## What a "settlement design" is

A lift is a loop of IOUs that either all commit together or all cancel together. A **settlement
design** is the rule that decides which — who votes, what outranks what, and how a lift that has gone
quiet ends. Each design is written as a **rule set**: a small machine-readable document whose content
hash (its CID) is its only name. The rule-set language is defined in
[`../docs/lift-rules.md`](../docs/lift-rules.md).

## The three statuses

- **shortlist** — a design under first consideration as something to ship.
- **explored** — measured, but parked; the entry says why (e.g. it needs several voters, which one
  liar can split).
- **unexplored** — an idea not yet modelled; the entry says what studying it would take.

## Short names

Each row shows a **short name** like `tr0:psad-kbea` — a display-only handle, the lift-rule analogue
of a git short hash. The prefix (`tr0`) comes from the rule-set language; the tail is the last 40
bits of the rule set's content hash. It is short enough to say out loud and unique enough across a
catalog of thousands, but it is **display only**: with enough compute an attacker could craft a
different rule set with the same short name, so it is meaningful **only inside a catalog you already
trust**. Everything the protocol actually trusts — the lift record, a node's acceptance policy, the
tally schema — uses the full CID, never the short name. The mechanism is in
[`../src/ruleset/short-name.ts`](../src/ruleset/short-name.ts). An entry has a short name and CID only
when it has a vocabulary-0 fixture (a design expressible in today's rule language); vocabulary-1
designs, which need language terms that do not exist yet, show `—` and list the terms they need.

## The designs

The table below is **generated** from the entries' front matter by `yarn catalog:index` — do not edit
it by hand. Everything outside the two markers is hand-written and preserved on regeneration. Follow a
row's name link for the full entry: its description, the base it builds on, its measured profile, its
known flaws and its open questions.

<!-- catalog-index:start -->

| Short name | Name | Status | Profile |
| --- | --- | --- | --- |
| tr0:psad-kbea | [Payee decides](payee-decides.md) | shortlist | short? No; a cheating payee forfeits its own payment · locks everything, if the payee goes silent · person no · flaw a silent payee stalls everyone |

<!-- catalog-index:end -->
