---
name: Closed step
slug: closed-step
status: explored
evidence: complete
profile:
  honest-short: "No value layer modelled; adds a permanent honest split if an agreed closure is ranked above a later fraud proof"
  stays-locked: "the void's finality — until every participant has signed 'closed'"
  needs-person: "no"
  known-flaw: "any one participant keeps the void open forever by not signing (closure needs everyone online); and if closure outranks a double-signature proof, honest parties can split for good"
missing-terms:
  - "A shared ranking tag — one marker for agreed finality (a full 'closed' set) versus a later double-signature fraud proof, shared across the finality designs (closure, secession, human override) rather than written per design"
findings:
  - file: untested-ideas.md
    section: 'Model C: an optional "closed" step'
  - file: summary.md
    section: "The candidate designs side by side"
---

# Closed step

An **add-on** to [commit wins](commit-wins.md): after a void, each participant may sign **"I accept this as
closed"**, and a **full set** of closed signatures makes the void **final** — even under commit wins, where a
void is otherwise provisional (a later commit proof would re-lock it). It is **finality by agreement**: the
multi-party form of the two-partner timeout.

## Expressibility

A design the draft language **cannot yet express**. The `closed` signature itself needs nothing new (it is an ordinary signed fact), but
the design turns on the **open ranking question** below, and answering it needs **one shared ranking tag** —
a single marker for *agreed finality* (a full closed set) versus a later *double-signature fraud proof* — meant
to be shared across the finality designs ([closure](closed-step.md), [secession](secession.md), the human
override) rather than written separately into each. That tag does not exist in today's language, so this entry
shows **no short name or CID** (the `—` in the index). (Reported in
[`../docs/lift-rules.md`](../docs/lift-rules.md) § A10 and gathered in § Gaps found by the appendix, item 6.)

## Why it is parked

**Explored, ruled out by shown weakness.** The step is **optional**, and optionality is exactly the hole: one
party's refusal to sign leaves the void open forever.

## What was measured

From [`../formal/findings/untested-ideas.md`](../formal/findings/untested-ideas.md) Model C and the "Closed
step" row of [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side by
side. This model has **no value layer**; it measures whether closure can be manufactured, whether it holds
against a later proof, and what it costs. Evidence strength is **complete** on the honest kernel and on the
ungrounded-closure check; the failures are concrete witnesses.

- **Can an honest party end short?** No value layer, but closure adds a **permanent honest split** if an agreed
  closure is ranked **above** a later double-signature fraud proof: a party that flipped to commit *before* the
  closed set filled can stay split from one that saw it filled (`scratch-ClosedFinalSplit`, witness).
- **Most a cheater gains:** one participant keeps the void open forever, for free, by not signing.
- **Evidence left behind:** a signed "closed" is attributable; withholding is not (silence cannot be told from
  an outage).
- **What can stay stuck:** the void's finality, until **every** participant signs — closure needs everyone
  online.
- **Must be trusted / online:** every participant, online.

### Two results that bound the design

- **Finality cannot be manufactured.** The licence is **two-sided**: an honest signer signs `closed` only while
  its own view classifies the lift void, and a validator treats the void as final only on the full closed set
  **and** the void's own deciding count of votes. So a byzantine `closed` with no void count behind it cannot
  conjure finality — an honest validator rejects it (`ClosedByzClosed`, complete).
- **A full set is final against an ordinary commit proof under either ranking.** The open question bites only
  on a **fraud** (double-signature) proof: closure-wins blocks even that (at the cost of the permanent split
  above); proof-wins lets a fraud proof still flip a closed void. Both rankings are tested and reported;
  neither is decided.

## Known flaws

- **Cheap doubt — one withheld signature stalls finality forever.** A single crashed or silent participant
  leaves the void provisional permanently, because a full closed set is then structurally unreachable
  (`ClosedCheapDoubt`). Until the set is full, a party that signed `closed` is still flippable.
- **The ranking question has no free answer.** Rank closure above a fraud proof and honest parties can split
  for good; rank it below and a proven double signer can still reopen a void everyone agreed to close. This is
  the **same open finality question** the [secession](secession.md) add-on and the human override face — one
  answer should cover all three, and the model reports both ways rather than choosing (see
  [`../docs/lift-rules.md`](../docs/lift-rules.md) § Open).
