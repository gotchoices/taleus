/**
 * The **profile-aware generator**: turns a {@link Population} (a size and a profile mix) plus the
 * {@link Profile} definitions into a wired {@link Network} with a parallel, index-aligned
 * {@link EntityProperties} table, and a {@link GenerationReport} saying which partner preferences could not
 * all be wired and whether money can circulate. The resulting network is ordinary plain data — the oracle,
 * discovery and consensus tiers run on it with no code change; `properties` rides alongside, read by the
 * trading run. See `docs/design.md` § Population (The profiled generator).
 *
 * The input is assumed to have passed `validatePopulation` (the host calls it first); this function still
 * throws on a *contract* breach — a non-positive size, an empty mix, or a profile name (in the mix or in a
 * `withProfile`) absent from the `profiles` map — rather than silently misbehaving. A mix whose shares do
 * not sum to 1 is apportioned on the shares as given (normalised by their sum).
 *
 * ── Determinism: two seeded streams ──────────────────────────────────────────────────────────────
 * No `Math.random`; every draw comes from a `SeededRandom`, and every iteration is in a defined order
 * (mix in file order, entity ids ascending, each profile's `partners` in array order, candidate pools
 * sorted). Same `(population, profiles, seed)` ⇒ byte-identical `network` AND `properties`.
 *
 * Two independent sub-streams (mirroring `ECONOMY_SEED_OFFSET` in `runner.ts`):
 * - the **property stream** (`new SeededRandom(seed)`) draws each entity's property values;
 * - the **wiring stream** (`new SeededRandom(seed + PROPERTY_SEED_OFFSET)`) draws partner counts, the
 *   `both`-direction orientation coins, and partner selection.
 *
 * The two streams keep property *values* and wiring *draws* off each other's randomness — the wiring RNG's
 * raw float sequence does not depend on the property schema — but they are NOT fully independent of each
 * other for the resulting topology: partner selection reads each stock entity's drawn `reach` (a
 * property-stream value) to bias the pick (see `reachIndex`), so `reach` steers which pairs are tallied.
 * And because every entity shares one property stream, appending a field shifts *later* entities' draws,
 * including their `reach` — so growing the property schema CAN move the topology, except where `reach` is a
 * fixed range (`min === max`) for every entity. New fields must still be **appended** to the fixed
 * per-entity draw order (see `drawEntityProperties`) so existing fields keep their relative positions
 * within an entity. Restoring strict topology-invariance under schema growth (per-entity property
 * sub-streams) is tracked in `tickets/backlog/debt-tallysim-generator-property-stream-isolation`. The plain
 * generators never enter this code, so their capacity-distribution stream cannot be perturbed either.
 */

import { SeededRandom } from 'tallynet/testing'
import { FORMAT_VERSION, type EntityId, type Network, type Tally } from '../model.js'
import {
	DEFAULT_PROPERTIES,
	type EntityProperties,
	type Enum,
	type PartnerDirection,
	type Population,
	type Profile,
	type Range,
} from './model.js'

/**
 * Offset separating the wiring stream's seed from the property stream's (`seed + PROPERTY_SEED_OFFSET`).
 * A fresh large constant, distinct from `ECONOMY_SEED_OFFSET` (`1_000_003`) in `runner.ts` so no two
 * derived streams in the package coincide.
 */
export const PROPERTY_SEED_OFFSET = 2_000_003

/** The id recorded in `meta.generator` for networks built by {@link generateProfiledNetwork}. */
export const PROFILED_ID = 'profiled'

/** The generator's result: the wired network, the per-entity property table, and the honesty report. */
export interface ProfiledNetwork {
	/** The ordinary plain-data network (`meta.generator = 'profiled'`). */
	network: Network
	/** One entry per entity, index-aligned with the network's entity ids. */
	properties: EntityProperties[]
	/** Which preferences could not all be wired, and whether money can circulate. */
	report: GenerationReport
}

