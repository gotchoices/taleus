/**
 * The pure, headless bridge from the live-run **form values** to the `tallysim` run description — a
 * {@link SimScenario} (what to generate and under which conditions/budget) plus a {@link QuerySpec} (the one
 * payment to search). Keeping this translation sigma-free and DOM-free is the whole point: the worker, the
 * `postMessage` streaming and the click-to-pick are browser-only, but *this* — the shape of the scenario the
 * engine runs — is unit-tested with no browser (see `build-scenario.test.ts`).
 *
 * ── Why a nominal workload ──────────────────────────────────────────────────────────────────────────
 * A trace header embeds the full {@link SimScenario} for provenance, and a {@link SimScenario} always carries a
 * {@link WorkloadSpec}. But the live path does **not** draw a random query from that workload — it runs the one
 * explicit `from → to` the developer clicked. So the workload here is *nominal* (one `payment` query, the chosen
 * amount/depth): it makes the header a valid, self-describing scenario without being the source of the query.
 * The actual query the run animates is the separate {@link QuerySpec} (its `from`/`to` are the picked nodes),
 * recorded in the header's per-query entry — which is what the replay reads. See the file-source reload path:
 * it replays the *recorded events*, it never re-executes the workload, so the nominal workload never misleads.
 *
 * ── Seeding ─────────────────────────────────────────────────────────────────────────────────────────
 * The run seed is fixed at {@link DEFAULT_RUN_SEED} (0) and the developer's seed lives in the network source, so
 * `materializeNetwork` generates from `seed + 0 = seed` — the network is a pure function of the chosen generator
 * params + seed, the determinism the ticket's "same params + seed ⇒ byte-identical network" guarantee rests on.
 */

import {
	CLUSTERED_ID,
	SCALE_FREE_ID,
	SMALL_WORLD_ID,
	UNIFORM_ID,
	type BuildConditions,
	type CapacityDistribution,
	type Command,
	type ConditionsSpec,
	type NetworkSource,
	type QuerySpec,
	type SerializedNetwork,
	type SimScenario,
	type WorkloadSpec,
} from 'tallysim'

/** The four generators the live-run form offers, by their stable `tallysim` ids. */
export type GeneratorId = 'uniform' | 'scale-free' | 'clustered' | 'small-world'

/** The discovery time budget the form may set (maps straight onto the originator's budget options). */
export interface BudgetParams {
	initialBudgetMs?: number
	perHopBudgetMs?: number
}

/**
 * The live-run form's values, as the controls read them out of the DOM. `generatorParams` carries only the
 * generator-specific numeric params (e.g. `edgesPerNode` for scale-free) — **not** `entityCount` (shared) and
 * **not** the capacity (an object, carried separately). `from`/`to` are the click-picked payer/payee and are
 * absent until both are chosen (so {@link buildScenario} works before a query is runnable).
 */
export interface LiveRunParams {
	generator: GeneratorId
	/** Number of entities (nodes). Shared across generators. */
	entityCount: number
	/** Generator-specific numeric params only (not `entityCount`, not `capacity`). */
	generatorParams: Record<string, number>
	/** The capacity/balance distribution every tally is drawn from (`{ kind: 'unlimited' }` for the ∞ case). */
	capacity: CapacityDistribution
	/** The network generation seed (lives in the network source; the run seed is fixed at 0). */
	seed: number
	/** Optional network conditions (latency / drop / sleeping / late). Omitted ⇒ an ideal network. */
	conditions?: ConditionsSpec
	/** Seed for the conditions stream (independent of the network seed). */
	conditionsSeed?: number
	/** Optional discovery time budget. */
	budget?: BudgetParams
	/** The amount the query asks to move. */
	amount: number
	/** The query's hop-depth bound. */
	depth: number
	/** The picked payer entity id (click-to-pick); absent until chosen. */
	from?: number
	/** The picked payee entity id (click-to-pick); absent until chosen. `from === to` is a valid self-payment. */
	to?: number
	/**
	 * The participant implementation the run uses — `'real'` (the taleus-core participant, which can answer
	 * bad-actor faults) or `'fast'` (the stand-in for large networks, which refuses them). Omitted ⇒ the service's
	 * default (`'real'`). It is pure World setup state, not a network input, so {@link buildNetworkSource} drops it;
	 * it rides the `generate`/`load` command instead and is stamped into the header scenario by {@link buildScenario}.
	 */
	entity?: 'real' | 'fast'
}

