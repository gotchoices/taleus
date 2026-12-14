---
name: Recovery
slug: recovery
status: explored
base: commit-wins
evidence: bounded
profile:
  honest-short: "No, once the reversals run (bounded; an independent audit is complete at 4–5 parties); the one exception is whoever nominated a cheating referee, who bears its cost"
  stays-locked: "the same as commit wins"
  needs-person: "no"
  known-flaw: "the proof-strength choice is three different designs, not one knob: equiv-any repairs the most but lets one voter undo a sound lift; equiv-submajority can strand a half-run unwind; void-set leaves plain withheld-vote cheats un-repaired"
missing-terms: []
findings:
  - file: recovery.md
    section: "13.488 recovery — the offender's position decides"
  - file: recovery.md
    section: "Independent audit (2026-12-08)"
  - file: recovery.md
    section: "13.4883 proof strength — what evidence should license a reversal?"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Recovery

[Commit wins](commit-wins.md) plus a **reversal wave**. A lift chit is good the moment a valid commit set
attaches (there is no recovery window), the record on each tally is append-only, and a holder with **proof
that some voter signed both commit and void** may attach a reversal chit that **reverses the value** of the
original — *without its partner's signature* — on the tallies that lie on the **payer's side of that double
voter**, in a wave that starts at the payer and stops at the cheater. The payee-most offender sets the
boundary, because any one double voter licenses the reversals on its payer side.

This is the layer that answers commit wins' residue: where commit wins leaves short exactly the parties a
commit proof could not reach, recovery runs value back so that — once the wave completes — **no honest party is
left short**.

## A3 is three rule sets, not one knob — this entry is their umbrella

The reversal needs a rule for **what evidence licenses it**, and the choice is **not** a single enum parameter:
the three options give designs with **different safety classes**, so by the rule that a rule set's content hash
must name one design ([`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps, item 5), recovery is **three
distinct rule sets**, each its own catalog entry with its own fixture and hash:

- **[Recovery, equiv-any](recovery-equiv-any.md)** — any one double vote licenses the reversal: maximal
  repair, monotone; its cost is the sound-undo licence.
- **[Recovery, equiv-submajority](recovery-equiv-submajority.md)** — the double vote licenses a reversal only
  if it was pivotal in the attacher's own view: blocks the sound-undo exactly; view-local and non-monotone,
  so it can strand a half-run unwind.
- **[Recovery, void-set](recovery-void-set.md)** — the positioned double voter plus a deciding void count:
  monotone and sound-undo-safe at exclusive counts; the weakest repair.

**No variant dominates.** Each fixes one hazard and pays for it somewhere else; the catalog records the three
and leaves the choice to the developer. The findings sweep all three and report; they do **not** pick one
([`../formal/findings/recovery.md`](../formal/findings/recovery.md) § 13.4883 proof strength).

This umbrella entry carries **no CID or short name of its own** — a hash names one design, and "recovery" is
three. The route and membership terms the family used to wait for (`seat(member)`, `anchor(x)`,
`nominator(member)`) landed with the vocabulary encoding; each variant file points at its fixture.

## What was measured

From [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side,
[`../formal/findings/recovery.md`](../formal/findings/recovery.md) § 13.488 (the offender's position decides)
and § Independent audit. Evidence strength is **bounded** on the main model; a second, smaller model written
from the rule's wording rather than the TLA+ (the **independent audit**) is **complete at 4–5 parties** on the
core cases. Value questions are answered here (the model tracks balances from recovery onward).

- **Can an honest party end short?** **No, once the reversals run** — bounded on the main model, complete at
  4–5 parties on the independent audit. Mid-wave an honest giver whose payer-side tally was just reversed is
  short until it reverses its own payee-side tally; a party that stalls there harms only itself. **The one
  exception:** whoever **nominated a cheating referee** bears its cost — read as the nominator's accepted risk,
  not a clean pass.
- **Most a cheater gains:** no more than walking away from one tally.
- **Evidence left behind:** the double vote, kept permanently.
- **What can stay stuck:** the same as [commit wins](commit-wins.md).
- **Must be trusted / online:** a voter majority — **and two code preconditions the audit turned up** (below).

### Two preconditions the independent audit requires

The audit ([`../formal/findings/recovery.md`](../formal/findings/recovery.md) § Independent audit) found two
things the code must honour or an honest party ends stuck short:

1. **A reversal chit must carry its proof.** Without it, an honest party's partner reverses against it and the
   party cannot answer (`nocarry4` fails). The commit rule already requires this for commits; a reversing chit
   needs it too.
2. **Any double vote must count as proof — not only a decisive one.** If a holder only acts on a double vote
   that was decisive *in its own view*, a party that holds its own commit vote may refuse to reverse its give
   and end stuck short (`pivotal4` fails — the same shape as the `equiv-submajority` stranded wave).

The audit also confirmed **only the giver needs to reverse** (honest parties reversing only where they gave
value is sufficient; either-endpoint attach is not needed for this guarantee).

## Open questions

- **Not covered by the audit:** referees as voters, the timekeeper receipt, silence and timeouts, overlift and
  credit limits, goods, and a cheater who later defaults.
- **The base-rule choice** (recovery over commit wins versus over the corrected rule, and whether a double
  voter's own commit vote should count toward the quorum it later proves false) is revisited with the
  proof-strength sweep; recorded, not decided.