/** One aggregated shortfall: a profile's preference toward a counterpart that could not all be wired. */
export interface UnmetPreference {
	/** The profile declaring the preference. */
	profile: string
	/** The counterpart profile the preference names. */
	withProfile: string
	/** The declared direction of the preference. */
	direction: PartnerDirection
	/** Total tallies entities of `profile` asked for toward `withProfile` (summed drawn counts). */
	requested: number
	/** Total tallies actually created against this preference. */
	wired: number
}

/** Whether money can circulate over the generated profile flows, and which profiles cannot. */
export interface FlowClosure {
	/** True iff every participating profile lies on a directed money cycle. */
	closes: boolean
	/** Participating profiles on no cycle (pure payers, pure payees, or dangling), in mix order. */
	drainingProfiles: string[]
}

/** The generator's honesty report: wiring shortfalls and the flow-closure verdict. */
export interface GenerationReport {
	/** Preferences that could not all be wired (the generator proceeds with partial wiring). */
	unmetPreferences: UnmetPreference[]
	/** Whether money can circulate (see `docs/design.md` § Population, flow closure). */
	flowClosure: FlowClosure
}

/**
 * Generate a profiled network: apportion the mix into per-profile entity counts, place the entities
 * interleaved, draw each entity's properties (property stream), then wire tallies to satisfy the partner
 * preferences (wiring stream) and report shortfalls and flow closure. Pure and deterministic.
 */
export function generateProfiledNetwork(
	population: Population,
	profiles: Map<string, Profile>,
	seed: number,
): ProfiledNetwork {
	requireContract(population, profiles)

	const propertyRng = new SeededRandom(seed)
	const wiringRng = new SeededRandom(seed + PROPERTY_SEED_OFFSET)

	const counts = apportion(population)
	const profileOf = placeEntities(population, counts)
	const idsByProfile = collectIdsByProfile(profileOf)
	const properties = profileOf.map((name) => drawEntityProperties(name, profiles.get(name) as Profile, propertyRng))

	const mixNames = uniqueMixNames(population)
	const { edges, ledgers } = drawDemand(mixNames, profiles, idsByProfile, wiringRng)
	const tallies = wireEdges(edges, idsByProfile, properties, wiringRng)

	const report: GenerationReport = {
		unmetPreferences: ledgers
			.filter((ledger) => ledger.wired < ledger.requested)
			.map(({ profile, withProfile, direction, requested, wired }) => ({
				profile,
				withProfile,
				direction,
				requested,
				wired,
			})),
		flowClosure: computeFlowClosure(mixNames, edges, idsByProfile, properties),
	}

	const network: Network = {
		entityCount: population.size,
		tallies,
		meta: { generator: PROFILED_ID, params: { size: population.size }, seed, formatVersion: FORMAT_VERSION },
	}
	return { network, properties, report }
}

// ── Contract ─────────────────────────────────────────────────────────────────────────────────────

/** Throw on a contract breach the validator would have caught; see the module doc. */
function requireContract(population: Population, profiles: Map<string, Profile>): void {
	if (!Number.isInteger(population.size) || population.size <= 0) {
		throw new Error(`generateProfiledNetwork: population size must be a positive integer, got ${String(population.size)}`)
	}
	if (population.mix.length === 0) {
		throw new Error('generateProfiledNetwork: population mix is empty')
	}
	for (const entry of population.mix) {
		const profile = profiles.get(entry.profile)
		if (!profile) {
			throw new Error(`generateProfiledNetwork: mix names profile "${entry.profile}", which is not in the profiles map`)
		}
		for (const pref of profile.partners) {
			if (!profiles.has(pref.withProfile)) {
				throw new Error(
					`generateProfiledNetwork: profile "${profile.name}" wants partners of profile ` +
						`"${pref.withProfile}", which is not in the profiles map`,
				)
			}
		}
	}
}

/** The distinct profile names of a mix, in mix (file) order — duplicates collapse to their first entry. */
function uniqueMixNames(population: Population): string[] {
	const names: string[] = []
	for (const entry of population.mix) {
		if (!names.includes(entry.profile)) names.push(entry.profile)
	}
	return names
}

// ── Step 1: apportionment ────────────────────────────────────────────────────────────────────────