/** The run seed the live path always uses (the developer's seed lives in the network source). */
export const DEFAULT_RUN_SEED = 0

/** Map a form {@link GeneratorId} to the canonical `tallysim` generator id constant (kept in lock-step). */
export function generatorIdOf(id: GeneratorId): string {
	switch (id) {
		case 'uniform': {
			return UNIFORM_ID
		}
		case 'scale-free': {
			return SCALE_FREE_ID
		}
		case 'clustered': {
			return CLUSTERED_ID
		}
		case 'small-world': {
			return SMALL_WORLD_ID
		}
	}
}

/**
 * Build the {@link NetworkSource} (generator recipe) from the form. `params` folds `entityCount` in with the
 * generator-specific numeric params, matching `materializeNetwork`'s spread of `{ ...params, capacity, seed }`
 * into the generator's param type.
 */
export function buildNetworkSource(params: LiveRunParams): NetworkSource {
	return {
		generator: generatorIdOf(params.generator),
		params: { entityCount: params.entityCount, ...params.generatorParams },
		capacity: params.capacity,
		seed: params.seed,
	}
}

/**
 * The World's hidden default base link latency (ms). A `generate`/`load` carrying **no** `conditions` block makes
 * the World inject exactly this one constant latency and nothing else (see `tallysim` `world.ts`'s
 * `DEFAULT_BASE_LATENCY_MS`), so a form left at this value for latency — and at the no-op defaults for every other
 * knob — emits no `conditions` at all and stays byte-identical to today's plain run. 200 also matches the bundled
 * sample scenarios, so a conditioned live run animates at the same cadence a recorded sample does.
 */
export const DEFAULT_CONDITIONS_LATENCY_MS = 200

/** The default latency (ms) a "late" node's links carry — chosen to exceed a discovery round budget. */
export const DEFAULT_LATE_LATENCY_MS = 5000

/**
 * The raw conditions/budget form values (already parsed to numbers), before the default-omission rules. The
 * fractions are `0..1`; a `0` fraction is a no-op (the knob is off). `initialBudgetMs`/`perHopBudgetMs` are blank
 * ({@link undefined}) when the user left the budget inputs empty (⇒ the engine default).
 */
export interface ConditionsInputs {
	/** Base per-link latency (ms). {@link DEFAULT_CONDITIONS_LATENCY_MS} is the no-op default. */
	latencyMs: number
	/** Fraction of clean links that drop every delivery (0 ⇒ off). */
	dropFraction: number
	/** Fraction of entities that never answer (0 ⇒ off). */
	sleepingFraction: number
	/** Fraction of entities that answer only after {@link lateLatencyMs} (0 ⇒ off). */
	lateFraction: number
	/** The latency (ms) a late node's links carry (only used when {@link lateFraction} > 0). */
	lateLatencyMs: number
	/** The dedicated conditions-stream seed. 0 is the engine default (so a 0 seed is omitted). */
	conditionsSeed: number
	/** Discovery initial time budget (ms), or {@link undefined} for the engine default. */
	initialBudgetMs?: number
	/** Discovery per-hop time budget (ms), or {@link undefined} for the engine default. */
	perHopBudgetMs?: number
}

/**
 * The conditions/budget fields to fold onto {@link LiveRunParams}, each omitted when at its no-op default. Shaped
 * so the three keys drop straight onto a `generate`/`load` command's {@link BuildConditions} fragment.
 */
