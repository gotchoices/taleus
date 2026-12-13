---
name: Secession
slug: secession
status: explored
evidence: bounded
profile:
  honest-short: "Only the stuck party's two direct partners carry the boundary imbalance, ±1 and opposite, owed between them (bounded, N=5); no remote party is ever worse off"
  stays-locked: "the seceded arc's internal tallies move no value; a secession any one member blocks is simply not taken — no worse than before"
  needs-person: "no — the arc acts for itself; but nothing bars seceding from a merely-slow lift"
  known-flaw: "'stuck past my limit' is each signer's own clock, so a whim secession (leaving a lift that was only slow) costs the same ±1 and no validator can tell stuck from slow"
missing-terms:
  - "Arcs — arc(a, b), a contiguous route segment, and internal(e, arc), a tally whose both endpoints are arc members"
  - "A names-stuck-party reference carried on the secede fact (it names, it proves nothing)"
  - "A cross-lift reference — a healing lift naming the lift it heals (the healing-lift alternative only)"
findings:
  - file: untested-ideas.md
    section: "Model D: secession of an innocent arc"
  - file: untested-ideas.md
    section: "Model D, the gaps 13.633 left (13.66)"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Secession

**An add-on, not a settlement rule of its own.** When a lift is stuck — a **deadbeat** (a party that will not or
cannot finish) stalls it — a **contiguous arc** of innocent parties, **including its two end nodes**, unanimously
signs `secede`. Having seceded, the arc **voids its internal tallies by mutual supersession** (both partners of
each internal tally co-sign that the old chit is superseded; those tallies move no value), or **completes** them
via a separate **healing lift** from the arc's winner to its loser. It generalises the two-partner timeout from a
pair to a contiguous group; the agreement binds only the arc.

Any single-decider design in this catalog can carry it: it adds a way for a reachable, willing stretch of the
route to walk away from a lift the deadbeat has frozen, without touching how the lift itself votes or ranks.

## Expressibility

An add-on the draft language **cannot yet express** — it needs language terms that do not exist yet, so it shows **no short name or CID**
(the "—" in the index) and is not a pinned fixture. The terms, reported in
[`../formal/findings/untested-ideas.md`](../formal/findings/untested-ideas.md) Model D and gathered in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § Gaps found by the appendix, item 6:

- **Arcs** — `arc(a, b)`, a contiguous route segment in route order (contiguity and route order are what a
  validator must pin), and `internal(e, arc)`, a tally whose both endpoints are arc members. The model confirmed
  these two are **needed and sufficient**.
- **A `names-stuck-party` reference** carried on the secede fact — cheap and attributable, but it only **names**
  the stuck party; it proves nothing about whether that party is dead or slow.
- **A cross-lift reference** — for the **healing-lift alternative** only: a lift that names the lift it heals (and
  its winner and loser). Confirmed needed; the healing lift's own execution was **not modelled**.

## The common base

An **add-on any single-decider design can carry** — [payee decides](payee-decides.md), the local lifts, the
[seal](seal-with-release.md). It names no base of its own because it is not a standalone settlement rule: it is a
remedy for a lift already stuck under whatever rule decides it. Read it as a group timeout, not as a way to settle
a lift.

## What was measured

From [`../formal/findings/untested-ideas.md`](../formal/findings/untested-ideas.md) Model D § 13.66 (the gaps the
first secession study left) and the "Secession" row of
[`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by side. Evidence
strength is **bounded** — an N=5 ring, time-cut BFS plus simulation; no complete search on this carrier. Stated
as the findings state it.

- **Can an honest party end short?** Only the stuck party's **two direct partners** carry the boundary movement:
  if the original lift later commits, they hold an **equal-and-opposite one-unit imbalance, owed between them**
  (bounded, N=5). **No remote party** is ever worse off (containment; N=5 is the smallest ring with a genuinely
  remote party).
- **Most a cheater gains:** timing which end node carries the one-unit imbalance; nothing beyond.
- **Evidence left behind:** the secede set and the supersessions are signed and attributable.
- **What can stay stuck:** a secession that any one arc member refuses is simply **not taken** — the refusal costs
  the refuser nothing and leaves the arc **no worse off than before** (`SecessionNeedsUnanimity`).
- **Must be trusted / online:** the whole arc, online and willing.

## Known flaws

- **Nothing stops seceding from a merely-slow lift (a whim secession).** The licence condition — "the lift is
  stuck past my limit" — is each signer's **own clock** and own view; silence is indistinguishable from a slow
  honest voter (C9). So an arc can walk away from a lift that was only slow and would have committed, and the
  premature cost is the **same ±1** boundary imbalance whether the lift was dead or merely slow.
- **No validator-checkable "deadbeat" guard exists.** A guard that needs the stuck party's own cooperation can
  never fire against it; every expressible guard reduces to "the arc's own members agree it is stuck," which is
  exactly what unanimity already is. A boundary-timeout attestation is expressible but **power-equivalent** to the
  bare licence (only the arc's own side can sign it), and naming the stuck party is cheap but is not an evidence
  check.

## Open questions

- **The healing-lift alternative is not modelled.** Completing the arc via a separate healing lift needs the
  cross-lift reference above; the healing lift's own stalling, splitting or finding no route is the unmeasured gap
  (see [cross-lift heal](cross-lift-heal.md)).
- **A double-signing stuck party, and the shared finality tag.** Whether an agreed secession should outrank a
  later double-signature fraud proof, or stay below it, is the same open ranking question as the "closed" step —
  one answer should cover both; profiled on secession's carrier, not decided.