/**
 * Largest-remainder (Hamilton) apportionment of `size` across the mix shares: each entry gets the floor of
 * its exact quota, then the leftover units go to the largest fractional remainders, ties broken by mix
 * order. Counts are integers summing exactly to `size`. Shares are used as given, normalised by their sum.
 */
function apportion(population: Population): number[] {
	const total = population.mix.reduce((acc, entry) => acc + entry.share, 0)
	const quotas = population.mix.map((entry) => (population.size * entry.share) / total)
	const counts = quotas.map(Math.floor)
	const leftover = population.size - counts.reduce((a, b) => a + b, 0)
	const byRemainder = quotas
		.map((quota, i) => ({ remainder: quota - counts[i], i }))
		.sort((a, b) => b.remainder - a.remainder || a.i - b.i)
	for (let k = 0; k < leftover; k++) counts[byRemainder[k].i]++
	return counts
}

// ── Step 2: interleaved placement ────────────────────────────────────────────────────────────────

/**
 * Assign a profile to each id `0 .. size-1` by a **smooth weighted round-robin** (the Bresenham-style
 * spread): each step, every unexhausted mix entry accrues its count as credit, the entry with the most
 * credit takes the id and pays back `size`; ties go to the earliest mix entry. With integer counts summing
 * to `size`, each entry is picked exactly its count of times, and every contiguous id-window contains the
 * mix roughly in proportion — so "local" partners (nearby ids) span multiple profiles, a real
 * neighbourhood, rather than one profile's block sitting far from another's.
 */
function placeEntities(population: Population, counts: number[]): string[] {
	const size = population.size
	const credit = counts.map(() => 0)
	const assigned = counts.map(() => 0)
	const profileOf: string[] = new Array<string>(size)
	for (let id = 0; id < size; id++) {
		let pick = -1
		for (let i = 0; i < counts.length; i++) {
			if (assigned[i] >= counts[i]) continue
			credit[i] += counts[i]
			if (pick === -1 || credit[i] > credit[pick]) pick = i
		}
		// counts sum to exactly `size`, so an unexhausted entry always exists while id < size.
		credit[pick] -= size
		assigned[pick]++
		profileOf[id] = population.mix[pick].profile
	}
	return profileOf
}

/** Per profile name, its entity ids in ascending order (one ascending pass, so duplicates in a mix merge). */
function collectIdsByProfile(profileOf: string[]): Map<string, EntityId[]> {
	const ids = new Map<string, EntityId[]>()
	for (let id = 0; id < profileOf.length; id++) {
		const list = ids.get(profileOf[id])
		if (list) list.push(id)
		else ids.set(profileOf[id], [id])
	}
	return ids
}

// ── Step 3: property draw (property stream) ──────────────────────────────────────────────────────

/** Uniform draw over an inclusive range. A present range always consumes exactly one draw. */
function drawRange(range: Range | undefined, fallback: number, rng: SeededRandom): number {
	if (!range) return fallback
	return range.min + rng.nextFloat() * (range.max - range.min)
}

/**
 * Draw an enum property: an absent field or a bare literal consumes no draw; a weighted set consumes one
 * (cumulative-weight walk in array order).
 */
function drawEnum<T>(value: Enum<T> | undefined, fallback: T, rng: SeededRandom): T {
	if (value === undefined) return fallback
	if (typeof value === 'object' && value !== null && 'weighted' in value) {
		const total = value.weighted.reduce((acc, choice) => acc + choice.weight, 0)
		const u = rng.nextFloat() * total
		let cumulative = 0
		for (const choice of value.weighted) {
			cumulative += choice.weight
			if (u < cumulative) return choice.value
		}
		return value.weighted[value.weighted.length - 1].value
	}
	return value
}

/**
 * Draw one entity's properties from its profile: start from `DEFAULT_PROPERTIES`, then draw each field the
 * profile gives. Fields are drawn in the **fixed order below** — new fields must be APPENDED at the tail
 * (after `hostility`) so existing fields keep their relative draw positions; the wiring stream is a
 * different seed and is unaffected either way (see the module doc).
 */