export interface ConditionsResult {
	conditions?: ConditionsSpec
	conditionsSeed?: number
	budget?: BudgetParams
}

/** Assemble the budget fragment from the (possibly blank) budget inputs; `undefined` when both are blank. */
function buildBudget(inputs: ConditionsInputs): BudgetParams | undefined {
	const budget: BudgetParams = {}
	if (inputs.initialBudgetMs !== undefined) {
		budget.initialBudgetMs = inputs.initialBudgetMs
	}
	if (inputs.perHopBudgetMs !== undefined) {
		budget.perHopBudgetMs = inputs.perHopBudgetMs
	}
	return budget.initialBudgetMs === undefined && budget.perHopBudgetMs === undefined ? undefined : budget
}

/**
 * Turn the raw conditions/budget form values into the optional {@link LiveRunParams} conditions fields, applying
 * the two rules the viewer owns (the core World injects no default into a supplied block):
 *
 *   - **Default-omission.** A form left entirely at its no-op defaults (latency 200, every fraction 0) emits **no**
 *     `conditions` object, so a plain run stays byte-identical to today's World default (the single 200 ms latency).
 *   - **Always emit a latency.** The moment ANY knob is non-default (a changed latency, or any fraction), the block
 *     turns on — and it then ALWAYS carries a constant latency (the 200 ms default when the user left it there), so
 *     the awake links still animate over real time rather than collapsing onto `t = 0`.
 *
 * `budget` is independent of `conditions` — a budget set with no conditions emits budget alone. `conditionsSeed` is
 * emitted only when non-zero (the engine defaults an omitted seed to 0), and only when a conditions block is on.
 */
export function buildConditions(inputs: ConditionsInputs): ConditionsResult {
	const result: ConditionsResult = {}
	const anyCondition =
		inputs.latencyMs !== DEFAULT_CONDITIONS_LATENCY_MS ||
		inputs.dropFraction > 0 ||
		inputs.sleepingFraction > 0 ||
		inputs.lateFraction > 0
	if (anyCondition) {
		const conditions: ConditionsSpec = { latency: { kind: 'constant', value: inputs.latencyMs } }
		if (inputs.dropFraction > 0) {
			conditions.dropFraction = inputs.dropFraction
		}
		if (inputs.sleepingFraction > 0) {
			conditions.sleepingFraction = inputs.sleepingFraction
		}
		if (inputs.lateFraction > 0) {
			conditions.lateFraction = inputs.lateFraction
			conditions.lateLatencyMs = inputs.lateLatencyMs
		}
		result.conditions = conditions
		if (inputs.conditionsSeed !== 0) {
			result.conditionsSeed = inputs.conditionsSeed
		}
	}
	const budget = buildBudget(inputs)
	if (budget !== undefined) {
		result.budget = budget
	}
	return result
}

/**
 * The {@link BuildConditions} fragment to drop onto a `generate`/`load` command, carrying only the fields that are
 * present on `source` (so a plain run's command stays byte-identical). `source` is a {@link LiveRunParams} (the
 * live-form generate) or a recorded {@link SimScenario} (a Run-it-live rebuild) — both carry the same three keys.
 */
export function conditionsFragment(source: { conditions?: ConditionsSpec; conditionsSeed?: number; budget?: BudgetParams }): BuildConditions {
	const fragment: BuildConditions = {}
	if (source.conditions !== undefined) {
		fragment.conditions = source.conditions
	}
	if (source.conditionsSeed !== undefined) {
		fragment.conditionsSeed = source.conditionsSeed
	}
	if (source.budget !== undefined) {
		fragment.budget = source.budget
	}
	return fragment
}

