---
name: Sequential signing
slug: sequential-signing
status: explored
short-name: tr0:vkn8-xx8f
cid: bafyreiawnlkcszywvhal6uq54jfzc2hoh4wacjiw4uu7ytgyotoovdxvb4
evidence: complete
profile:
  honest-short: "No value layer modelled; two conflicting chains never form with an honest last signer (complete at 3), but are always available to a lying last signer"
  stays-locked: "any unsigned slot hangs the lift forever, unless a timeout is added — and the timeout then splits honest parties or lets the withholder time a flip"
  needs-person: "no"
  known-flaw: "the last signer can mint two conflicting commits or stall the lift forever — it has no successor to filter it, and with no timeout any silent slot hangs the lift"
missing-terms: []
findings:
  - file: untested-ideas.md
    section: "Model B: sequential signing around the circle"
  - file: summary.md
    section: "The candidate designs side by side"
---

# Sequential signing

Each participant signs **over the signatures before it**, so its vote has one slot in a chain, and the lift
**commits exactly when the chain is complete** — every slot filled, each extending the previous. The idea is
that one honest signer, extending only one chain, can never let two conflicting complete chains exist.

## Expressible

Short name **`tr0:vkn8-xx8f`** · CID `bafyreiawnlkcszywvhal6uq54jfzc2hoh4wacjiw4uu7ytgyotoovdxvb4`.
Expressible in today's draft language; the typed rule set is
`sequentialSigningRuleSet` in [`../src/ruleset/catalog.ts`](../src/ruleset/catalog.ts). The chained
facts landed with the vocabulary encoding's map-form fact declaration — `{ "link(i)": { extends:
"link(i-1)" } }` — and the commit decider is `complete(chain(link))` (every slot filled, each
extending the previous). The order-free property holds: the chain is a set of facts, each pointing at
its predecessor, so arrival order is never read. Two encoding notes: the slot index arithmetic
`link(i-1)` is the language's first encoded subtraction, and the signer-only "I extend only one
chain" promise is carried as the opaque `one-chain(self)` marker in the licence's `expects` (there is
nothing a validator could check). The appendix shows no void decider — pure sequential signing has no
void path — so none is encoded; that *is* the permanent-stall flaw below.

## Why it is parked

**Explored, ruled out by shown weakness.** The protection works for every slot that has an honest successor —
but **not for the last slot**, which has none.

## What was measured

From [`../formal/findings/untested-ideas.md`](../formal/findings/untested-ideas.md) Model B and the "Sequential
signing" row of [`../formal/findings/summary.md`](../formal/findings/summary.md) § The candidate designs side
by side. This model has **no value layer** — it measures whether two conflicting complete chains can form, not
who is left short. Evidence strength is **complete** on the honest case at three parties; the failures are
concrete witness traces.

- **Can two honest parties disagree (two conflicting chains)?**
  - **Never with an honest last signer** — one honest participant who extends only one chain blocks the second
    (complete at three parties; the mid-chain equivocation case holds too — a byzantine slot with an honest
    successor is firewalled).
  - **Always available to a lying last signer** — the last participant holds the unique final predecessor and
    can sign **two** content-distinct final links over it, producing two complete chains with **no honest
    party left in a position to filter either** (a 15-state witness). The pair the idea treats as a "harmless
    re-sign" is exactly the split.
- **Most a cheater (the last signer) gains:** it can mint two commits, or stall.
- **Evidence left behind:** a double link is proof; a withhold leaves none (a crashed last signer leaves the
  identical record as a deliberate withholder — silence cannot be told from an outage).
- **What can stay stuck:** any unsigned slot, forever — pure sequential signing has **no void path**, so one
  silent slot hangs the lift with no way out.
- **Must be trusted / online:** nobody, for the normal case, *if* waiting forever is acceptable.

## Known flaws

- **The last signer is unfiltered.** With no successor, the final slot can both **double-commit** (two
  conflicting chains) and **withhold** (never complete the chain). This is the structural weakness the idea was
  supposed to avoid, surviving only for the one slot that has no honest party after it.
- **No timeout means permanent stall.** Without an added deadline, any silent slot hangs the lift forever.
- **Adding a timeout reopens the family's dilemma.** Pairing it with a timekeeper's deadline void bounds the
  wait but needs a ranking between that void and a later complete chain: **void first splits honest parties for
  good; chain first lets the withholder time a flip** — the same late-flip / split tension the
  [commit wins](commit-wins.md) family runs into.