function drawEntityProperties(name: string, profile: Profile, rng: SeededRandom): EntityProperties {
	const props = profile.properties
	const defaults = DEFAULT_PROPERTIES
	// Fixed draw order: reach, creditGiven, creditTaken, incomePerPeriod, incomePattern, incomePeriod,
	// spendPerPeriod, savingShare, repeatShare, paymentSizeMean, paymentSizeSpread, timing,
	// clearing.{target, bound, reward, clutch, joinsOthers}, availabilityShare, voterRole, hostility.
	const reach = drawRange(props.reach, defaults.reach, rng)
	const creditGiven = drawRange(props.creditGiven, defaults.creditGiven, rng)
	const creditTaken = drawRange(props.creditTaken, defaults.creditTaken, rng)
	const incomePerPeriod = drawRange(props.incomePerPeriod, defaults.incomePerPeriod, rng)
	const incomePattern = drawEnum(props.incomePattern, defaults.incomePattern, rng)
	const incomePeriod = Math.max(1, Math.round(drawRange(props.incomePeriod, defaults.incomePeriod, rng)))
	const spendPerPeriod = drawRange(props.spendPerPeriod, defaults.spendPerPeriod, rng)
	const savingShare = drawRange(props.savingShare, defaults.savingShare, rng)
	const repeatShare = drawRange(props.repeatShare, defaults.repeatShare, rng)
	const paymentSizeMean = drawRange(props.paymentSizeMean, defaults.paymentSizeMean, rng)
	const paymentSizeSpread = drawRange(props.paymentSizeSpread, defaults.paymentSizeSpread, rng)
	const timing = drawEnum(props.timing, defaults.timing, rng)
	const clearing = {
		target: drawRange(props.clearing?.target, defaults.clearing.target, rng),
		bound: drawRange(props.clearing?.bound, defaults.clearing.bound, rng),
		reward: drawRange(props.clearing?.reward, defaults.clearing.reward, rng),
		clutch: drawRange(props.clearing?.clutch, defaults.clearing.clutch, rng),
		joinsOthers: drawEnum(props.clearing?.joinsOthers, defaults.clearing.joinsOthers, rng),
	}
	const availabilityShare = drawRange(props.availabilityShare, defaults.availabilityShare, rng)
	const voterRole = drawEnum(props.voterRole, defaults.voterRole, rng)
	const hostility = drawEnum(props.hostility, defaults.hostility, rng)
	// New fields: append their draws HERE, after every existing draw.
	return {
		profile: name,
		reach,
		creditGiven,
		creditTaken,
		incomePerPeriod,
		incomePattern,
		incomePeriod,
		spendPerPeriod,
		savingShare,
		repeatShare,
		paymentSizeMean,
		paymentSizeSpread,
		timing,
		clearing,
		availabilityShare,
		voterRole,
		hostility,
	}
}

// ── Step 4: canonicalise preferences → directed profile-edges (wiring stream) ────────────────────

/** Running totals for one `(declaring profile, withProfile, direction)` preference. */
interface PrefLedger {
	profile: string
	withProfile: string
	direction: PartnerDirection
	requested: number
	wired: number
}

/** One entity's remaining want on one side of one edge, attributed back to the preference it came from. */
interface SideWant {
	ledger: PrefLedger
	remaining: number
}

/**
 * One canonical directed profile-edge `(stockProfile → foilProfile)`: **stock = the credit-giving /
 * selling side, foil = the buying / owing side**. A `give` preference puts the declarer on the stock side,
 * a `take` puts it on the foil side, and a `both` contributes to both canonical edges (its drawn count is
 * split per tally by an orientation coin). Money flows foil → stock (the buyer pays the seller).
 */
interface EdgeDemand {
	stockProfile: string
	foilProfile: string
	/** Per stock-side entity, its want buckets in preference-registration order. */
	stockWants: Map<EntityId, SideWant[]>
	/** Per foil-side entity, its want buckets in preference-registration order. */
	foilWants: Map<EntityId, SideWant[]>
}

