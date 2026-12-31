# TallySim design

TallySim is the Taleus **tally-network simulator**. It exists to answer Taleus's central research
question in two independent halves:

1. **Network shape** — *how connected must a tally network be before a payment can usually find a route
   through it?* This is measured by an **oracle** that sees the whole network and searches it directly.
2. **Protocol behaviour** — *does the real, decentralised routing protocol (`tallynet`) find the routes the
   oracle proves exist?* This is measured by replaying the protocol on the same networks (later tiers).

The two are kept deliberately apart (see [Tiers](#tiers)). This document is the canonical design; it grows
one tier at a time. This file currently covers the **network-model tier** (the data model, the capacity
model, the generators, and the structural utilities), the **oracle**, the **runner / experiments** tier
(the scenario/sweep model, the sweep runner, the metrics, the output serialisers, the CLI, and the first
checked-in experiment), and the **discovery-simulation** tier (the wiring that runs the real `tallynet`
protocol over a simulated network and runs one payment query to completion). It also covers the **discovery
and consensus metrics**, their sweep runners and CLIs, and the **trace & replay format**. The
**consensus-simulation** tier builds on discovery: it drives a found route through the real sign-and-settle
lift, records whether the lift commits / voids / stalls (and why), and moves money on commit. Both protocol
tiers run over either of two **media** — messages between nodes, or records on the tallies two partners share,
the way Taleus itself runs a lift (§ *Record medium*).

What the simulator should do, from the user's side, is [spec.md](spec.md); this file is how it is built, and where the two differ the spec is the target.

Read first: [`docs/architecture.md`](../../../docs/architecture.md) (the Taleus system overview) and
[`packages/tallynet/docs/design.md`](../../tallynet/docs/design.md) (the lift protocol this simulator
measures).

## Tiers

Causation separates the question into tiers that do not share code paths, so a failure in one is never
confused with a failure in the other:

| Tier | What it does | Status |
|---|---|---|
| **Network model + generators** | Build random tally networks as plain data. | built |
| **Oracle** | See the whole graph; answer *does a route exist / how much is payable / can debt clear* by direct search. The **ground truth**. | built |
| **Runner / experiments** | Sweep a parameter over many generated networks, run the oracle per query, record metrics, check in findings. | built |
| **Discovery / consensus** | Replay the real `tallynet` protocol on the same graphs: discover a route, drive it through sign-and-settle, move money on commit, and compare "found vs. oracle". | built (discovery + consensus drive/settle) |
| **Record medium** | Run route search and settlement as records on tallies, one step at a time, for the fast entity and for `taleus-core`'s own lift code. | built (discovery + settlement sweeps) |

The oracle answers *could the network ever have carried this lift*; the protocol tiers answer *did the
protocol find it*. Keeping the oracle independent of the protocol is the whole point — it is the yardstick.

## Package conventions

Unscoped Yarn-workspace package `tallysim`, modelled on `packages/tallynet`: ESM (`"type": "module"`,
`.js` import specifiers), TypeScript strict, tabs, single quotes, jest + ts-jest. Root `yarn build` /
`yarn test` / `yarn lint` pick it up automatically.

- **One sibling dependency: `tallynet`** (`workspace:^`). It never depends on `taleus-core`. This tier uses
  only `tallynet`'s seeded PRNG; later tiers also use its discovery engine and testing harness.
- **Platform-neutral core.** TallySim runs in Node *and* the browser (the viewer runs simulations live in a
  page), so the core imports no Node globals. A guard (`src/no-node-globals.test.ts`) greps every non-test
  source file for `Buffer`, `node:`/bare-builtin imports, `require`, `Math.random`, and wall-clock/timer
  globals. The shipped artifact is built under `tsconfig.build.json` with `types: []`. The only Node-specific
  file will be the future CLI (`src/cli/`), excluded from both the guard and the neutral build.
- **Determinism rule (load-bearing).** No `Math.random`. No behaviour may depend on unordered-key iteration
  (`Object.keys` / `Map` / `Set` traversal order deciding a result): iterate arrays in a defined order, or
  sort first. **Same seed ⇒ byte-identical network.**

## PRNG

TallySim reuses `tallynet`'s seeded PRNG — `SeededRandom` (mulberry32), from the `tallynet/testing` subpath
export — and does **not** inline its own. One seed therefore replays graph generation *and*, in later tiers,
the protocol's own randomness: the whole run is reproducible from a single seed. `SeededRandom` offers
`nextFloat()`, `nextInt(maxExclusive)` and `randomBytes(n)`. It is not cryptographically strong — simulation
and tests only.

## Model

The model is plain, JSON-serialisable data (`src/model.ts`), so a scenario can be saved, shared and
replayed. **Entities are nodes; tallies are edges.** Entities are index-based — an entity is just an integer
id in `0 .. entityCount - 1` (`EntityId`); no per-entity payload is needed at this tier.

```ts
interface Tally {
	stock: number            // entity id of the stock holder (conventionally the creditor side)
	foil: number             // entity id of the foil holder (conventionally the debtor side)
	balance: number          // b: units the foil currently owes the stock (signed)
	stockCreditLimit: number // L_stock: upper bound on b (Infinity = unbounded)
	foilCreditLimit: number  // L_foil: lower bound b >= -L_foil (Infinity = unbounded)
}

interface Network {
	entityCount: number
	tallies: Tally[]
	meta: { generator: string; params: Record<string, number>; seed: number; formatVersion: number }
}
```

Multiple tallies between the same pair are allowed (two tallies are two edges). Generators produce no
self-loops (`stock !== foil`).

**Serialisation and the `Infinity` sentinel.** A credit limit of `Infinity` means *unbounded* (the
"unlimited capacity" variant). `JSON.stringify` turns `Infinity` into `null`, so `serialize` / `deserialize`
map `Infinity` ↔ the JSON value `null` on the two credit-limit fields. A saved scenario round-trips exactly,
including unlimited limits and an empty network. `serialize` writes fields in a fixed order (deterministic
output); `deserialize` checks `meta.formatVersion` and rejects a version it does not understand.

## Capacity model

A lift (or payment) moves value across a tally in one direction; how much it can move before hitting a
credit bound is that tally's **directed capacity** (`src/capacity.ts`). The balance `b` is measured from the
foil's obligation — the units the foil owes the stock — so `b ∈ [-foilCreditLimit, +stockCreditLimit]`.
"Value flows X → Y" means Y ends up better off (X takes on the obligation). Then, per tally between stock `S`
and foil `F`:

```
cap(F → S) = stockCreditLimit - b     // value flows foil→stock: b rises toward +stockCreditLimit
cap(S → F) = b + foilCreditLimit      // value flows stock→foil: b falls toward -foilCreditLimit
```

Both are non-negative, and `cap(F→S) + cap(S→F) = stockCreditLimit + foilCreditLimit` — the **total swing**,
independent of `b` (the balance only sets the *split*). A zero-capacity direction (`b` at a bound) is a
valid, expected state. An `Infinity` credit limit yields an `Infinity` capacity in that direction.

**Scope — what this omits (decided here).** This is the MyCHIPs lift-capacity idea reduced to what the
**oracle** needs: raw credit-limit room, answering *does capacity exist*. It deliberately **omits the
trading-variable fee structure** — `target` / `bound` / `reward` / `clutch`, the `LiftLading` view in
[`docs/architecture.md`](../../../docs/architecture.md) and [`docs/trading-variables.md`](../../../docs/trading-variables.md).
Those bound a lift's *cost* and which routes an agent *prefers*, not whether a route physically *exists*.
Fees — and the balance dynamics that consume capacity over time — belong to the protocol tier and the
trading driver (§ *Trading run*, `sim/trading-run.ts`), not the oracle.

### Capacity / balance distributions

A generator assigns each tally its orientation (which endpoint is stock vs foil) and its
`(stockCreditLimit, foilCreditLimit, balance)` from a **parameterised distribution** chosen per run
(`src/distributions.ts`). Limits are produced as **non-negative integers** (so directed capacities stay
integers), except `unlimited`. **Balance defaults to 0** everywhere (a tally starts square).

| Distribution | Parameters | Limits | Balance |
|---|---|---|---|
| `unlimited` | — | both `Infinity` | 0 |
| `constant` | `limit`, optional `balance` | both `limit` | 0 (or the given `balance`) |
| `uniform` | `min`, `max`, optional `randomizeBalance` | each drawn uniformly in `[min, max]` | 0, or uniform in `[-foilCreditLimit, +stockCreditLimit]` |
| `lognormal` | `mu`, `sigma`, optional `randomizeBalance` | each `round(exp(mu + sigma·Z))`, `Z` standard normal (Box–Muller), clamped `>= 0` | 0, or uniform in `[-foilCreditLimit, +stockCreditLimit]` |

The number of `rng` draws depends only on the distribution kind (and `randomizeBalance`), so the stream
stays reproducible.

## Population

The `Network` model above is a bare graph: an entity is an integer id with no economic payload. The
**population tier** (`src/population/`) adds the vocabulary for an *economy* — who earns, who spends, who
trades with whom and which way value flows — as hand-editable JSON files plus a pure validator. It is the
stable data-model contract the profile-aware generator and the trading run build on; nothing in the graph,
capacity, generator, oracle or simulation tiers reads it, so the tier is purely additive. The user's view
of this area is [`spec.md` § Population](spec.md); the MyCHIPs-style `clearing` fields are the
[trading variables](../../../docs/trading-variables.md).

Like `model.ts` this tier is **platform-neutral and disk-free**: it defines and validates plain data. The
host reads the files from disk (part 3, the `NetworkSource`/server split — compare `tallysim-server`'s
`setup-file.ts` + `paths.ts`); the core never touches a filesystem. The data model and validators have **no
randomness** — turning a profile's ranges into one entity's concrete values is the job of the profiled
generator (`generate.ts`, below).

### The three shapes

- **`EntityProperties`** — one entity's **drawn** values: concrete numbers (not ranges), a parallel array
  index-aligned with the `Network` entity ids. Fields: `profile` (provenance), `reach`, `creditGiven` /
  `creditTaken`, `incomePerPeriod` / `incomePattern` / `incomePeriod`, `spendPerPeriod`, `savingShare`,
  `repeatShare`, `paymentSizeMean` / `paymentSizeSpread`, `timing` (`credit` = spends before it earns,
  `debit` = earns first), `clearing` (its own `{ target, bound, reward, clutch, joinsOthers }` lift policy),
  `availabilityShare`, `voterRole` and `hostility`. `connectedness` is deliberately **not** a field — a
  profile expresses "how many tallies" through its partner counts, so an entity's degree is emergent, not
  stored.
- **`Profile`** — a named kind of entity: `{ name, properties, partners }`. Each entry of `properties` is a
  `Range` (`{ min, max }`, drawn uniformly; a fixed value is `{ min: v, max: v }`) for a numeric field, or
  an `Enum<T>` for an enum field — either one literal or `{ weighted: [{ value, weight }] }` drawn
  deterministically (weights are relative; they need not sum to 1). A field omitted from `properties` takes
  its neutral default. `partners` is a list of `PartnerPreference` — `{ withProfile, count, direction }`
  where `direction` is `give` (value flows out to the partner), `take` (in from the partner) or `both`; the
  generator reads it to orient the resulting tally's stock/foil. `partners` may be empty (an isolated or
  auto-trading profile that contributes no tallies).
- **`Population`** — `{ size, mix }` where `mix` is `[{ profile, share }]`. The generator places `size`
  entities, drawing each one's profile by the shares, then wires tallies to satisfy the partner
  preferences.

**Neutral defaults and expandability.** `DEFAULT_PROPERTIES` is a complete `EntityProperties` minus
`profile` with every economic value at a no-op (`reach 0.5`; all credit/income/spend/payment `0`;
`incomePattern 'steady'`; `incomePeriod 1`; shares `0`; `timing 'debit'`; `clearing` all-zero,
`joinsOthers false`; `availabilityShare 1`; `voterRole 'self'`; `hostility 'none'`). The generator fills a
drawn value where the profile gives a range and this default everywhere else, so a profile that omits a
field still produces a runnable entity. Adding a future property is therefore a one-line edit here plus one
field on `EntityProperties`; older profile/population files keep validating and running unchanged — the
expandability rule from the spec.

### Validation (plain-language)

`validateProfile(profile)` and `validatePopulation(population, profiles)` each return an array of
human-readable sentences — empty when valid, one sentence per problem, each naming the file / profile and
the offending value (never symbol-only text), so a hand-editor can fix it without reading code.
`validatePopulation` runs `validateProfile` on every profile its mix names, so a population report surfaces
its profiles' own problems too. The checks:

- `size` is a positive integer; `mix` is non-empty; every `share > 0`; the shares sum to within
  `MIX_SUM_TOLERANCE` (`0.001`) of `1` (a straying sum is reported with its actual value).
- every `mix[].profile` has a definition; every `PartnerPreference.withProfile` (across every profile in the
  mix) is itself present in the mix — a profile wanting a counterpart the population omits is named.
- every `Range` has `min <= max` and, where the property requires it, `min >= 0` (the `reward` / `clutch`
  ppm fees may be negative — a subsidy — so they are exempt); the `0..1` share fields (`reach`,
  `savingShare`, `repeatShare`, `availabilityShare`) also need `max <= 1`, because the generator draws
  uniformly within `[min, max]` without clamping; `clearing.bound >= clearing.target` comparing the range
  floors.
- enum literals and weighted values are in the allowed set, with every weight `> 0`; an empty `weighted`
  list is rejected.

These validators are **pure and deterministic**: no randomness, and no unordered-key iteration — every list
is walked in a fixed order (profile property fields in declared order, a population's `mix` in file order,
each profile's `partners` in array order), so the message array is byte-stable for a given input.

**Scope boundary.** The validators check *file validity* only. They do **not** check whether partner
preferences can be met numerically, or whether economic flows close into a circle (money must flow in a
loop — workers paid by employers, spending at retailers, who pay suppliers, who are paid by employers — or
the population drains and stops). Those need the generator's wiring pass and belong to the generator's
`GenerationReport` (shortfall + flow-closure); this tier does not duplicate them.

### Starting files

A committed starting set lives at `profiles/*.json` (one file per profile) and `populations/default.json`,
outside `src/` (pure data, not compiled or bundled). The nine profiles — `worker`, `employer`, `retailer`,
`supplier`, `professional`, `executive`, `retiree`, `student`, `connector` — follow the spec sketches; the
`connector` is how a mega-hub (community bank, exchange) appears, with very high partner counts and
always-online availability. `default.json` is the spec's example mix (worker-heavy, summing to 1). A
standing test (`validate.test.ts`) loads every committed file and asserts it validates clean, so an edit
that breaks one is caught. Ranges are a reasonable first guess — revisit them if run outcomes look off.
Partner directions follow the generator's seller/buyer convention below: the side that provides value and
is owed money declares `give` (a worker *gives* labour to an employer; a retailer *gives* goods to a
worker), the paying side declares `take`, and both ends of a relationship should name each other, because
wiring is two-sided — a preference nobody reciprocates wires nothing (it is reported, not invented).

### The profiled generator

`generateProfiledNetwork(population, profiles, seed)` (`generate.ts`) turns a population into a wired
`Network` plus a per-entity `EntityProperties[]` (index-aligned with entity ids) and a `GenerationReport`.
The network is ordinary plain data (`meta.generator = 'profiled'`, `meta.params = { size }`), so the
oracle, discovery and consensus tiers run on it unchanged; `properties` rides alongside for the trading
run. It assumes the input passed `validatePopulation` (the host validates first) but still throws on a
contract breach — a profile name, in the mix or in a `withProfile`, missing from the profiles map.

**Two seeded streams.** All randomness comes from two `SeededRandom` sub-streams: the **property stream**
(`seed`) draws entity property values; the **wiring stream** (`seed + PROPERTY_SEED_OFFSET`, a fresh
constant distinct from the runner's `ECONOMY_SEED_OFFSET`) draws partner counts, `both`-orientation coins
and partner selection. The wiring RNG's raw float sequence does not depend on the property schema, but the
resulting topology is **not** invariant to schema growth: partner selection reads each stock entity's drawn
`reach` (a property-stream value) to bias the pick, and because every entity shares one property stream,
appending a field shifts later entities' draws — including their `reach`. So adding a property field can
move the topology unless `reach` is a fixed range for every entity. New `EntityProperties` fields still
append at the tail of the fixed per-entity draw order (so existing fields keep their relative positions
within an entity); restoring strict topology-invariance via per-entity property sub-streams is tracked in
`tickets/backlog/debt-tallysim-generator-property-stream-isolation`. The plain generators never enter this
code, so their capacity streams are untouched.

**Placement.** The mix is apportioned into integer per-profile counts by largest-remainder (Hamilton)
apportionment — counts sum exactly to `size`, ties to mix order, shares normalised by their sum. Entities
are then placed **interleaved** by a smooth weighted round-robin (each step every unexhausted profile
accrues its count as credit; the largest credit takes the id and pays back `size`), so every contiguous
id-window holds the mix roughly in proportion and "local" (nearby-id) partners span profiles.

**Property draw.** Per entity, ascending id: start from `DEFAULT_PROPERTIES`, draw each field the profile
gives (uniform over a `Range` — one draw whenever the field is present; weighted enums by cumulative
weight — literals draw nothing) in the fixed documented order; `incomePeriod` rounds to an integer `>= 1`.

**Canonical edges and orientation.** Every partner preference normalises to a canonical directed
profile-edge `(stock → foil)`: **stock is the credit-giving / selling side, foil the buying / owing
side** — `give` puts the declarer on the stock side, `take` on the foil side, and `both` contributes to
both canonical edges, each drawn tally assigned a side by a wiring-stream coin. A giver's preference and
its counterpart's matching taker preference describe the *same* edge (never double-created). Per edge,
each stock entity draws its out-count and each foil entity its in-count from the matching preference's
`count` range; an entity whose profile has no matching preference contributes **zero** on its side — which
is why both ends must name each other (see Starting files).

**Wiring.** Edges are wired in first-demand order; within an edge, stock entities ascending. Each wanted
slot picks a foil among those with a free slot, not the entity itself and not already tallied with it —
**one tally per unordered entity pair, globally**, so a mutual `both` never yields parallel tallies. The
eligible pool is sorted nearest-id-first and the pick index is `floor(len · u^(1/reach))` using the stock
entity's drawn `reach` (0 ⇒ nearest, 1 ⇒ uniform; one draw per selection). The matching is a greedy
heuristic, not an optimal b-matching. Credit limits come from the two entities' drawn values with **no
rng**: `stockCreditLimit = min(stock.creditGiven, foil.creditTaken)`,
`foilCreditLimit = min(foil.creditGiven, stock.creditTaken)`; a tally starts square (`balance = 0`).

**Report.** Wants that could not be wired aggregate into `unmetPreferences` per
`(declaring profile, withProfile, direction)` with `requested` vs `wired` — the generator proceeds with
partial wiring and never invents tallies. `flowClosure` builds the money-flow digraph over profiles — for
every canonical edge with any demand (wired or not), money flows **foil → stock** (the buyer pays the
seller) — and finds its strongly-connected components: the mix **closes** iff every participating profile
(one with a flow edge, or whose entities earn or spend) sits on a directed cycle; the rest are
`drainingProfiles` (in mix order) — a population that only pays some profile, or is only paid by it,
drains and stops.

## Generators

Four seeded generators (`src/generators/`), each `(params, rng?) => Network`. `rng` defaults to a fresh
`SeededRandom` seeded from `params.seed`, so **same seed ⇒ byte-identical network**; a shared `rng` can be
injected to interleave generation with other seeded draws. Each records a stable `meta.generator` id and its
numeric structural params in `meta.params`.

**Orientation rule (shared).** For each edge a coin is drawn from `rng`: heads (`< 0.5`) makes the first
endpoint the stock and the second the foil; tails swaps them. Topology is built first (the set of unordered
pairs), then each pair in array order is oriented and given a capacity draw — keeping structural logic
separate from the capacity distribution.

| Generator | id | Parameters | Shape |
|---|---|---|---|
| `uniform` | `uniform` | `meanDegree` (`k`) | Erdős–Rényi style: `m = round(n·k/2)` edges between random distinct pairs; parallel edges allowed. Poisson-ish degree. |
| `scaleFree` | `scale-free` | `edgesPerNode` (`m`) | Barabási–Albert preferential attachment: each new entity brings `m` edges to existing entities chosen proportional to degree. Heavy-tailed; a few hubs. |
| `clustered` | `clustered` | `communityCount` (`c`), `meanIntraDegree`, `bridgeCount` | Contiguous communities, dense within (ER to `meanIntraDegree`), with **exactly** `bridgeCount` inter-community edges. |
| `smallWorld` | `small-world` | `neighbors` (`k`, even), `rewireProbability` (`β`) | Watts–Strogatz: ring lattice of `k` nearest neighbours, each edge rewired with probability `β`. Rewiring preserves edge count (mean degree stays `k`). |

**Determinism guarantee.** Every generator draws only from the injected `SeededRandom` and iterates arrays
in a defined order; no result depends on unordered-key iteration. The same `(params, seed)` always produce
the same `Network`, verified by tests.

**Edge / degenerate behaviour.**
- `uniform`: `meanDegree = 0` ⇒ no edges; `entityCount = 1` ⇒ no edges (no self-loop possible).
- `scaleFree`: `entityCount <= edgesPerNode` ⇒ a complete graph among the entities (too few to seed
  attachment).
- `clustered`: a single community (`c = 1`) ⇒ all intra edges, no bridges; bridges need two non-empty
  communities; communities of size < 2 host no intra edges.
- `smallWorld`: `β = 0` ⇒ the pure ring lattice; `β = 1` ⇒ every edge rewired where a free target exists;
  `k = 0` ⇒ no edges. `k` must be even and `< entityCount`.

## Structural utilities

Pure graph utilities over a `Network` as an **undirected multigraph** (`src/structure.ts`), used for
generator-fidelity tests and reused later by the runner's metrics:

- **degree** — `degreeSequence` (per entity), `meanDegree` (`2·edges/entities`), `degreeHistogram` (a sorted
  `[degree, count]` array).
- **connected components** — `connectedComponents` via union-find over the undirected edges: component id per
  entity, component count, largest size, and the **largest-component fraction** (`largestSize / entityCount`).
  Isolated entities are their own singleton components, so an all-isolated network of `n` entities reports
  fraction `1/n`; a fully connected one reports `1`.

All iterate deterministically (entity index, then tally-array order).

---

## Oracle

The **oracle** (`src/oracle.ts`) sees the *whole* graph and searches it directly: it is the **ground
truth** the later discovery tier measures the real `tallynet` routing protocol against ("found vs.
oracle"). Keeping it independent of the protocol is the point — when a lift fails, the oracle says whether
the *network* could ever have carried it, separate from whether the *protocol* found it.

### Compiled graph view

The serialisable `Network` is convenient to build and store but slow to search, so the oracle compiles it
once (`src/graph-view.ts`, `buildGraphView`) into a **directed capacity graph** in CSR (compressed-sparse-
row) form:

- Each tally becomes **two directed capacity edges** — `stock→foil` with capacity `cap(S→F)` and
  `foil→stock` with capacity `cap(F→S)` (§ Capacity model). A graph view thus has exactly
  `2 · tallies.length` directed edges; parallel tallies become parallel directed edges.
- Stored as **typed arrays**: `offsets` (`Int32Array`, length `entityCount + 1` — node `u`'s out-edges are
  the slice `[offsets[u], offsets[u+1])`), `targets` (`Int32Array`), `capacities` (`Float64Array`, so an
  unlimited credit limit's `Infinity` is representable directly), and `edgeTally` (`Int32Array`, parallel to
  `targets`) — the index of the tally each directed edge came from, so a tally's two opposite edges share
  one id. This lets a cycle search tell the two directions of *one* tally apart from two *different* tallies
  between the same pair, which `clearingLoop` needs.
- **Deterministic build**: edges are emitted in tally order, and within a source's slice the neighbours
  appear in incident-tally order. Same network ⇒ byte-identical arrays; no result depends on unordered-key
  iteration.

An `Oracle` wraps one graph view and **reuses scratch buffers** across queries — a generation-stamped
`visited` array is cleared in O(1) by bumping a counter rather than re-zeroing O(n) per query — so a sweep
of ~1,000 route-existence queries over a 10,000-entity graph runs in **seconds, not minutes** (the parent
plan's performance target; guarded by a smoke test).

### Queries

Each algorithm is a small, separately-tested method:

- **Route existence + shortest length** (`routeExistence(from, to, amount, maxDepth)`) — **bounded
  breadth-first search (BFS)** from `from` over only the directed edges with `capacity ≥ amount`, stopping
  at `maxDepth`. Returns `{ exists, shortestLength }`, where `shortestLength` is the BFS level at which `to`
  is first reached (BFS gives the shortest hop count for free). `maxDepth` **counts hops**: a 1-hop path is
  length 1, and a `to` reachable only at `maxDepth + 1` reports `exists: false`.
- **Shortest route path** (`shortestRoute(from, to, amount, maxDepth)`) — the entity-id path `[from, …, to]`
  (length = hops + 1) of the shortest capacity-feasible route, or `undefined` when none exists. An
  **additive** companion to `routeExistence`: it runs the same bounded BFS (same `capacity ≥ amount` filter,
  same CSR neighbour order, same first-reach detection) plus a predecessor buffer it walks back from `to`, so
  `shortestRoute(…)?.length − 1` always equals `routeExistence(…).shortestLength`. `from === to` is a cycle,
  not a path, and returns `undefined` (see self-payment). Used by the voter-set runner to materialise the
  route whose parties the acceptance engine judges.
- **Self-payment / circular clearing** (`selfPayment(node, amount, maxDepth)`, and
  `routeExistence(X, X, …)` which delegates to it) — a payment to oneself is a **cycle**, not a zero-length
  path. Shortest directed cycle through `node` with every edge `capacity ≥ amount`, bounded by `maxDepth`.
  Computed as a bounded BFS: the shortest cycle length is `min over u of (dist(node, u) + 1)` across nodes
  `u` with a qualifying edge back to `node`; BFS processes nodes in increasing distance, so the first edge
  back is the shortest. The shortest possible cycle is length 2 (`node → v → node`); length 0 is never
  reported.
- **Max-flow** (`maxFlow(from, to)`) — maximum value payable, not just whether one unit is, via
  **Edmonds–Karp** (BFS-augmenting-path Ford–Fulkerson) on the directed capacity graph. Parallel edges
  add. Returns `Infinity` when an all-unlimited augmenting path exists. This is the **"ignoring depth, how
  much could flow"** figure, complementary to the depth-aware route-existence query.
- **Clearing-cycle availability** (`clearingCycles(node, amount, maxDepth, maxCount)`) — how many directed
  cycles with spare capacity (every edge `capacity ≥ amount`) pass through `node` up to `maxDepth`, via a
  bounded DFS seeking a return to the start. The count is **capped** at `maxCount` (`capped` reports
  whether the cap was hit), because cycle counts explode. Also returns the shortest qualifying cycle's
  length. Cycles are **directed** (the two ways round a loop are two distinct cycles) and counted by
  distinct edge-sequence, so parallel tallies yield distinct cycles.
- **Clearing loop** (`clearingLoop(node, amount, maxDepth)`) — the shortest cycle through `node` (every edge
  `capacity ≥ amount`, within `maxDepth`) that uses **no tally twice**. This is the ground truth the
  discovery tier measures the protocol's loop search against, because it mirrors `tallynet`'s per-nonce
  (per-tally) cycle prune. It therefore **differs from `selfPayment`/`clearingCycles` in exactly one case**:
  it rejects the `node → v → node` same-tally antiparallel bounce — out over one tally and straight back
  over the *same* tally, which is net-zero and clears nothing — while still counting a length-2 loop over
  two distinct *parallel* tallies. The distinct-tally rule only bites at length 2 (a simple cycle of length
  ≥ 3 through distinct interior nodes already uses distinct tallies), but it cannot be layered onto the
  node-level BFS of `selfPayment` — excluding the short bounce can force a longer route to a node whose
  shortest-path distance BFS has already fixed — so it uses the bounded-DFS shape of `clearingCycles`
  instead: enumerate simple paths, drop any edge whose tally is already on the path, keep the shortest
  closure. `selfPayment`/`clearingCycles` keep their deliberate digraph-cycle semantics (the bounce counts),
  matched by the brute force; `clearingLoop` is the distinct-tally variant for found-vs-oracle comparisons.

### Depth-bounded vs. unbounded

Route existence and the clearing queries are **depth-bounded** (`maxDepth` hops) — a real lift crosses a
bounded number of tallies. Max-flow is **not depth-bounded**: depth-bounded max-flow is a different, harder
problem (out of scope). The two are complementary — route existence answers "within `D` hops, can *a* unit
get through", max-flow answers "ignoring depth, *how much* could flow".

### Amounts

All amounts/capacities compare as the model's integers (stored in `Float64Array`). A non-positive `amount`
is **rejected** (throws) rather than treated as "any edge qualifies" — asking whether a payment of ≤ 0
routes is a programming error. With `amount > 0` the `capacity ≥ amount` filter prunes zero-capacity
directions automatically (an edge with `capacity === amount` qualifies; `capacity === amount − 1` does
not). `maxFlow(X, X)` has no distinct sink and returns 0 (self-clearing is `clearingCycles`, not an s–t
max-flow).

### Cost guidance for the runner

- **Max-flow is `O(V·E²)`** — far costlier than BFS. On a 10k-node sweep the runner tier must compute
  max-flow on a **sampled subset** of query pairs (or only on request), never on every query. Route
  existence/shortest-path (BFS) is cheap at this scale and can run on every query.
- **Clearing-cycle enumeration** can explode, hence the `maxCount` cap; the runner picks a cap that bounds
  per-node work.

### Tripwires

- **Capacities beyond 2^53.** Capacities are `number` (`Float64Array`), so a simulated capacity above 2^53
  would lose integer precision. Fine for all planned scenarios (simulated units stay small). *If* a
  scenario ever needs larger capacities, switch the capacity store to `BigInt64Array` and the oracle
  arithmetic to `bigint`. (Recorded at the `capacities` allocation in `graph-view.ts`.)
- **Max-flow cost.** As above — `O(V·E²)` means the runner must sample, not run max-flow per query on large
  graphs. (Recorded on `Oracle.maxFlow` in `oracle.ts`.)

### Verification

The oracle's correctness rests on an **independent exhaustive enumeration** on small graphs
(`src/oracle-brute-force.test.ts`): every simple path / cycle up to `maxDepth` enumerated directly, and
max-flow checked against a **min-cut subset enumeration** (a genuinely different computation, via the
max-flow/min-cut theorem). Existence, shortest length, cycle counts and capacity/depth respect are all
cross-checked against seeded random small graphs.

## Metrics

Metric aggregation is a **pure module** (`src/metrics.ts`): raw per-query results in, a run summary out — no
network, no oracle, no filesystem, so it is testable with hand-built inputs and the browser viewer reuses it
unchanged. The runner runs the oracle to produce the raw results, then calls one summariser per workload
kind. A scalar `DistributionSummary` (`count`, `mean`, `min`, `max`, `p50`, `p90`, `p99`, by linear-
interpolated quantile over the sorted samples) condenses each distribution.

Every run carries two **structural** metrics (one value per network, independent of the workload): the
network's actual `meanDegree` (`2 · edges / entities` — the headline x-axis, so a combined data file is
comparable across generators that parameterise degree differently) and its `largestComponentFraction`
(reusing `src/structure.ts`). A `payment` workload adds:

- **P(route exists)** (`pRouteExists`) — fraction of payment queries with a route within the depth bound;
  the headline metric, plus the raw `routeExistsCount`.
- **path-length distribution** (`pathLength`) — a `DistributionSummary` of `shortestLength` over the
  **successful** queries.
- **max-flow distribution** (`maxFlow`) — a `DistributionSummary` over the sampled pairs; present only when
  max-flow was opted into (see the runner).

A `clearing` workload adds `sampledNodeCount`, `clearingAvailability` (fraction of sampled nodes with ≥ 1
usable cycle), and a `clearingCycleLength` distribution over the nodes that have one.

**Degenerate inputs are guarded, not special-cased by the caller.** A fraction over zero trials is **0, never
`NaN`**; a distribution over zero samples reports `count: 0` with zeroed scalars rather than throwing. The
caller distinguishes "no data" by that `count`, never by a `NaN`.

## Runner / experiments

The runner turns a sweep description into a stream of per-run records; the CLI writes those records to files;
a first experiment uses the whole pipeline to answer the tier's headline question.

### Scenario and sweep model

Two plain, JSON-serialisable shapes (`src/scenario.ts`) describe an experiment, so a run can be saved,
shared and replayed:

- A **`ScenarioSpec`** is one network plus one workload. Its `network` (`NetworkSource`) is **either** a
  generator recipe — `{ generator, params, capacity, seed }` — **or** an already-materialised `Network`
  (`{ materialized }`); both are valid inputs and the runner materialises the former. The generator variant
  carries its `CapacityDistribution` explicitly (the generators need it, and it is not a plain number, so it
  cannot live in the numeric `params` map). The `workload` (`WorkloadSpec`) is a batch of random queries of
  one `kind` (`payment` or `clearing`), how many (`queries`), an `amount` distribution (`constant` or
  `uniform`), a depth bound (`depth`), a workload PRNG `seed`, and an optional opt-in `metrics` list.
- A **`SweepSpec`** is a `base` scenario, a list of `vary` dimensions (`{ path, values }`, each a dotted path
  into the base and the values to step it through), and a list of `seeds` to repeat every cell over. The
  runner takes the **cartesian product** of all `vary` dimensions — one record per `(valueA, valueB, …, seed)`
  cell. One or two dimensions is the readable norm (and what a plot wants); the runner imposes no arity cap,
  and the checked-in route-existence experiment uses three (degree, entity count, depth).

### Seeds — three independent reproducible streams

Each run derives **three** separate `SeededRandom` streams, every one offset by the run seed (one of
`spec.seeds`): the **network** seed (graph generation), the **workload** seed (query pairs + amounts), and
the **economy** seed (the trading seam, below). The network and workload seeds are independent (distinct base
seeds, distinct derived streams), so a cell repeated at a different run seed draws a genuinely different
network *and* workload, yet the whole sweep replays byte-for-byte from the spec. The determinism rule from
the model tier (no `Math.random`, no result depending on unordered-key iteration) holds end to end: **a sweep
run twice produces byte-identical output.**

### Records and the sweep run

`runSweep(spec)` is a **generator** that touches no filesystem: it yields one `RunRecord` per cell × seed and
retains none, so a large sweep streams without buffering. A `RunRecord` is `{ generator, capacity, params,
seed, metrics }` — the generator id and capacity-distribution kind (so a combined file is self-describing),
the resolved sweep coordinates (`params`, keyed by each `vary` path), the run seed, and the aggregated
`RunMetrics`. `runSweepToArray` collects a whole sweep for small cases and tests. The browser viewer drives
the same `runSweep` live in a page; only the CLI adds file I/O.

**Max-flow is opt-in per run** — a workload must list `'max-flow'` in `metrics`, because Edmonds–Karp is
`O(V·E²)` and far costlier than the BFS route-existence query. When enabled the runner samples a bounded
subset of the drawn query pairs (`maxFlowSamples`, default 32) rather than running it on every query. Default
is off.

### Output serialisation and the CLI

**Pure, platform-neutral** serialisers: a record → one **JSON-lines** string (the full nested record), and a
set of records → a **CSV summary** (one row per run; columns = `generator`, `capacity`, the varied param paths,
`seed`, then the scalar metrics, each `DistributionSummary` expanded to `count/mean/min/max/p50/p90/p99`
columns, each nested numeric object expanded **recursively** to dotted columns — one level for the discovery
sweep's `pruneReasons` (`pruneReasons.<reason>`), two for the voter-set sweep's composition
(`composition.<dist>.<stat>`); arrays are skipped).
Non-finite numbers (an unbounded max-flow is `Infinity`) serialise as JSON `null` / an empty CSV cell, matching
the model's `Infinity ↔ null` convention; finite records round-trip through JSON-lines exactly. A streaming
`CsvAccumulator` lets the CLI build the CSV on the **same pass** it writes JSON-lines, keeping only lightweight
per-row scalars rather than the full record set.

Both run-record kinds share one provenance shape (`generator`, `capacity`, `params`, `seed`, `metrics`) and
differ only in the `metrics` payload, so the machinery is **generic over the metrics shape** in
`serialize-records.ts` (`metricsRecordToJsonLine`, `createSweepCsvAccumulator(metricColumns)`, …). The oracle
serialiser keeps its `RunRecord`-typed functions (`recordToJsonLine`, `createCsvAccumulator`, …) as thin
wrappers that pin the oracle's canonical column order — so their byte output is unchanged — and
`serialize-sim-records.ts` adds the discovery-sweep counterpart (`simRecordToJsonLine`,
`createSimCsvAccumulator`, …) with its own column order (the found-vs-oracle fields, the six cost/timing
distributions, then the six prune-reason tallies). `serialize-consensus-records.ts` adds the **consensus-sweep**
counterpart (`consensusRecordToJsonLine`, `createConsensusCsvAccumulator`, …) the same way — reusing the generic
machinery, supplying only its column order (`pCommitGivenFound` and the commit/void/pending counts, the
`timeToSettleMs` / `messagesPerLift` distributions, the four `voidReasons.<reason>` tallies, then the
completion scalars `cooperatingMemberTotal` / `cooperatingCommittedTotal` / `cooperatingCompletion` /
`recoveredTotal`, the `pullMessagesPerLift` distribution, the plan-refusal scalars, and finally the
`creditHeldMsPerLift` distribution and the `permanentlyPendingCount` / `permanentlyPendingFraction` scalars).
`serialize-late-commit-records.ts` adds the **late-commit-sweep** counterpart (`lateCommitRecordToJsonLine`,
`createLateCommitCsvAccumulator`, …) the same way — reusing the generic machinery, supplying only its column
order (the run scalars `deliveryBound` / `attemptedLiftCount`, `committedLiftCount` / `totalParticipants`, the
`darkParticipantFraction` / `darkLiftFraction` scalars, then the two named-`step` late-rate views `subFloor.*`
and `atFloor.*`). Its one departure from the shared provenance shape: each record also carries a raw per-lift
`timings` list, which rides on the JSON-lines (so a downstream analysis can slice by route length / position
without re-running the sweep) but is **not** flattened into the CSV — the flattener recurses through nested
objects but **skips arrays**, so the nested `bySetting` deadline grid and the `timings` list are JSON-lines-only.

`serialize-voter-set-records.ts` adds the **voter-set-acceptance-sweep** counterpart
(`voterSetRecordToJsonLine`, `createVoterSetCsvAccumulator`, …) — the per-route acceptance engine swept across
networks and voting choices. Besides its own column order (the `routedCount` / `noRouteCount` /
`routeExistsShare` / `shareAcceptable` run scalars, the three `composition.<dist>.<stat>` distributions, then
the `concentration.*` scalars), it is the first record to carry **non-metric matrix coordinates** — `rule`,
`test`, `trust`, `wellKnownFraction` — which it emits via the generic machinery's optional `ExtraColumns`,
pinned between `seed` and the metric columns (a `null` `wellKnownFraction`, for a fraction-ignoring reading,
renders as an empty cell). Its per-length `acceptableByLength` array rides on the JSON-lines only (an array, so
the flattener skips it).

The **CLIs** (`src/cli/`) are the **only Node-specific files** in the package — they do file I/O, so they live
outside the neutral core, are excluded from the `no-node-globals` guard and the neutral `tsconfig.build.json`,
and are compiled with node types by `tsconfig.cli.json`. `cli/sweep.ts` drives the oracle sweep; `cli/simulate.ts`
drives the discovery sweep (iterating the **`async`** `runSimSweep` with `for await`); `cli/consensus.ts` drives
the consensus sweep (iterating `runConsensusSweep`); `cli/late-commit.ts` drives the late-commit sweep (iterating
`runLateCommitSweep` — see § *Late-commit rate*); `cli/voter-set.ts` drives the voter-set-acceptance sweep (iterating
`runVoterSetSweep`); `cli/trade.ts` drives the trading run — a time **series** of
one run, not a sweep, so it reads a single `SimScenario` (not a sweep spec) and takes a `--seed` (see
§ *Measuring*). Each CLI reads its spec (or scenario) JSON file, **streams** the JSON-lines
records to stdout (or `--jsonl <path>`) as each is produced, and writes the CSV summary to `--csv <path>`:

```
yarn workspace tallysim sweep <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]
yarn workspace tallysim simulate <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>] [--concurrent] \
    [--trace <trace.ndjson> [--query <i> ...] [--seed <n>]]
yarn workspace tallysim consensus <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]
yarn workspace tallysim late-commit <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]
yarn workspace tallysim voter-set <spec.json> [--jsonl <out.jsonl>] [--csv <out.csv>]
yarn workspace tallysim trade <scenario.json> [--jsonl <out.jsonl>] [--csv <out.csv>] [--seed <n>]
```

`consensus` deliberately carries **no** `--concurrent` (the consensus sweep is sequential-only — see § *The
sequential consensus sweep runner*) and **no** `--trace` (the consensus trace is a separate tier). `simulate`'s
`--concurrent` sets `SimRunnerDeps.concurrent`. Its optional `--trace` dumps one full, replayable
trace — of the sweep's **unvaried base scenario** (`spec.base`, with `vary` NOT applied) at the `--seed` run
seed (default 0), for the selected `--query` indices (default all) — by reusing `cli/trace.ts`'s `recordTrace`,
so that trace is byte-identical to what `cli/trace.js` would write for the same scenario + seed. It is **not** a
trace of a swept cell; use `cli/trace.js` on a materialised cell scenario for that.

### Farming independent jobs across slots

The experiment CLIs above are independent, deterministic runs — the trading-year showcase (500 entities ×
~365 periods, **hours** of wall-clock) per seed, the discovery/consensus sweeps per spec. Running a batch of
them one after another on one machine wastes most of the box. The **farm** (`cli/farm.ts`, `yarn workspace
tallysim farm`) *farms out* a list of jobs across a fixed number of parallel **slots**. It does **not** replace
any CLI: a **job** simply *is* one invocation of an existing CLI (`sweep` / `simulate` / `trade` / `consensus`)
against a spec file, producing that CLI's normal `--jsonl` / `--csv` output.

A **farm spec** (`farm/spec.ts`) is a plain JSON shape: the `cli` every job runs, the `outputs` each writes
(`jsonl` / `csv`), an `outDir` the per-job files land in (`<outDir>/<id>.<ext>`), **either** an explicit `jobs`
list (`{ id, argv }` — `argv` minus the `--jsonl`/`--csv` the farm injects) **or** an `expand` convenience
(one `trade`-shaped `--seed` job per seed, `id = seed-<n>`), and an optional `combine` naming a combined
artifact. `expandJobs(spec)` (pure) turns the spec into the explicit, ordered job list; **job order is the list
order (or the `seeds` order)** and is the single source of truth for every ordering decision. A duplicate `id`
is a spec error (two jobs would write the same output file and corrupt the merge), as is a `combine` target
that is itself one of the per-job part files.

```
yarn workspace tallysim farm <spec.json> [--slots <n>] [--summary <path>]
```

**The slot scheduler** (`farm/scheduler.ts`) is pure and platform-neutral — it touches no filesystem and no
Node globals (it passes the `no-node-globals` guard, living under `src/` outside `src/cli/`). It orchestrates an
injected `Worker[]` and injected side-effect callbacks (`combine` / `progress` / `now`). Total parallelism is
`Σ worker.slots`; a queue of pending jobs (in job order) and a set of free `(worker, slot)` units keep every
worker busy — a fast worker pulls more jobs, a slow one fewer — with no global barrier. A `host-lost` outcome
(the job never ran to completion) requeues the job **once** to any free unit; a second loss fails the farm. A
`job-error` (the CLI exited non-zero, or a declared output is missing) is a deterministic failure and is **never
retried**; on the first one the scheduler stops dispatching, lets the in-flight jobs drain, then rejects with a
`FarmError` — and writes **no** combined artifact.

**The job-order determinism contract.** Which worker/slot runs a job, and the order jobs *finish*, must never
affect a job's output bytes (those come from its argv alone, run by a deterministic CLI) nor the combined
artifact — `combine` concatenates the per-job files strictly in **job order**, never finish order (the exact
`cat part >> combined` the experiment `regenerate.sh` scripts do). So a farm of N slots produces output
**byte-identical** to running the same jobs sequentially (1 slot) and concatenating in order; the 1-slot run is
the reference every higher-slot run must match. This is proven on fake workers that resolve in a deliberately
scrambled order (`farm/scheduler.test.ts`) and anchored end-to-end on two tiny oracle `sweep` jobs
(`cli/farm.test.ts`).

The one Node-only piece is `cli/farm.ts`: it reads the spec, builds **one `LocalWorker`** (`name: 'localhost'`,
`slots` from `--slots`, default `os.cpus().length`) that runs each job as a child `node dist/cli/<cli>.js …`
process, forwarding the child's stderr to the progress stream prefixed `[localhost#<slot>]` so a long farm never
goes silent. On success it writes a `FarmSummary` (per-job `{ id, worker, wallMs, retries }` plus totals) to
`--summary` (default `<outDir>/farm-summary.json`). **The summary is provenance, not data** — it carries host
names and timings and so is *not* byte-deterministic; it is written to a side file and **never** enters a
combined artifact.

#### The LAN transport — spreading a run across machines over ssh

`cli/farm-remote.ts` adds a **`RemoteWorker`** that runs jobs on other machines on the developer's LAN over
`ssh`, plugging into the *same* `Worker` seam — the scheduler, job model, job-order determinism and the
retry-once-on-`host-lost` logic above are **unchanged and reused**. With `--hosts <file>` the CLI builds a mixed
`Worker[]` — a `localhost` entry → the `LocalWorker`, any other host → a `RemoteWorker` — and hands it to the
unchanged scheduler; without `--hosts` the single-`localhost` default stands, so single-machine behaviour is
unchanged. A **host file** is a small JSON list (`{ workers: [{ host, user?, slots? }], remoteRoot? }`): `user`
defaults to the local `$USER`, `slots` to the host's probed core count (then the `--slots` fallback), and
`remoteRoot` (default `~/.tallysim-farm`) is the base scratch dir on each worker. Real hostnames live only in a
**gitignored** host file; `experiments/farm-demo/hosts.example.json` is the tracked template.

```
yarn workspace tallysim farm <spec.json> --hosts hosts.json [--slots <fallback>]
```

**Build distribution is `rsync`, not a per-host install.** Two options were weighed — (A) checkout + `yarn build`
on every host (needs git, a matching toolchain, a network `yarn install` and a build per host) and (B) build
once locally and `rsync` the already-built tree out. **B is chosen** because it needs the least per-host setup:
only `node` + `rsync` + `ssh` on the worker. It works because of two verified facts about this repo — the yarn
workspace symlinks in `node_modules/` are **relative** (`taleus-core -> ../packages/taleus-core`) and
`nodeLinker: node-modules`. So `rsync -a` (symlinks preserved) of the **repo root** to `<remoteRoot>/<runId>/`
keeps those symlinks pointing inside the synced tree: on the worker,
`node <scratch>/packages/tallysim/dist/cli/<cli>.js` walks up to `<scratch>/node_modules`, follows the relative
symlink to `<scratch>/packages/taleus-core`, and resolves `@noble/curves` from the real dir under
`<scratch>/node_modules` — no install needed. The whole-tree sync also carries the spec files (they live under
`experiments/…`) for free; a job's spec-path argv is just rewritten to its repo-relative path under the scratch
root (an ad-hoc spec *outside* the repo is pushed into `<scratch>/specs/<id>.json` per job instead). The farm
runs from the **locally-built** tree (you build first, exactly as for a single-machine run — the farm itself
never builds), so the worker runs that same built code; the one-time first sync is the only expensive one
(rsync delta transfer makes later syncs cheap). If a future toolchain ever emitted **absolute** workspace
symlinks, the remedy is `rsync -L` / `--copy-links` (copy the symlink targets' contents).

**Per host, once per run (preflight):** `ssh` a liveness + `node --version` (>= 18) check and a core-count probe,
create the per-run scratch dir `<remoteRoot>/<runId>/` (a fresh `runId` per farm run, so concurrent farms on one
box never collide), `rsync -a` the built tree there, then a **resolution smoke test**
(`ssh … 'cd <scratch>/packages/tallysim && node -e "require.resolve(\"taleus-core\")"'`) so a broken sync (e.g.
absolute symlinks, a partial copy) is caught *before* any job is dispatched. A host that fails preflight is
**dropped with a clear warning** and the farm proceeds on the rest; if **no** host survives, it fails fast.

**Per job (`run`):** one `ssh` command — `cd <scratch> && node packages/tallysim/dist/cli/<cli>.js
<spec-rewritten-to-scratch> <args> --jsonl out/<id>.jsonl [--csv …] && test -s out/<id>.jsonl [&& test -s …]` —
streaming the remote CLI's stderr back prefixed `[<host>#<slot>]`; on exit 0 the per-job output file(s) are
`rsync`ed back to the local `outDir/<id>.<ext>`. The **failure → outcome mapping** is what makes the scheduler's
existing retry do the right thing, with no new scheduler logic:

- `ssh` connection failure (exit 255 / killed) → **`host-lost`** → the scheduler retries the job once (on the
  next free slot — not guaranteed a *different* host; see the retry caveat in `farm/scheduler.ts`).
- the remote CLI exited non-zero, **or** exited 0 but wrote no output → **`job-error`**: the trailing `test -s`
  checks are folded into the *same* `ssh` command, so a missing output becomes a non-zero exit. This is a
  deterministic failure (a bad spec fails identically on every host) and is never retried.
- copy-back `rsync` failed for any reason → **`host-lost`**: the output never arrived locally, so retry it once
  rather than leave a silently missing part in the merge.

On full success the scratch dir is best-effort removed from each worker; on failure it is left for debugging. The
`host-lost` → retry path is proven on fake workers in `farm/scheduler.test.ts`; `RemoteWorker`'s own command
construction and the `job-error`/`host-lost` classification are unit-tested on an **injected** ssh/rsync runner
(`cli/farm.test.ts`) — **no** test performs a real ssh/rsync or a real multi-host run (impractical in CI). The
cross-host determinism guarantee (a job's bytes depend only on its argv, so the merged artifact is identical
whichever host ran which job) rests on that argv-only determinism plus the manual LAN trial in
`experiments/farm-demo/` (its `README.md` is the click-level manual check).

### The "step the economy" seam

A real tally network is not static: entities trade, so credit capacity is consumed in one direction and
restored (especially by circular lifts) over time. This **oracle tier** does not model that — every tally
starts square (balance 0) and nothing moves it. The hook is the `EconomyStep { step(network, rng) }` interface;
each run calls it once, before the graph view is built, on the run's own (economy) `SeededRandom`. Only the
shipped default, `noOpEconomyStep`, exists.

**The real long-run trading model is not here — it is the trading driver** (`sim/trading-run.ts`, § *Trading
run*), which runs a profiled population's economic life over the real discovery + consensus substrate. That
driver supersedes the former backlog item `feat-tallysim-trading-model`. This seam is only a one-shot
plain-data balance *mutation* with no real entities and no protocol, so its sole remaining use would be a cheap
**statistical warm-start** for oracle sweeps — pre-ageing a graph's balances before a route-existence batch
without paying for real lifts. That use is not built; `scenario.ts`'s `EconomyStep` doc says the same. (Were a
warm-start ever written, a model that mutates a `materialized` network would have to clone it per run; the
no-op default never mutates, so the runner returns a materialised input by reference today — see the `NOTE` in
`runner.ts`.)

### First experiment — route existence vs. connectivity

`experiments/route-existence/` is the tier's first checked-in result. It asks the headline question —
**how connected must a tally network be before a payment usually finds a route?** — by sweeping four committed
specs (`specs/*.json`): the `uniform` (Erdős–Rényi) and `scale-free` (Barabási–Albert) generators, each with
**unlimited** capacity and then a **realistic** capacity (`lognormal`, `mu=3`, `sigma=1`, randomised balances
— median credit limit ≈ 20 units). All four hold the payment amount at a constant 10, so the *only* difference
between the unlimited and realistic runs is capacity. Each sweep varies the degree parameter × entity count
`N ∈ {100, 1000, 10000}` × depth bound `D ∈ {4, 6, 8}`, over seeds `[1, 2, 3]` (≈ 100 queries per run). The
whole grid runs in a few seconds (route existence is a cheap BFS), so the seed count is modest only by choice,
not necessity. `regenerate.sh` rebuilds and reproduces the committed `out/*.{jsonl,csv}` and the combined
`route-existence.jsonl` **byte-identically**.

> **How the byte-identical invariant is enforced — a two-layer drift guard.** The checked-in experiments pin
> numbers that this doc and the experiment READMEs quote, so stale committed data would silently make the prose
> lie. Two layers guard against that, reading the same per-experiment `manifest.json` (spec list + combined
> filename + `byteStable`), so they agree on which files each experiment owns:
> - **Layer 1 (cheap, in `yarn test`):** `src/experiments-manifest.test.ts` checks `spec ↔ out/ ↔ combined`
>   *structural* consistency with pure `fs` + `JSON.parse` — no engine, milliseconds, cross-platform. It
>   catches a spec added/removed without regenerating, a missing/empty `out/`, or a combined artifact that is
>   no longer the in-order concat of its parts. It does **not** re-run the simulator.
> - **Layer 2 (strong, out-of-band):** `experiments/verify.sh` rebuilds the workspace and actually re-runs every
>   `byteStable` experiment into a throwaway temp dir (via the `TALLYSIM_OUT_DIR` / `TALLYSIM_COMBINED_DIR`
>   redirect, so the working tree is never mutated), then byte-diffs the fresh output against the committed
>   files. This is the only layer that catches *the engine's output changed but `out/` was not regenerated* —
>   the staleness mode Layer 1 is blind to. It takes ~5-7 min and is **not** part of `yarn test`; there is no CI
>   in this repo yet, so it is run deliberately by a human/agent (and is the natural thing to wire into CI once
>   CI lands). The timing harness (`entity-scale`) is deliberately excluded — its `out/run.log` is wall-clock,
>   not byte-stable — and so is any spec a manifest declares `outOfBand`.
>
> **Results log.** Regenerating overwrites an experiment's `out/`, so `experiments/RESULTS.md` keeps one dated
> entry per notable run (commit, spec, scale, headline numbers, output location); out-of-band runs write dated
> output files so successive runs accumulate.

**What the data shows.** There are *two distinct thresholds*, and the headline metric tracks the second, not
the first:

1. **A giant connected component appears at mean degree ≈ 1** — the classic percolation threshold. In the
   `uniform` data the `largestComponentFraction` jumps from ~0 below degree 1 (0.05 at degree 1) to ~0.57 at
   1.5, ~0.80 at 2, ~0.94 at 3. So *structural* connectivity turns up right where theory predicts.
2. **Depth-bounded route existence turns up much later, along `degree^D ≈ N`.** Being in one component is not
   enough: within `D` hops a BFS reaches only ≈ `degree^D` nodes, so a route to a *random* target exists with
   useful probability only once `degree^D ≳ N`, i.e. `degree ≳ N^{1/D}`. The data fits this closely — e.g. at
   `N = 10000`: `D = 4` needs degree ≈ 10 (at degree 6, `6^4 ≈ 1300`, so `P ≈ 0.15`), `D = 6` crosses near
   degree 4–6 (`P` = 0.34 → 0.93), `D = 8` crosses near degree 3–4 (`P` = 0.47 → 0.92). Smaller `N` and larger
   `D` both pull the turn-up to lower degree, exactly as `N^{1/D}` says.
3. **Realistic capacity shifts the route-existence curve up (needs more degree / more depth).** With randomised
   balances, each tally's spare capacity in a given direction is roughly uniform over its swing, so a payment
   of 10 clears a single hop only ~¾ of the time; a `D`-hop path needs *every* hop to clear, shrinking the
   effective reachable set by ≈ `(¾)^D`. At matched `(N, D, degree)` the realistic `P` is consistently below
   unlimited — e.g. `uniform, N = 10000, D = 6, degree = 6`: `0.93` unlimited → `0.52` realistic; `N = 1000,
   D = 8, degree = 3`: `0.86 → 0.46`. The structural (`largestComponentFraction`) threshold is unchanged —
   capacity gates *flow*, not *topology*.
4. **Scale-free routes far more readily than uniform at the same mean degree.** Its networks are always a
   single component (`largestComponentFraction` = 1 everywhere — every new entity attaches to the existing
   graph), so the giant-component threshold is irrelevant; the binding constraint is depth. Hubs keep paths
   short — mean successful path length ≈ 4 hops even at `N = 10000` for `edgesPerNode = 4` (mean degree ≈ 8),
   vs ≈ 5.4 hops for `uniform` at mean degree 6 — so `scale-free, N = 10000, D = 6, degree ≈ 4` already routes
   at `P = 0.96` where the matched `uniform` cell sits at `P = 0.34`. Realistic capacity shifts it down too,
   but less severely, because the short hub paths cross fewer capacity gates.

The headline for Taleus: **mean degree ~1 buys a connected graph, but usable payment routing needs both
enough degree and enough hop budget that `degree^D ≳ N`, and real (finite, partly-consumed) capacity raises
the bar further** — hub-heavy ("scale-free") topologies clear that bar at much lower average connectivity
than uniform random ones.

### Voter-set acceptance — can a route be given a voter set everyone accepts?

`experiments/voter-set-acceptance/` is the tier's second checked-in result. A lift is decided by a group of
**voters** named in its proposal, and every party on the payment route judges that group before it promises; a
prudent party refuses a set it cannot trust (lift-model C7). That matters only if a route can actually be given
a voter set everyone on it accepts — and because trust in this network is **private and pairwise** (a party
trusts whom it opens tallies with, not a global list), the proposer cannot simply pick its own friends. This
experiment asks, over many generated networks, **how often an acceptable voter set exists** for a route. It is a
question about network *shape*, so it lives in the oracle tier: it never runs the protocol (it is entirely
separate from the protocol-tier stacked-voter refusal gate), and it only measures — it does not choose a voting
rule or a reading of trust.

**The per-route decision (`src/voter-set/`, platform-neutral).** For one route (the parties from payer to
payee), one voting rule, one acceptance test and one trust reading, the engine answers: does a set of voters
exist that **every** party on the route accepts, and if so, which concrete set would a proposer put forward?

- **Voting rule** `{ n, Q, label }` — `n` voters, `Q` of whom must agree to decide. Four rules: `single-referee`
  (1/1), `3-of-4` (4/3), `5-of-7` (7/5), and `all-participants`, whose `n` is the route length `L` and `Q =
  floor(2L/3) + 1` (just over two thirds), and whose voter set is **fixed to the route parties themselves**
  (nothing to choose).
- **Trust reading** (`voter-set/trust.ts`) — six structural readings of "whom does party `p` trust as a
  voter?". Four are **per-party**, each giving `p` its **own** set (never assumed mutual or shared, and always
  including `p` itself): `partners` (`p` plus everyone it holds a tally with, parallel tallies deduped),
  `partners-of-partners` (one tally further out), `well-known` (`p` plus the network's top-degree hubs, sized by
  a swept fraction — reusing `wellKnownEntities`), and `partners+well-known` (the union). The fifth,
  `nomination-backed` (the nominator-liability reading, 13.991), is **route-level**, not per-party, and lives in
  `voter-set/acceptance.ts`: under the chain-guarantee design a party accepts any voter the route's **proposer**
  bonds for, and the proposer may bond only its own tally partners, so the universally-accepted pool is the
  proposer's partners and acceptance turns on the *proposer's* degree, not on every party's neighbourhood. It
  ignores the well-known fraction and the proposer defaults to the payee (the payer mirror is a spec option). The
  sixth, `nomination-backed-no-stall-bond` (13.992), is the **counterfactual** to the fifth: identical on
  `c7`/`split`, but on the `stall` test it does *not* count the proposer's bond (a party is trusted for a stall
  only as the voter's own tally partner), measuring what stall availability would be lost if the panel-picker's
  bond did not cover a silent, nothing-settles stall. The chosen § 13.992 design *does* bond stalls, so
  `nomination-backed` is the reading it supports and this sixth reading is the measured "what if it did not".
- **Acceptance test** (`voter-set/acceptance.ts`) — for party `p` and candidate set `V`, let `u` be how many
  voters in `V` that `p` does **not** trust (a voter that *is* `p` counts as trusted). The route is accepted iff
  **every** party satisfies a threshold `u ≤ t`: `c7` → `t = Q − 1` (the distrusted voters cannot form a quorum;
  C7 as written); `split` → `t = 2Q − n − 1` (too few to split two honest parties — bound 2 of `tallynet`'s
  voting-rules findings, since any two quorums share `2Q − n` voters); `stall` → `t = n − Q` (too few to
  withhold a quorum). A negative `t` is unsatisfiable, so that degenerate rule/test is simply unacceptable.
- **Existence search by signature reduction.** For the choosing rules the candidate universe is every entity (up
  to 10,000), so enumerating "choose `n`" is intractable. Instead each entity gets an `L`-bit **signature** —
  bit `j` set iff route party `j` trusts it — because a voter's effect on acceptance depends **only** on its
  signature. Candidates are grouped by signature (≤ `2^L` types, each capped at `n`), and a pruned DFS over the
  types decides whether `n` voters can be chosen so that every party is trusted by at least `n − t` of them.
  `all-participants` needs no search (the voters are the route). Routes stay short (bounded by `D + 1`), so
  `2^L` and the DFS stay cheap; the 32-bit mask budget and the DFS blow-up are guarded tripwires in the engine.
- **The fixed chosen-set rule.** When a set exists the DFS returns the **first feasible** one under a fixed
  preference order (most-route-parties-trusting signatures first, ties by smaller mask, taking as many as
  possible of each) — deterministically the set a prudent proposer biased toward widely-trusted voters would put
  forward, not a neutral pick. The composition and concentration metrics are read against this one set, so the
  run is reproducible.

**The sweep (`voter-set/runner.ts`, driven by `cli/voter-set.ts`).** A dedicated `runVoterSetSweep` generator
materialises each network cell once, draws the payment routes once (reconstructing each with
`Oracle.shortestRoute`), then evaluates the full `rule × test × trust × well-known-fraction` matrix over those
shared routes and aggregates one `VoterSetRunMetrics` per matrix cell. Its two seed streams (network, workload)
match the oracle runner's discipline, so the same spec replays byte-for-byte. The headline metric is
`shareAcceptable` (routed payments with an acceptable set ÷ routed payments; no-route payments excluded, never
`NaN`); it also records the share **by route length**, the chosen set's **composition** (on-route / outsider /
well-known counts), and its **concentration** (top-voter share; fewest distinct voters whose routes cover half
and nine tenths of the acceptable routes — a greedy cover, so a high value states plainly that the design leans
on a few notary-like parties). The cross-cell **well-known fraction needed** (smallest fraction reaching
`shareAcceptable ≥ 0.9`) spans cells and is computed in the experiment's analysis, not per run.

The checked-in experiment sweeps seven specs — the `uniform` and `scale-free` generators at sizes `N ∈ {100,
1000, 10000}` with **unlimited** capacity (the voter question is about trust and shape, not capacity, so routes
are purely topological), plus the **profiled** population (real per-entity credit limits, capacity-aware
routes), whose `connector` hubs are the natural well-known voters — all at one depth bound `D = 8`, over seeds
`[1, 2, 3]`, 100 routes per cell. One spec per generator per size keeps each `regenerate.sh` step well inside
the runner's idle window (the two `N = 10000` specs run ~2.5–3 min each); byte-stability is guarded by the same
two-layer drift guard as route-existence.

**What the data shows.** Whether a route can be given an acceptable voter set turns almost entirely on the
**reading of trust**, secondarily on the **rule**, and only at the margins on the network. Under plain
`partners` trust most multi-party rules fail past a short route (each rule has a hard route-length cliff, because
no outsider is a partner of every party and the middle parties don't trust enough of each other), and the C7
test is far more forgiving than the stricter split/stall tests. Letting parties also trust **well-known hubs**
flips the fixed-size rules to near-universal acceptance with as little as 1 % of the network recognised — but
then **one hub sits in the chosen set of essentially every route** (maximal concentration: a hub-voter design is
a notary design). `all-participants` is the one rule whose well-known acceptance rises gradually with the hub
fraction and the one that stays spread across many voters, at the cost of needing much of the route online.
Extending trust one hop (`partners-of-partners`) is the cheapest large gain without any hubs, but its reach runs
out in the middle of a long route (it collapses to 0 % on the strict split test by six parties).
`nomination-backed` is the one hub-free reading with **no length cliff** — acceptance tracks the proposer's tally
degree, not the middle parties' neighbourhoods — so it keeps a split-safe panel reachable on 5–6-hop routes while
spreading the voter load across the graph (the lowest top-voter share of any reading, the opposite of the hub
tier's single notary). The full tables
(one per trust reading, plus by-length / composition / concentration / fraction-needed) and the plain-language
finding are in [`../experiments/voter-set-acceptance/README.md`](../experiments/voter-set-acceptance/README.md)
§ *Finding*; what this suggests for lift-model C7 is a reading for the developer, carried in the ticket's review
handoff, not decided here.

### Voter-set policy — can the chosen set spread across many hubs?

`experiments/voter-set-policy/` is the follow-on to voter-set acceptance. The acceptance experiment found that a
well-known-hub trust reading makes almost every route acceptable under a fixed-size rule, but that the
first-feasible (proposer-biased) set puts **one hub in essentially every route's voter group** — a
concentration-of-power and collusion target. This experiment asks whether one can *choose* the voter set, among
the many acceptable ones, to **spread the load across many hubs** while keeping acceptance high. Where the
acceptance engine asks "does an acceptable set exist, and what is the first-feasible one?", this asks "which
concrete set does a given selection *policy* pick?", then measures the spread and collusion of the chosen sets.
It stays in the oracle tier (it never runs the protocol) and only measures.

**The selection policies (`src/voter-set/policy.ts`, platform-neutral).** `makePolicySelector(policy,
routedCount, rng)` returns one **stateful per-matrix-cell** selector, called once per route in draw order.
Policies apply to the **choosing rules only** (`single-referee`, `3-of-4`, `5-of-7`); `all-participants` has no
selection freedom and is rejected. The policies: `minimal` (the acceptance engine's first-feasible set — the
concentrated baseline), `share-cap` (`k ∈ (0,1]`: no voter may sit in more than a fraction `k` of the chosen
sets — the existence search re-runs per route with capped voters made ineligible, losing some acceptance as its
price for spread), `rotating-panel` (`uniform` | `least-used`: draw the whole group from the pool of hubs
**every** route party trusts, so every pick is universally trusted and costs no acceptance; `least-used`
equalises usage), and `mixed` (one route party plus `n−1` pool hubs, verified against the test before use). The
PRNG is injected; the runner re-seeds it per route so draws are independent of earlier routes' consumption.

**The spread + collusion metrics (`src/voter-set/policy-metrics.ts`).** `summarizeVoterSetPolicyRun` extends the
baseline `VoterSetRunMetrics` (delegating the shared share/length/composition/concentration fields to
`summarizeVoterSetRun`, so the two never drift) with the **per-voter load** distribution (how many acceptable
sets each distinct voter appears in) and the **collusion exposure** — the share of acceptable lifts the single
worst smallest-splitting coalition of size `s = max(1, 2Q−n)` sits inside (`s = 1` for single-referee, `2` for
`3-of-4`, `3` for `5-of-7`; at `s = 1` it equals the inherited `topVoterShare`). The existing
`composition.onRoute` distribution already answers the hub-with-a-stake case (how often a chosen voter is itself
on the route), so no extra metric is added for it.

**The sweep (`voter-set/policy-runner.ts`, driven by `cli/voter-set-policy.ts`).** A dedicated
`runVoterSetPolicySweep` generator mirrors the acceptance runner cell-for-cell (same network/workload seed
streams, same draw-once discipline) and adds the policy axis innermost, so a `minimal` sweep reproduces the
acceptance experiment's numbers exactly. It is a **separate** CLI, serialiser (`serialize-voter-set-policy-records.ts`)
and experiment directory, so the acceptance experiment's code path and committed data stay byte-identical. The
checked-in experiment sweeps five specs — `uniform` / `scale-free` at `N ∈ {100, 1000}` (unlimited capacity) and
the `profiled` population — over `rule × test × trust × well-known-fraction × policy`, with trust restricted to
`well-known` and `partners+well-known` (partners-of-partners ruled out, `partners` kept as a zero-hub floor), a
short fraction ladder `[0.01 … 0.2]`, and `k ∈ {0.05 … 0.5}` on `share-cap`. `N = 10000` is deferred on cost
(`share-cap` re-runs the search per `k` per route); the two-layer drift guard is the same as the other
experiments.

**What the data shows.** The debate's gate 2 — ≥ 80 % split acceptance at L = 4–6 with top-voter share well
below 0.5 — is **reachable with margin, but only on a well-known-hub reading and only with a *rotating* panel**.
A `rotating-panel` (best: `least-used`) at a hub fraction of ≈ 0.1–0.2 holds split acceptance ≈ 1.00 while
cutting top-voter share from the `minimal` notary's ≈ 1.00 down to ≈ 0.03 / 0.11 / 0.20 (single-referee /
`3-of-4` / `5-of-7`) and two/three-hub collusion exposure to ≈ 0.055 — because every hub it seats is universally
trusted, so split and stall are as easy as C7. `share-cap` buys spread only by giving up acceptance and gives no
*pair*-collusion benefit (its pair exposure equals its single-voter share, since the proposer bias keeps
recombining the same capped pool). Under plain `partners` trust every policy gives 0 % L = 4–6 split acceptance,
so the whole result rests on a recognised-hub tier; the spread improves with the hub-pool size (`N × fraction`)
far more than with the network family. The full trade-off curve, collusion, per-voter load, the trust contrast,
the honest left end (fewer than `n` hubs) and the per-seed stability are in
[`../experiments/voter-set-policy/README.md`](../experiments/voter-set-policy/README.md) § *Finding*; what the
gate-2 verdict implies for promoting the hub-voter design is a reading for the developer, carried in the ticket's
review handoff, not decided here.

## Node / manager boundary

The protocol tiers (discovery, consensus) exist to test the **per-node code Taleus will actually run**. That
test is only honest if each simulated node decides from what *it* holds — never from a god's-eye view of the
graph. So the simulator is split into **independent nodes** and a **manager**, with a hard line between them:

- **A node** holds, and decides only from: its own tallies (and their live balances/limits — its ledger), the
  records it has received, its own ed25519 key, its view of the clock, and its own settings and policy. A
  node's *runtime* behaviour — forwarding a query, scoring and choosing a plan, nominating a voter, minting and
  signing a record, voting, booking a committed lift — reads only node-local state.
- **The manager** (the simulator driver: runners, trace recorder, experiments) may see everything, but only to:
  (1) **set up the world** — give each node its tallies, its trusted-voter list, its settings and policy, all
  derivable from the generated graph "as if handed out at birth"; (2) **inject faults** through the transport
  and resource layers (link drop/latency, sleeping/refusing/silent nodes, no-commit voters); (3) **start
  payments** by telling an originator node "pay X to Y"; (4) **observe** via traces and per-node counters, and
  read the shared tally store to compute metrics.

**World setup vs. runtime is the test.** Anything the manager computes from the whole graph is legitimate *only*
if it is handed to a node at setup and the node then reads its own copy at runtime. Degree-derived "well-known"
sets, per-node random seeds, per-node limits, voter nominations — all are **setup** inputs, not runtime
god-lookups. A runtime decision that reaches back into the global `Network` is a bug the isolation guard
(§ *Node isolation guard*) is built to catch.

**Per-node randomness and settings.** Each simulated node draws its codes from its **own** seeded stream, seeded
`deriveNodeSeed(baseSeed, nodeId) = fnv1a32(nodeId) ^ baseSeed` (`tallynet/testing`'s `InMemoryNetwork`), rather
than from one stream shared across the graph. So the session code a node mints at `discover` and the transaction
code it mints at `proceed` are node-local setup, not a shared-manager draw; likewise each node carries its own
plan scorer, its own refusal counter, and its own promise-margin / skew-grace settings (defaulting to the
tallynet constants when unset). This moves the **code/nonce byte-values**: seeded runs stay byte-identical run to
run, but no longer match pre-split checked-in code bytes. Deadlines are unaffected (they are `now + ttlMs`,
independent of the random bytes), and consensus commit/void correctness is value-independent (both ends of a link
derive `makeNonce(session, linkId)` identically, so *which* nonces collide — all cycle detection and record-link
keying read — is preserved). The **discovery-only** experiment metrics are unaffected by the split: each
discovery-only run reseeds every node's code stream from a fixed module constant at build (no cross-query
advance), and the aggregate discovery metrics (found, messages, nodes, prune reasons, rounds, timing) are
candidate-order-independent — a relay forwards to *every* viable neighbour, so even where the per-nonce order
moves, neither the set reached nor the counts do. Ticket 6.67 confirmed this empirically: `route-existence` and
`found-vs-oracle` reproduce **byte-identically** against post-split HEAD. The one place the moved byte-values
*do* surface is the **consensus** sweep, and only because its persistent nodes advance their code streams across
queries (§ *Seeing the changed capacity: persistent nodes + store projection*); 6.67 regenerated the
`commit-vs-found` CSVs on that account. (The remaining manager helpers `buildLift` /
`mintFromPlan` draw from a separate manager stream seeded directly by `baseSeed`; they are no longer on the runtime
lift path — the end-to-end runner mints each record through the node's own `proceed` off that node's own stream —
and survive only as hostile-actor / unit fixtures.)

**What legitimately stays god-view.** The **oracle** (ground truth — it is *meant* to see everything), the
**metrics** the manager aggregates, **fault injection** in the transport/resource layers, and the
**hostile-actor** tests that god-mint forged records to attack a real node's defences. These are manager
concerns, not node runtime.

**The god-view stand-ins, clearly labelled.** Until their decentralised replacements land, a few pieces are
manager-supplied setup handed *to* a node, never a node reaching out: the **circular-lift plan**
(`buildCircularOutcome` builds the shortest cycle from the graph and hands it to the originator as a plan —
the discovery *sweep* runner already finds loops over the real protocol, § Discovery simulation; wiring that
protocol-found loop into this consensus-lift path is `feat-tallysim-clearing-trace`); the **contact-point
stamping** on a chosen plan
(`runLiftForOutcome`, when asked, stamps the origin + voters a `physical` dial address, then the node mints from
that plan via `proceed`); the **plan choice** the harness makes for the node (until a node-local scorer replaces
it); and the **trace/viewer de-anonymisation** (`deanonymise.ts` inverts nonces over the whole graph to
*display* a run — an observer concern, not a node decision). The **voter set is no longer a stand-in**: it comes
straight out of discovery — the originator self-votes via the `selfVotes` setup knob (wired per query in
`runConsensusQueries`), and any self-voting route member or nominated referee folds in the same way.

The sections below describe each tier's mechanism against this boundary; where a mechanism is still being
migrated onto it, the implement tickets (`6.61`–`6.67`) name the gap.

### Node isolation guard

A static source-level test — `src/sim/node-isolation.test.ts`, modelled on the `src/no-node-globals.test.ts`
greps — stops a node's *runtime* code from quietly regaining the whole-graph view. Every module under
`src/sim/` is classified **node-runtime** (every export is a per-node decision that reads only node-local
state) or **observer/setup** (the manager: world setup, booking, fault injection, sweep runners, trace/metrics
observers, and the labelled god-view stand-ins). A node-runtime module may import only node-local dependencies
— `tallynet`, `@noble/curves`, `@optimystic/quereus-plugin-crypto` (the settlement path's text keys), and other
node-runtime siblings — enforced as a **positive allow-list**, so an
unlisted import (not just the three named god-view specifiers `../model.js`, `../oracle.js`, `./route.js`)
still fails, and a new `src/sim/` module fails the suite until it is consciously classified. Today the
node-runtime set is `plan-select.ts` (the plan scorer), `consensus-resource.ts` (the promise/vote port and
stacked-voter refusal), `terms.ts` (the node's own link-capacity view), `naming.ts`, `identity.ts` (a
node's key), and `settlement-hold.ts` (a settlement node's own recording value hold); everything else, including
`route.ts`'s two stand-ins, the settlement fact transport `settlement-transport.ts`, and the entity interface
(`entity.ts` + the fast entity `fast-entity.ts`, whose `instantiate` reads the whole graph at setup), is
observer/setup. It is a module-granular greppable guard, not a proof: it cannot see which export of a mixed
module is used, nor catch a node-runtime module mis-classified as observer — if a future leak slips through
either gap, tighten it to an AST/type-level dependency check.

### The entity interface

One simulated participant — a party plus the tallies it holds — sits behind a single interface, `SimEntity`
(`sim/entity.ts`), with interchangeable implementations chosen per run by name through `resolveEntity(name)`
(default `fast`; an unknown name throws, since running another entity would answer a different question). So the
same scenarios, traces and metrics run against either entity without touching the rest of the simulator (spec.md
§ *What is real*). An entity builds its population once per run, on each medium it runs on: `instantiate(EntitySetup)`
for the message medium (reached through `messagePopulation`, which refuses an entity without one), returning the
discovery `hooks`, the optional `consensusPorts` and the shared `TallyStore` (one record per tally; § *Moving money
on commit*); and `records(RecordSetup)` for the record medium (§ *Record medium*). Because a population reads the
whole graph at setup, the entity modules are **observer/setup** under the isolation guard; the runtime ports they
return delegate to the node-local producers (`terms.ts`'s capacity hooks, `identity.ts`'s signer), so no node
decision is inlined.

The **fast** entity (`fast-entity.ts`) is the deliberately-simple stand-in, on both media. On the message medium
it owns the discovery/consensus port construction (`consensusHooks` / `consensusPorts`, module-private, invoked only
by its `instantiate`) and backs the store with a plain in-memory map; on the record medium it keeps one plain shared
record per tally (`record-fast.ts`). An entity declares what it honestly answers **per medium**
(`capabilities.message` / `capabilities.record`; a medium it does not run on is absent). On the message medium the
fast entity declares `route-existence`, `capacity`, `discovery-reach`, `discovery-cost`, `consensus-commit`
(cooperative sign-and-settle), `network-conditions` (sleeping / late / dropped-link degradation) and `settlement`
(lifts run through TallyNet's `SettlementNode` by `settlement-host.ts`; § *The settlement path*) — not `bad-actors`
(hostile resource ports), `voter-nomination` (nominated / non-default voter policy), `deadbeat` or `trading`. On the
record medium it declares the record set (`RECORD_CAPABILITIES`): routing, capacity, reach and cost,
`network-conditions`, and `bad-actors` and `deadbeat` as behaviour on tallies (§ *Record medium*, Bad actors).

The **real** entity (`real-entity.ts`) is `taleus-core`'s own lift code over real-schema tallies, and runs on the
record medium only (`record-real.ts`; § *Record medium*). It declares the same record set as the fast entity and has
no message-medium population, so the capability gate refuses it any message-medium scenario, naming `medium`. It imports `taleus-core`, so it is
node-only: excluded from the neutral build and the browser bundle (`tsconfig.build.json`, the `no-node-globals`
guard), and registered through `registerRealEntity()` (`register-real.ts`, reached from a Node host through the
`tallysim/node` subpath) rather than a static barrel import, so the neutral barrel never pulls `taleus-core` into
the viewer.

On the message medium no entity declares `bad-actors`, `deadbeat`, `voter-nomination` or `trading`: the legacy voting
engine models those behaviours, but the fast entity does not answer them. On the record medium both entities answer
`bad-actors` and `deadbeat`; no entity answers `voter-nomination` (the record medium's rule sets decide on the payee's
vote, with no voter set to nominate) or `trading` on either medium.

**Standing cross-check.** The fast entity is trusted on large networks only because it is proven to match the real
entity on small ones. `record-cross-check.ts` runs the same payment sequence over the same network on both
entities' record populations and diffs each payment: the kind of result, routes found, queries and answers
recorded, the route taken, every member's outcome, each tally's verdict and every tally's balance afterwards. The
jest test `record-cross-check.test.ts` runs it on a line that spends a tally down, a ring with opening balances and a
small scale-free network over a drawn sequence. **Finding: full agreement**, with no narrowing of the fast entity's
capability set. (Were a divergence found, the fix is to narrow the fast entity's declared capabilities and record
here what was narrowed and why — not to loosen the comparison.)

**Entity selection.** A run names its entity by string, defaulting to `'fast'`. A scenario carries the name on
`SimScenario.entity` (optional, so it round-trips through a trace header unchanged), and both sweep runners resolve
per run with `resolveEntity(scenario.entity)` — the shared per-cell clone (`cloneSimScenario` in
`sim/sweep-clone.ts`) copies `entity` onto every swept cell. The `consensus` CLI takes `--entity` (and `--medium`)
to override a spec's base. The World runs the message medium, so it runs the fast entity: its constructor default is
`'fast'`, and a `generate`/`load` naming an entity without a message-medium population (`'real'`) is refused at
setup with the reason. `scenario()` stamps the active entity into the saved trace header, so a replay / Run-it-live
rebuilds the same kind.

Because it books only cooperative commits, the fast store is simplified to match: `ledger.ts`'s `bookInto`
decrements directed capacity along every hop of a fully-cooperative route — the sole shape its declared set can
produce (a partial commit, where a `commit` outcome leaves some member un-committed, arises only from a hostile
non-relayer-with-contact-points case, which the absent `bad-actors` capability refuses up front) — and **throws
loudly** if ever handed a partial, rather than silently booking a subset.

**Capability gate.** Before a run builds any node, the simulator checks that the chosen entity can answer every
question the scenario asks. `src/world/capability.ts` is the one place this mapping lives: `requiredCapabilities`
reads the plain scenario data and returns the capability set it needs (`route-existence` + `capacity` always; the
medium — `message-medium`, or `record-medium` when `medium` is `'record'`; on the message medium, `consensus-commit`
when a `consensus` block is present, or `settlement` in its place when `consensus.path` is `'settlement'`;
`network-conditions` when a run makes nodes sleep, answer late, or links drop; `bad-actors` when `consensus` injects
refusers, non-relayers, silent-after-promise nodes, or stacked voters; `deadbeat` when `consensus.deadbeatFraction`
`> 0` (a deadbeat is a cooperative party offline until past the deadline, not a hostile actor, so it maps to its own
capability); `voter-nomination` when `consensus` nominates a non-self voter set (`voterNomination` ≠ `'self'`) or
overrides the consensus threshold (a `consensusMethod` block); the opt-in `discovery-reach` / `discovery-cost`
metrics when a workload names them). The World and both sweep runners refuse up front — before `buildSimNetwork` —
naming the entity, every missing capability, and the knob that needed each. A World's injected faults map through the
same source of truth (`capabilitiesForFaults`: behaviour faults need `bad-actors`, link faults need
`network-conditions`), so the World refuses a `refuse` / `vote-void` / `non-relay` fault at inject time.

**What runs where.** The hand-driven protocol-defence tests (forgery rejection, equivocation detection, junk-commit
flood rejection, the recovery loop, non-relayer stranding, multi-voter / nominated-referee folding) are white-box
`tallynet` tests driven through `buildSimNetwork`, which bypasses the capability gate — they run identically no matter
which entity backs the store, so they live once at the engine level (`hostile-scenarios.test.ts`,
`voter-harness.test.ts`, `consensus-timeout.test.ts`). The sweep- and World-level runs of those behaviours are refused
by the gate, pinned in `consensus-runner.test.ts`, `late-commit-runner.test.ts`, `trading-run.test.ts`,
`world/fault.test.ts` and `cli/world.test.ts`.

### Scale

The fast entity exists "for large networks" (spec.md § *What is real*); ticket 9.31 puts a number on that
claim by timing real wall-clock cost through the actual discovery path — `materializeNetwork` →
`buildSimNetwork` → `drawPaymentQueries` → `runQuery`, the same code an experiment or the viewer drives, not
a bespoke timing shim. The harness (`experiments/entity-scale/scale-timing.mjs`, reproduced by its
`regenerate.sh`) builds one `scale-free` (Barabási–Albert) network, `edgesPerNode = 3` (mean degree ≈ 6),
**unlimited** capacity (isolates discovery cost from capacity gating — a finite/randomised distribution would
conflate capacity-pruning cost into the timing), depth bound `D = 6`, payment amount 10, fixed seeds (network
1000, workload 2000), and times a batch of discovery-only payment queries at each size. Measured on an 8-core,
15 GB-RAM machine, Node v22.23 (default V8 old-space limit ≈ 4.3 GB):

| entityCount | tallies | queries | mean/query | p50 | p90 | max | peak RSS |
|---|---|---|---|---|---|---|---|
| 10,000 | 29,991 | 20 | ≈ 2.3 s | ≈ 1.1 s | ≈ 4.5 s | ≈ 10.7 s | ≈ 1.2 GB |
| 50,000 | 149,991 | 12 | ≈ 30 s | ≈ 4.2 s | ≈ 38 s | ≈ 268 s (4.5 min) | ≈ 6.3 GB |

**10,000 entities completes comfortably** on Node's default heap — every query answers in well under the
default 10-minute agent-run budget, typically in a few seconds.

**50,000 entities hits a real ceiling.** The default heap OOMs partway through the batch; completing it needs
a raised limit (`NODE_OPTIONS=--max-old-space-size=12288`, which `regenerate.sh` sets). Even then the per-query
cost is **heavily tailed**: most queries answer in well under a second to a few seconds, but a minority (2 of
the 12 drawn here) cost 40 s and 4.5 minutes respectively, driving peak RSS from ≈ 2 GB to ≈ 6.3 GB. This is
not a cross-query leak (RSS plateaus between the expensive draws — the cheap queries add negligible memory);
it is dominated by the few `(from, to)` pairs whose search fans out across most of the graph. **Why:** mean
degree 6 at depth 6 puts `degree^D = 6^6 ≈ 46,656` almost exactly at `entityCount = 50,000` — the same
`degree^D ≈ N` threshold that § *First experiment — route existence vs. connectivity* identifies as where a
random target becomes reachable within the depth bound with real probability. Sitting right at that threshold means
many queries' searches must reach deep into the hub structure before terminating; because the real
decentralised protocol has no global "visited" dedup (a relay forwards to every viable neighbour — §
*Rounds ↔ hops*), the candidate/session state for a search that reaches most of a 50,000-entity graph is far
larger than the oracle's linear BFS needs for the same reach, so a worst-case pair costs minutes and gigabytes
where a typical pair costs milliseconds. The ceiling is therefore a property of discovery's distributed search
at this particular `(degree, depth, entityCount)` point sitting at the connectivity threshold, not of entity
count alone — the smaller, off-threshold `found-vs-oracle` grids (§ Discovery simulation) never hit it.

**Reproduce:** `packages/tallysim/experiments/entity-scale/regenerate.sh` (rebuilds tallysim, runs the harness
at both sizes, writes `out/run.log`); see that directory's README for the sweep-grid-cost convention this
follows. `scale-timing.mjs`'s sizes/queries/degree/depth/seeds are all CLI flags (its header comment documents
them) for measuring other points.

## Discovery simulation

The oracle tier answers *does a route exist* with a god's-eye view of the whole graph. The **discovery
simulation** tier (`src/sim/`) answers a harder question: does the real decentralised route-discovery
protocol (`tallynet`), where each node sees only its own tallies, *find* the routes the oracle proves
exist? It runs the actual `tallynet` protocol over a simulated tally network on compressed, deterministic
time, so a payment search behaves as it would on a live network — honouring each node's local-only view of
capacity, plus latency, dropped messages and sleeping nodes — and the experiment measures the gap between
what the network *could* carry and what the protocol *found*.

The discrete-event machinery is **not** rebuilt here. `tallynet/testing` ships the `VirtualClock` (a
min-heap of timers; time advances only when a timer fires) and `InMemoryNetwork` (one discovery node per
graph node, wired over that clock, with per-link `latencyMs`/`drop` conditions and a shared seeded
random). This tier consumes them; everything simulator-specific lives in `tallysim`.

### Node ↔ entity naming

`tallynet` keys nodes by string name; tallysim entities are integers `0 .. entityCount − 1`. `sim/naming.ts`
holds the single bijection — `entityName(id) = String(id)`, `entityId = Number` — and `linkIdForTally(i) =
"T" + i`, shared by the harness (building the graph) and the conditions compiler (keying per-link
conditions) so the two agree on a link's identity without sharing state. Trace events and metrics map a
node name back to an entity id through `entityId`.

### Capacity equality with the oracle (the correctness anchor)

Each tally becomes one discovery link with `node1 = entityName(stock)`, `node2 = entityName(foil)`,
carrying one `'L'` intent whose terms are `{ capFwd: finiteCap(capStockToFoil(t)), capBack:
finiteCap(capFoilToStock(t)), amount: 0 }` — computed from the **same** `capacity.ts` helpers the oracle's
graph view uses, with `finiteCap` mapping an `unlimited` tally's `Infinity` to `Number.MAX_SAFE_INTEGER` at
construction so no minted lift record ever carries a DAG-CBOR-rejecting `Infinity` (see § Driving the lift).
`InMemoryNetwork` produces the reverse (`node2 → node1`) view via `invertLiftTerms` (swap the two directed
capacities). So a node `u`'s forward view of a link to neighbour `v` has `capFwd = cap(u→v)`, identical to
the oracle's directed edge `u→v`. The node policy (`sim/terms.ts`, `makeCapacityHooks`) overrides only the
two capacity checks of `tallynet`'s default hooks: `negotiateIntent` forwards a candidate only when
`capFwd ≥ amount` (so a node forwards over only its own tallies that can carry the amount — a real node
acting on its local view, which also keeps the message count honest), and `planSatisfies` re-checks every
hop (and rejects an empty path — a payment's originator is never the payee here). The required amount
**rides on the query**, never a closure, so one reused network serves many queries at different amounts.

Because every protocol hop maps onto an oracle directed edge with identical capacity, **every route the
protocol returns is one the oracle confirms** — `found ⊆ oracle` at matched depth. An `unlimited` credit's
capacity is carried as the finite `Number.MAX_SAFE_INTEGER` sentinel (above), which compares and inverts
identically to `Infinity` for `capFwd ≥ amount`, so the result set is unchanged and CBOR's `Infinity`
rejection never arises.

### Rounds ↔ hops: one round per level, `maxDepth = L`

The oracle's `maxDepth` counts hops (a 1-hop path is length 1), and so does the protocol's: a route of
**L** hops is found at exactly `maxDepth = L` — one round per level — and missed at `maxDepth = L − 1`.
The two use the same hop count, so **no depth doubling is needed**: the harness passes `discover maxDepth
= query.depth` and compares the oracle at the *same* depth, and that comparison is now apples-to-apples.
Every target in this tier surfaces as a *peer-match terminus* (a neighbour resolves the target from its
own adjacency rather than the search entering it as a relay), which resolves the final hop in the same
round and so costs no extra round — an L-hop plan has `path.length = L ≤ maxDepth = L`.

> An earlier version of this section claimed reach was `⌊maxDepth/2⌋ + 1` — "~half the ceiling",
> `maxDepth ≥ 2(L − 1)` — and told depth sweeps to "budget roughly double the hop distance". That
> doubling was **not** a protocol property: it was an artifact of the `tallynet/testing` `VirtualClock`
> under-draining discovery's per-level completion cascade, which folded instant answers one round late.
> The clock now drains a full macrotask between fires — flushing a cascade of any length in one hop — so
> the systematic 2× undercount is gone. See the drain docs atop `tallynet`'s `src/testing/clock.ts` and
> `docs/design.md` § Route search.

The robust, always-true guarantee remains **`found ⊆ oracle`** (every found `path.length ≤ depth`, every
hop `capFwd ≥ amount`), **never `found iff oracle`**: the protocol is a greedy, distributed search, so it
can still miss routes the whole-graph oracle sees. But that remaining found-vs-oracle gap is now **real
protocol loss** (greedy pruning, degrading conditions) — the thing the degradation experiment is meant to
measure — not a fixed simulator-clock undercount layered on top of it.

### Network conditions

The degrading conditions are the whole point of the experiment, so the **oracle always runs on the full,
undegraded network**; only the protocol run is degraded. `sim/conditions.ts` compiles a declarative
`ConditionsSpec` into the harness's static per-link `conditions` map plus a sleeping-node set, drawing every
choice from a **dedicated** `SeededRandom` stream (a conditions seed, independent of the
network/workload/economy seeds). It must be precomputed from its own stream because the harness's shared
random mints session codes: drawing conditions from it would make session codes shift whenever a condition
changed and break determinism. (Outcomes never depend on session-code *values*, only nonces do, so the
harness seeds that shared stream from a fixed module constant.)

Selection is **count-based**, not Bernoulli: each fraction picks exactly `round(fraction · poolSize)`
members via a seeded partial Fisher–Yates shuffle, so a test can assert a precise count. Mapping to the
per-link surface:

- **Sleeping node** (never answers): both incident links `drop`. A sleeping delivery never resolves (no
  timer armed), so the sender's budget skips it each round and it is pruned at the depth ceiling. Note that
  a sleeping *target* does **not** block a route — a neighbour resolves the peer-match from its own
  adjacency without delivering to the target; only a sleeping non-target **relay** blocks.
- **Late node**: both incident links carry `lateLatencyMs`, chosen to exceed a round budget; the
  participant folds the late answer into a later round rather than losing it.
- **Dropped links**: a `dropFraction` of the links *not* incident to a sleeping/late node `drop`.
- **Base latency**: every remaining link draws `latencyMs` from the `latency` distribution (omitted ⇒
  instant).
- **Precedence** (per link): sleeping (drop) > late (lateLatencyMs) > dropFraction (drop) > base latency.

Sleeping and late are an **undirected approximation** (both incident links carry the condition) — the
correct "this node contributes nothing / answers late" model for a per-link condition surface, which cannot
distinguish a tally's two directions and does not need to for this tier.

### Running one query

`buildSim(network, conditions, conditionsSeed, trace?, options?, consensus?)` (in `sim/sim-build.ts`, the
convenience the running-one-query path uses) instantiates the chosen entity's population from the optional
`consensus` config, then hands its discovery `hooks` + `consensusPorts` to `buildSimNetwork`, which materialises
the discovery graph, compiles the conditions, and wires an `InMemoryNetwork` over a fresh `VirtualClock`.
`runQuery(sim, { from, to, amount, depth })` issues `discover`, drives `clock.runUntilIdle()` to settle it,
and returns `{ sessionCode, plans, found }`. It never throws for "not found" (empty plans), for `from ===
to`, or for a network with fewer than two entities. One `InMemoryNetwork` serves every query in a run (no
balances move in this tier; per-session state lives in per-node stores, so queries do not interfere).

The optional `consensus?: { identitySeed, resourceFor? }` turns on the atomic promise/commit engine: each
graph node gets a deterministic ed25519 identity (`sim/identity.ts` — `(identitySeed, name)` ⇒ a
reproducible key from its own seed stream, never a shared RNG) and, optionally, a failure-injecting resource
port (`sim/consensus-resource.ts` — `makeSimResources`, keyed by **entity id**, adapted to the harness's
node-name key at the boundary). Omitting `consensus` leaves the discovery-only wiring byte-for-byte
unchanged, so the pinned discovery sweeps pay no keygen. This is Phase-1 mechanism only — nothing drives an
end-to-end payment lift yet (that is `tallysim-consensus-drive-settle`).

Scope: the sweep runner drives **both** payment route discovery and **clearing-loop discovery** — a self-is-
target search where a node finds a circular loop back to itself over the real decentralised protocol (see
*The discovery sweep runner* and *Clearing-loop discovery* below). Multi-denomination negotiation is later
work, so `annotateReturn` / `negotiatePlan` stay identity. (The consensus *metrics* sweep and the trace/viewer
path still use a graph-built circular stand-in, `buildCircularOutcome`; wiring the protocol-found loop into
those is the follow-on `feat-tallysim-clearing-trace`.)

### Protocol metrics

`sim/protocol-metrics.ts` is the measurement layer — **recorded run in, metrics out** — pure like the oracle
tier's `metrics.ts` (no network / oracle / clock / filesystem), so it is testable from hand-built trace
events and reusable in a browser viewer. `analyzeQuery(events, outcome, routeExists, { startMs, endMs })`
reduces **one** query to a `ProtocolQueryResult`. It filters `events` by `outcome.sessionCode` internally, so
it works on one session's events or a whole concurrent batch's. From that session's events it derives:
`messages` = count of `query-sent` (sub-requests issued, **not** deliveries — a folded late answer adds
none); `nodesTouched` = distinct emitting node ids; `roundsUsed` = max round over `round-started` + `query-sent`
(0 if none); `timeToFirstPlanMs` = first `plan-found` time − start (omitted if none); `timeToCompletionMs` =
last-event time (or `endMs` for a session with no events) − start; and `pruneReasons`, a per-reason count over
`candidate-pruned`, zero-initialised for all six `PruneReason`s. (`zeroPruneReasons()` is the compile-checked
source of truth for that reason set; `ALL_PRUNE_REASONS` derives from it, so the mirror of tallynet's
type-only union cannot silently drift.)

`summarizeProtocolMetrics(results, structural)` aggregates a run into `ProtocolRunMetrics`. The headline is
**`pFoundGivenExists`** = `foundAndExistsCount / routeExistsCount` — P(found | a route exists), the
complement of the oracle tier's P(route exists), and **0 (never NaN)** when no route exists. `falseFoundCount`
(found by the protocol but no oracle route) is the **`found ⊆ oracle` guardrail: it must be 0** — a non-zero
value is a harness/terms bug, not a metric. Cost distributions reuse `summarizeDistribution` from `metrics.ts`;
`timeToFirstPlanMs` is distributed over found queries only, the rest over all queries.

### The discovery sweep runner

`sim/sim-runner.ts` mirrors the oracle sweep runner (`runner.ts`): a `SimSweepSpec` (`{ base: SimScenario,
vary, seeds }`) becomes one `SimRunRecord` per `(cell × seed)`. It shares the cartesian/vary machinery with
the oracle runner through `sweep-vary.ts` (one copy of `cartesian` / `coordsOf` / `setByPath` /
`requireNonEmptyValues`, so the two runners cannot drift). Unlike the synchronous oracle runner it is an
**`async` generator** — settling a query awaits `clock.runUntilIdle()` — so `runSimSweep` must be iterated
with `for await`; `runSimSweepToArray` collects a small sweep. It streams (no record retained) and touches no
filesystem; `cli/simulate.ts` drives it for file output (see § Output serialisation and the CLI) and a browser
viewer can drive the same code live.

Per run it materialises the network, builds the oracle on the **full, undegraded** network (conditions
degrade only the protocol run, never ground truth), draws a workload keyed on `workload.kind`, runs each
query, and pairs every query's trace + outcome with the oracle's verdict via `analyzeQuery`. A `payment`
workload draws distinct `(from, to)` pairs with `drawPaymentQueries` (pair then amount) and takes the oracle's
route-existence verdict; a `clearing` workload draws a single origin per query with `drawCircularOrigins`
(origin then amount — the same stream shape, so the three seed streams stay reproducible either way) and takes
the oracle's **distinct-tally** clearing-loop verdict (`Oracle.clearingLoop`). Both draw orders match the
oracle runner's, so the two consume their seeded streams identically. The three seed streams mirror the oracle
runner: network (`network.seed + runSeed`), workload (`workload.seed + runSeed`), conditions (`(conditionsSeed
?? 0) + runSeed`). A sub-two-entity network emits `workload.queries` degenerate zeroed results, the same guard
the oracle runner uses.

#### Clearing-loop discovery

A `clearing` workload asks a harder question than payment: not "can A reach B", but "can a node find a usable
loop of credit back to **itself** over the decentralised protocol". `drawCircularOrigins` draws one origin per
query with `from === to === origin`; `issueQuery` sends `discover(origin, { address: entityName(origin) }, …)`,
the engine suppresses the degenerate empty-path self-match and fans out, and a loop closes when a downstream
peer resolves the origin from its own adjacency over a **different** tally than the one the search arrived on
(`tallynet`'s per-nonce prune rejects the net-zero same-tally bounce). The capacity hooks need no change — a
loop plan has `path.length ≥ 2`, which `planSatisfies` re-checks hop-by-hop exactly as it does a line route.

The ground truth is `Oracle.clearingLoop(origin, amount, depth)` — the shortest cycle that uses **no tally
twice** — **not** `routeExistence`/`selfPayment`, which count the `origin → v → origin` same-tally antiparallel
bounce the protocol correctly refuses; using those would claim loops the protocol can never lift and corrupt
both availability and loop length. The clearing summariser (`summarizeClearingProtocolMetrics`) reuses the
payment summary unchanged — `pFoundGivenExists` is literally `P(found loop | loop exists)`, i.e. **availability**
— and adds one field, `clearingCycleLength`: the distribution of the protocol's found loop length
(`foundShortestPathLength`, the shortest returned `plan.path.length`) — the distinct-tally loop length. It is a
like-for-like baseline against the oracle *runner*'s same-named `clearingCycleLength` only at length ≥ 3: that
one is `Oracle.clearingCycles`-based and additionally counts the same-tally `node → v → node` 2-bounce as a
length-2 cycle, so the two diverge at length 2. The `found ⊆ oracle` guardrail (`falseFoundCount === 0`) still holds and
is the empirical check that the oracle's `clearingLoop` acceptance exactly matches the protocol's per-nonce
prune. Serialisation needs only the extra `clearingCycleLength.*` CSV columns (emitted only for clearing
records, since the accumulator emits only columns present in the data); JSON-lines round-trips whatever fields
exist.

`SimRunnerDeps.concurrent` (default sequential) issues every query before a single `runUntilIdle()`, for
speed. It is kept: both modes produce **byte-identical** records — outcome metrics (found, messages, nodes,
prune reasons, `pFoundGivenExists`), `roundsUsed` and the timing distributions alike — by an arm-order
invariant, not coincidence. The `tallynet` `VirtualClock` breaks a same-instant timer tie by insertion order
(`seq`); within one search, a round's delivery timers are always armed before that round's budget timer, and
an answer-delivery back to a node is always caused after that node armed its budget — so an exact
budget/delivery tie resolves the same way regardless of what other sessions' timers interleave in concurrent
mode. See `sim/sim-runner.ts`'s module header for the full argument and `sim-runner.test.ts`'s
concurrent/sequential guard sweep, which pins it against a future engine change.

### Found vs. oracle — the discovery experiment

`experiments/found-vs-oracle/` is this tier's first checked-in result, the discovery counterpart to the oracle
tier's § *First experiment*. It asks **how close the decentralised protocol gets to the oracle, and what that
costs**, over three one- or two-dimensional sweeps at one fixed mid-degree topology (`scale-free`,
`edgesPerNode = 3`, mean degree ≈ 6, **unlimited** capacity so each sweep isolates the swept variable from any
capacity gating), 50 queries, seeds `[1, 2]`. The headline is `pFoundGivenExists`; every committed record
satisfies the `falseFoundCount === 0` guardrail (found ⊆ oracle). `regenerate.sh` reproduces the committed
`out/*.{jsonl,csv}` and the combined `found-vs-oracle.jsonl` byte-identically and runs in well under a minute.

**What the data shows.**

1. **Depth — no reach gap; depth is pure cost.** The sim runner probes the oracle at the protocol's *same*
   `maxDepth`, and since `tallynet-discovery-depth-reach` the protocol's reach is `maxDepth = L` (one round per
   level, § "Rounds ↔ hops"), so the comparison is apples-to-apples with **no depth doubling**. Sweeping
   `D ∈ {2..6}` × `N ∈ {100, 1000}`, `pFoundGivenExists = 1` in **every** cell: the protocol finds every route
   the oracle sees at matched depth. The depth gap an earlier design feared (reach ≈ `⌊maxDepth/2⌋ + 1`) was a
   simulator-clock artifact, now gone — so this write-up reports the matched-depth result directly rather than
   budgeting `maxDepth` at 2× or labelling a cadence cost. Depth instead shows up as **cost**: as `D` rises the
   oracle's `routeExistsCount` climbs (more targets reachable) and the protocol tracks it exactly, while
   `messages` grow with depth and `N` (e.g. `N = 1000`: mean ≈ 7 at `D = 2` → ≈ 400 at `D = 4`, plateauing once
   every query's route is found by `D ≈ 4–5`). `roundsUsed` stays a low single digit (2–4): the originator
   stops at the first round that yields a satisfying plan, so hub-short paths conclude early.

2. **Sleeping nodes — success falls steadily; the oracle keeps counting the dark relays.** At a generous
   `D = 6` (so reach is never the binding constraint), sweeping `sleepingFraction ∈ {0..0.5}` drives
   `pFoundGivenExists` down roughly linearly — ≈ 1.0 → 0.87 → 0.78 → 0.57 → 0.48 → 0.39 as 0 → 50 % of nodes go
   dark. The oracle always runs on the **full, undegraded** network, so `routeExistsCount` holds at 50 while the
   protocol loses the relays it needs: each sleeping non-target relay severs the paths through it, and a query
   fails only when *all* its routes pass through dark nodes — hence the gradual fall, softened by the scale-free
   redundancy. `nodesTouched` falls monotonically with the shrinking reachable set (≈ 22 → 5); `messages` rise
   slightly at low sleeping (blocked candidates provoke more exploration) before falling as the reachable graph
   collapses.

3. **Latency — pure cost, success and rounds unmoved.** With reliability kept ideal (no drops/sleeping) and a
   budget that never binds, sweeping a constant per-link `latency ∈ {0..200}` ms leaves `pFoundGivenExists`
   pinned at 1 and `roundsUsed` flat (rounds are depth-bound, not latency-bound), while `timeToCompletionMs`
   grows **linearly** with latency — mean ≈ 0 → 21 → 106 → 213 → 426 ms, max = latency × 6 for the deepest
   (3-round) query, i.e. one round-trip (2× latency) per round. Latency buys nothing and costs wall-clock in
   direct proportion.

The headline for Taleus: at matched depth the greedy distributed search is **not** the bottleneck — it finds
what the oracle finds — so the real losses come from the network going dark (sleeping relays), and latency is a
pure time cost that never threatens success. (Realistic finite capacity, degraded further, is the natural next
sweep; this first cut holds capacity unlimited to keep the variables clean.)

> **Cost-ceiling tripwire.** Route discovery is ~O(network) per query — seconds-scale, far costlier than the
> oracle's bounded BFS (a `NOTE:` marks this at the sim runner's per-query loop in `src/sim/sim-runner.ts`).
> Discovery experiment grids must stay modest (small `N`, few seeds, ~50 queries) to keep `regenerate.sh`
> agent-runnable (well under ~10 min); if a sweep ever needs large `N`, record only sampled queries rather than
> running every pair.

## Consensus simulation

Discovery answers *did the protocol find a route*. The **consensus simulation** tier (`src/sim/plan-select.ts`,
`route.ts`, `consensus-harness.ts`) answers the next question: *given a found route, does the real
sign-and-settle lift commit, and what does it do to the network?* It takes a settled `QueryOutcome`, picks one
plan, drives the actual `tallynet` promise/commit engine over that exact route on the same `VirtualClock`, reads
commit/void/stall, and — on commit — moves each tally's balance along the route so the next query sees the
changed capacity. The consensus engine itself is **not** rebuilt here: a run's `consensus?: { identitySeed,
resourceFor? }` config flows through `buildSim` → the entity's `instantiate`, which produces the `ConsensusPorts`
`buildSimNetwork` wires into one `ConsensusNode` per graph node over the existing harness (deterministic ed25519
identities from `sim/identity.ts`; failure-injecting resource ports from `sim/consensus-resource.ts`). This tier
composes that wiring into one call, `runLiftForOutcome`.

### Picking a plan

Discovery returns *every* satisfying plan; a payment settles exactly one. `sim/plan-select.ts` holds the
originator's policy. Only **`shortest`** ships (fewest `path.length`, ties broken by first-found — the incumbent
is replaced only on a strict `<`, so the earliest minimum wins), exposed as a named `PlanPolicy` so a later
experiment can sweep alternatives. Empty plans ⇒ `undefined`, and the caller skips the consensus phase (nothing
to settle).

### Reconstructing the exact route

A found plan's `path` is a list of anonymised edge **nonces** (`makeNonce(sessionCode, linkId)`), not link ids —
a node never reveals a raw link id on the wire. The simulator built the network it is decoding, so it inverts the
hash: `sim/route.ts` recomputes `makeNonce(sessionCode, linkIdForTally(i))` for every tally `i` to build `nonce →
tally index`, then walks from the originator across each tally's `{ stock, foil }` endpoints. It returns a
`LiftRoute = { tallyPath: number[]; route: number[] }` — the tally crossed at each hop, and the entity-id path
`[from, …, to]`. This is the same inversion the viewer's `deanonymise.ts` does, with one deliberate difference:
it **throws** on an unresolvable nonce or a non-contiguous walk rather than returning a sentinel. The viewer
decodes foreign traces (bad input is data); here the sim built the network and ran the discovery, so either is a
bug in this tier, not an input to tolerate.

### Driving the lift

`runLiftForOutcome(sim, network, outcome, q, options?)` stamps contact points on the chosen `plan` (the voter
set already came out of discovery — it is no longer annotated here), hands it to the originator
**node** to mint and sign for itself (`net.proceed`), and drives the clock. The node builds its own record — the
manager no longer forges one from the whole graph:

- **The node mints its own record.** `net.proceed(originatorName, query, plan, payload, { ttlMs? })` calls the real
  `ConsensusNode.proceed`: the originator node mints the self-expiring transaction code off **its own** per-node
  clock+random, folds `plan.members` into the record (`mintRecord`, reusing the query's `sessionCode`), signs its
  `P`, and pushes. No god-view `buildLift` on the runtime path. `net.proceed` first translates the plan's members
  from discovery NAME space into ed25519-key space (a sim artifact: discovery keys members by node name, consensus
  by member key) and returns the merged record (read `record.transactionCode`).
- **Members & voters.** A discovered plan's members are the route participants (`['P']`), origin-first, and its
  voters are the `['V']` members DISCOVERY folded in: the originator's own self-vote (wired per query in
  `runConsensusQueries` via the `selfVotes` knob), any self-voting route member, and any nominated referee. The
  harness reads the voter set straight off the plan — it no longer marks voters after discovery — so a default
  lift settles on the originator's own vote (a voter set of one). `mintRecord` throws on an empty voter set, so a
  plan that folded no voter is a misconfiguration. A circular lift lists the originator **once** in `members`
  though it rides two links; `mintRecord`'s modular link formula (`participant i → participant (i+1) mod n`)
  resolves the ring.
- **Node-local nonce resolution.** Before minting, `net.proceed` copies each participant's **own** discovery-session
  `nonceToLinkId` map (from that node's store) into its consensus map — node-local, replacing the old re-derivation
  from the whole graph. Settlement does not depend on it (`ourLinks` resolves our links by member key and treats the
  real link id as optional), so a lift driven on a second sim that never ran this session's discovery still settles
  with an empty map; the copy is for realism / the resource context. The discovery-chosen tally at each hop is now
  selected by the plan path's own nonce (which the record carries), not a manager-supplied `routeLinkIds` — so a
  pair of parallel tallies still resolves to the one the search used.
- **Payload.** `{ amount: String(q.amount) }` — a **string**, because DAG-CBOR rejects a bigint/number caveat on
  the covered payload.
- **Contact points.** With `options.contactPoints`, the harness stamps the origin + every voter a `physical` dial
  address (in name space, before translation) so a member stranded by an interior non-relayer can pull the settled
  record from one of them; the origin is also stamped when the plan carries an off-route `['V']` referee (whose vote
  rides no link and can only return over a contact point — matching the god-view `mintFromPlan`). `net.proceed`'s
  own translation adds **no** originator contact, so this annotation is the only source of contact points here.
- **Finite capacity at construction (load-bearing).** `recordDigest` DAG-CBOR-encodes `topology.links[*].intents`,
  and DAG-CBOR **throws on `Infinity`** — which an `unlimited`-capacity tally would carry in `capFwd`/`capBack`, the
  *default* distribution in the committed `found-vs-oracle` experiment. So the harness finite-ifies at
  **construction**: where `buildSimNetwork` builds each discovery link's intents, `finiteCap` maps a non-finite
  capacity to `Number.MAX_SAFE_INTEGER`. No record ever carries `Infinity`, so no later sanitisation pass is needed.
  `capFwd ≥ amount` holds identically for the sentinel and `Infinity`, so discovery metrics are unchanged; the
  oracle/model keeps true `Infinity` on its own separate path (graph view, max-flow, `stockCreditLimit`).
- **Outcome.** `net.proceed(...)` then `clock.runUntilIdle()` — the single drive fires the protocol's own deadline
  one-shot and periodic recovery ticks, so a stalled lift resolves *itself* inside it (no simulator-driven pull).
  The money-move and completion counts read the observer's reconstructed `route`/`tallyPath` (now
  `reconstructRoute`'s only job — it no longer builds the record). The result is read from `outcome(txCode)` as
  `'commit' | 'void' | 'pending'`.
  `pending` is now the **dead-voter** third outcome: a voter majority never heard the record (the needed voter
  cut off or asleep), so no reachable voter ever voted and the recovery loop abandoned past its give-up ceiling
  — the lift settled nowhere, surfaced not thrown, with credit still held. (An incomplete promise set whose
  voter IS reachable is **not** `pending`: that voter votes `NC` at its own deadline on the incomplete set and
  reads `void` — the same self-void a late-but-*completing* lift reaches once its completed set reaches the
  voter post-expiry. A split voter set that clears no threshold is also `pending`.) A
  clean run leaves `net.deliveryErrors === []` even when a participant refuses (the engine catches it and signs
  `NP`) or a needed push is dropped.

### Moving money on commit

A committed lift moves value by booking it into the fast entity's **shared tally store** (`sim/ledger.ts`), not a
god-view edit of one shared balance sheet. A tally is **one shared record**, an in-process stand-in for a Sereus
two-member strand: `buildTallyStore(network)` gives every tally a single `BalanceState` (a balance plus the two
credit limits) that the `capacity.ts` helpers read directly, no cast. Both partners read and write that one
record — there is no second mirror to keep in agreement. The store is the fast entity's piece of the entity
interface (§ *The entity interface*, and `sim/entity.ts`'s `TallyStore`); the manager reaches it through
`resolveEntity().instantiate({ network, … }).store`.

`store.book(network, route, tallyPath, amount, committed)` books each hop, but **only when both its endpoints
reached `commit`** — the per-hop `committed(entity)` gate. For a booked hop `u → v` on tally `t`, value flows
`u → v` and `applyLiftToBalance(record, fromIsStock, amount)` moves the one record, with
`fromIsStock = (tally.stock === u)`: payer-is-stock (value stock → foil) lowers `b` toward `-foilCreditLimit`;
payer-is-foil (value foil → stock) raises `b` toward `+stockCreditLimit` — the exact inverse of the
directed-capacity formulas, so a lift consumes precisely the capacity it flows across. After each hop the booker
**asserts** the record stays `-foilCreditLimit ≤ balance ≤ stockCreditLimit`; a fire is a direction/sign/booking
bug. `Infinity` limits make the bound trivially pass and the balance stays finite (plain arithmetic, never CBOR).

The both-committed gate **equals** the old whole-route settle in the all-cooperative / void / pending cases
(every route node agrees, so every hop books); it differs only on a **partial** commit — a non-relayer stranding
part of a line — where it refuses to move a tally whose two parties did not both commit. Conservation follows:
each intermediary's net position is unchanged (the signed change on its in-tally equals that on its out-tally);
only payer and payee see a net move, and a circular lift nets zero at every node around the loop.

Whole-route settling is **not** gone from the codebase, only from the sweep: `settleRoute(network, route,
tallyPath, amount)` (still exported from `consensus-harness.ts`) edits the model's `network.tallies` balances
directly for one whole route, and survives as a hand-driven **test** helper — the harness tests use it to book a
committed route so a later conservation check or rebuilt sim sees the depleted edge, notably the split-settlement
recovery test in `voter-harness.test.ts`. The production sweep books the shared store via `store.book`, never
`settleRoute`.

### Seeing the changed capacity: persistent nodes + store projection

The node set is built **once** per run and kept alive for every query — nodes do not rebuild between queries, and
the manager never edits one shared balance sheet. `InMemoryNetwork` still freezes each link's terms at
construction, so a committed lift's new capacity reaches the next query by an explicit projection, not a rebuild:

- **The store holds the live balances.** `buildTallyStore(network)` (reached through `resolveEntity().instantiate`)
  is built once alongside `buildSimNetwork`; from then on the balances live in the one shared record per tally, and
  the model's `network.tallies[*].balance` stays at its setup value (the immutable ground-truth view).
- **Commit books, then projects.** On a `commit` the sweep books the lift into the store
  (`store.book`, gated on both endpoints committing), then for each booked tally recomputes the directed
  capacities from the shared record (`store.project`) — finite-capped exactly as `buildSimNetwork` does at
  construction — and pushes them into the live link terms with `InMemoryNetwork.updateLinkTerms(linkId, stockEndpoint, …)`.
  `updateLinkTerms` mutates **both** endpoints' adjacency entries in place (the reverse view is the inversion),
  and because each node's `makeFindAddress` closure reads `edge.terms` lazily per search, the next query sees the
  new capacity. The store, not a `network.tallies` rebuild, is the source of discovery capacity.

Within one run a *sequence* of lifts books the one kept store in order. Because the sweep still clones its
input network for defensive isolation, a caller holding a `materialized`-by-reference network is unaffected even
though the model balances no longer move. Same `(network, identity, workload, conditions)` seeds ⇒ identical
member keys, outcomes, and resulting store balances; the dedicated identity-seed stream is the determinism
guard.

**A consequence of persisting the nodes.** Each node's own code stream now **advances** across queries (the
per-query rebuild it replaces reseeded from a fixed constant every build), so every lift mints fresh, unique
session/transaction codes — more realistic, still fully deterministic for a fixed seed. Discovery sorts a relay's
candidates by a nonce derived from the session code, so this code-advance shifts discovery **ordering** on a
*meshy* network, moving that network's per-seed found/commit counts; a line or ring has exactly one simple path
between its endpoints, so its found set does not move. The meshy consensus CSVs are regenerated by ticket 6.67.
This advance is confined to runs that opt into the consensus sweep: nothing calls `updateLinkTerms` otherwise, so
the pinned **discovery-only** sweeps (`route-existence.jsonl`, `found-vs-oracle.jsonl`) stay byte-identical — it
is those discovery pins that hold, not the consensus CSVs.

### Failure injection in the consensus phase

Two independent dials degrade sign-and-settle, so an experiment can ask *how often a found route actually
commits, and why the rest don't*:

- **Refusers — a consensus-only dial with its own seed stream.** `consensus.refuserFraction` marks exactly
  `round(fraction · entityCount)` entities as **refusers** (`compileConsensusConditions`, reusing the same
  count-based partial-shuffle selector § Network conditions uses). A refuser that lands on a taken route
  declines to promise — its resource port signs `NP` (no-promise) — so that lift **voids** with reason
  `refused-promise`. The selection is drawn from a **dedicated** `SeededRandom` stream (the *refuser* seed,
  `consensusSeed`), independent of the network / workload / conditions / identity streams — the same
  discipline the conditions stream follows, and for the same reason: *do not perturb the discovery streams.*
  Turning refusers up must not shift which network a run builds or which queries it draws (nor, via the
  separate `consensus.identitySeed` stream, anyone's keys).

- **Network conditions degrade BOTH phases.** The discovery `conditions` block (sleeping nodes, dropped
  links, latency — § Network conditions) is **not** re-drawn for consensus; the one compiled per-link
  condition map governs both. Discovery's `queryPeer` and the consensus engine's record *push*
  (`updatePeer`) resolve a link's `drop` / `latencyMs` through the **same** map (`tallynet`'s
  `InMemoryNetwork.pushCondition` reuses `resolveCondition`). So a sleeping or dropped link that blocks a
  discovery delivery **also** drops the consensus record push across it, and a late link that slows a query
  **also** slows the push — and a push delayed past a code's time-to-live (600 000 ms of virtual time, § the
  experiment below) expires it, so the lift **voids** with reason `expired` rather than merely settling late.

**The sleeping/dropped-target stall (the one asymmetry worth knowing).** Discovery and consensus treat the
*final hop to the payee* differently, and that difference is where a found route can still fail to settle:

- In discovery the payee surfaces as a **peer-match terminus**: the payee's *neighbour* recognises it from
  its own adjacency and resolves the last hop without ever delivering a message to the payee. So a route to a
  sleeping (or dropped-link) payee is still **found** — that dark final link is never exercised.
- In consensus the lift record **must** reach every participant, the payee included, and that push crosses
  the very link discovery skipped. If the link drops, the record never arrives: the payee never promises and the
  promise set never completes. What happens next turns on whether a **voter** can still be reached. With the
  default self-voting originator (`voterNomination: 'self'`), the one voter *is* reachable, so the lift does not
  stall — its voter casts `NC` on the incomplete set at the deadline and the lift **voids** (reason
  `voted-no-commit`), freeing every held promise (the *Incomplete-set deadline void* below). The lift settles
  nowhere as permanent `pending` (reason `stalled`) only when the needed voter is *also* cut off — the dead-voter
  case below.

So a sleeping/dropped **target** yields a found-but-unsettled lift on a single build — a **deadline void** under
the self-voting default, a permanent `pending` only when the voter too is dark — whereas a sleeping/dropped
**relay** severs the route back in discovery (no route found, no lift at all). Either way the dark node costs a
payment, but it reaches the metrics by a different path — a missing `found` versus a late `void` (or, in the
dead-voter case, a `pending`).

**Protocol self-recovery softens the stall, but a dark edge can still strand a line.** The commit engine now
runs a **recovery loop** (landed in `tallynet-stalled-recovery`): each node arms a deadline one-shot and
periodic recovery ticks that all fire inside the simulator's single drive-to-idle, so a stalled lift resolves
*itself* under the clock in one of three ways, with **no simulator-driven pull**:

- **Deadline void (self-resolution).** A lift that keeps waiting on a slow party — the completed promise set
  reaches the voter only *after* the code expiry — self-voids by its own deadline: the voter casts `NC`
  through `castCommit`'s expired path and the route reads `void`. The promise phase still *completes* (a late
  promise is accepted); it is the completing *vote* that lands post-expiry. (`consensus-timeout.test.ts`
  § *a lift waiting on a slow voter voids by its own deadline*, mirroring tallynet `consensus.test.ts` ≈:1249.)
- **Recovery-loop healing.** A member an interior non-relayer cut off from the commit push pulls the settled
  evidence *itself* from a reachable contact point or link-neighbour (see the § *Voter model*
  record-availability curve below) and commits — a stranded member recovers rather than staying dead.
- **Abandonment (permanently pending — the dead-voter case).** A lift whose sole/needed **voter** is cut off —
  it never hears the record and never votes, and the one reachable member is a pure participant that never
  self-voids — has its recovery loop back off and **abandon** past the give-up ceiling
  (`consensus.recoveryGiveupMs`, kept small in the sim so a stuck lift abandons fast rather than polling a
  virtual hour of backoff ticks), leaving the lift `pending` with credit still held. This is the
  **permanently-pending** outcome the metrics below count, and it is now the *only* way a lift stays pending: a
  dead non-voter participant with reachable voters voids by the deadline instead (see *Incomplete-set deadline
  void* below). (`consensus-timeout.test.ts` § *a lift whose sole voter is cut off abandons and stays pending*,
  mirroring tallynet `consensus.test.ts` ≈:400.)
- **Incomplete-set deadline void (self-resolution).** A lift whose promise set never completes — a non-voter
  participant died before promising — but whose voter IS reachable self-voids: the reachable voter casts `NC` at
  its own deadline on the incomplete set and the route reads `void`, so every promiser releases rather than
  hanging. (`consensus-timeout.test.ts` § *an incomplete promise set with a reachable voter voids by deadline*;
  the runner's § *deadline void (sleeping target, incomplete promise set)* shows the same end-to-end.)
- **Network split, then rejoin.** Two cooperating voter islands cut apart by a dropped cross-link each see only
  a minority of votes and stall `pending` while split; re-opening a *single* cross-island link lets a live
  recovery tick pull the far island's vote across it, a majority forms, and both converge to `commit` ("any
  single cross-island link restores the trend toward resolution" — ChipNet § Network splits). The simulator
  imposes and then lifts the split by mutating the **live per-link condition map** `buildSimNetwork` returns on
  its `SimNetwork` result (`conditions`, keyed by `linkIdForTally`): `InMemoryNetwork` holds that same object
  and reads it on **every** delivery, so flipping a link's `drop` mid-drive takes effect on the next delivery
  (set `conditions[id] = { drop: true }` to split, `delete conditions[id]` to heal). This is the one scenario
  that cannot go through `runLiftForOutcome` — its `start` + single `runUntilIdle` is atomic and cannot flip a
  link mid-drive, and the minter-plus-two-voter triangle is not a line/cycle route — so it is **hand-driven**
  (`voter-harness.test.ts` § *a network split stays pending while cut off, then converges on rejoin*, mirroring
  tallynet `consensus.test.ts` ≈:1278). The heal must land while each stalled voter still holds a live recovery
  timer (`recoveryGiveupMs` is raised for the scenario): an abandoned loop re-arms only on a fresh inbound
  delivery, and a dropped push queues no timer, so nothing would otherwise wake an abandoned voter.

Where a pull has
somewhere to reach — a published contact point, or a ring that delivers both ways — the lift completes for
every cooperating member. Where it does not — a straight line with no contact points, whose stranded members'
only peers are the non-relayer and each other — the completion cliff remains: those members stay `pending`
even though the originator committed and the money moved. A *dropped-link* lift to the payee (the
sleeping/dropped-target asymmetry above) has no settled record anywhere to pull, so a stranded participant
cannot recover by pulling — but as long as a **voter** stays reachable (the self-voting originator is, by
default), that voter deadline-voids the incomplete set and the lift reads `void` (`voted-no-commit`), freeing
its credit rather than hanging. It settles nowhere as permanent `pending` (reason `stalled`) only in the
dead-voter case, where no voter is reachable to cast the deadline `NC`. The self-*re-routing* that would let
such a lift **commit** instead of deadline-voiding — choosing an alternate path to the evidence when the direct
one is dark — is **phase-2** work, tracked in `tallynet-evidence-rerouting`; until it lands, read a `void` on
a dropped-target route as "the push was lost and the voter gave up at its deadline," and a `pending` as "a
needed message was lost and no *voter* could even reach a deadline vote."

**Deadbeats — promise, then offline until past the deadline, then return (`consensus.deadbeatFraction`).** A
third dial injects **deadbeats**: `round(fraction · entityCount)` entities (drawn LAST on the dedicated
consensus seed, after the refuser / non-relayer / silent sets, so adding the dial leaves those three
byte-identical — § *Consensus metrics* and `conditions.ts`). A deadbeat **promises** in phase 1 — and the
promise phase always propagates, through and to a silent node, so the voter set still completes and the lift
still commits at the voter level — then goes **offline for the commit phase**: it neither sends nor receives a
commit-phase record and serves no pulls, exactly like a silent-after-promise node, until it comes back past the
deadline. Mechanically it is therefore folded into the **same** `silentAfterPromiseFor` port as the plain silent
set. A deadbeat differs from a plain silent node in exactly **one** way: because it is expected to come back, it
stays **IN** the cooperating-completion denominator — folded into `silentAfterPromiseFor` but deliberately **NOT**
into the per-lift `nonCooperating` exclusion (which stays `nonRelayers ∪ silent`), whereas a plain silent node is
excluded as permanently stranded (`consensus-runner.ts` `consensusConfigFromCompiled`). The question it asks — does a
partner who promises then goes silent ever block a payment, and is the harm contained to the tallies whose both ends
are silent — needs an entity that settles each tally from its cooperating partner. No entity declares the `deadbeat`
capability on the message medium (§ *The entity interface*), so a `consensus.deadbeatFraction` scenario is refused
there up front; the record medium runs it as a party that takes up nothing until past the deadline (§ *Record medium*,
Bad actors).

### Voter model

Beyond the two failure dials above, the consensus tier models **who votes on a lift and how a payer reacts to
the voter set it is offered**. There are no global rules — every dimension is a per-lift proposal parameter a
node accepts or refuses — and each dimension is a `ConsensusSpec` knob (all JSON-serialisable, so a scenario
round-trips through a trace header).

- **Voter nomination (`voterNomination`).** `self` (the implicit default) is a **voter set of one**: the
  originator self-votes its own leg via the `selfVotes` knob (no extra wiring). `well-known` nominates the single
  most-recognised hub as a shared trusted voter the whole route folds in. **On-path self-votes AND on-path
  nominations compose to `[P, V]` correctly**: a node that is both a route participant and a (self- or
  nominated-) voter folds to **one** `[P, V]` member — the vote is kept, neither dropped nor duplicated
  (discovery's `prependMatch` unions the roles; see `tallynet` `consensus.test` "an on-path nominee folds to ONE
  [P,V]"). This includes the **self-nomination** case the `well-known` policy produces: it makes **every** node
  nominate the hub, so when the hub lands on-route it nominates *itself* — and that self-nomination now folds
  into the hub's own `[P, V]` member rather than surfacing a stray duplicate `[V]` member (which once threw
  `Duplicate member entry in topology` and aborted the whole sweep). `prependMatch` treats a dependent naming the
  match's own member the same way `selfVotes` does; see `tallynet` `consensus.test` "an on-route node that
  nominates ITSELF folds to ONE [P,V]" and `tallysim` `voter-harness.test` "the well-known hub ON its own route
  nominates ITSELF". It also includes the **upstream** case: a nominated on-route hub sitting EARLIER on the
  route than its nominator — most pointedly the originator/payer, which every node nominates when the payer is
  the busiest hub. The hub prepends itself LAST, so a downstream nominator first appended a stray `[V]` copy;
  `prependMatch` now folds that earlier copy into the hub's own `[P, V]` member when it self-prepends (the same
  `Duplicate member entry in topology` crash, now closed). See `tallynet` `consensus.test` "an on-route node
  nominating an UPSTREAM route node (the originator)" and `tallysim` `voter-harness.test` "the well-known hub is
  the ORIGINATOR". So `well-known` is safe with off-route hubs (the cleanest third-party voter) and with on-route
  hubs whether a node nominates one downstream of itself, itself, or upstream of itself.

- **Well-known is a graph property, not a flag (`wellKnownFraction`).** There is no "well-known" field in the
  `Network` model and we do not add one — a flag would ripple through serialisation and perturb the pinned,
  byte-identical discovery sweep. Instead the well-known set is **measured from the graph**: the top
  `round(fraction · entityCount)` entities by degree (`wellKnownEntities`, ties → lower id), on the premise
  that the highest-degree hubs are the nodes the rest of the network most recognises. This is the deliberate
  departure from the original `5.5` sketch, which imagined an explicit marking; measuring from degree keeps
  the model untouched and fully deterministic. The voter-aware plan scorer uses the same set to tell a trusted
  voter from an obscure one. The set is a **world-setup input, not a runtime whole-graph lookup** (§ *Node /
  manager boundary*): the manager derives it once per run from the graph (`trustedVotersForNetwork` in
  `scenario.ts`, which calls `wellKnownEntities` / `highestDegreeEntity`) and hands each node its own copy via
  `ConsensusConfig.trustedVotersFor`; the scorer, the nomination and the stacked-refusal gate each read that
  node-local accessor at runtime, never reaching back into the global `Network`. Today every node's copy is the
  same global top-degree set, but the per-node accessor is the interface — a node asks for *its own* list.

- **Contact points and the completion curve (principle 3).** A lift can publish a `physical` contact point on
  its originator and voters (`consensus.contactPoints`); a member an interior non-relayer cut off from the
  commit push then pulls the settled record from one of them. The **non-relayer** completion curve
  (`consensus.nonRelayerFraction`, the swept x-axis; `cooperatingCompletion` the y-axis — see the sibling core
  ticket's metric) measures how many of the members *allowed* to reach commit actually did. With contact
  points, or on a ring that delivers both ways around an interior non-relayer, completion holds at 1.0; a
  straight line with no contact point shows the cliff (its stranded members have no path to the evidence).

- **Non-relayer vs refuser — two different failures.** A **refuser** signs `NP` on a route it sits on, so the
  whole lift voids (`refused-promise`). A **non-relayer** promises normally but then drops every commit-phase
  record it would forward and serves no pulls — it does not void the lift, it *strands* the members behind it,
  which the completion curve measures. The two are injected on independent fractions.

- **Protocol-driven pull (recovery loop landed).** Recovery moved into the protocol in
  `tallynet-stalled-recovery`: each node's deadline one-shot and periodic recovery ticks fire inside the
  simulator's single drive-to-idle, so a stranded node pulls the settled record **itself** — the simulator
  drives no pull pass. Self-*re-routing* around a dark edge (choosing an alternate path to the evidence) is
  still deferred to `tallynet-evidence-rerouting`.

- **Circular routes as the clearing-discovery stand-in (`routeShape: 'circular'`).** The discovery *sweep*
  runner finds clearing loops over the real decentralised protocol (§ Discovery simulation); the *consensus*
  sweep does not yet lift a protocol-found loop — wiring that in is `feat-tallysim-clearing-trace`. Until then
  a circular consensus run draws a single origin per query (`drawCircularOrigins`), mints a real session code
  with a self-query, and builds the shortest simple cycle through the origin **straight from the graph** the
  simulator already holds (`buildCircularOutcome`). This exercises the circular consensus path — notably "a
  ring routes around a non-relayer with no contact points at all" — without waiting on that wiring.

- **Stacked-voter refusal, measured at the discovery layer (`stackedVoters`).** A padding node can staple
  obscure referees — voter-only members the payer does not recognise — onto a plan's voter set; a payer that
  vets voter sets **refuses** such a padded quorum. This refusal is measured at the **discovery scorer**, not
  the promise-time `acceptsProposal` gate, for a structural reason: the stapled obscure referees are a
  discovery-time construct the payer vets when it *scores* the offered plan, so the promise-time gate — which runs
  only after a plan is already chosen — would never be the place to catch them. Instead the originator's plan
  scorer drops any stacked plan (`-Infinity`, which the
  originator's ranking filters out) and counts it into `planRefusalCount`. The voter-aware *reordering* of lean
  vs. padded plans is a ranking, not a refusal, and is intentionally **not** counted.

- **Consensus method / threshold override (`consensusMethod`).** Every lift settles under a `ConsensusMethod`
  (vote weighting + win threshold), defaulting to `tallynet`'s plain strict-majority `1/2`. Raising it (e.g.
  `2/3`) can leave a split voter set settling **nowhere** (`pending`) where a `1/2` lift would have committed —
  the winning side must clear both the strict-majority floor *and* the raised fraction of total vote weight.

- **New metrics / CSV columns.** The stacked-voter dimension adds `planRefusalCount` and `planRefusalShare`
  (`= planRefusalCount / queryCount`, 0 when no queries) to `ConsensusRunMetrics`, emitted as CSV columns after
  `pullMessagesPerLift.*`. They count **discovery-time** plan refusals, distinct from voided lifts. The timeout
  dimension then appends the `creditHeldMsPerLift` distribution and the `permanentlyPendingCount` /
  `permanentlyPendingFraction` scalars as the final columns (see § *Consensus metrics*).

### Hostile-actor scenarios

Beyond the failure dials above (which void or strand a lift through *missing* cooperation), a separate set of
scenarios proves the protocol's own defences against *active-emission* attacks — a peer that emits crafted,
malicious records. They are **hand-driven** rather than swept: feeding divergent faces to different parts of the
network requires dropping a link mid-drive, which the atomic `start` + single `runUntilIdle` of a normal lift
cannot express. The sim holds every node's private key deterministically (`sim/identity.ts`), so
`sim/hostile-records.ts` mints the malicious records (`signAs` a genuine face, `forgeFace` a face claiming a
victim but signed by an attacker, `junkCommits` a distinct-garbage flood), and `sim/hostile-scenarios.test.ts`
pushes them at a real reconstructed route (or a line split through the live-conditions seam). Five invariants:

- **Forgery.** A commit or promise forged in another member's name fails verification, is rejected `forged`,
  and never counts; the genuine outcome is unmoved. (A forged *commit* is dropped whether or not the victim has
  a genuine commit, because verification runs before the dedupe check; a forged *promise* reads `forged` only
  when the victim has no prior promise — otherwise the dedupe fires first and reads `changed`.)
- **Junk-commit flood.** Every unverifiable commit for a voter fails verification the instant it arrives and
  drops `forged`, so none occupies the voter's slot; the voter's genuine vote, delivered after the promise
  phase completes, still counts and the lift commits.
- **Replay.** Re-pushing an already-settled record is deduped silently — the outcome, the releases (exactly
  one per member) and the moved balances are all unchanged.
- **Equivocating voter, honest majority.** One of three voters signs both faces; every honest member still
  settles the same way (the majority's), the equivocator is listed by `equivocators()` with both faces retained
  as proof, and no contradiction is flagged.
- **Equivocating voter *majority* — the documented boundary.** The single attack the protocol cannot mask: a
  *majority* of the voter set (two of three) equivocates, so two honest members genuinely settle opposite ways.
  The protocol does not hide it — it **detects** it (`contradicts()` is true at the boundary nodes, with a
  `contradiction-detected` trace event). This is the boundary the parent plan names: zero inconsistent
  settlements *unless a voter majority equivocates*, matching `tallynet`'s own `detectContradiction` limit.

The equivocation scenarios inject the equivocator's two faces as crafted records (the sim god-mints both
genuine faces) rather than driving a node that natively double-signs, and after healing the split they cross
the boundary with an explicit `serveRecord` → `update` (a dropped push is never re-queued, so a settled node
will not re-push across a restored link on its own).

### Consensus metrics

`sim/consensus-metrics.ts` is the consensus tier's measurement layer — **recorded lift in, metrics out** —
pure like `protocol-metrics.ts` (no network / clock / filesystem), so it is testable from hand-built
`LiftResult`s plus consensus `TraceEvent`s and reusable in a browser viewer. It is the consensus analogue of
the discovery tier's § *Protocol metrics*: where that asks *did the protocol find a route*, this asks, of the
routes it found and took, **did the lift commit, how fast, how many messages, and — for a non-commit — why?**

`analyzeLift(events, result)` reduces **one** lift to a `ConsensusLiftMetrics`. It filters `events` by
`result.transactionCode` internally — every consensus event carries a `transactionCode` and no discovery event
does, so this cleanly drops discovery noise *and* every other lift's events in a concurrent batch. From this
lift's events it derives: `messages` = count of `record-pushed` (the push is the consensus message);
`pullMessages` = count of `record-pulled` (the protocol's **own** recovery-loop pulls — the simulator drives
none); `timeToSettleMs` = last consensus-event time − first `record-pushed`/`promise-signed` time, **omitted
for a `pending`** (nothing settled, so a deadline-driven void — itself a `void` — still contributes a span);
`recovered` = `1` iff the lift **settled** and its recovery loop ran (a `record-pulled` *or* `recovery-tick`
fired), else `0` — a clean happy-commit or refuser-void is `0`, so this counts the settled lifts that *needed*
recovery, which is non-zero in a drop sweep that strands a self-healing member; `creditHeldMs` = last
`resources-released` time − first credit-holding (`P`) `promise-signed` time (an `NP` holds nothing),
**omitted** when either endpoint is absent; `permanentlyPending` = the lift is `pending` **and** never released
its resources (credit tied up and never freed); and `voidReason`, by an **outcome-driven precedence** —
`commit` ⇒ none; `pending` ⇒ always `'stalled'` (a stray `NP`/`NC` that never reached a decision does not
override it); `void` ⇒ the first of `expired` (a `signature-rejected`), `'refused-promise'` (a `promise-signed`
`NP`), or `'voted-no-commit'` (a `voter-vote` `NC`). A deadline-driven timeout void emits no `expired`
signature-rejection — the engine surfaces it as a `voter-vote` `NC` — so it classifies as `'voted-no-commit'`.
(`zeroVoidReasons()` is the compile-checked source of truth for the reason set; `ALL_VOID_REASONS` derives from
it, so the two cannot drift — the same `pruneReasons` pattern the discovery tier's § *Protocol metrics* uses
for its reason set.)

`summarizeConsensusMetrics(lifts, structural, queryCount)` aggregates a run into `ConsensusRunMetrics`. The
headline is **`pCommitGivenFound`** = `commitCount / liftCount` — P(commit | a route was found and a lift
attempted), the consensus complement of the discovery tier's `pFoundGivenExists`, and **0 (never NaN)** when no
lift ran. Cost distributions reuse `summarizeDistribution` from `metrics.ts`; `timeToSettleMs` is distributed
over the settled lifts only (a pending contributes no sample), `messagesPerLift` over all lifts; `voidReasons`
sums each non-commit lift's reason. It also sums the record-availability aggregates: `cooperatingCompletion`
= `cooperatingCommittedTotal / cooperatingMemberTotal` (of the members allowed to reach commit — route
entities minus the injected non-relayers/silent — the fraction that committed, **0 not NaN** when none),
`pullMessagesPerLift` over all lifts, and `recoveredTotal` = Σ `recovered` (the settled lifts whose recovery
loop ran); see the voter-model subsection for what those knobs mean. The timeout measurements add
`creditHeldMsPerLift` (distributed over the lifts whose `creditHeldMs` is defined, like `timeToSettleMs`) and
`permanentlyPendingCount` with `permanentlyPendingFraction` = `permanentlyPendingCount / liftCount` (**0 not
NaN** when no lift ran) — how often a lift ties credit up and never resolves. `queryCount` and the
`StructuralMetrics` carry through from the runner unchanged.

On the settlement path (§ *The settlement path*) a lift emits fact events, not record events,
and `analyzeLift` reads each as its legacy counterpart: `facts-pushed` as `record-pushed`, `facts-pulled` as
`record-pulled`, a `fact-signed` `promise` as a credit-holding `promise-signed` and a `refuse` as an `NP` one, a
`fact-signed` `vote.void` as a `voter-vote` `NC`, and `tally-released` as `resources-released` (`recovery-tick` is
shared). Legacy nodes emit none of these, so legacy metrics are unchanged. The booking reaches `analyzeLift` only
on `commit`, so the four Records totals keep their legacy meaning; a settlement void with no legacy cause (a
ladder abandon, a repairable-release expiry) gets no `voidReason`, so there the reasons need not sum to
`voidCount + pendingCount`. The path's own counts ride in an optional `settlement` block —
`valuesIllegalForRouteCount`; `voidTallyTotal`, `splitTotal`, `heldTotal` (an end set the value aside and never
released it) and `unpromisedTotal` (neither end set it aside: the lift never reached the tally), tally verdicts
over **every** settled lift from the host's `SettlementBooking`; and `logLineCount` — present only on a settlement
run, so a legacy run's JSONL and CSV bytes do not change.

### Late-commit timing

`sim/late-commit.ts` is a third pure measurement sibling (no network / clock / filesystem, testable from
hand-built `TraceEvent`s), but it asks a question orthogonal to *whether* a lift committed: **once a lift's
commit decision is made, when does the commit proof reach each participant, and how often is that too late — or
never?** This is a property of **message delivery**, not of the settlement rule, so it depends on no settlement
rule. It feeds the formal settlement study (`packages/tallynet/formal/findings/`): under realistic
latency/drops, how long does a commit take to reach each seat versus a per-position release deadline.

The deadline model (from `packages/tallynet/formal/findings/local-lift.md` §13.62): a participant at **0-based**
position `p` (the payee's receive-tally is position 0, rising +1 per tally toward the payer) releases at
`Expire + Grace + p·Step`. Because the decision and the position-0 deadline share the `Expire` origin, `Expire`
cancels — late/dark classification depends only on the *propagation delay* `recvMs − decisionMs` versus
`Grace + Step·p`. A seat is **late** when `delay >= Grace + Step·p` (strict same-tick boundary — a proof
arriving on the deadline tick loses, the release already happened). A **dark** seat never received the commit at
all (`recvMs === null`); dark takes precedence over late. The conservative form the experiment uses sets
`Grace = 0`. (Note: `packages/tallynet/docs/lift-rules.md` states `position(e)` 1-based; this module uses the
formal model's 0-based convention. Reconciling that developer-owned doc is the developer's, not this module's.)

The one reconciliation to know: at `Grace = 0`, position 0 has threshold 0, and the self-voting decider's own
receipt is at `decisionMs` (it emits `voter-vote{C}` and `settled{commit}` on the same VirtualClock tick), so
the raw `>=` would mislabel the decider "late". But the decider is the **source** of the commit — it holds the
proof at the decision tick and has no interval in which it could have released short — so a seat whose delay is
0 is categorically **not late** (`late = delay > 0 && delay >= threshold`). A genuinely-waiting seat is ≥ one
hop away, so `delay > 0`, and this exemption only ever clears the source, never a late downstream seat.

Three functions. `analyzeLiftTiming(events, transactionCode, routeMemberKeys)` reduces one lift's trace to a
`LiftTiming`: `decisionMs` = earliest `voter-vote{decision:'C'}` time; `recvMs(i)` = earliest
`settled{decision:'commit'}` whose `nodeId === routeMemberKeys[i]` (index === position, the caller builds this
0-based payee-first ordering); `committed = decisionMs !== null`; a seat with no commit settle is dark. It
filters `events` by `transactionCode` internally, exactly like `analyzeLift`. `classifyLateCommit(timing,
setting)` applies one `{step, grace}` deadline schedule, returning each seat's `latePositions` / `darkPositions`
(a non-committed lift classifies empty). `summarizeLateCommit(timings, settings)` aggregates **committed lifts
only** across a grid of settings into per-setting `lateLiftFraction` / `lateParticipantFraction` plus a
per-position breakdown (`lateByPosition[p]` = committed lifts that *reach* position `p`, and how many are late
there), with dark rates computed once (darkness is independent of the step). Every fraction is **0, never NaN**
over an empty denominator, matching the consensus-metrics convention. The sibling late-commit experiment runner
drives real lifts across a sweep of network conditions and feeds each trace here — see § *Late-commit rate — the
delivery-timing experiment*.

### The sequential consensus sweep runner

`sim/consensus-runner.ts` is the consensus counterpart to `sim-runner.ts`: `runConsensusSweep(spec)` turns a
`SimSweepSpec` into a stream of `ConsensusRunRecord`s — one per `(cell × seed)`, same provenance shape as
`SimRunRecord` with a `ConsensusRunMetrics` payload. For each run it clones the materialised network
(`cloneNetwork(materializeNetwork(…))` — defensive isolation of a `materialized`-by-reference network; the model
balances no longer move at runtime, but cloning keeps one run's setup view from aliasing the shared reference),
builds the persistent node set **once** (`buildSimNetwork` + the fast entity's `buildTallyStore`, reached through
`resolveEntity().instantiate`), draws the payment workload, then
drives **each** query against that one kept node set: `runQuery` (discovery) → `runLiftForOutcome` (sign-and-settle,
**no** money-move) → on `commit`, `bookCommittedLift` (book the shared store, project the changed capacity into
the live link terms) → `analyzeLift`, finally `summarizeConsensusMetrics`. A sub-two-entity network short-circuits
to a fully-zeroed `ConsensusRunMetrics` (no pair, no query, no lift), mirroring the discovery runner's degenerate
guard.

- **Sequential only (load-bearing).** A committed lift books value into the shared tally store, and the next
  query must see that changed capacity, so the lifts form an **ordered** sequence — a between-lifts balance is
  defined only under a fixed order. There is therefore no `concurrent` dependency here (unlike `sim-runner.ts`,
  whose queries mutate no shared state); offering one would make balances order-dependent and the sweep
  non-deterministic.
- **Persistent nodes, not a rebuild per query.** The node set and the shared tally store are built once and kept
  alive for every query (see § *Seeing the changed capacity: persistent nodes + store projection*); a committed
  lift books the store and projects the new directed capacity into the live link terms
  (`updateLinkTerms`), so the next query's discovery sees it without any rebuild. One `events` array serves the
  whole run, reset in place per query, and `analyzeLift` filters by this lift's `transactionCode`, so lifts never
  mix even though the persistent nodes now mint fresh codes per query. Refusers are compiled once per run
  (`compileConsensusConditions`) and the resource port's gates are stateless, so the failure set stays stable
  across queries. This persistent-node design is the **deliberate opposite** of the consensus *trace*
  (§ Trace & replay format), which drives each lift against a throwaway `cloneNetwork` copy and so models **no**
  capacity depletion: the metrics sweep measures how committed lifts deplete capacity over a run, the trace only
  records one representative pass. The two are each internally deterministic and need not agree.
- **Seed streams.** Every base seed is offset by the run seed, mirroring `sim-runner.ts` plus the two consensus
  streams: network, workload, conditions (`conditionsSeed`), refuser (`consensusSeed`) and identity
  (`consensus.identitySeed ?? DEFAULT_CONSENSUS_IDENTITY_SEED`). The refuser/identity streams are independent of
  the discovery streams, so failure injection never shifts which network/queries a run gets.
- **Validation widening.** A materialised network is shared by reference, so structural vary paths stay forbidden;
  but the materialised-network guard is widened past `workload.*` to also accept `conditions.*` and `consensus.*`
  (both cloned one level deep per cell), because the consensus CSV x-axis is typically `consensus.refuserFraction`
  or `conditions.dropFraction`.
- **The settlement path.** A scenario with `consensus.path: 'settlement'` hands each query to one persistent
  `settlement-host.ts` host (`host.runLift`) in place of the discover → sign-and-settle → book steps above, still
  in order over one shared store; § *The settlement path* below describes it.

The sweep-plumbing helpers live singly in `sim/sweep-clone.ts`, imported by both the discovery (`sim-runner.ts`)
and consensus (`consensus-runner.ts`) runners: `applyVary` and `validateSweepSpec` are exported, with
`cloneSimScenario` / `cloneConditions` / `cloneConsensus` module-private. One validator serves both runners —
`validateSweepSpec(spec, { label, allowedVaryPrefixes })` takes the error-message label and the vary-path
prefixes a materialised-network base may target. The pinned byte-identical discovery sweep is unaffected: the
unified clone copies every optional field, which is a no-op on the fields a discovery scenario never sets (and a
latent-bug fix for `entity`). (`cloneCapacity` was never a runner copy — it lives in `src/distributions.ts`,
reached through `cloneNetworkSource`.)

### The settlement path

`sim/settlement-host.ts` runs a payment through TallyNet's `SettlementNode` — fact-based settlement under a
chosen rule set, in place of the legacy voting consensus — following TallyNet's integration guide
([`integration.md`](../../tallynet/docs/integration.md), "guide § n" below) and importing TallyNet's public
entries only. A scenario reaches it with `consensus.path: 'settlement'` and a `consensus.ruleSet`
(`payee-decides`, `escalation-ladder` or `repairable-release`, the three rule sets that ship a driver); only the
consensus sweep drives it (§ *The sequential consensus sweep runner*).

**Wiring.** `buildSettlementSim` builds the discovery network and the host together, since each needs the other:
the network needs the host's payee and acceptance policy, the host the network's clock and link conditions.
Discovery is the usual `buildSimNetwork` `InMemoryNetwork`, built discovery-only — its consensus ports are
`{ selfVotes }` alone, so no legacy participant ever settles anything. Settlement is one `SettlementNode` per
entity (`wireMember`), each with every guide § 3 port: a `MemorySettlementStore`, a recording value hold as its
`resource` port (`settlement-hold.ts`), its own `SeededRandom` stream (apart from its key's, so minting a code
never shifts a key), and the `updateFacts` / `fetchFacts` ports of one shared `SettlementTransport`
(`settlement-transport.ts`), which delivers every fact on the run's virtual clock under the same per-tally link
conditions discovery sees — latency, drops, sleeping nodes and timed faults — encoded to canonical DAG-CBOR when
sent and decoded on landing, so no object reference crosses entities. The three rule sets' drivers are
registered with the catalog resolver (`simRuleSets`), and an acceptance policy for exactly those three
(`defaultAcceptancePolicy`) becomes every node's discovery `acceptsQuery` hook, over the entity's own hooks
(guide § 4); a declined search is logged. The transport, hold and wiring follow TallyNet's reference host
(`src/reference-host/`), which is on no public entry, so they are copied, never imported. The host books into its
own fast tally store (`buildTallyStore`), not the population's.

**Identity.** `InMemoryNetwork` keys a plan's members by node name. Each entity instead holds one static
settlement key derived from the identity seed — legal, since guide § 3 needs a member key stable only for the
lift — and `keyedPlan` translates every member key and nominee from name to key before `start`; path nonces need
no translation. A name met twice would be an entity visited twice, a circular plan, so the host takes linear
lifts only and throws on any other. The signer (`simFactSigner`) signs routine facts under the entity's key and
never a `key: high` fact, since no person exists in the sim. It still publishes a derived high public key: under
a rule set with any high licence (the ladder's human rungs) a node without one refuses to `start` and skips its
promise (guide § 3). So the ladder runs here, but its human rungs never fire.

**The payee votes.** All three rule sets decide on the payee's vote, and a plan needs a voter (guide § 2), so
`discover` sets the payee before each search and the network's `selfVotes` port makes exactly that entity answer
as a `[P, V]` member. The setting is host-wide and read only during the search (a `NOTE:` at `discover` says what
to change if searches ever overlap on one clock).

**Choosing the plan.** `discover` proposes the rule set with its values (`valuesFor`: the ladder's
`abandonNeed`; repairable release's `step`, `deliveryBound` and `expiry`, stamped `now + expiryAfterMs`) and the
run's `ttlMs`, drives the clock to idle, keeps the returned plans whose route makes the values legal
(`legalPlans`: `validateValues` over the same route reading `start` uses — link count, participant count — copied
as `constraintRouteOf`, since TallyNet does not export it) and takes the shortest (`selectPlan`). A search that
found routes but no legal one is its own result, `values-illegal-for-route`, counted and never hidden: the
ladder's `abandonNeed` rides the search before any route is known, so how often it fits is a property of that
rule set a comparison should measure. `settle` then `start`s the keyed plan on the payer's node, drives the clock
to idle and reads each route member's outcome (`liftOutcome`; undecided reads as the legacy `pending`).

**Booking from the holds.** Value moves only where both ends of a tally released it. `book` reads every route
entity's hold — each promise and each per-tally release, mapped from link nonce back to that entity's tally — and
gives each tally one verdict (`verdictOf`):

| verdict | what the two ends' holds show | booked |
|---|---|---|
| `recorded` | both released it with `success: true` | yes: the store settles the hop and projects the new capacity into discovery's link terms |
| `void` | every release was `success: false` | no: the value returned |
| `held` | an end set the value aside and has not released it | no: the value is still set aside |
| `split` | the ends released with different `success`, or one moved value the other never set aside | no: a protocol failure, counted |
| `unpromised` | neither end set the value aside: the lift never reached the tally | no |

The resulting `SettlementBooking` extends the legacy `BookingReport`, so the metrics layer reads it unchanged:
`recordedCount`; `pendingCount` = `held` + `split` + `unpromised` (a `void` tally returned its value, so
`recordedCount + pendingCount + void` = the tally count); of the pending, `pendingProtocolFailure` where an end
released `success: true`, else `pendingBothAbsent`. At run end every entity's hold must balance — each release
matches an earlier promise of the same link (guide § 3) — and `assertBalanced` throws if not: a host or protocol
bug.

**What the path refuses.** `validateConsensusSpec` (`scenario.ts`) checks each sweep cell after its varied
values are set, and refuses a settlement spec that sets a legacy-only knob (`LEGACY_ONLY_KNOBS`: the consensus
method, a non-self voter nomination, well-known or stacked voters, contact points, and the refuser, non-relayer,
silent-after-promise and deadbeat fractions — they configure the voting consensus or its fault models, which this
path runs neither of); a circular route (built from the graph, so there is no discovery query to `start` from);
a missing rule set or malformed values; a `ttlMs` at or under the node's promise margin (`MIN_PROMISE_MARGIN_MS`,
30 000 ms; no member would promise); and repairable-release values TallyNet would reject (`step ≤ deliveryBound`)
or whose `expiryAfterMs` reaches the code's lifetime. A `ttlMs` only a little over the margin passes yet can
still stall every lift — the next member's promise comes due with under the margin left (guide § 2) — which is a
measurable effect, so it is left to experiments. The capability gate then asks for `settlement` in place of
`consensus-commit`, which only the fast entity declares (§ *The entity interface*, *Capability gate*). Nothing
else drives the path: the late-commit sweep, the trading run, the trace recorder and the two exported legacy
seams (`buildPersistentLiftContext`, `consensusConfigFor`) refuse a settlement scenario by name
(`assertLegacyConsensusPath`); the World and the MCP server never reach it (the World builds its own legacy
`consensus` block, the server reads only a scenario's `network`); and the viewer draws only legacy consensus
events, so a settlement trace would not animate there.

**Measuring.** The sweep runner (`runSettlementQueries`) builds one host per run, persistent across its queries
like the legacy node set. Each settled lift goes to `analyzeLift`, which reads the settlement fact events as
their legacy counterparts and receives the booking only on commit, and each lift's tally verdicts sum into the
optional `settlement` metrics block; a `values-illegal-for-route` query runs no lift and counts there too
(§ *Consensus metrics*). The nodes' log lines are counted into the record and forwarded to an optional
`runConsensusSweep(spec, { log })` sink (the `consensus` CLI writes them to stderr). The isolation guard
classifies `settlement-hold.ts` as node-runtime and the host and transport as observer/setup (§ *Node isolation
guard*).

The first checked-in run is [`experiments/settlement-smoke/`](../experiments/settlement-smoke/README.md): one
spec per rule set over clean and 20 %-dropped links. Every rule set commits every lift it starts on clean links,
no tally splits, and the ladder turns away 3–4 of 15 queries as `values-illegal-for-route`; its README has the
numbers and reads the stuck lifts. It proves the path; comparing the rule sets is later work.

### Commit vs. found — the consensus experiment

`experiments/commit-vs-found/` is this tier's first checked-in result, the consensus counterpart to the
discovery tier's § *Found vs. oracle*. It asks **of the routes the protocol finds, how many commit, and why do
the rest fail**, over one one-dimensional *cooperative* sweep at one fixed mid-degree topology (`scale-free`,
`edgesPerNode = 3`, mean degree ≈ 6, **unlimited** capacity so a non-commit is always a failure-injection
effect, never a depleted tally), 50 queries, seeds `[1, 2]`, consensus enabled. The headline is
`pCommitGivenFound`. `regenerate.sh` reproduces the committed `out/*.{jsonl,csv}` and the combined
`commit-vs-found.jsonl` byte-identically and runs in ≈ 1 minute.

It runs on the **fast entity**, which declares no `bad-actors` — so the experiment measures only *cooperative*
degradation (the network drops messages), not misbehaving participants. A **refuser sweep**
(`consensus.refuserFraction`, a `bad-actors` dial) is refused by the capability gate: no entity declares
`bad-actors` today (§ *The entity interface*).

**What the data shows** (averaged over seeds): **dropped links cost twice — fewer routes found, and found routes
void at the deadline.** Sweeping `conditions.dropFraction ∈ {0..0.5}` (the shared conditions map, degrading both
phases), routes found fall `50 → 33.5` (discovery loses relays), and among those still found a growing share
fail to settle: `void`s rise `0 → 15.5` while `pCommitGivenFound` falls `1.00 → 0.54`. The mechanism is the
sleeping/dropped-target asymmetry (§ *Failure injection in the consensus phase*): discovery peer-matches a dark
terminus and still finds the route, but the consensus push over the dropped link is lost, so the payee never
promises and the promise set never completes. The default voter is the **self-voting originator**
(`voterNomination: 'self'`), which is always reachable — so instead of stranding the lift as permanent
`pending`, its reachable voter casts `NC` on the incomplete set at its own deadline (§ *Failure injection*,
*Incomplete-set deadline void*) and the lift reads `void` (reason `voted-no-commit`), releasing every held
promise. Every non-commit here is therefore a **deadline void that recovers** (`recoveredTotal` tracks
`voidCount`, `permanentlyPendingCount` stays 0), not a stall: `voidReasons.voted-no-commit` carries them all,
with no `refused-promise` and no `pending`. The cost is time, not a permanent strand — each such lift holds its
credit until the code's 600 000 ms TTL deadline fires (`timeToSettleMs` maxes at ≈ 605 000 virtual ms) before
voiding.

The headline for Taleus: **a found route is not a committed payment** — a cooperative, reliable network commits
every route it finds (the correctness floor, `pCommitGivenFound = 1`), but a dropped edge to the payee leaves
the promise set incomplete; because the self-voting originator is always a reachable voter, the lift **voids
itself at its deadline** (`voted-no-commit`) rather than hanging — credit is freed, just late. A lift stays
*permanently* `pending` only when the needed **voter** (not merely a participant) is also cut off — the
dead-voter case, which this self-voting sweep never hits (`permanentlyPendingCount` = 0 throughout). What would
still improve the dropped-edge outcome is self-*re-routing* around the dark link so the lift commits instead of
deadline-voiding — the deferred `tallynet-evidence-rerouting` work.

### Late-commit rate — the delivery-timing experiment

`experiments/late-commit-rate/` drives the § *Late-commit timing* measurement across a sweep of network
conditions. Its runner, `sim/late-commit-runner.ts` (`runLateCommitSweep(spec)` → one `LateCommitRunRecord` per
`cell × seed`), is a sibling of the consensus runner that **reuses its drive machinery verbatim**
(`buildPersistentLiftContext`, `runLiftForOutcome`, the `sweep-clone` / `sweep-vary` plumbing), so the seed
streams are byte-identical and it cannot drift on how a payment discovers and settles. Two deliberate departures:
**booking is skipped** (late/dark timing is read from the trace produced *inside* `runLiftForOutcome`, before any
booking, and the sweeps are unlimited-capacity so nothing depletes — which makes it cheaper than the consensus
sweep), and **circular routes are refused** (position is ambiguous when
the origin sits at both ends; linear routes only). Per lift it inverts `result.route` to the positional member
keys (index === position, `route[0]` = the deciding self-voting originator) and calls `analyzeLiftTiming`; at run
end `summarizeLateCommit` classifies over a **deadline grid** of `step` = `{0.5, 1, 1.5, 2, 3} × deliveryBound`
(all `grace = 0`) plus the strict formal floor `step = deliveryBound + 1`. The `step` grid is keyed to a
**reference latency** — the `max` / `median` / `p95` per-link latency across the cell's *delivering* links
(nearest-rank, `drop`/sleeping links excluded, late-node links included; see `cellReferences`). **`deliveryBound`**
is the `max` view, kept for comparison; for a **constant** per-link latency all three references coincide, so that
view is byte-identical to the pre-reference runner. On top of the `max` grid the runner appends
`REFERENCE_STEP_MULTIPLES = {1, 1.5, 2, 3, 5, 10} × {median, p95}` (the reference grid, surfaced as
`metrics.referenceGrid`) so a deployment's typical-delay-keyed late rate is read off directly. The record carries
the full nested `summary`, flat run scalars, the `references` latencies, two named-`step` views — **`subFloor`**
(`step = deliveryBound`, the strict same-tick boundary) and **`atFloor`** (`step = deliveryBound + 1`, the
smallest integer `step` satisfying the formal `step > deliveryBound`) — and the raw per-lift `timings` for
route-length / position slicing. Per-link latency is drawn **once** per cell (per-message jitter is future work —
backlog `feat-tallysim-late-commit-per-message-jitter`).

The capability gate decides the entity per spec: latency / drop / sleeping are `network-conditions` (fast entity);
the dark-party sweep's `consensus.nonRelayerFraction` is a `bad-actors` knob the fast entity refuses, so those
specs set `entity: "real"`.

**What the data shows** (`N = 100`, scale-free, 50 queries, seeds `[1, 2]` — full tables in
[`experiments/late-commit-rate/findings.md`](../experiments/late-commit-rate/findings.md)):

- **On a reliable network every commit lands on time above the per-hop floor, at any absolute latency.** At
  `atFloor` (`step = deliveryBound + 1`) the late and dark rates are **0** across the whole latency / drop /
  sleeping surface. The sub-floor late-participant fraction (≈ 0.71) is **byte-identical at latency 50 / 100 /
  200** — the rate depends only on the ratio `step/deliveryBound`, never on the absolute latency (and, because
  `Expire` cancels, never on the absolute expiry). The strict same-tick boundary `step = deliveryBound` makes
  *every* waiting seat late (`subFloor.lateLiftFraction = 1`), so it is not a viable spacing.
- **Dropped links and offline nodes do not cause late/dark commits — they shrink the committed sample.** A
  dropped link (or sleeping node) kills *both* protocol phases, so a route that crosses one never completes its
  promise set and the lift **voids** rather than committing; the lifts that do commit had every link deliver, so
  `darkParticipantFraction` and `atFloor` late stay 0 while `committedLiftCount` falls (drops: 50 → 34.5;
  sleeping: 50 → 29.5).
- **An interior non-relayer is the dark-party generator; a contact-point pull converts dark → late.** A
  non-relayer promises (so the lift commits, `committedLiftCount` stays 50) but drops the commit forward, so the
  seats behind it go **dark** — `darkParticipantFraction` rises to ≈ 0.18 at 20 % non-relayers, concentrated in
  longer routes (≈ 0.27 dark at route length 4 vs 0 at length 2), with `atFloor` late still 0 (the harm above the
  floor is purely dark). Turning on `contactPoints` lets a stranded seat **pull** the settled record: dark drops
  (≈ 0.18 → ≈ 0.11 at 20 %) and `atFloor` late becomes **non-zero** (up to ≈ 0.11 of participants) — the pulled
  commits arrive, just late. That is the design trade-off in delivery terms: a contact point swaps a permanent
  shortfall (dark) for a recoverable-but-late one.
- **On a network with a *spread* of link speeds, the late rate depends on which observable the deadline is keyed
  to** (the `latency-uniform` / `latency-lognormal` / `latency-latenode` and combined `tail-*` specs). Keyed to
  the **median**, a payment is late on ≈ ⅓ of its waiting participants at `step = median` (roughly independent of
  spread width), and a median-keyed step is **blind to a heavy tail** (a lognormal `sigma = 1` keeps ≈ 0.02 late
  even at `median ×10`; a 10 % slow-node tail keeps ≈ 0.2–0.3 at every median multiple, and at 20 % the median is
  seed-unstable). Keyed to the **p95**, the same spreads are late on ≈ 0.02–0.03 at `p95 ×1` and ~0 by `×1.5`. A
  post-commit fault adds a reference-independent cost: at `uniform(50,500)` with 20 % non-relayers, dark ≈ 0.20,
  and `contactPoints` cuts dark to ≈ 0.12 while adding a **pull-detour late floor** (≈ 0.04–0.12) that persists at
  every step multiple (set by the detour length, not per-hop latency). Full tables in `findings.md` § *A network
  with a slow tail*.

These rates are **rule-independent** — read from message-delivery timing, not from any settlement rule — so the
formal settlement studies can cite them whatever rule they assume.

## Record medium

Everything above runs over the **message medium**: discovery is TallyNet's request/response search on
`InMemoryNetwork`, and settlement is long-lived `SettlementNode`s pushing facts to each other. Taleus does not run
a lift that way. In Taleus every lift step is a **record on a tally the two partners share**, never a message
([`docs/architecture.md`](../../../docs/architecture.md) § *The tally strand is the protocol*): a party takes a
step when something arrives on a tally it holds, builds what it needs from records, acts, records its results,
and keeps nothing in memory. The **record medium** runs the simulator that way, beside the message medium, so its
real entity can be `taleus-core`'s own lift code. A scenario selects it with `medium: 'record'` (absent ⇒
`'message'`); the `simulate` and `consensus` CLIs also take `--medium` (and `consensus` an `--entity`) to override
a spec's base for a one-off run.

**The medium** (`sim/record-medium.ts`) is the world between parties: a queue of arrivals and wake-ups on the
run's own virtual clock, run strictly one at a time, each step awaited to its end before the clock moves — so a
step doing real asynchronous work (a real-schema tally's database) can never let time run ahead of it. When a
party records on a tally, the record arrives at the partner after the tally's latency, read from the run's
compiled link conditions when the record is made. A dropped link holds the record: the medium offers it again
after a doubling interval (1 s first), as a strand syncs once its partner is reachable, and gives it up as
**lost** once its horizon (600 s, one code lifetime) has passed — so a link dropped for the whole run, as
`dropFraction` and `sleepingFraction` drop them, never delivers, exactly as in the message medium. A step that
throws is logged and counted (`stepErrors`); the runners fail the run on any.

**A party's steps** (`sim/record-entity.ts`) are what the host drives for each entity: start a search, take a
query that arrived, take answers that arrived, start a lift, take a lift's records that arrived, wake for a
deadline, read an outcome. Each returns what it recorded — `{ tally, kind: query | answer | lift, code }` — and
the host (`sim/record-host.ts`) carries each record to the partner on that tally, which takes it up as its next
step. The host decides nothing: it starts a search or a lift on the payer, carries records, wakes parties at the
times their steps named, and reads the tallies when the run is idle. Terms are each entity's own, so plans and
queries pass through the host opaque.

**Route search** is TallyNet's `considerQuery` / `considerAnswer` (integration guide § 4). A search records one
query per search per tally per asker, never changed; a party that a search reaches by several routes spreads it
only over tallies that carry none of its own yet, and answers are appended beside the query they reply to, a route
already given there never twice. The **payee answers for itself**: the query reaches it and it self-matches as a
`[P, V]` member (the voter every catalog rule set needs), where the message medium has a neighbour peer-match the
target from its adjacency. The searcher holds every complete route that comes back; the search runs until no
record is left to arrive. There is **no round budget**: a query spreads to the full depth the searcher allowed at
once, where the message medium deepens round by round and stops at the round that finds a route — so a search on
records finds the same routes and costs far more of them (below). A scenario that sets `budget` is refused, as
is a clearing workload (a loop closes on its own searcher, whom one static member key cannot hold twice).

**Two-ended search** (`search` on the scenario, the record medium only). `search.ends` names where a search starts:
`'payer'` (the default); `'both'` — the payee, handed the payer's query (in the simulator, the host hands it over; in
Taleus it travels outside the tallies), starts a reverse query on each tally it would be paid on (TallyNet's
`startReverse`); `'both+partners'` — each of the payee's tally partners starts one too, on the payee's behalf, from the
point the payee's own reverse query would arrive (`startReverseFor`). A reverse query spreads upstream; where it reaches
a party holding the payer's query, or the payer's query reaches a party holding it, the two join into a whole route,
answered back toward the payer like any other (`considerReverse`, and `considerQuery` with the held reverse queries).
`search.spread` (`{ forward?, reverse? }`, TallyNet's `spread` port) is how far each party carries a search each way: it
records a query onward only on a route of at most that many tallies, so two short ends can meet where one alone falls
short. A payee's partners search on its behalf only where it recorded its ID with them, as an answerable target on
the tally they share; with `'both+partners'` every party records its ID (its member key) on each of its tallies, so a
partner the payer's query reaches also answers for the payee at once (`peerMatch`), and the real entity writes those
records as `AnswerableTarget` rows (`answerableTarget`). Both entities run it the same way, payment by payment
(`record-cross-check.test.ts`). The measurements are
[`experiments/two-ended-search/`](../experiments/two-ended-search/README.md): from both ends, each party carrying it
two tallies each way, a search finds 97–100 % of the routes the oracle sees and disturbs an eighth of the records a
one-ended one does.

**Settlement** is one step per arrival on a `SettlementNode` that lives for that step alone: built over the
party's stored lift state, it does one thing (`start`, `ingest` what the tally holds of the lift, or `resume` at a
deadline) and is disposed. A node per step runs no recovery loop (TallyNet's `runStep`): records replicate, so nothing
is re-pushed or polled, and a lift that stalls stays stalled until its rule set's own deadlines — the driver timers
that come back as `wakeAt`. What it would send to a member becomes the lift's core and facts recorded on the tally
the two share (carried only when something new was written); what it would time comes back as the earliest wake
time, and the party is woken then (once per party and time). Both entities run this through
TallyNet's `runStep`. A lift's value is set aside and settled on the tally's own record,
so a tally's verdict is read from that record: `recorded` (the first outcome recorded there moved the value),
`void` (released), `held` (set aside, no outcome), `unpromised` (never set aside), and `split` (an end's release
disagrees with the outcome recorded — on one shared record the first writer wins, so this is the one pending
verdict where value moved, counted as `pendingProtocolFailure`). A real tally keeps no second,
disagreeing release (its value port writes nothing once an outcome stands), so the real entity reports `split`
only for a tally holding both a lift chit and a release.

**Choosing the route.** `runLift` keeps the routes whose rule-set values are legal (`legalPlans`, as on the
settlement path; none legal is `values-illegal-for-route`), reconstructs each to a tally path, and takes the
shortest, breaking a tie by the tally path that sorts first — so every entity chooses alike whatever order its
records arrived in. A party acts under one static member key, so the host takes linear lifts only.

**The fast entity on records** (`sim/record-fast.ts`) keeps one plain shared record per tally: its balance and
credit limits, the route queries and answers, each lift's core and facts (DAG-CBOR, a fact once by its
signature), and the value set aside with its outcome. Everything is stored encoded and decoded on reading, so no
object reference passes between parties. Its search terms are TallyNet's standard lift terms (`tallynet/terms`),
as the real entity's are, so the two price and check a route alike: every tally counts in one unit
(`RECORD_UNIT`, the simulator's networks having none of their own); on the way out a party offers a tally where its
partner has room for the landing amount (`offerOut`); on the way back each party sets what it takes in from its own
charges (`amountsOnReturn`), and the searcher keeps only routes with every amount set (`amountsSet`). A party's room
on a tally is read as MyCHIPs trading variables (`standingOf`): target and bound both the credit it grants its
partner, its own side of the balance, no reward and no clutch — so `intakeAt` gives exactly the sim's directed
capacity toward it, and a route is found here exactly where the message medium's capacity hooks find one. The value
port sets aside on a tally the units its own link names. Between steps a party keeps its `MemorySettlementStore` and
its random stream, nothing else. The scenario has no fee or unit knobs yet: every fast party charges nothing and
every tally counts in `RECORD_UNIT`.

**The real entity on records** (`sim/record-real.ts`, node-only) forms every
tally as Taleus does, between the two parties' own engines (`openTaleus`) over `taleus-core`'s in-memory strand
fabric — invitation, seating, naming, credit, contract, trading variables naming each party's agent key — so
every row a lift writes is validated by both replicas against the real schema. A sim tally maps onto it so the two
entities agree on what may move: each side's credit limit is the limit it grants, its lift bound (and target, so
no reward fee) is that same limit — its room to take value in through lifts is exactly the sim's directed capacity
toward it — the setup balance is one opening chit, and an unlimited limit is 10¹² units. Its search is
`startSearch` / `takeQuery` / `takeAnswers`, its settlement `runStep` with `tallyHold` as the value port (a
conditional chit where it gives, a lift chit or a release on the outcome), its settlement state a
`PortfolioSettlementStore` over a portfolio database of its own. It declares `record-medium`; the capability gate asks for `record-medium`
in place of `consensus-commit` / `settlement` whenever `medium` is `'record'`.

**Running.** The discovery sweep runs each query as a search proposing `payee-decides` and reads its cost onto the
message medium's metrics: `messages` = route queries recorded, `nodesTouched` = parties that took a step,
`roundsUsed` = the most tallies a query travelled, `timeToFirstPlanMs` / `timeToCompletionMs` from the searcher's
first complete route and the search's last step; no prune reason is traced. The consensus sweep needs
`consensus.path: 'settlement'` and a rule set (the record medium runs no legacy voting) and reads each lift exactly
as the settlement path does — `analyzeLift` over the settlement node's own trace events, verdicts summed into the
`settlement` block. One host and population persist for the run, so balances carry from lift to lift. The World (and so
the MCP server and the `world` CLI) runs the record medium command by command (§ *Control — on the record medium*).

**Analysis surfaces on each medium.**

| surface | message medium | record medium | what the record medium would need |
|---|---|---|---|
| `route-existence` / `sweep` CLI (the oracle) | — (no protocol) | — (no protocol) | nothing: it measures the network, not a medium |
| discovery sweep: `simulate` CLI, `found-vs-oracle` | yes | yes (`--medium record`; a spec with a round `budget` is refused — the latency sweep sets one) | — |
| `entity-scale` (discovery timing harness) | yes | no | the same harness over `buildRecordHost` / `RecordHost.search` |
| `two-ended-search` | no (TallyNet's message search has one end) | yes | — |
| consensus sweep: `consensus` CLI, `settlement-smoke`, the settlement path of `commit-vs-found` | yes | yes (`consensus.path: 'settlement'`) | — |
| `commit-vs-found` as checked in (legacy voting) | yes | no | nothing: it measures the legacy voter engine |
| bad actors (`record-bad-actors`; the consensus fractions) | refused (no entity answers them) | yes: refuser, non-relayer, silent after promise, deadbeat | — |
| voter knobs (nomination, well-known, stacked voters, consensus method, contact points) | the legacy voter engine only | no | nothing: the record medium's rule sets decide on the payee's vote |
| late-commit sweep: `late-commit` CLI, `late-commit-rate` | yes | no | nothing: it times the legacy commit push to each voter seat; on records a member learns the outcome when the tally it shares carries it, which the consensus sweep's `cooperatingCompletion` and the tallies' `held` verdicts measure |
| trading run: `trade` CLI, `trading-year`, `farm-demo` | yes (cooperative; bad actors refused) | no | a long-run driver over a persistent record host: its direct settles, clearing loops and call-due as records on the tallies (`TallyStore.settle` has no record form yet) |
| trace recorder: `trace` CLI, `simulate --trace` | yes | no | record-medium trace events (below) |
| World / MCP server / `world` CLI | yes | yes (`medium: 'record'`; § *Control — on the record medium*) | `vote-void` and late behaviour faults |
| viewer | yes | no | record-medium trace events and a view of records arriving along tallies (below) |
| fast-vs-real cross-check (`record-cross-check.test.ts`) | — (the real entity is record-only) | yes | — |

The trace format and the viewer are built on message-medium events (queries sent, rounds, the settlement facts pushed).
To record and animate a record-medium run they would need the record host to trace each record made
(`{ tally, kind: query | reverse | answer | lift, from, to, at }`) and each step a party takes, the trace header to
name the lift's route and its members' keys as the consensus header does (`TraceLiftEntry` already carries them), and a
viewer layer that draws a record arriving along its tally rather than a round of messages; the search's two ends
would show as two fronts meeting.

**Measured** (8-core machine; the specs are the checked-in ones with `medium` switched):

| run | message medium | record medium |
|---|---|---|
| `found-vs-oracle` depth sweep, N = 100, D = 2…6, 50 queries × 2 seeds | found = exists at every depth (p = 1); messages 5–66, nodes touched 6–31 | found = exists at every depth (p = 1); messages 62–577, nodes touched 46–100; ≈ 15× the wall time |
| `found-vs-oracle` sleeping sweep, N = 100, 0 / 0.2 / 0.4 asleep | p = 1 / 0.78 / 0.40–0.56 | p = 1 / 0.58–0.66 / 0.38–0.40; messages 136–577 |
| `settlement-smoke` payee-decides, N = 30, clean links | 15 / 15 commit, settle mean 773–827 ms, 29–31 tallies recorded | identical lifts, commits, settle times and recorded tallies; facts pushed per lift 8.1–8.9 against 5.0–5.5 |
| `settlement-smoke` payee-decides, 20 % dropped links | 12–14 of 13–15 lifts commit, 1 pending per run (2 tallies held) | every lift started commits (13 / 15), nothing held |
| `commit-vs-found` drop sweep on the settlement path, N = 100, 100 ms links | 0 / 0.2 / 0.4 dropped: 50 / 41 / 25 commits of 50 / 48.5 / 38.5 lifts started; 0 / 21 / 35 tallies left held | 50 / 49.5 / 42.5 lifts started and every one commits, nothing held; settle mean 500 / 542 / 603 ms against 500 / 505 / 480 (longer routes around the dark links) |
| fast vs real, record medium (`record-cross-check.test.ts`: a line, a ring with opening balances, an 8-entity scale-free network over 6 drawn payments) | — | identical payment by payment: outcome, route, verdicts, routes found, queries and answers recorded, every balance |
| `settlement-smoke` payee-decides on the real entity | — | one clean-link run (30 entities, 81 real-schema tallies, 15 payments): the fast record entity's metrics exactly — 15 / 15 commit, settle mean 773 ms, 29 tallies recorded — in ≈ 490 s against ≈ 1.5 s (forming every tally and checking every row against the schema; not yet profiled) |

Two differences are the medium's, not the entity's. A route found on records never crosses a link a lift cannot
use, since the search's records travel the very tallies the lift's records will — so on dropped links every lift
started commits, where the message medium's neighbour peer-match finds routes to a payee whose own link is dark
and those lifts stall. The same holds for sleeping nodes from the other side: the record medium *finds* fewer
routes (p 0.58–0.66 against 0.78 at 20 % asleep), and the routes it no longer finds are the ones ending at a
sleeping payee, which could never have settled. And a search on records costs an order of magnitude more records than the message medium
costs messages, because nothing stops it short of its depth; a searcher that wanted the message medium's economy
would record a shallow query first and a deeper one only when that found nothing. A fresh settlement node per
step also pushes more facts per lift than a long-lived one, which remembers what it already sent.

**Bad actors** (`record-behaviour.ts`). The message medium's fault models, re-expressed as what a party does with
the records on its tallies, for both entities alike (the cross-check runs one of each, payment by payment). The
scenario's `consensus.refuserFraction`, `nonRelayerFraction`, `silentAfterPromiseFraction` and `deadbeatFraction`
draw the parties as on the message medium (`compileConsensusConditions`, one behaviour each, a refuser first):

- a **refuser** declines to promise in another's lift (its value port refuses the proposal), so it sets nothing
  aside and the lift does not decide where every promise is needed;
- a **non-relayer** promises and settles its own tallies on their shared records, but never records the outcome
  onward — it records a lift's facts on a tally only while they hold promises and nothing more — so the parties
  before it never hear the lift decided;
- a party **silent after promising** takes no further step in a lift once it has promised: it neither takes up what
  arrives nor wakes;
- a **deadbeat** is silent after promising until the lift's code has expired, then comes back and takes up everything
  its tallies hold of every lift on them. Its return is the host's own scheduled event (`LiftStep.returnAt`), not a
  timer of the lift's: at that time the party takes a step over what its tallies hold (`RecordParty.catchUp`).

A party that takes no step at all is a link condition (`conditions.sleepingFraction`; the World's `offline` fault):
every tally it holds drops. The voter knobs (`voterNomination`, `wellKnownFraction`, `stackedVoters`,
`consensusMethod`, `contactPoints`) have no record-medium counterpart and stay refused there. The measurements are
[`experiments/record-bad-actors/`](../experiments/record-bad-actors/README.md): a refuser or a non-relayer stops a
lift where it stands and leaves value set aside before it; a deadbeat costs only time — every lift commits, the ones
it sat on once its code expired.

## Trading run

The consensus sweep above drives a *batch* of independent payment queries against one graph. The **trading
run** (`sim/trading-run.ts`) is the complementary long-run driver: it runs a whole simulated **population's**
economic life — earn, budget, pay — over the **same** discovery + consensus execution substrate, one period
(a "day") at a time, yielding one `TradingPeriodRecord` per period. It is the real home of "stepping the
economy" (§ *The "step the economy" seam* — that oracle-tier hook stays a no-op; the real model lives here).

**It runs on a population, not a bare graph.** `runTradingRun(scenario, runSeed, trace?)` requires a
`population` network source: `materializeProfiledNetwork` returns the graph **plus** the index-aligned
`EntityProperties` table whose economic fields the driver reads — `incomePerPeriod` / `incomePeriod` (already
folded by the profile generator; never re-derived), `spendPerPeriod`, `savingShare`, `timing`, `repeatShare`,
`paymentSizeMean` / `paymentSizeSpread`, and each entity's `clearing` lift policy — `target`, `bound` and
`joinsOthers` drive the clearing tier below (`reward` / `clutch` ppm pricing is **not yet modelled**; the flat
relay margin stands in — see *The relay margin*). (The `voterRole`, `hostility` and `availabilityShare` fields
are later tiers'; the driver deliberately leaves them unread.) Validation is **eager** — a missing
`trading` block, non-positive `periods`, or a non-population source throws at the call, before the generator's
first step. The capability gate is asked for `consensus-commit` (not a `trading` capability): the cooperative
economy must execute real lifts on whichever entity the scenario picked, and *neither* entity declares a
`trading` capability, so the scenario's own `trading` field is deliberately gate-neutral (see
`world/capability.ts`).

**The period loop and the budget model.** Per period, for each entity (ids ascending):

- **Earn** — on `period % incomePeriod === 0` (period 0 earns) with positive income, add
  `incomePerPeriod · (1 − savingShare)` to the entity's spendable-budget **accumulator**. Income is a *budget*,
  not a balance move — there is no "bank" tally to credit; the saving share is simply withheld from the budget.
- **Budget** — the period's spend budget is `min(spendPerPeriod, accumulator)` under `debit` timing (earn
  before you spend) and plain `spendPerPeriod` under `credit` timing (spend ahead of income — the accumulator
  may go negative; keeping actual exposure inside limits is the tally gates' job, not the budget's).
- **Pay** — draw a payment size uniformly in `mean ± spread` (**always exactly one draw**, even at spread 0,
  so the random stream's shape never depends on the profile's values; rounded, clamped ≥ 1), and stop the
  period once a drawn size exceeds the remaining budget. Every *dispatched* attempt consumes its size from both
  the period budget and the accumulator — even one that settles outside the network was still transacted (by
  cash, a bank rail), so it still spends.

**Direct (repeat) vs. discovered (one-off).** One coin per payment, `u < repeatShare` ⇒ repeat:

- **Repeat** — pay an *existing* partner with no route search. The driver enumerates the payer's incident
  tallies (`incidentTallies`, tally-array order), keeps those whose directed capacity from the payer — read off
  the **live** tally store — covers the amount, picks one with a single draw, and drives a **direct** lift over
  that one tally via `buildDirectOutcome` + `runLiftForOutcome`, skipping discovery entirely (a node needs no
  search to pay a known neighbour). The capacity pre-check is load-bearing: the fast store *throws* on an
  over-limit booking and the fast resource port promises regardless, so an over-capacity partner is simply
  **ineligible** — which is exactly how "over-limit counts as settled-outside, never a failure" falls out for
  free (an ineligible-everywhere repeat falls through to the one-off path and, finding no route with capacity,
  settles outside).
- **One-off** — draw a distinct target (re-drawn until ≠ self) and run **real** discovery at
  `workload.depth`, then drive the found plan exactly as the consensus runner's linear path does.

A repeat *intent* that finds no eligible partner falls through to the one-off path and is **counted** one-off
(the driver classifies by the path actually taken, not the coin).

**Synthesized session codes are safe — but must be structurally valid.** A direct lift never ran discovery, so
no discovery minted a session code for it; the driver mints its own. This is safe because settlement's
`proceed` contract never reads the discovery nonce map for a code — but the code must still be a **structurally
valid self-expiring token**, because tallynet's consensus validates every record's session code on merge
(`sessionCodes.isValid`). A plain label string is refused. `mintDirectSessionCode` therefore calls tallynet's
own `generate(ttlMs, { now, random })` with a **counter-based** random stub (24 bytes encoding `(runSeed,
seq)`) and the sim clock's `now`, yielding a code that is deterministic, unique per lift, and byte-reproducible
run to run, with an expiry inside the peer's acceptance ceiling (ttl defaults to `buildLift`'s 600 s
transaction default, or `consensus.ttlMs`).

**Classification and the settle-outside rule.** Each attempt's lift result classifies as **committed** (the
lift committed — then booked via `bookCommittedLift`, so the next payment sees the changed capacity),
**settled-outside** (no plan / no route / no capacity — presumed transacted by other means; **not** a failure,
and **not** retried), **failed** (the lift ran and voided — e.g. a refuser on the route), or **pending** (ran
and stalled undecided). Settle-outside is terminal per attempt: there is no retry at a smaller amount and no
alternate-partner second try. (A richer policy — retry ladders, partial payments — would hang off a per-profile
knob in `classify`; it is flagged there as a `NOTE:` tripwire, not built.)

**Strictly sequential, never concurrent.** Each lift is awaited and its booking applied before the next size is
drawn — within a period and across periods. This is the consensus runner's sequential-lift invariant: a tally's
balance between two lifts is defined only under a fixed lift order, so a concurrent mode would make balances
order-dependent and the run non-deterministic. The trading driver shares the consensus runner's
`PersistentLiftContext` verbatim (one wired `SimNetwork`, one shared `TallyStore`, nodes kept alive with
advancing code streams), so a trading payment executes and books **identically** to a sweep lift.

**One PRNG stream, one defined draw order.** Every driver draw — payment size, the repeat coin, the payee pick,
the one-off target — comes from a single dedicated stream, `trading.seed + runSeed + TRADING_SEED_OFFSET`
(`TRADING_SEED_OFFSET = 3_000_017`, distinct from every other stream offset in the package), in a fixed order:
periods ascending, entities ascending, and per payment **size → coin → payee**. No `Math.random`. The other
streams keep their usual `+ runSeed` offsets, so a single run seed folds coherently across *every* stream at
once (a run at `(base, r)` equals a run with every base seed shifted by `r` at run seed 0 — the property the
determinism tests pin).

**The report rides on every record.** The profiled generator's `GenerationReport` is attached — by reference,
one shared object per run — to *every* `TradingPeriodRecord`, so a consumer of any single period can read
`report.flowClosure` (whether the population's intended money-flows balance) without a separate run header. A
population whose flows do not close still runs: it drains, and payments increasingly settle outside — the
report is how an experiment notes that. A degenerate population (fewer than two entities) yields fully-zeroed
records for every period, with the report still carried.

**The clearing trigger (node-local, no global policy).** After each entity's payments, the driver runs that
entity's **own** clearing rule — a purely node-local decision, mirroring MyCHIPs' per-tally trading variables:
any incident tally whose signed **position** (the value the partner currently owes this entity on that tally:
`+balance` for the stock end, `−balance` for the foil end) exceeds the entity's own `clearing.target` by ≥ 1
is a candidate; one trading-stream draw picks among the candidates, and the amount is `floor(position −
target)` — the whole excess, shed back down to target (floored so amounts stay integers for the real store's
bigint strands). At most **one** clearing attempt per entity per period; an entity with no candidate consumes
**no** draw. Note the default policy (`target 0`) means any entity holding a positive balance attempts
clearing every period — semantically faithful to MyCHIPs defaults ("lifts may pay the accumulated balance
down to zero"), and on a sparse net those attempts mostly count `no-loop`.

**The clearing loop (a god-view stand-in, policy-aware).** The loop itself comes from
`buildClearingOutcome` (`sim/route.ts`): the shortest simple cycle through the origin whose **first hop is
the over-target tally in the shed direction**, whose every hop has live directed capacity ≥ the amount (read
off the shared store, not the model's setup balances), whose every **interior** entity relays
(`clearing.joinsOthers` — including the first hop's partner), and whose **closing hop** leaves the origin
within its own `clearing.bound` (`bound − position ≥ amount` on that tally). Like the consensus sweep's
circular stand-in it is built from the graph the simulator holds, not protocol-found — the honest split:
this tier measures the **economy-level** effect of clearing (what balance rotation recovers), while
**protocol-level** loop discovery is the discovery tier's, and wiring the protocol-found loop into this call
site is `feat-tallysim-clearing-trace` (the swap is internal to the outcome builder; the driver does not
change). The found loop then runs as a real circular lift — discovery skipped, consensus and booking
identical to any sweep lift. **No viable loop is a counted outcome** (`no-loop`), not a failure; a lift that
ran and voided is `refused` (a voter majority refused — the rare real clearing failure); a stalled lift
counts in `clearingLiftsStarted` only (the `started − committed − noLoop − refused` gap is the pending
count, deliberately not a field of its own).

**The relay margin.** On a committed clearing lift every relayer keeps a flat fee: `fee =
round(trading.relayMargin × amount)` (default `0.001`, i.e. 0.1%). The lift books uniformly at `amount`;
hop `i` should net `amount − i·fee`, so the margin is applied as per-hop **reverse direct settles** of
`i·fee` on hop `i` (i ≥ 1) — each relayer nets exactly `fee`, the origin receives `amount − (hops−1)·fee`
back, and money is conserved. The reverse settles are always within bounds: the forward booking just freed
`amount ≥ i·fee` of reverse room on every hop (a guard still throws on a misconfigured margin where
`(hops−1)·fee > amount`). A fee that rounds to 0 settles nothing — byte-identical to no margin — and the
margin never touches ordinary payments. Because hop amounts only ever *decrease* along the loop, a margin
can never push a relayer past a credit limit — "relayer margin exceeds a limit ⇒ refused" is structurally
impossible under this model. Per-entity `reward` / `clutch` ppm pricing (see the root
`docs/trading-variables.md` § *How a lift reads both sets* for the composition law) is **not** modelled yet;
this flat margin is the stand-in.

**Call due → settle outside.** An unclearable debt is not dead: under the tally's terms the creditor calls
it due and is paid by other means — a **counted** outcome, never a failure. The driver keeps one
consecutive-periods-above-threshold counter per tally per **side**; the creditor side is the side whose
*extended* credit is consumed — the stock for a positive balance (it extended `stockCreditLimit`), the foil
for a negative one. At the **end** of each period, after every payment and clearing lift has booked (the
sweep never races the booker — the sequential-lift invariant), each side's consumed debt is compared against
`callDue.balanceFraction × limit` (**strictly** above; an unlimited side never trips): above ⇒ counter + 1,
otherwise reset to 0. At `callDue.periods` consecutive periods (default `{ balanceFraction: 0.8, periods:
30 }`) the creditor calls the **whole** debt due: the balance moves to exactly zero on the shared record via
a **direct settle** — the sim's stand-in for a **direct chit**, a duly signed pledge outside any lift, which
the schema accepts with none of the lift gates (the fast store decrements the one shared record) — the changed capacity is projected into discovery exactly as a booked hop is, the value counts in
`debtsCalledDue` / `valueCalledDue`, and the counter resets. The period's metrics snapshot is taken **after**
the sweep, so a record reflects its own period's calls.

The metrics per period (`TradingPeriodMetrics`, summarised by the pure `sim/trading-metrics.ts`) are the
payment counts (attempted / committed / settled-outside / failed / pending, and repeat / one-off), the
clearing counts (`clearingLiftsStarted` / `Committed` / `NoLoop` / `Refused`, and
`capacityRecoveredByClearing` — a committed loop's Σ `strandedCapacity` over its distinct tallies, before
minus after booking, floored at 0), the call-due counts (`debtsCalledDue` / `valueCalledDue`), plus the
capacity view: `capacityInUse` = Σ |balance| over every tally, and `capacityStranded` = Σ the one documented
`strandedCapacity`. **Stranded is symmetric**: when *either* directed capacity of a tally is pinned at 0, the
spare room on the other side (finite-capped) is stuck — no ordinary payment uses it, only a circular lift
can rotate the balance back; an unpinned tally contributes 0, and a tally with both limits 0 contributes 0.
(The payment tier counted only the generator's canonical foil → stock spend direction; the trading driver
lets any entity pay any partner, pinning tallies in both orientations, so the clearing tier made the
definition symmetric.) The remaining fields — the oracle-gated route counts, the by-profile split, the clog
count and the bad-actor hop buckets — are the **observability** tier, covered next.

### Measuring

The headline question a trading run answers is a time series: *what share of payments succeed against ground
truth, how much capacity is stranded, how much the network clears itself, split by profile, and how well a
bad actor is contained over time.* Five measurement families, all summarised by the pure
`sim/trading-metrics.ts` from per-attempt attributions the driver supplies:

**The oracle snapshot (route existence).** At each period **start** the driver snapshots every tally's live
balance off the shared store and builds one `GraphView` + `Oracle` from it. Each **one-off** attempt records
whether `routeExistence(from, to, amount, depth)` said a route existed at that snapshot; `paymentsRouteExisted`
counts those, and `paymentsSuccessGivenRoute` counts how many of *them* then committed. Both are **counts, not
rates** — a period record aggregates by addition — so the reported *rate*
`paymentsSuccessGivenRoute / paymentsRouteExisted` (0/0 → 0) is derived **downstream**, in the CSV serialiser
and in plots, never stored. **Only one-off (discovered) payments are oracle-gated**: a direct (repeat) payment
routes trivially one hop over an existing tally, so it is reported by `paymentsRepeat` and is deliberately kept
out of the route counts. Two honesty caveats: the snapshot is the **period-start** view, so a payment late in
the period is scored against balances the snapshot did not see (the cheap, honest choice — rebuilding the
oracle per payment would be the only alternative); and building the oracle once per period is O(network) plus
one bounded BFS per one-off attempt — a `NOTE:` tripwire at the `liveOracle` call site flags that a run with
very many periods × entities should sample periods or cache/patch the graph view.

**By profile.** Every attempt carries its originator's profile name, and at period end the driver hands the
summariser each entity's signed net **position** keyed by profile. `byProfile[name]` therefore holds that
profile's payment outcome counts (attempted / committed / settled-outside / failed / pending) plus
`balanceHeld` — the Σ signed positions of its entities (negative = a net debtor). Keys are emitted **sorted**
so a serialised record is byte-deterministic; a profile with no entities and no attempts is simply **absent**,
never a NaN bucket. The CSV emits zeros (not blanks) for a profile absent from a given period's map — absence
means "nothing happened", not "unknown".

**Clogs.** A tally is **pinned at capacity** when one directed capacity is fully consumed (0) while the tally
has any swing (`isPinnedAtCapacity`); a tally is **clogged** when it was pinned at **every** period end so far.
The driver keeps a running per-tally "period-ends spent pinned" counter; `talliesClogged` counts tallies whose
counter equals the number of periods completed. A tally that clears even once is never clogged again — the clog
count is the network's persistently-stuck capacity, distinct from the instantaneous `capacityStranded`.

**Bad actors over time (containment).** The run's measured bad-actor set is the injected consensus fault
selection (refusers ∪ non-relayers ∪ silent ∪ deadbeats — read off the same compiled selection the network
wiring was built from, exposed on the shared `PersistentLiftContext` so the measurement cannot drift from the
injection) **union** the entities whose drawn `hostility` property is not `none`. Hop distances from the
nearest bad actor are computed **once per run** by a multi-source BFS over the undirected tally graph (topology
never changes, only balances do; a tie between two actors resolves to the lower distance by construction). Each
**failed** payment lands in the bucket of its originator's distance: `failedAtDistance0` (the originator is
itself a bad actor), `failedAtDistance1` (a direct partner), `failedAtDistance2Plus` (remote — the containment
read: no loss should reach here except voter-majority collusion, per § *Hostile-actor scenarios*), or
`failedUnattributed` (no bad actor reaches the originator — distance ∞, counted separately, never forced into a
bucket). Only failed payments are bucketed; a committed / settled-outside / pending attempt never moves a
bucket. **`hostility` is measured but not yet injected**: `world/capability.ts` reserves the `trading`
capability for the hostile-profile tier, which owns wiring hostile behaviour into the fault ports — today only
a `scenario.consensus` block actually injects faults. Clearing refusals are deliberately **not** hop-bucketed
here (nor is any clearing / call-due outcome split by profile): the trading tier buckets *payments* only, a
deliberate minimum; the fuller fault × distance matrix is the hostile experiment's.

**The artifact (`cli/trade.js`).** A trading run is a time **series** of one run (not a grid of independent
cells like a sweep), so its artifact is not the `MetricsRecord` sweep shape. The JSON-lines file is one
**header** line (`kind: 'trading-run'`, carrying the run seed, the period count and the profiled generator's
`GenerationReport` — so a non-closing mix is visible without any other file), then one **period** line
(`kind: 'period'`, the period index + the full `TradingPeriodMetrics` including the by-profile map) per period,
each self-describing. The CSV is one row per period: the headline columns (with the two derived rates computed
here under the 0/0 → 0 guard) plus six per-profile columns for each profile in the population mix (known up
front, so the header streams first). Non-finite numbers serialise as JSON `null` / an empty CSV cell, matching
the package convention. The CLI streams the header on the first record then one line per period, echoing one
progress line per period to stderr; a 0-period run (allowed — an empty, well-formed run) writes the header line
alone and a header-only CSV. Output is byte-identical run to run for a fixed scenario + seed — the determinism
floor the year-long experiment relies on.

### The trading-year experiment

*Retired with the legacy real entity (2026-12-30): its specs ran on it. What follows records what it measured; the trading CLI and model remain, on the fast entity.*

`experiments/trading-year/` is the tier's checked-in trading result, the long-run counterpart to the oracle
tier's § *First experiment* and the discovery tier's § *Found vs. oracle*. It asks the headline trading
question — **over a long stretch of simulated time, how well does a credit network keep payments flowing?** —
and reports the full time series: payment success and success-*given-route*, capacity **in use** vs
**stranded**, self-**clearing** vs debt **called due**, balances **by profile**, **clogs**, and **bad actors**
over time.

The trading-year experiment ships **two configs of one closed economy** with injected refusers. The trading run
drives the message medium, where no entity declares `bad-actors` (the real entity runs on the record medium only),
so both configs are refused and declared `outOfBand`; their committed outputs are the last runs made. The configs:

- **The pilot** (committed, `regenerate.sh` while it ran) — a **40-entity × 36-period** run of a
  minimal **closed supply-chain ring** (household → shop → distributor → firm → household, plus a hub), clean
  flow closure, fixed **integer** credit limits (so the exact-pin stranding/clog metrics actually fire — see
  the `strandedCapacity` NOTE on why float-limit populations read ~0), and two injected refusers. It
  regenerates **byte-identically** in **~2 minutes** (peak RSS ~215 MB) and is the CI guard that pins the trend
  numbers.
- **The showcase** (out-of-band human/CI, `regenerate-showcase.sh`) — the **same economy** at the developer's
  full defaults (500 entities, ~365 periods, relay margin 0.1 %, call-due 80 % / 30 periods), documented with a
  raised heap and an hours-scale wall-clock. Its outputs are byte-pinnable once produced.

**What the pilot shows** (36 periods, 2,073 payments): the closed ring sustains a **63 % commit rate** and a
**69 % success-given-route** rate (one-off payments the period-start oracle said *had* a route) while capacity
in use climbs from ~240 to ~1,140 and roughly **26 % of payments settle outside** as tallies fill — a counted
outcome (transacted by other means), the honest frame, never a failure. Self-clearing is the desired path and
the run measures how much to expect: **213 of 576** clearing attempts commit (288 find **no loop** on the
sparse ring, 75 are **refused** by a voter majority seeded from the two bad actors), **recovering 880 units** of
stranded capacity; and **28 debts** (1,194 units) are **called due and settled outside** over the run — again
counted, not failed. Balances settle coherently by profile along the ring. Bad-actor loss stays **attributable**:
failed payments bucket by hop-distance from the nearest refuser, and the distance-2+ failures are **not value
losses** (an atomic void moves nothing) but one-shot route give-ups under the driver's no-retry `classify`
policy — they would shrink under a retry ladder. **Stranded and clogged are the sensitive metrics**: the pilot's
integer limits let stranding rise to ~320 at period end, but `talliesClogged` stays 0 (no tally is pinned at
*every* period end — clearing and call-due keep rotating), and a run over a float-limit population would read
~0 for both (the exactness tripwire). The showcase is expected to show the same shape sustained across a full
year at 500 entities, with the clearing-loop DFS (`buildCircularOutcome`, exponential on dense graphs) the
likely binding cost at that scale — a finding to record there, with a pointer to the protocol-found-loop work
(`feat-tallysim-clearing-trace`), not a reason to change the driver.

## Trace & replay format

A simulation run can be recorded to a **versioned, newline-delimited JSON (NDJSON)** trace file — one that
the viewer animates and the protocol-metrics tier analyses — such that a recorded run **replays
identically**. The format and its read/write machinery live in `sim/trace-format.ts` and
`sim/trace-writer.ts`; the Node file driver is `cli/trace.ts`.

**Three line kinds, in this order.** Every line is one JSON object with a `kind` discriminant:

- **line 1 — `header`**: the trace-format version, the tallysim and tallynet package versions, the full
  `SimScenario` the run was built from (so the run is reproducible from the file alone), the run seed, and
  one `queries[]` entry per recorded query — `{ sessionCode, from, to, amount, depth }` — so a reader joins
  any event back to its query by `event.sessionCode` without splitting the stream. On a **consensus** run
  (a scenario carrying a `consensus` block) the header also carries `lifts[]` — one `TraceLiftEntry` per
  recorded query that found a route — `{ sessionCode, transactionCode, route, tallyPath, memberKeys, amount }`.
  A consensus event addresses nodes by **member key** (an ed25519 public key), not entity id, and the route
  a lift took is not recoverable from the discovery event stream; so each lift's route plus its member-key →
  entity-id map rides in the header, letting a reader place consensus events on the graph and show the chosen
  route. The field is **absent** on a v1 file and on a discovery-only v2 run (no empty array).
- **line 2 — `network`**: the serialised `Network`, reusing the model's one `Infinity ↔ null` encoding
  (`networkToSerialized`/`networkFromSerialized`), so the reader rebuilds a byte-identical graph.
- **lines 3+ — `event`**: one `tallynet` `TraceEvent` per line, verbatim, in emission order — which is time
  order, because the `VirtualClock` fires in `(time, seq)` order.

The header and network come first so a streaming reader can set up before the events arrive.

**Versioning.** `traceFormatVersion` is checked on read; an unsupported value is rejected with a message
naming the found version and the supported set (the viewer relies on this). The reader currently accepts
**v1 and v2**. Bump it only when a **line envelope** above changes. A new *event kind* never forces a bump:
the `TraceEvent` union already spans discovery *and* consensus, so the writer and reader pass the whole union
through unchanged. The v1 → v2 bump was a **header** change — the new optional `lifts[]` field — not an event
change; a hand-built consensus event still round-trips under v1.

**Streaming, both ways.** Writing is append-only: `makeTraceWriter(header, snapshot, out)` emits the header
and network up front, then serialises each event to one line and hands it to the caller's `LineSink` *as it
arrives*, never accumulating the event list — so a 10,000-node run stays flat in memory. Its `stats()`
reports running line and byte counts (each line plus its one newline), so a run can report its trace size
and a caller can cap recording. Reading is lazy: `parseTrace(lines)` reads the header and network eagerly
and yields events through a single-pass generator, so a large trace is never fully materialised. The core
stays platform-neutral (the viewer records runs live in a page); only `cli/trace.ts` touches the filesystem,
wiring the `LineSink` to a streamed file write.

**Selected-query recording.** `makeTraceWriter`'s `options.sessions` records only a chosen set of session
codes — a huge run can record just a handful of queries. The header then lists **only** the recorded queries
(the recorded-only variant), so the file stays self-consistent: every `queries[]` entry has events, and
every event's session is in `queries[]`.

**Byte-identical determinism.** The same seed + same `SimScenario` produce a byte-identical trace file —
header, network snapshot, and every event line in the same order. This rests on the `VirtualClock`'s
`(time, seq)` fire order and deterministic session-code minting (see § Discovery simulation). Because a
session code is minted *inside* `discover()` and is not knowable until a query has run, the `cli/trace.ts`
driver runs the batch twice: pass 1 learns the session codes (collecting codes only, so memory stays flat),
pass 2 rebuilds an identical network and reruns the same queries, streaming their events — the rerun
reproduces the same codes and events exactly, which is this determinism guarantee in action. On a consensus
run each pass also drives every found query's **lift** to settlement: pass 1 records the `lifts[]` header
entries (transaction code, route, member map), pass 2 reruns the lifts so their consensus events stream into
the file and join back by `transactionCode`. The consensus trace builds **one** sim per pass (session and
transaction codes keep minting on a single RNG, so they stay unique across the pass) and discards each lift's
balance move against a throwaway `cloneNetwork` copy, leaving the recorded network snapshot the pristine
initial graph — it deliberately does **not** model capacity depletion, unlike the consensus *metrics* sweep
(§ Consensus simulation), which books committed lifts into the persistent shared tally store and so depletes capacity
across a run. The two are each internally deterministic and need not agree, exactly as the discovery trace
already seeds differently from the sweep.
The trace CLI drives only the **linear** route shape — it always `drawPaymentQueries`; `routeShape: 'circular'`
is a **sweep-only** feature this tier (the trace still threads the stacked/nomination/method wiring through
`consensusConfigFor`, so a linear consensus trace replays its discovery identically). Driving circular route
shape through the trace recorder is the follow-on `feat-tallysim-clearing-trace` (the discovery *sweep* runner
already measures clearing loops over the real protocol — § Discovery simulation).

A **late answer** (`late-answer-folded`) appears in the stream at its own clock time with its round, so a
reader sees it folded into a later round — not dropped, not duplicated. An **empty run** (a query that finds
nothing, or a run whose queries are all filtered out, or a network of fewer than two entities) still yields a
valid header + network file.

## Control / the command set

The sweep runners and the trace CLI run a *whole batch* and hand back records. The **control tier** (`src/world/`)
is the other way to drive the simulator: one running simulation, stepped forward through a single **command
vocabulary**, so an interactive client — an agent over MCP, the CLI, the browser viewer — can generate a network,
start a payment, watch it search, pick a route, settle it, and read the result, one command at a time. It is the
platform-neutral core every such client will share; the Node host, the transports, the timed-fault and re-run
model layer on top of it (tickets 8.22–8.25). The `World` is a thin **manager**: it sequences the existing engine
calls (`buildSimNetwork` → `runQuery` → `runLiftForOutcome` → `bookCommittedLift`) and adds no lift / tally / policy
logic of its own (§ Node / manager boundary), so it sits on the observer/setup side of the isolation seam.

**Commands are data.** Each `Command` is a JSON object with a `cmd` discriminant; each `dispatch` returns a flat,
JSON-serialisable `CommandResult` carrying `ok` / `seq` / `issuer` / `cmd` plus **one** typed payload for the
dispatched command (and an `error` when `!ok`). Entities are addressed by integer id. The command set:

- **`generate`** / **`load`** — install a network and clear all attempt state. `generate` carries **either** a
  generator recipe **or** a profile-aware **population recipe** (an inline `Population` plus the resolved
  `Profile` definitions its mix names — see § Population); `load` carries an already-serialised network. All are
  materialised at run seed 0. A population `generate` returns its `GenerationReport` (wiring shortfalls +
  flow-closure verdict) with the setup acknowledgement, and installs only the plain `Network` the profiled
  generator produces — a `query network` reads that serialised network back, never the per-entity property
  table (the economy rides alongside for the trading run via `materializeProfiledNetwork`, not through a
  command). Host-side resolution — a `load` path, a population **filename**, and a population mix's **profile
  names** — is the host's job (below, and § Population).
- **`startPayment`** `{ from, to, amount, depth, shape? }` — begin **one** payment attempt. `shape: 'circular'`
  routes a cycle back to the origin (the query target becomes the origin). A fresh `startPayment` (or
  `generate`/`load`) discards the prior attempt — its trace, cursor, settlement, and booked balances.
- **`discover`** — build the sim (consensus on, origin self-voting) and run route discovery to idle, recording
  the ordered discovery trace; returns `found` + the plan count. Circular discovery here is still the graph-built
  stand-in (`buildCircularOutcome`); wiring the protocol-found loop the discovery sweep already measures into
  this trace path is the follow-on `feat-tallysim-clearing-trace`. `discover`
  **instantiates the entity once** for the attempt — it inlines `instantiate` + `buildSimNetwork` (rather than
  calling `buildSim`) so the discovery hooks, consensus ports and the shared tally **store** all come from that one
  `instantiate`. The pre-discover store a `query` reads (seeded
  by `resetStore` at `setup` / `startPayment`) is a throwaway that `discover` then reassigns — not the finalise
  target — so there is no second finalise-time instantiate.
- **`listPlans`** — each found plan's **path** (its ordered link **nonces**, which a client walks through a
  de-anonymiser to recover the exact node route the viewer draws), **terms** (the per-hop negotiated intents,
  index-aligned to `path`, carried opaquely so a client can rebuild full route inputs), **capacity** (min
  negotiated forward capacity over its hops — omitted for a circular plan, whose links carry no terms), **hop
  count**, and **voters** (its folded `['V']` members), read from the plan itself, never a whole-graph lookup.
  Index order is discovery order — what `proceed` addresses.
- **`proceed`** `{ planIndex? }` — settle the **caller-chosen** plan (omit `planIndex` ⇒ the originator's
  `shortest` policy pick), booking a commit into the shared tally store + projecting capacity exactly as the
  consensus sweep runner does (it reuses that runner's exported `bookCommittedLift`). An empty-plan outcome is skipped (`outcome: 'skipped'`, lift left unset). Settles
  **once** per attempt: a second `proceed` fails rather than re-booking — `startPayment` again to settle differently.
- **`step`** `{ by: 'event' | 'phase' }` / **`run`** — advance a presentation cursor over the recorded trace.

**Stepping is a cursor over a recorded trace, not a paused clock.** The `VirtualClock` has no single-fire step,
and the whole simulator is deterministic, so the `World` runs each protocol phase to completion *internally*
(the sink records its ordered events) and `step`/`run` then play a cursor over those events. `by: 'event'`
crosses one event; `by: 'phase'` crosses the contiguous run of same-phase events from the cursor (discovery →
promise → vote → settle, derived from the event kind — discovery events carry no `transactionCode`, consensus
events do); `run` crosses the rest. This is the same recorded-replay the viewer already does, and it is what
makes 8.22's "inject a fault at step N = re-run from the start with the fault at that step's time" sound.

- **`query`** `{ what, id? }` — read the **completed internal run's** authoritative state: `entity` → a node's
  own ledger balances; `tally` → a tally's balance + directed capacities; `payment` → found / chosen plan /
  `commit|void|pending` + reason; `metrics` → `analyzeQuery` / `analyzeLift` for the attempt; `network` → the
  installed network in its serialised form (the same bytes `snapshot` / `save` hold, absent before any
  `generate` / `load`), so a client that attaches after installing a network can read it back to draw without
  reconnecting for a fresh snapshot. Stepping produces
  **no** intermediate authoritative ledger states — the cursor is presentation only, and the numbers `query`
  returns are end-of-run. (A future mid-lift-pause mode is out of scope; the re-run model makes it unnecessary.)
- **`save`** `{ what }` — return the recorded NDJSON trace and/or the metrics JSON as **bytes**; the host writes
  disk (keeping the core platform-neutral). A single-attempt saved trace reuses the same `buildTraceHeader` /
  writer the trace CLI does, so it matches the format a batch recorder writes for the same scenario + seed.

**The host is `tallysim-server`.** The host that wires this command set to clients is the `tallysim-server`
package: **one `World`, one serialising dispatch queue, two transports.** It owns transport and disk (resolving
`load`/`--setup` paths within a configured root, writing `save` output — large artifacts as a path reference,
small ones inline), and nothing else.

A **population** `--setup` is where the host resolves disk into the self-contained core variant (`setup-file.ts`):
the setup's `population` is either an inline object or a **filename** (a file in the root's `populations/`
directory), and every `mix[].profile` name resolves to `profiles/<name>.json` under the same root — all through
`resolveWithinRoot`, so a population or profile path escaping the root is rejected. The host runs
`validatePopulation` and **refuses the setup** with the plain-language sentences (naming a missing profile file's
resolved path) before any world is built; it attaches the resolved `Profile` definitions **inline** so the core
needs no further disk access. A population whose preferences cannot all be wired, or whose money does not close
into a circle, is still loadable — that is a `GenerationReport`, not a load error — so the host surfaces it as a
boot notice (to stderr) rather than failing.

- **Two transports, one world.** The MCP server (over stdio) drives the world for an AI agent; the websocket
  server (over `--ws-port <n>`, in the **same** process) drives it for a browser viewer — or any number of
  clients. Both feed the **same** dispatch queue, so an agent command and a viewer command can never interleave
  a re-run. The viewer carries the **same command set** (no viewer-specific commands).
- **Issuer per transport.** The host tags each command by where it came from — the MCP server `'agent'`, the
  websocket `'viewer'`, the startup `--setup` `'cli'` — and the core logs it. Every event-log line names its
  issuer; the host never infers the tag.
- **Broadcast + snapshot.** When any command is applied, the host emits it **inside the dispatch lane** (before
  the next command runs) to every attached websocket client, so all clients observe commands in strict `seq`
  order. A newly-attached client first receives a one-shot **snapshot** (the serialised network, the active
  faults, the current attempt's `query payment` answer, and the command log) so it renders the current state
  directly instead of replaying from zero. Snapshot capture and listener registration happen in **one** queue
  lane (`WorldHost.attach`), so the command that straddles a client's connection is either already in the
  snapshot or delivered as the next applied event — never both, never neither. A reconnecting client gets a
  **fresh** snapshot, not a replay of what it missed; a client that falls too far behind is dropped rather than
  allowed to stall the shared world.
- **Save bytes are not broadcast.** A broadcast `applied` frame for a `save` command carries **presence
  booleans**, not the (potentially multi-megabyte) trace/metrics bytes, so one save never floods every viewer.
  A client learns "a save happened at seq N by issuer X"; the bytes stay on the save path.

**Shared driving.** v1 lets every connected client drive the one world and relies on the issuer tags to show who
did what — including a **per-connection** label for each websocket browser (the first `'viewer'`, later ones
`` `viewer 2` ``, …), so two browsers on one world distinguish their own actions from each other's; an explicit
local/remote "who is in control" mode is **not** built here. Wiring the actual
`tallysim-viewer` UI onto the websocket is a separate, larger piece (parked as `feat-tallysim-viewer-live-service`).

**Must not foreclose.** The surface is shaped so later spec work drops in additively: `run` today means "play the
current attempt's recorded trace to the end", named so a future `run({ untilTime })` driving background activity
fits the same command; `save` covers *output* (trace + metrics) while the `World`'s own state stays serialisable
in principle, so a later `saveState`/`loadState` is additive; commands already address entities by id and are
JSON-serialisable, with per-entity deterministic ordering, so a distributed scheduler seam (8.22) is a tightening,
not a reshape. **One attempt at a time** — concurrent attempts, the macro long-run/trading mode, and freeze/resume
are deliberately out of scope here.

### Control — faults

A client can break the current attempt on purpose and watch the outcome change. Two commands add this:

- **`injectFault`** `{ target, kind, fromTime }` — add a timed fault; returns a `faultId`. `target` is
  `{ entity }` for an entity-targeted kind or `{ tally }` for a link-targeted one. `fromTime` is the simulated
  time (ms) the fault becomes active, or `'atCursor'` — resolved **at inject time** to the cursor event's time
  (`this.trace[this.cursor]?.time ?? 0`) and the **resolved number** stored, so replay never depends on where
  the cursor sat. The kinds (the record medium's are in § *Control — on the record medium*):
  - **Link faults** — `offline` (an entity's both incident links drop → a sleeping node), `cut-link` (one
    tally's link drops), `slow` (an entity's both links carry a late latency), `slow-link` (one tally's link
    slows). `SLOW_LATENCY_MS` (120 000 ms) exceeds a discovery round budget but stays under the 600 000 ms lift
    TTL, so a slow *interior* hop breaks route-finding while a slow link degrades delivery without expiring it.
  - **Behaviour faults** — `refuse` (the entity signs `NP` from `fromTime`, so a lift through it voids with
    reason `refused-promise`), `vote-void` (the entity, as a voter, casts `NC`), `non-relay` (the entity
    promises but drops every commit-phase record it would forward); `silent` and `deadbeat` run on the record
    medium only.
- **`removeFault`** `{ faultId }` — drop that fault and re-run. An unknown id fails (`ok: false`, "no such fault").

**A fault is not applied to a paused engine — it re-runs the attempt.** The simulator is deterministic, so every
fault carries an effective-from time, and inject/remove **re-runs the current attempt from a clean build** with
the current fault set active (replaying whichever of `discover` / `proceed` the caller had reached). Same fault
set + same seeds ⇒ identical trace and outcome. This is the whole reason stepping is a cursor over a recorded
trace rather than a paused clock.

**One clock gates everything.** `discover` makes a `VirtualClock`, compiles the faults into a clock-reading
per-link condition layer (threaded into `buildSimNetwork` via the fault-seam `SimFaultWiring`) plus clock-gated
behaviour predicates merged into the `ConsensusConfig` (`resourceFor` whose `shouldPromise`/`shouldCommit` read
`clock.now()`, and `refuseRelayFor`). A link fault's target link set is resolved **once at install** (reading the
graph — a sleeping entity's incident links, a tally's one link); the runtime predicate only checks `now >=
fromTime && linkId ∈ precomputedSet`, so nothing re-reads the graph at runtime (the node-isolation boundary).
With **no** faults the build passes no fault wiring at all — byte-for-byte the pre-fault path, so the pinned
discovery/consensus sweeps stay identical. A `non-relay` fault additionally sets `runLiftForOutcome`'s
`nonCooperating` (the honest completion denominator) + `contactPoints` so a stranded cooperating member can heal.

**Outcomes follow § Failure injection in the consensus phase.** A `refuse` on a taken route ⇒ `void` /
`refused-promise`. A final-hop `cut-link`/`offline` to the payee is still **found** (discovery resolves the payee
as a peer-match terminus without exercising that link) but the commit push is lost, so the self-voting origin
deadline-votes `NC` ⇒ `void` / `voted-no-commit` (not a permanent `pending`). A fault whose `fromTime` never
arrives, or that lands off the taken route, re-runs byte-identically to no fault. If a re-run after an inject
shrinks the plan set below a caller's explicit `planIndex`, `query payment` reports a `settleError` rather than
silently settling a different route.

### Control — on the record medium

A `generate` / `load` carrying `medium: 'record'` (and, optionally, `search: { ends, spread }`) runs the attempt on the
record medium (`world/record-attempt.ts`) through the same commands. `discover` builds a record host over the installed
network — its setup balances, the run's conditions, and the faults injected so far — and runs the search to idle;
`listPlans` summarises the routes in the order they came back (terms are TallyNet's standard terms, voters the payee);
`proceed` lifts along the chosen route, or the host's pick (shortest, then the tally path that sorts first), and runs it
to idle; `query tally` / `entity` read each tally's shared record; `query metrics` reads the search's cost
(`recordQueryResult`) and the lift's settlement metrics; `save` writes the settlement trace (a record search emits no
trace events) with the lift's header entry. The real entity runs here too; on the message medium it is refused at setup.

Faults on the record medium re-run the attempt exactly as on the message medium. The link faults (`offline`, `slow`,
`cut-link`, `slow-link`) are the same timed link conditions, read by the record medium when a record is made. The
behaviour faults are the party's behaviour on its tallies (§ *Record medium*, Bad actors): `refuse`, `non-relay`, and
two kinds the record medium alone answers — `silent` (silent after promising) and `deadbeat`. A behaviour is the party's
for the whole attempt, so it must carry `fromTime: 0`; `vote-void` has no record-medium form (a payee voting void needs
its own rule-set driver) and is refused. On the message medium `silent` and `deadbeat` are refused by the capability
gate, as the other behaviour faults are there.

### Control — three clients, one command set; one world vs. many worlds

The command set is driven by **three clients**, all sharing the one `World` vocabulary (no client-specific
commands):

- **the agent, over MCP** — the `tallysim-server` package exposes one MCP tool per command over stdio, tagging
  the issuer `'agent'`. This is how an AI agent drives the simulator one tool call at a time. The `discover`,
  `proceed`, `inject_fault` and `remove_fault` tools add an MCP-only ergonomic default on top of the unchanged
  core semantics: `play` (default `true`) dispatches a follow-up `run` through the same host right after the
  command succeeds, so a watching viewer sees the just-recorded (or just-appended, or just-rebuilt) events
  animate without the agent having to remember a separate `run` call; `play: false` holds the cursor, for an
  agent that wants to `step` through slowly. The CLI and the websocket viewer keep issuing
  `discover`/`proceed`/`run`/`inject_fault`/`remove_fault` as separate explicit commands — the core `World`
  command set itself is unchanged.
- **the CLI** (`src/cli/world.ts`) — drives one `World` through a command **script** (a JSON array of commands,
  or NDJSON), tagging every command `'cli'`. It is the host for its own disk (it reads a `load { path }`'s file
  and writes each `save`'s bytes, with the host's `trace-seq<n>.ndjson` / `metrics-seq<n>.json` naming) and
  fails fast on the first `ok: false`. It is for scripted, reproducible, diffable single-world runs.
- **the viewer / websocket** — a browser viewer over the `tallysim-server` websocket transport. Each connection
  gets a **distinct** label from a monotonic per-process counter: the first browser keeps the bare `'viewer'`,
  later ones get `` `viewer 2` ``, `` `viewer 3` ``, … (the `` `viewer ${number}` `` arm of `Issuer`). The
  connection's own label rides its snapshot frame as `you`, so each browser renders its own actions as "you" and
  every other viewer's verbatim — two people on one simulation can tell their actions apart. A single browser is
  unchanged (it is always `'viewer'`).

Because all three feed the **same** command set and the **same** deterministic engine, a scripted CLI run and
the same commands over MCP produce **identical** saved trace bytes — the only difference is the logged issuer
tag (the trace carries protocol node events, not the command-issuer tag).

**One world vs. many worlds.** The command set drives exactly **one** world / one payment attempt at a time
(§ One attempt at a time). The **batch** CLIs — `sweep`, `simulate`, `consensus` — drive **many** worlds: a
cartesian network×seed sweep, handing back aggregate records. They stay on the sweep runners; forcing a
many-worlds sweep through a single `World` would be a regression, not a consolidation.

**`cli/trace.ts` is a batch recorder, not a command-set client.** The trace CLI records a *multi-query* scenario
over **one shared sim** (so session + transaction codes mint on one incrementing RNG and stay unique across the
pass), with **full scenario provenance** in the header (the complete `SimScenario`, including `workload` and the
`consensus`/`refuserFraction`/`consensusSeed` block) and **whole-origin self-voting** (every drawn origin
self-votes at once, not just one). So it belongs with the many-worlds batch CLIs, not the single-`World` command
set. A single-attempt `World.save` trace deliberately **differs** from a `trace`-recorded one for the same
scenario: its header scenario is **provenance-only stub** (a `queries: 0` workload, no `refuserFraction`), it
self-votes only the one `from` origin, and it mints the *first* session code rather than a later one from a
20-query draw. The two are each internally deterministic and need not agree — exactly as the discovery trace
already seeds differently from the discovery sweep. For the host that wires the command set to the agent and the
viewer, see `packages/tallysim-server/README.md`.
