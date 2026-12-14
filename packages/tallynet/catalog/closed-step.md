---
name: Closed step
slug: closed-step
status: explored
short-name: tr0:rm7e-j3qr
cid: bafyreibce4hzm6ajufnstxg7v4lvkdnmrhoe7vxskmov62x7zdcq52io7a
evidence: complete
profile:
  honest-short: "No value layer modelled; adds a permanent honest split if an agreed closure is ranked above a later fraud proof"
  stays-locked: "the void's finality — until every participant has signed 'closed'"
  needs-person: "no"
  known-flaw: "any one participant keeps the void open forever by not signing (closure needs everyone online); and if closure outranks a double-signature proof, honest parties can split for good"
missing-terms: []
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

## Expressible

Short name **`tr0:rm7e-j3qr`** · CID `bafyreibce4hzm6ajufnstxg7v4lvkdnmrhoe7vxskmov62x7zdcq52io7a`.
Expressible in today's draft language; the typed rule set is
`closedStepRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts), built on
[commit wins](commit-wins.md). The term this entry used to wait for — the **shared ranking tag** —
landed as the rank's `agreed: true` marker: the rule `all(closed, participant) → void` is tagged
agreed-finality, one vocabulary-level marker shared across the finality designs rather than a
per-design switch. Note the fixture takes the **closure-wins** face by the rank's literal order (the
agreed rule above the commit catch-all); the closure-wins vs proof-wins question stays open and both
faces remain reported, not decided (see Known flaws).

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