/** Key a canonical edge by its two profile names (NUL-separated — not a legal character in a name). */
function edgeKey(stockProfile: string, foilProfile: string): string {
	return `${stockProfile}\u0000${foilProfile}`
}

/**
 * Draw every entity's desired partner counts (wiring stream) and register them on the canonical edges.
 * Iteration order — and therefore the wiring stream's draw order — is: mix profiles in file order, each
 * profile's `partners` in array order, that profile's entities by ascending id; one count draw per
 * (entity, preference), plus one orientation coin per unit of a `both` count (heads `< 0.5` ⇒ the stock
 * side). The edge map's insertion order (first registered demand) is the canonical wiring order.
 */
function drawDemand(
	mixNames: string[],
	profiles: Map<string, Profile>,
	idsByProfile: Map<string, EntityId[]>,
	rng: SeededRandom,
): { edges: Map<string, EdgeDemand>; ledgers: PrefLedger[] } {
	const edges = new Map<string, EdgeDemand>()
	const ledgersByKey = new Map<string, PrefLedger>()
	const ledgers: PrefLedger[] = []

	const edgeOf = (stockProfile: string, foilProfile: string): EdgeDemand => {
		const key = edgeKey(stockProfile, foilProfile)
		let edge = edges.get(key)
		if (!edge) {
			edge = { stockProfile, foilProfile, stockWants: new Map(), foilWants: new Map() }
			edges.set(key, edge)
		}
		return edge
	}
	const addWant = (wants: Map<EntityId, SideWant[]>, id: EntityId, ledger: PrefLedger, amount: number): void => {
		const list = wants.get(id)
		const bucket = { ledger, remaining: amount }
		if (list) list.push(bucket)
		else wants.set(id, [bucket])
	}

	for (const name of mixNames) {
		const profile = profiles.get(name) as Profile
		const ids = idsByProfile.get(name) ?? []
		for (const pref of profile.partners) {
			// Shortfalls aggregate per (profile, withProfile, direction); repeated identical prefs share a ledger.
			const key = `${name}\u0000${pref.withProfile}\u0000${pref.direction}`
			let ledger = ledgersByKey.get(key)
			if (!ledger) {
				ledger = { profile: name, withProfile: pref.withProfile, direction: pref.direction, requested: 0, wired: 0 }
				ledgersByKey.set(key, ledger)
				ledgers.push(ledger)
			}
			for (const id of ids) {
				const drawn = Math.round(drawRange(pref.count, 0, rng))
				ledger.requested += drawn
				if (drawn <= 0) continue
				if (pref.direction === 'give') {
					addWant(edgeOf(name, pref.withProfile).stockWants, id, ledger, drawn)
				} else if (pref.direction === 'take') {
					addWant(edgeOf(pref.withProfile, name).foilWants, id, ledger, drawn)
				} else {
					let stockUnits = 0
					for (let k = 0; k < drawn; k++) if (rng.nextFloat() < 0.5) stockUnits++
					const foilUnits = drawn - stockUnits
					if (stockUnits > 0) addWant(edgeOf(name, pref.withProfile).stockWants, id, ledger, stockUnits)
					if (foilUnits > 0) addWant(edgeOf(pref.withProfile, name).foilWants, id, ledger, foilUnits)
				}
			}
		}
	}
	return { edges, ledgers }
}

// ── Step 5: wire each canonical edge — greedy seeded b-matching with reach ───────────────────────

/** The global no-duplicate key: at most one tally is ever created between an unordered pair of entities. */
function pairKey(a: EntityId, b: EntityId): string {
	return a < b ? `${a}:${b}` : `${b}:${a}`
}

/** Total remaining want across an entity's buckets on one side of one edge. */
function totalRemaining(wants: SideWant[] | undefined): number {
	if (!wants) return 0
	return wants.reduce((acc, bucket) => acc + bucket.remaining, 0)
}

/** Consume one unit from the first non-empty bucket (preference-registration order), crediting its ledger. */
function consumeWant(wants: SideWant[]): void {
	for (const bucket of wants) {
		if (bucket.remaining > 0) {
			bucket.remaining--
			bucket.ledger.wired++
			return
		}
	}
}

