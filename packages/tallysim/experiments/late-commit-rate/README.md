# Experiment: late-commit rate

**Question.** Of the payments that **commit**, how often does the commit reach a participant *after* that
participant's own per-position release deadline (a **late commit**), or **never** (a **dark party**) — as a
function of latency, dropped links, offline nodes, interior non-relayers, route length, and the deadline spacing
`step` relative to the per-hop delivery time `deliveryBound`?

**This measures delivery timing only, and is rule-independent.** It reads only *when* the self-voting decider
cast its commit and *when* each route seat first received the commit; it classifies, over a grid of per-position
deadline schedules, how often a seat's commit lands at/after its release deadline (late) or never (dark). None of
this depends on the engine's settlement rule — it is a property of **message delivery** — so the rates are usable
by the formal settlement studies (`packages/tallynet/formal/findings/`) whatever rule they assume. See
[`findings.md`](findings.md) for the numbers and [`../../docs/design.md`](../../docs/design.md) § Late-commit rate.

## The model in one paragraph

A **late commit** is when a lift's commit decision is made but the commit (or its proof) reaches some participant
*after* that participant's own per-position release deadline — the moment at which, under a release-as-written
rule, the participant would already have released its credit and so be short when the commit finally lands. A
**dark party** is a participant the commit never reaches at all. Each participant's deadline is `step · position`
after the decision (`grace = 0` throughout, the conservative form), where **position** is 0-based from the
deciding self-voting originator (`route[0]`, position 0) rising +1 per hop toward the payee. The commit proof
starts at the decider and walks one hop per delivery, so on a clean network seat `i`'s delay is exactly
`i · deliveryBound`, where **`deliveryBound`** is the per-hop commit-push delivery bound (the constant per-link
latency of a cell). **`Expire` cancels**: the decision and the position-0 deadline share the `Expire` origin, so
the classification depends only on the propagation delay `recv − decision` versus `step · position`, never on the
absolute expiry — the **latency sweep demonstrates this directly** (identical late rates at latency 50/100/200).

The two headline deadline settings each record carries flat (the full grid rides in the JSON-lines `bySetting`):

- **`subFloor`** — `step = deliveryBound` (the strict same-tick boundary). A proof arriving on the *same tick* as
  the deadline loses, so every *waiting* seat (position ≥ 1) is late here. This is the failing boundary.
- **`atFloor`** — `step = deliveryBound + 1` (the smallest integer `step` satisfying the formal `step >
  deliveryBound`). One tick above the per-hop bound, a forward-pushed commit is never late — so any lateness here
  is a commit that took **more than one hop's worth of delivery** to arrive (a contact-point pull), and any
  shortfall here is **dark**.

## Specs (`specs/*.json`)

Five committed late-commit-sweep specs over one **fixed mid-degree topology** — `scale-free` (Barabási–Albert),
`edgesPerNode = 3` (mean degree ≈ 5.8), **unlimited** capacity, 50 queries, `N = 100`, depth `D = 6`, a generous
discovery budget so route-finding never binds, `voterNomination: 'self'`, linear routes, seeds `[1, 2]` — each
one-dimensional, isolating a single axis:

| spec | entity | varies | what it isolates |
|---|---|---|---|
| `latency` | fast | `conditions.latency.value ∈ {50,100,200}` | **delivery timing, the clean anchor** — late rate vs `step/deliveryBound`, invariant to absolute latency |
| `drop` | fast | `conditions.dropFraction ∈ {0,.1,.2,.3}` | dropped links → **sample shrink** (fewer found + deadline voids), not dark/late on survivors |
| `sleeping` | fast | `conditions.sleepingFraction ∈ {0,.1,.2}` | offline nodes → **route loss / voids**, not a late-commit mechanism |
| `dark-party` | **real** | `consensus.nonRelayerFraction ∈ {0,.1,.2}` | interior non-relayers → **dark parties** (commit never forwarded past them) |
| `dark-party-contact` | **real** | `consensus.nonRelayerFraction ∈ {0,.1,.2}`, `contactPoints: true` | contact points **convert dark → late** (a stranded seat pulls the record) |

