---
name: Trusted referees
slug: trusted-referees
status: explored
base: corrected-majority
evidence: bounded
profile:
  honest-short: "One honest referee never splits anyone (safe) and keeps the lift live even when a participant goes silent; byzantine, it splits everyone — a single point of trust. Two referees are only as safe as the rule binding them"
  stays-locked: "a referee silent before voting stalls everyone; two referees under unanimity can hang on an honest 1–1 race"
  needs-person: "no"
  known-flaw: "one referee is a single point of trust (silent it stalls all, byzantine it splits all); a second referee buys no safety and can cost it — the two-referee rules split or stall"
missing-terms: []
findings:
  - file: trusted-referees.md
    section: "13.485 trusted referees — one honest referee, safety: NO VIOLATION (bounded)"
  - file: trusted-referees.md
    section: "13.485 trusted referees — two referees: the rule binding them decides who they can split"
  - file: summary.md
    section: "Consequences and containment (C2, C3, C4, C5, C6, C7, C8, C9)"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Trusted referees

[Corrected majority](corrected-majority.md) where the **voter set is one or two named referees** — trusted
third parties, **off the route**, that vote but hold no credit in the lift. This is the old MyCHIPs
single-referee arrangement: a prudent participant may refuse to join a lift whose deciding majority it does not
trust, but if it joins, those referees decide.

## Not a new rule set — parameter variants of corrected majority

A one-referee or two-referee lift **is** [corrected majority](corrected-majority.md) at a particular voter set
and count, so it needs **no fixture of its own** — it shows `—` in the index for that reason (an expressible
design with no standalone fixture pinned), and the cases are listed here as parameter variants:

- **One referee** — `voter = {R}`, `commitNeed = voidNeed = 1`. Exactly corrected majority at a one-voter
  sweet spot.
- **Two referees, unanimity** — `voter = {R1, R2}`, `commitNeed = voidNeed = 2`, `equivocators = 1` (the
  corrected rule pins the needs' sum to `|voter| + equivocators + 1`). Corrected majority at two-voter
  unanimity. This is the **only** two-referee rule tallynet as built can express, because its
  configurable voting rule imposes a strict-majority floor (which over two voters forces counts of 2).
- **Two referees, asymmetric `(2,1)` or sub-majority `(1,1)`** — well-defined in the model but **outside**
  tallynet's current configurable space; whether to widen it is a developer decision, recorded not decided.

## What was measured

From [`../formal/findings/trusted-referees.md`](../formal/findings/trusted-referees.md) § 13.485 (one honest
referee; and two referees), the C6/C7 entry of
[`../formal/findings/summary.md`](../formal/findings/summary.md) § Consequences and containment, and the
"ChipNet" discussion. Evidence strength is **bounded** on the safety runs; the liveness and silence results on
the small one-referee carriers are exhaustive. Stated as the findings state it.

### One honest referee — safe, live, but a single point of trust

- **A lone honest referee cannot be made to split anyone.** Promise equivocation by the participants, with
  message loss and a live deadline, produces at most a **stall**, never a commit/void split, on a ring and on
  a payment route (`LiveReferee` / `LiveRefereeNoPromise`, exhaustive). The structural reason is the corrected
  rule's own bound: a split needs *a voter* to supply opposite votes, and the only voter is honest and signs
  one face (`commitNeed + voidNeed − |voter| = 1 > 0 = f`).
- **It keeps the lift live** even when a participant goes silent — the referee's own signed deadline void ends
  a hung lift that single-decider designs would leave stuck.
- **Its failure modes are its own.** Silent **before** voting, it stalls everyone (`RefereeSilent`, exhaustive,
  a permanent stall). **Byzantine**, it splits everyone (`CorrectedSoleRefereeEquiv`) — the sole voter is the
  sole point of trust.

### A second referee buys nothing for safety and can cost it

Two trusted referees are **only as safe as the rule binding them**
([`../formal/findings/trusted-referees.md`](../formal/findings/trusted-referees.md) § two referees):

- **Unanimity `(2,2)`** never splits, but can **hang on an honest 1–1 race** (one referee each way reaches
  neither need of two) — everyone pending (`TwoRefUnanimity`).
- **Asymmetric `(2,1)`** decides cleanly when both referees are honest but **splits under one equivocating
  referee** (`TwoRefAsymEquiv`).
- **Sub-majority `(1,1)`** **splits on an honest deadline race alone, with no malice at all**
  (`TwoRefWeakDeadline`).

So a second referee adds no safety a single honest one lacks, and a rule weaker than unanimity turns two
honest-but-racing referees, or one dishonest one, into a split.

## Known flaws

- **Single point of trust (one referee).** Safe and live while honest, but a silent referee stalls everyone
  and a byzantine one splits everyone — the trust is concentrated in one party.
- **The second referee is a liability, not a safeguard.** It cannot improve safety over one honest referee and,
  under any rule weaker than unanimity, actively introduces a split or (under unanimity) a new honest-race
  stall.

This is a [corrected majority](corrected-majority.md) design, so it inherits the whole multi-voter headline:
with more than one referee, one lying referee splits unless the counts are hardened, and hardening brings
stalls.