/**
 * Reach-skewed index into an eligible pool sorted nearest-first: with one uniform draw `u`, the index is
 * `floor(len · u^(1/reach))`, clamped to the pool — `reach → 0` concentrates on index 0 (the nearest
 * eligible partner), `reach = 1` is uniform over the pool. Exactly one wiring draw per selection,
 * regardless of pool size, so the stream shape depends only on how many selections happen.
 */
function reachIndex(len: number, reach: number, rng: SeededRandom): number {
	const u = rng.nextFloat()
	if (reach <= 0) return 0
	return Math.min(len - 1, Math.floor(len * Math.pow(u, 1 / reach)))
}

/**
 * Wire every canonical edge, in edge-registration order. Per edge `(S → F)`, stock-side entities are
 * taken in ascending id; each wanted slot selects a foil among the F-profile entities that still have a
 * free slot, are not already tallied with this stock entity (anywhere — one tally per unordered pair,
 * globally, so a `both` pair never yields parallel tallies), and are not the entity itself. The eligible
 * pool is sorted by `|idF − idS|` ascending (ties to the lower id) and the pick is reach-skewed by the
 * STOCK entity's drawn `reach` (see {@link reachIndex}). Credit limits come from the two entities' drawn
 * properties via `min()` — no rng — and a tally starts square (`balance = 0`).
 *
 * NOTE: this is a greedy heuristic, not an optimal b-matching — an early stock entity can exhaust foil
 * slots a later one could have used more evenly. Fine for generating plausible economies; if a future
 * question needs tighter match quality (maximising total wired tallies), revisit with a real b-matching.
 */
function wireEdges(
	edges: Map<string, EdgeDemand>,
	idsByProfile: Map<string, EntityId[]>,
	properties: EntityProperties[],
	rng: SeededRandom,
): Tally[] {
	const tallies: Tally[] = []
	const linked = new Set<string>()
	for (const edge of edges.values()) {
		const foilIds = idsByProfile.get(edge.foilProfile) ?? []
		const stockIds = idsByProfile.get(edge.stockProfile) ?? []
		for (const stockId of stockIds) {
			const stockWants = edge.stockWants.get(stockId)
			let remaining = totalRemaining(stockWants)
			if (remaining === 0) continue
			const sorted = [...foilIds].sort((a, b) => Math.abs(a - stockId) - Math.abs(b - stockId) || a - b)
			while (remaining > 0) {
				const eligible = sorted.filter(
					(f) => f !== stockId && !linked.has(pairKey(stockId, f)) && totalRemaining(edge.foilWants.get(f)) > 0,
				)
				if (eligible.length === 0) break // the rest of this entity's want is unmet
				// NOTE: selection reads reach (property stream), so topology is NOT invariant to property-schema
				// growth unless reach is a fixed range — see module doc and debt-tallysim-generator-property-stream-isolation.
				const foilId = eligible[reachIndex(eligible.length, properties[stockId].reach, rng)]
				tallies.push({
					stock: stockId,
					foil: foilId,
					balance: 0,
					stockCreditLimit: Math.min(properties[stockId].creditGiven, properties[foilId].creditTaken),
					foilCreditLimit: Math.min(properties[foilId].creditGiven, properties[stockId].creditTaken),
				})
				linked.add(pairKey(stockId, foilId))
				consumeWant(stockWants as SideWant[])
				consumeWant(edge.foilWants.get(foilId) as SideWant[])
				remaining--
			}
		}
	}
	return tallies
}

// ── Step 8: flow closure ─────────────────────────────────────────────────────────────────────────

/**
 * Build the money-flow digraph over profiles — for every canonical edge `(S → F)` that had any demand
 * (whether or not fully wired), money flows **foil → stock**, so the digraph gets `F → S` — then find the
 * strongly-connected components. The mix **closes** iff every *participating* profile (one with any flow
 * edge, or whose entities have non-zero income or spend) lies on a directed cycle (an SCC of size ≥ 2, or
 * a self-loop). `drainingProfiles` is the participating profiles on no cycle, in mix order (profiles only
 * demand-referenced from outside the mix follow, in edge order).
 */