/**
 * The world-rebuild {@link Command} for a recorded setup (Run-it-live). A bare generator recipe re-generates —
 * keeping provenance, so a later Save ▸ Output re-embeds the recipe — while a materialized scenario loads the
 * already-serialised network line (the `Infinity ↔ null` sentinel bytes: the `{ materialized }` scenario is
 * never sent as-is because JSON cannot carry an `Infinity` credit limit, and the server's `load` deserialises
 * the `null` sentinel straight back to `Infinity`, so an unlimited-credit network round-trips exactly). `build`
 * threads the recorded conditions/conditionsSeed/budget (the loaded header's `SimScenario`) back through, so a
 * rebuild of a conditioned trace re-applies the same conditions — only the fields present on `build` are carried.
 */
export function rebuildCommand(source: NetworkSource, serializedNetwork: SerializedNetwork, entity?: 'real' | 'fast', build?: BuildConditions): Command {
	const conditions = conditionsFragment(build ?? {})
	if ('generator' in source) {
		return { cmd: 'generate', generator: source.generator, params: source.params, capacity: source.capacity, seed: source.seed, entity, ...conditions }
	}
	return { cmd: 'load', network: serializedNetwork, entity, ...conditions }
}

/**
 * Narrow a header scenario's free-form `entity` string to the `'real' | 'fast'` the command/selector accept. A
 * recorded header carries `SimScenario.entity` as a plain `string` (the World stamps `this.setupEntity`), so a
 * Run-it-live rebuild coerces it here before it reaches {@link rebuildCommand} or the Entity-model selector; an
 * unknown value (an older trace, a future kind) falls back to `undefined`, i.e. the service default.
 */
export function entityKindOf(value: string | undefined): 'real' | 'fast' | undefined {
	return value === 'real' || value === 'fast' ? value : undefined
}

/** Build the nominal single-query payment {@link WorkloadSpec} (see the module header on why it is nominal). */
export function buildWorkload(params: LiveRunParams): WorkloadSpec {
	return {
		kind: 'payment',
		queries: 1,
		amount: { dist: 'constant', params: { value: params.amount } },
		depth: params.depth,
		seed: 0,
	}
}

/**
 * Build the full {@link SimScenario} (network source + nominal workload + optional conditions/budget) — the
 * provenance the trace header embeds. Independent of `from`/`to`, so the controls can build it as soon as the
 * network params are set (generation needs only this), before a query is picked.
 */
export function buildScenario(params: LiveRunParams): SimScenario {
	const scenario: SimScenario = {
		network: buildNetworkSource(params),
		workload: buildWorkload(params),
	}
	if (params.entity !== undefined) {
		// Stamp the participant kind so the header round-trips Real/Fast (a later Run-it-live rebuilds the same kind).
		scenario.entity = params.entity
	}
	if (params.conditions !== undefined) {
		scenario.conditions = params.conditions
	}
	if (params.conditionsSeed !== undefined) {
		scenario.conditionsSeed = params.conditionsSeed
	}
	if (params.budget !== undefined) {
		scenario.budget = params.budget
	}
	return scenario
}

/**
 * Build the {@link QuerySpec} for the one payment to search. Throws when a payer/payee has not been picked — a
 * guard, since the controls only enable Run once both are set; `from === to` is allowed (a self-payment /
 * clearing-style closed loop).
 */
export function buildQuery(params: LiveRunParams): QuerySpec {
	if (params.from === undefined || params.to === undefined) {
		throw new Error('buildQuery: pick a payer and a payee (click two nodes) before running')
	}
	return { from: params.from, to: params.to, amount: params.amount, depth: params.depth }
}

/** The full live run: the scenario, the query, and the fixed run seed. */
export interface LiveRun {
	scenario: SimScenario
	query: QuerySpec
	runSeed: number
}

/**
 * Build both halves of a runnable live run at once (a convenience bundle). The panel does not use this on Run —
 * it calls {@link buildScenario}/{@link buildQuery} separately so it can override `scenario.network` with the
 * already-generated source and catch a missing-pick error — but it keeps the full form → run mapping in one
 * tested place.
 */
export function buildLiveRun(params: LiveRunParams): LiveRun {
	return { scenario: buildScenario(params), query: buildQuery(params), runSeed: DEFAULT_RUN_SEED }
}