**Why two entities.** `nonRelayerFraction` is a `bad-actors` knob. The **fast** entity does not declare the
`bad-actors` capability, so the capability gate *refuses* a dark-party spec on it up front — the two dark-party
specs therefore set `entity: "real"`. The latency / drop / sleeping dials are `network-conditions`, which the fast
entity does declare, so those three run on the cheaper fast entity. (See
[`../../docs/design.md`](../../docs/design.md) § The entity interface (Capability gate).)

**Unlimited capacity is deliberate** — it keeps the swept failure mode clean of any capacity gating, so a
non-commit is always a delivery/fault effect, never a depleted tally. The `_note` field in each spec is a human
comment; the runner ignores unknown keys (it is **not** serialised into the output records — only `generator`,
`capacity`, `params`, `seed`, `metrics`, `timings` are).

### The latency / code-TTL ceiling (read before changing latency)

Each lift's session/transaction codes are minted with a TTL (default 600 000 ms of virtual time) **relative to
the mint**, so what matters is the *per-lift* settle time, not the absolute clock. At latency 200 and depth 6 the
deepest settle is a handful of round-trips (≈ a few thousand virtual ms) — comfortably under the TTL. A latency
pushed high enough that a commit push arrives past a code's expiry would make verification reject the record and
**void** the lift (`expired`), a different outcome than this experiment means to measure. Keep any latency well
under the TTL.

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs all five sweeps, writes out/ + late-commit-rate.jsonl
```

It writes per-spec `out/<name>.jsonl` and `out/<name>.csv`, then concatenates the five JSON-lines files **in
manifest order** into **`late-commit-rate.jsonl`** — one self-describing artifact (every record carries its
generator, capacity kind, swept coordinates, full late-commit `metrics` and the raw per-lift `timings`), each
record keyed by which `params` coordinate it carries. The sweep is fully deterministic: `regenerate.sh`
reproduces the committed output **byte-identically** (seeded network / workload / conditions / consensus /
identity streams). It runs in ≈ 3 minutes total.

The spec list lives in [`manifest.json`](manifest.json) — the single source `regenerate.sh` reads — so the two
can never drift. `yarn test` (`src/experiments-manifest.test.ts`, Layer 1) enforces at commit time that
`specs/`, `out/` and `late-commit-rate.jsonl` stay consistent (spec↔out↔combined); it does **not** re-run the
engine. The strong guard that *does* re-run the engine is [`../verify.sh`](../verify.sh) (Layer 2): it
regenerates every byte-stable experiment into a throwaway temp dir and fails on any byte drift — run it
deliberately after a change that could move simulator output. This experiment is auto-covered by both layers via
its `manifest.json` (`byteStable: true`); no edit to either guard was needed.

## Keep the grid modest (cost ceiling)

The late-commit phase drives the real sign-and-settle lift for every found route and mints a fresh ed25519
identity per node per query; **booking is skipped** (timing is read from the trace *before* any booking, and the
sweeps are unlimited-capacity so nothing depletes), which makes it cheaper than the commit-vs-found consensus
sweep. The grid is kept small on purpose: one entity count (`N = 100`), two seeds, 50 queries, and the real-entity
dark-party specs at just three cells each — ≈ 3 minutes total, comfortably agent-runnable. If you grow it, prefer
more seeds or finer sweep steps at small `N` over large `N`, and keep the real-entity (dark-party) specs smallest.

## Finding

See [`findings.md`](findings.md) (rate tables + prose) and [`../../docs/design.md`](../../docs/design.md)
§ Late-commit rate. In one line: **on a reliable network every commit lands on time at any deadline spacing above
the per-hop floor; late/dark commits come only from the two delivery faults that strike a route *after* the
commit decision — a non-relayer interior to a committed route (→ dark), and a contact-point pull recovering such a
seat (→ late). Dropped links and offline nodes do not cause late or dark commits; they shrink the committed
sample.**