function computeFlowClosure(
	mixNames: string[],
	edges: Map<string, EdgeDemand>,
	idsByProfile: Map<string, EntityId[]>,
	properties: EntityProperties[],
): FlowClosure {
	// Nodes: mix order first, then any demand-referenced profile outside the mix (first-seen edge order).
	const nodes = [...mixNames]
	const indexOf = new Map(nodes.map((name, i) => [name, i]))
	for (const edge of edges.values()) {
		for (const name of [edge.stockProfile, edge.foilProfile]) {
			if (!indexOf.has(name)) {
				indexOf.set(name, nodes.length)
				nodes.push(name)
			}
		}
	}

	// Money edges F → S, deduplicated; adjacency kept sorted by node index for deterministic traversal.
	const adjacency: Set<number>[] = nodes.map(() => new Set<number>())
	const selfLoop: boolean[] = nodes.map(() => false)
	const hasEdge: boolean[] = nodes.map(() => false)
	for (const edge of edges.values()) {
		const stock = indexOf.get(edge.stockProfile) as number
		const foil = indexOf.get(edge.foilProfile) as number
		hasEdge[stock] = true
		hasEdge[foil] = true
		if (stock === foil) selfLoop[stock] = true
		else adjacency[foil].add(stock)
	}
	const adj = adjacency.map((set) => [...set].sort((a, b) => a - b))

	const component = stronglyConnectedComponents(nodes.length, adj)
	const componentSize = new Map<number, number>()
	for (const c of component) componentSize.set(c, (componentSize.get(c) ?? 0) + 1)

	const participating = (i: number): boolean => {
		if (hasEdge[i]) return true
		const ids = idsByProfile.get(nodes[i]) ?? []
		return ids.some((id) => properties[id].incomePerPeriod > 0 || properties[id].spendPerPeriod > 0)
	}
	const onCycle = (i: number): boolean => selfLoop[i] || (componentSize.get(component[i]) as number) >= 2

	const drainingProfiles: string[] = []
	for (let i = 0; i < nodes.length; i++) {
		if (participating(i) && !onCycle(i)) drainingProfiles.push(nodes[i])
	}
	return { closes: drainingProfiles.length === 0, drainingProfiles }
}

/**
 * Kosaraju's algorithm, iterative (no recursion), nodes visited in index order so the component ids are
 * deterministic. Returns the component id of each node; two nodes share an id iff they are strongly
 * connected.
 */
function stronglyConnectedComponents(nodeCount: number, adj: number[][]): number[] {
	// Pass 1: forward DFS finish order.
	const visited = new Array<boolean>(nodeCount).fill(false)
	const finishOrder: number[] = []
	for (let start = 0; start < nodeCount; start++) {
		if (visited[start]) continue
		visited[start] = true
		const stack: { node: number; next: number }[] = [{ node: start, next: 0 }]
		while (stack.length > 0) {
			const frame = stack[stack.length - 1]
			if (frame.next < adj[frame.node].length) {
				const child = adj[frame.node][frame.next++]
				if (!visited[child]) {
					visited[child] = true
					stack.push({ node: child, next: 0 })
				}
			} else {
				finishOrder.push(frame.node)
				stack.pop()
			}
		}
	}
	// Pass 2: reverse graph, flood-fill in reverse finish order.
	const reverse: number[][] = Array.from({ length: nodeCount }, () => [])
	for (let node = 0; node < nodeCount; node++) {
		for (const child of adj[node]) reverse[child].push(node)
	}
	const component = new Array<number>(nodeCount).fill(-1)
	let nextComponent = 0
	for (let i = finishOrder.length - 1; i >= 0; i--) {
		const start = finishOrder[i]
		if (component[start] !== -1) continue
		component[start] = nextComponent
		const stack = [start]
		while (stack.length > 0) {
			const node = stack.pop() as number
			for (const parent of reverse[node]) {
				if (component[parent] === -1) {
					component[parent] = nextComponent
					stack.push(parent)
				}
			}
		}
		nextComponent++
	}
	return component
}
