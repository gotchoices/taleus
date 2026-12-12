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
[`../src/ruleset/short-name.ts`](../src/ruleset/short-name.ts). An entry shows a short name and CID
only when its design has been **pinned as a vocabulary-0 fixture** (a rule set expressible in today's
language, hashed to a stable name). Every other entry shows `—`, for one of two reasons the entry body
spells out: a **vocabulary-1** design needs language terms that do not exist yet (it lists them), or a
**vocabulary-0** design simply has no standalone fixture pinned — a family overview, or a rule studied
only as part of a larger mix. So a `—` is not by itself a claim that the design needs new language.

## The designs

The table below is **generated** from the entries' front matter by `yarn catalog:index` — do not edit
it by hand. Everything outside the two markers is hand-written and preserved on regeneration. Follow a
row's name link for the full entry: its description, the base it builds on, its measured profile, its
known flaws and its open questions.

<!-- catalog-index:start -->

| Short name | Name | Status | Profile |
| --- | --- | --- | --- |
| tr0:psad-kbea | [Payee decides](payee-decides.md) | shortlist | short? No; a cheating payee forfeits its own payment · locks everything, if the payee goes silent · person no · flaw a silent payee stalls everyone |
| tr0:9a42-852b | [Repairable release](repairable-release.md) | shortlist | short? No: a commit proof re-asserts a released tally, so nobody is left short · locks a released tally is never strictly final · person no · flaw a one-unit overlift on the giver who re-lent the freed credit |
| tr0:49f5-3p9s | [Leading mix (final release)](leading-mix-final.md) | explored | short? No under the duties and a delivery bound (complete at 3 honest, bounded otherwise); a late commit shorts a released relay, for good · locks a silent payee stalls everyone; a dark relay strands parties toward the payer beyond it · person no · flaw a commit later than a relay's deadline shorts that relay permanently under the final ranking |
| — | [Local lift](local-lift.md) | explored | short? the payee (its payment), or a party behind a dark one; free release (L0) can short a remote party · locks a loss can park behind a dark party until the outcome arrives · person no · flaw free release (L0) breaks containment; seeking the release first, or timely schedules, restore it |
| — | [Local lift, carried release (L1)](local-lift-l1.md) | explored | short? Only the payee (its payment), or a party behind a dark one (bounded) · locks a loss parked behind a dark party · person no · flaw a false release can run the loss all the way to the payee |
| — | [Local lift, confirm as information (L2b)](local-lift-l2b.md) | explored | short? As L1; the confirmation carries no weight in the outcome · locks a carried unwind runs to the payee even after it has shipped · person no · flaw the release still wins, so a late unwind can strand a payee that already shipped |
| tr0:ndk4-jd5z | [Local lift, free release (L0)](local-lift-l0.md) | explored | short? Yes under free release: a party two seats from a silence can end short, even all-honest (C5) · locks a tally with a silent receiver never releases; the loss can strand a remote party · person no · flaw free release breaks containment (C5) even when everyone is honest |
| — | [Local lift, payer confirmation (L2a)](local-lift-l2a.md) | explored | short? As L1, but the payee is made whole wherever the confirmation reaches · locks a lost confirmation: the payee never ships · person no · flaw can time a one-unit overlift; a lost confirmation strands the payee's goods |
| — | [Local lift, release as written](release-as-written.md) | explored | short? No if all four duties are kept and messages arrive within a known bound; otherwise yes, at any spacing · locks a giver to a dark party, until the outcome arrives; between two dark parties, locked · person no · flaw an honest party ends short if a duty is skipped or a message runs late, at any spacing |
| tr0:r0zf-tbeb | [Local lift, seek-first release (L0+SF)](local-lift-l0-seek-first.md) | explored | short? No once the release is sought toward the payee first and schedules are timely (containment restored) · locks a tally with a silent receiver still never releases · person no · flaw a silent receiver still blocks the two-party release; safety needs timely schedules |
| — | [Payee + timekeeper referee](payee-timekeeper-referee.md) | explored | short? Only the payee, by design; a referee + payee coalition could take one unit, closed by the fix · locks less than payee decides: an 'expired' ends a hung lift; a silent referee falls back to payee decides · person no · flaw a referee + payee coalition's frozen-wave theft (found, since fixed) |
| — | [Silence](silence.md) | explored | short? One silence heals; two silences can short the honest party between them, for good · locks a timed-out lift is never known to be finished · person no · flaw two silences short the party between them permanently; credit can overlift by one unit unless capped |

<!-- catalog-index:end -->
