/**
 * The experiment scenario and sweep model: plain, JSON-serialisable descriptions of **what to generate
 * and how to query it** ({@link ScenarioSpec}) and **which parameter(s) to vary over which networks**
 * ({@link SweepSpec}). The runner (`runner.ts`) consumes these; the CLI (`cli/sweep.ts`) reads a
 * {@link SweepSpec} from a JSON file. Both are pure data so a scenario can be saved, shared and replayed.
 *
 * ── The "step the economy" seam ──────────────────────────────────────────────────────────────────────
 * A real tally network is not static: entities trade, so credit capacity gets used up in one direction and
 * restored (especially by circular lifts) over time. The oracle tier does **not** model that — every tally
 * starts square (balance 0) and nothing moves it; the hook is left here as {@link EconomyStep} with the
 * {@link noOpEconomyStep} default. The real long-run home for trading is NOT this seam: it is the
 * period-stepped trading driver (`sim/trading-run.ts`, configured by {@link TradingSpec} below), which runs
 * real entities on the consensus execution substrate. A cheap statistical warm-start implementation of this
 * seam for oracle sweeps remains possible but is explicitly out of scope. See `docs/design.md` § Trading run.
 */

import { MIN_PROMISE_MARGIN_MS, type ConsensusMethod } from 'tallynet'
import type { SeededRandom } from 'tallynet/testing'
import { type CapacityDistribution, cloneCapacity } from './distributions.js'
import type { Network } from './model.js'
import type { Population, Profile } from './population/model.js'
import type { ConditionsSpec } from './sim/conditions.js'
import { highestDegreeEntity, wellKnownEntities } from './sim/well-known.js'

/**
 * Where a scenario's network comes from. One of three variants:
 *
 * - a **generator recipe** (id + numeric structural params + capacity distribution + seed — the runner
 *   materialises it);
 * - an already-**materialised** {@link Network};
 * - a profile-aware **population recipe** — an inline {@link Population} plus the {@link Profile} definitions
 *   its mix names, resolved into a `profiles` map, and a seed. The profiled generator
 *   (`generateProfiledNetwork`) materialises it into a network plus a per-entity property table.
 *
 * All three are valid inputs (the parent plan's "store either; runner materialises" decision, extended to
 * populations).
 *
 * The generator variant carries its {@link CapacityDistribution} explicitly: the generators need it and it
 * is not a plain number, so it cannot live inside the numeric `params` map (an extension of the ticket's
 * original sketch, which omitted it).
 *
 * **The population variant is self-contained** — it carries the resolved {@link Profile} definitions inline
 * (keyed by profile name), not a filename. The core is platform-neutral and never touches disk: resolving a
 * population **filename** to a `Population` and the mix's **profile names** to `Profile` definitions is the
 * **host's** job (`tallysim-server`'s `setup-file.ts`, exactly as it already resolves a generator recipe),
 * which validates and attaches them before building this variant. Carrying the profiles inline (rather than a
 * filename) is what lets a saved scenario round-trip through a trace header with no second file — it is plain
 * JSON (a {@link Population} + a `Record<string, Profile>` + a number, no `Infinity`).
 */
export type NetworkSource =
	| { generator: string; params: Record<string, number>; capacity: CapacityDistribution; seed: number }
	| { materialized: Network }
	| { population: Population; profiles: Record<string, Profile>; seed: number }

/**
 * A clone of a {@link NetworkSource} deep enough that a sweep's `vary` leaves can be set without touching the
 * base scenario. A **materialised** `Network` is kept **by reference** (not deep-cloned — it is large and vary
 * paths for it must target `workload.*`); a **generator** recipe clones its `params` and `capacity`; a
 * **population** recipe clones its `population` one level (so `network.population.*` leaves are isolated) and
 * keeps the resolved `profiles` **by reference** (large, immutable, never a vary target). The one place this
 * three-way clone lives, so the oracle / discovery / consensus sweep runners share it.
 *
 * NOTE: the "profiles never a vary target" invariant is documented, not enforced. A population source is only
 * ever installed through a single World `generate` today (never a sweep base), so nothing can reach it. If a
 * population source ever becomes a sweep base, `validateSweep` (runner.ts / sim-runner.ts / consensus-runner.ts)
 * guards only the `materialized` case; a `network.profiles.*` vary path would then mutate this by-reference
 * object across cells. Extend that guard to allow only `workload.*`, `network.seed`, `network.population.*` for a
 * population base at that point.
 */
export function cloneNetworkSource(source: NetworkSource): NetworkSource {
	if ('materialized' in source) {
		return { materialized: source.materialized }
	}
	if ('population' in source) {
		return {
			population: { size: source.population.size, mix: source.population.mix.map((entry) => ({ ...entry })) },
			profiles: source.profiles,
			seed: source.seed,
		}
	}
	return {
		generator: source.generator,
		params: { ...source.params },
		capacity: cloneCapacity(source.capacity),
		seed: source.seed,
	}
}

/**
 * The provenance labels a sweep record carries for a {@link NetworkSource}: the `generator` id and a `capacity`
 * label. A **generator** recipe reports its own id and its capacity distribution's `kind`; a **materialised**
 * net has no distribution → `capacity: 'materialized'`; a **population** has no single distribution (limits come
 * per-entity from profiles) → both labels are the materialised network's `meta.generator` (`'profiled'`). The
 * one place this mapping lives, so every sweep runner labels a source the same way.
 */
export function networkSourceLabels(source: NetworkSource, network: Network): { generator: string; capacity: string } {
	if ('materialized' in source) {
		return { generator: network.meta.generator, capacity: 'materialized' }
	}
	if ('population' in source) {
		return { generator: network.meta.generator, capacity: network.meta.generator }
	}
	return { generator: source.generator, capacity: source.capacity.kind }
}

/** How amounts are drawn for a workload's queries. `constant` → always `value`; `uniform` → `[min, max]`. */
export interface AmountSpec {
	/** Distribution id: `'constant'` or `'uniform'`. */
	dist: string
	/** Numeric parameters: `constant` needs `value`; `uniform` needs `min` and `max` (both inclusive). */
	params: Record<string, number>
}

/** The metric id that opts a run into max-flow computation (costly; sampled, never run per query). */
export const MAX_FLOW_METRIC = 'max-flow'

/** What to ask of a network: a batch of random queries of one kind, their amounts, and the depth bound. */
export interface WorkloadSpec {
	/** `payment` → route-existence `X → Y` queries; `clearing` → circular-clearing queries at a node. */
	kind: 'payment' | 'clearing'
	/** How many random queries to draw. */
	queries: number
	/** The amount each query asks to move. */
	amount: AmountSpec
	/** Max depth `D` (hop bound) for every query. */
	depth: number
	/** Workload PRNG seed — **independent** of the network seed (both are honoured; see the runner). */
	seed: number
	/** Opt-in expensive metrics (currently only {@link MAX_FLOW_METRIC}); omitted ⇒ none. */
	metrics?: string[]
	/** Cycle-count cap for `clearing` queries (per node); defaults to {@link DEFAULT_CLEARING_MAX_COUNT}. */
	clearingMaxCount?: number
	/** How many query pairs to sample for max-flow when enabled; defaults to {@link DEFAULT_MAX_FLOW_SAMPLES}. */
	maxFlowSamples?: number
}

/** Default cycle-count cap for clearing queries. Availability needs only ≥ 1, but a small count is useful. */
export const DEFAULT_CLEARING_MAX_COUNT = 16

/** Default number of query pairs sampled for max-flow (Edmonds–Karp is costly; never run per query). */
export const DEFAULT_MAX_FLOW_SAMPLES = 32

/** A single scenario: one network and one workload to run against it. */
export interface ScenarioSpec {
	network: NetworkSource
	workload: WorkloadSpec
}

/** The identity seed used when a {@link ConsensusSpec} omits {@link ConsensusSpec.identitySeed}. */
export const DEFAULT_CONSENSUS_IDENTITY_SEED = 1

/**
 * How a run's lifts are routed. `linear` (the default) draws distinct `(from, to)` payment pairs and lifts
 * the found line route; `circular` draws a single origin per query and lifts the shortest simple cycle back
 * to it (the clearing-discovery stand-in — see `buildCircularOutcome`). JSON-serialisable.
 */
export type RouteShape = 'linear' | 'circular'

/**
 * How a run's parties reach each other (docs/design.md § Record medium). `'message'` (the default) is TallyNet's
 * request/response discovery and pushed settlement facts; `'record'` makes every search and lift step a record on a
 * tally the two partners share, each party taking a step when a record arrives on one of its tallies.
 */
export type Medium = 'message' | 'record'

/**
 * Which ends of a payment a search on the record medium starts from: the payer alone; the payer and the payee (handed
 * the payer's query, outside the tallies, it searches back toward it); or those and each of the payee's tally partners,
 * searching on its behalf.
 */
export type SearchEnds = 'payer' | 'both' | 'both+partners'

/** How a record-medium search runs: its ends, and how far each party carries it each way (unlimited where absent). */
export interface SearchScenario {
	ends?: SearchEnds
	spread?: { forward?: number; reverse?: number }
}

/**
 * Which settlement machinery a consensus run's lifts go through. `'legacy'` (the default) is the voting
 * consensus every earlier scenario runs; `'settlement'` drives each lift through TallyNet's `SettlementNode`
 * under one catalog rule set ({@link ScenarioRuleSet}, host in `sim/settlement-host.ts`), so rule sets can be
 * compared on the same network. The legacy path stays available until `taleus-core` migrates.
 */
export type ConsensusPath = 'legacy' | 'settlement'

/**
 * The catalog rule set every lift of a settlement-path run proposes, with the values the originator supplies.
 * `name` is the settlement host's spelling (`RuleSetName`, TallyNet's catalog map key — the ladder's catalog
 * label is `seal-ladder`); `ruleSetChoiceOf` in `sim/settlement-host.ts` is the one scenario → host mapping.
 * Every duration is a whole number of milliseconds, as TallyNet's `duration` parameters require.
 */
export type ScenarioRuleSet =
	/** The payee alone decides. No values. */
	| { name: 'payee-decides'; values?: Record<string, never> }
	/**
	 * The seal ladder. `abandonNeed` is how many participants' abandon signatures void the lift; each route must
	 * satisfy `2 × abandonNeed > participants ≥ abandonNeed`, which the host checks per lift, not here.
	 */
	| { name: 'escalation-ladder'; values: { abandonNeed: number } }
	/**
	 * Repairable release. The host stamps `expiry = now + expiryAfterMs` as each lift is proposed; each node's
	 * release deadline is `expiry + grace + step × position`. TallyNet requires `step > deliveryBound`.
	 */
	| { name: 'repairable-release'; values: { expiryAfterMs: number; step: number; deliveryBound: number } }

/**
 * The transaction code's lifetime (ms) on the settlement path when {@link ConsensusSpec.ttlMs} is omitted — the
 * same 600 000 ms the legacy path's `buildLift` defaults to, so switching path alone never changes it.
 */
export const DEFAULT_SETTLEMENT_TTL_MS = 600_000

/** The transaction-code lifetime a settlement-path run proposes and `start`s every lift with. */
export function settlementTtlMs(consensus: ConsensusSpec): number {
	return consensus.ttlMs ?? DEFAULT_SETTLEMENT_TTL_MS
}

/**
 * Consensus-phase failure injection + identity for a {@link SimScenario}. Its **presence** on a scenario is
 * the "run consensus" switch (omitted ⇒ discovery-only, consensus not driven); the runner and the trace
 * both key off that. The refuser selection is drawn from the dedicated {@link SimScenario.consensusSeed}
 * stream so it never perturbs which network / queries / link-conditions a run gets.
 *
 * It is structurally assignable to {@link ConsensusConditionsSpec} (it carries every fraction that spec
 * names — `refuserFraction`, `nonRelayerFraction`, `silentAfterPromiseFraction`), so the runner compiles the
 * failure sets with `compileConsensusConditions(network, scenario.consensus, consensusSeed)`.
 */
export interface ConsensusSpec {
	/**
	 * Fraction of entities made refusers — count-based, `round(fraction · entityCount)` selected. A refuser
	 * on a taken route signs `NP` (no-promise), so that lift voids (`refused-promise`). Omitted / 0 ⇒ none.
	 */
	refuserFraction?: number
	/**
	 * Fraction of entities made **non-relayers** — count-based, `round(fraction · entityCount)` selected,
	 * drawn on the same dedicated consensus seed as {@link ConsensusSpec.refuserFraction} (after it, so the
	 * refuser draw is unchanged). Distinct from a refuser: a non-relayer promises normally but then drops
	 * every commit-phase record it would send or forward and serves no pulls, so a member it cuts off from the
	 * commit push must recover by pulling from a reachable peer. This is the swept x-axis of the principle-3
	 * completion curve. Omitted / 0 ⇒ none.
	 */
	nonRelayerFraction?: number
	/**
	 * Fraction of entities made **silent-after-promise** — count-based, `round(fraction · entityCount)`
	 * selected, drawn on the dedicated consensus seed after the non-relayers. Such a node promises, then
	 * neither sends nor receives any commit-phase record and serves no pulls (a node offline after minting).
	 * A count-based fraction over all entities subsumes the "payee goes silent after mint" edge case — the
	 * per-query payee is not a fixed set, so a fraction over every entity is the right model. Omitted / 0 ⇒ none.
	 */
	silentAfterPromiseFraction?: number
	/**
	 * Fraction of entities made **deadbeats** — count-based, `round(fraction · entityCount)` selected, drawn on
	 * the dedicated consensus seed after the silent set. A deadbeat is "offline until past the deadline, then
	 * returns": it promises in phase 1 (which still propagates, so the voter set stays complete), then neither
	 * sends nor receives any commit-phase record and serves no pulls — mechanically a silent-after-promise node
	 * for the commit phase. Its cooperating partner finalises each shared tally from the deadbeat's carried
	 * phase-1 pledge, and when both ends of a tally are deadbeats that one tally stays unrecorded (the harm
	 * contained between them). It differs from a plain silent node in **one** way: a deadbeat is expected to come
	 * back, so it stays IN the cooperating-completion denominator (it is NOT a non-relayer and NOT excluded from
	 * the completion count), whereas a plain silent node is excluded. Omitted / 0 ⇒ none.
	 */
	deadbeatFraction?: number
	/**
	 * Publish a `physical` contact point on the originator and every voter of each lift (a dial address every
	 * record-holder can reach), so a member the commit push could not reach can still pull the settled record.
	 * Threads to {@link RunLiftOptions.contactPoints}. Omitted ⇒ `false` (only link-neighbours are reachable).
	 */
	contactPoints?: boolean
	/**
	 * Seed for every node's deterministic ed25519 identity (the harness's signer/verifier layer). Omitted ⇒
	 * {@link DEFAULT_CONSENSUS_IDENTITY_SEED}. Same seed ⇒ same keys across runs.
	 */
	identitySeed?: number
	/**
	 * How this run's lifts are routed (see {@link RouteShape}). `'linear'` (default) lifts distinct-pair line
	 * routes; `'circular'` lifts the shortest simple cycle through a single drawn origin — the
	 * clearing-discovery stand-in, exercising "a ring routes around a non-relayer". JSON-serialisable.
	 */
	routeShape?: RouteShape
	/**
	 * Who each participant nominates as a voter-set referee. `'self'` (the implicit default when omitted) is a
	 * voter-set-of-one: the originator votes its own leg, needing no extra wiring. `'well-known'` nominates the
	 * single most-recognised off-route hub (highest degree among the well-known set) as a shared trusted voter.
	 * Omitted ⇒ `'self'` behaviour.
	 */
	voterNomination?: 'self' | 'well-known'
	/**
	 * Fraction of entities treated as **well-known** (highest-degree hubs; see `wellKnownEntities`), used by
	 * `voterNomination: 'well-known'` and the voter-aware plan scorer. Well-known-ness is **measured from the
	 * graph**, not a model flag, so this knob only sizes the top-degree set. Omitted ⇒ `0` (nobody well-known).
	 */
	wellKnownFraction?: number
	/**
	 * How many obscure referees a padding node staples onto every plan it folds into (the stacked-voter
	 * attack model). `> 0` turns on a discovery-time scorer that **refuses** (drops) any plan carrying such a
	 * stacked voter set, counting each refusal into `planRefusalCount`. Omitted / 0 ⇒ no padding, no refusals.
	 */
	stackedVoters?: number
	/**
	 * The consensus method (vote weighting + win threshold + equivocation rule) every lift settles under.
	 * Omitted ⇒ `tallynet`'s {@link ConsensusMethod} default (`distinct-voter` weighting at a plain
	 * strict-majority `1/2` threshold, `'neither'` equivocation). Raising the threshold (e.g. `2/3`) makes a
	 * split voter set settle nowhere (`pending`) rather than commit. The `equivocation` field selects how a
	 * voter that signs both faces is counted — the default `'neither'` (exclude the equivocator, so every node
	 * converges) vs the legacy `'first-vote'` (arrival order decides) — so a run can compare the two under attack.
	 */
	consensusMethod?: ConsensusMethod
	/**
	 * The lift code lifetime / deadline (ms) every lift in the run settles under; threads to
	 * {@link RunLiftOptions.ttlMs} and so onto `buildLift`'s mint. Omitted ⇒ `buildLift`'s own 600_000 ms
	 * default. Must exceed the happy-path settle time but stay inside the run's stall budget. On the settlement
	 * path it is proposed at discovery and handed to `start`; omitted ⇒ {@link DEFAULT_SETTLEMENT_TTL_MS}.
	 */
	ttlMs?: number
	/**
	 * Per-scenario override of the recovery-loop give-up window (ms): how long past the deadline a node's
	 * recovery loop polls before abandoning. Threads onto {@link ConsensusConfig.recoveryGiveupMs}. Omitted ⇒
	 * the sim's 60_000 ms default. (`recoveryBaseMs` / `recoveryMaxMs` are left to a later scenarios ticket.)
	 */
	recoveryGiveupMs?: number
	/**
	 * Which settlement machinery the run's lifts go through (see {@link ConsensusPath}). Omitted ⇒ `'legacy'`.
	 * `'settlement'` needs {@link ConsensusSpec.ruleSet}, refuses the legacy-only knobs and a circular route
	 * ({@link validateConsensusSpec}), and needs an entity that declares the `settlement` capability.
	 */
	path?: ConsensusPath
	/** The rule set every lift proposes on the settlement path (see {@link ScenarioRuleSet}); an error on any other. */
	ruleSet?: ScenarioRuleSet
}

/**
 * The knobs that configure the voting consensus or its fault models, each with the value it has when omitted.
 * The settlement path runs neither, so it refuses any of them set to anything else (re-expressing the fault
 * models as fact-shaped behaviour is a later comparison's work). `consensusMethod` has no inert value.
 */
const LEGACY_ONLY_KNOBS = {
	consensusMethod: undefined,
	voterNomination: 'self',
	wellKnownFraction: 0,
	stackedVoters: 0,
	contactPoints: false,
	refuserFraction: 0,
	nonRelayerFraction: 0,
	silentAfterPromiseFraction: 0,
	deadbeatFraction: 0,
} as const satisfies Partial<ConsensusSpec>

type LegacyOnlyKnob = keyof typeof LEGACY_ONLY_KNOBS

/** The value keys a {@link ScenarioRuleSet} of name `N` takes. */
type RuleSetValueKey<N extends ScenarioRuleSet['name']> = keyof NonNullable<Extract<ScenarioRuleSet, { name: N }>['values']>

/** The values each {@link ScenarioRuleSet} takes, by name; a key its variant's `values` lacks does not compile. */
const RULE_SET_VALUES = {
	'payee-decides': [],
	'escalation-ladder': ['abandonNeed'],
	'repairable-release': ['expiryAfterMs', 'step', 'deliveryBound'],
} as const satisfies { [N in ScenarioRuleSet['name']]: readonly RuleSetValueKey<N>[] }

/**
 * Throw one error naming every problem with `consensus` that would make a run meaningless, or do nothing when it
 * is sound (or absent). Runners call it per resolved sweep variant, after the varied values are set, so a sweep
 * over `consensus.ruleSet.values.*` is checked cell by cell. The settlement path refuses: a legacy-only knob
 * (named), a circular route (it is built from the graph, so there is no discovery query to `start` from), a
 * missing rule set, a code lifetime too short for any member to promise (`ttlMs` at or under TallyNet's
 * `MIN_PROMISE_MARGIN_MS`), and rule-set values TallyNet would reject or that leave no time to vote before the code
 * expires. A rule set on the legacy path is refused too, rather than silently ignored.
 */
export function validateConsensusSpec(consensus: ConsensusSpec | undefined, medium: Medium = 'message'): void {
	const problems = consensus === undefined ? [] : consensusProblems(consensus, medium)
	if (problems.length > 0) {
		throw new Error(`invalid consensus spec:\n  - ${problems.join('\n  - ')}`)
	}
}

/**
 * Throw when `scenario` runs on the record medium or takes the settlement path: only the two sweeps drive those, and
 * `who` (a runner or seam built on the legacy voting consensus over messages) would otherwise run the scenario as
 * something it is not. Call it after {@link validateConsensusSpec}, so a malformed spec reports its own problems first.
 */
export function assertLegacyConsensusPath(scenario: Pick<SimScenario, 'consensus' | 'medium'>, who: string): void {
	if (scenario.medium === 'record') {
		throw new Error(`${who}: medium "record" is run by the discovery and consensus sweeps only — ${who} drives the message medium`)
	}
	if (scenario.consensus?.path === 'settlement') {
		throw new Error(`${who}: consensus.path "settlement" is run by the consensus sweep only — ${who} drives the legacy voting consensus`)
	}
}

/**
 * Throw one error naming every problem with the scenario's medium, or do nothing when it is sound. The record medium
 * runs TallyNet's settlement only (so a consensus block must take the settlement path), linear payments only (a
 * clearing loop closes on its own searcher, whom one static member key cannot hold twice), and has no round
 * budget (a search runs until its records stop arriving).
 */
export function validateMedium(scenario: SimScenario): void {
	const problems = mediumProblems(scenario)
	if (problems.length > 0) {
		throw new Error(`invalid medium:\n  - ${problems.join('\n  - ')}`)
	}
}

function mediumProblems(scenario: SimScenario): string[] {
	const medium: unknown = scenario.medium ?? 'message'
	if (medium === 'message') return scenario.search === undefined ? [] : ['search is the record medium\'s — a message-medium search has no other ends or spread']
	if (medium !== 'record') return [`medium must be "message" or "record", got ${JSON.stringify(medium)}`]
	const problems: string[] = []
	if (scenario.consensus !== undefined && scenario.consensus.path !== 'settlement') {
		problems.push('medium "record" runs TallyNet\'s settlement only — set consensus.path "settlement"')
	}
	if (scenario.consensus?.recoveryGiveupMs !== undefined) {
		problems.push('consensus.recoveryGiveupMs is the message medium\'s — a node per step on the record medium runs no recovery loop')
	}
	if (scenario.workload.kind !== 'payment') {
		problems.push(`medium "record" runs payment workloads only, got workload.kind ${JSON.stringify(scenario.workload.kind)}`)
	}
	if (scenario.budget !== undefined) {
		problems.push('budget is the message medium\'s discovery round budget — a search on the record medium runs until its records stop arriving')
	}
	return [...problems, ...searchProblems(scenario.search)]
}

const SEARCH_ENDS: readonly SearchEnds[] = ['payer', 'both', 'both+partners']

function searchProblems(search: SearchScenario | undefined): string[] {
	if (search === undefined) return []
	const problems: string[] = []
	if (search.ends !== undefined && !SEARCH_ENDS.includes(search.ends)) {
		problems.push(`search.ends must be one of ${SEARCH_ENDS.join(', ')}, got ${JSON.stringify(search.ends)}`)
	}
	for (const [way, limit] of Object.entries(search.spread ?? {})) {
		if (!Number.isInteger(limit) || limit < 1) problems.push(`search.spread.${way} must be a whole number of tallies ≥ 1, got ${JSON.stringify(limit)}`)
	}
	return problems
}

function consensusProblems(consensus: ConsensusSpec, medium: Medium): string[] {
	const path: unknown = consensus.path ?? 'legacy'
	if (path === 'legacy') {
		return consensus.ruleSet === undefined
			? []
			: ['consensus.ruleSet is set but consensus.path is not "settlement" — a rule set applies only on the settlement path']
	}
	if (path !== 'settlement') {
		return [`consensus.path must be "legacy" or "settlement", got ${JSON.stringify(path)}`]
	}
	return [...legacyKnobProblems(consensus, medium), ...routeShapeProblems(consensus), ...ttlProblems(consensus), ...ruleSetProblems(consensus)]
}

/** A settlement node will not promise with under its margin left before the code expires, so every lift would stall. */
function ttlProblems(consensus: ConsensusSpec): string[] {
	const ttlMs = settlementTtlMs(consensus)
	return ttlMs > MIN_PROMISE_MARGIN_MS
		? []
		: [`consensus.ttlMs (${ttlMs}) must exceed the settlement node's promise margin (${MIN_PROMISE_MARGIN_MS} ms) — no member would promise`]
}

/**
 * The behaviour fractions the record medium runs as behaviour on tallies (`sim/record-behaviour.ts`): a refuser, a
 * non-relayer, a party silent after promising, a deadbeat. The voter knobs it has no counterpart for.
 */
const RECORD_BEHAVIOUR_KNOBS: readonly LegacyOnlyKnob[] = ['refuserFraction', 'nonRelayerFraction', 'silentAfterPromiseFraction', 'deadbeatFraction']

function legacyKnobProblems(consensus: ConsensusSpec, medium: Medium): string[] {
	return (Object.keys(LEGACY_ONLY_KNOBS) as LegacyOnlyKnob[])
		.filter((knob) => !(medium === 'record' && RECORD_BEHAVIOUR_KNOBS.includes(knob)))
		.filter((knob) => consensus[knob] !== undefined && consensus[knob] !== LEGACY_ONLY_KNOBS[knob])
		.map((knob) => `consensus.${knob} is legacy-only — the settlement path runs neither the voting consensus nor its fault models`)
}

function routeShapeProblems(consensus: ConsensusSpec): string[] {
	return consensus.routeShape === 'circular'
		? ['consensus.routeShape "circular" is not supported on the settlement path — a circular route is built from the graph, with no discovery query to start a lift from']
		: []
}

function ruleSetProblems(consensus: ConsensusSpec): string[] {
	const ruleSet = consensus.ruleSet
	const names = Object.keys(RULE_SET_VALUES).join(', ')
	if (ruleSet === undefined) {
		return [`consensus.path "settlement" needs consensus.ruleSet (one of ${names})`]
	}
	if (!Object.hasOwn(RULE_SET_VALUES, ruleSet.name)) {
		return [`consensus.ruleSet.name must be one of ${names}, got ${JSON.stringify(ruleSet.name)}`]
	}
	const expected: readonly string[] = RULE_SET_VALUES[ruleSet.name]
	const given: Readonly<Record<string, unknown>> = ruleSet.values ?? {}
	const shape = [
		...expected.filter((key) => given[key] === undefined).map((key) => `consensus.ruleSet.values.${key} is missing (${ruleSet.name} needs ${expected.join(', ')})`),
		...Object.keys(given).filter((key) => !expected.includes(key)).map((key) => `consensus.ruleSet.values.${key} is not a value of ${ruleSet.name}`),
	]
	return shape.length > 0 ? shape : ruleSetValueProblems(ruleSet, settlementTtlMs(consensus))
}

function ruleSetValueProblems(ruleSet: ScenarioRuleSet, ttlMs: number): string[] {
	switch (ruleSet.name) {
		case 'payee-decides':
			return []
		case 'escalation-ladder': {
			const { abandonNeed } = ruleSet.values
			return Number.isInteger(abandonNeed) && abandonNeed > 0 ? [] : [`consensus.ruleSet.values.abandonNeed must be a positive integer, got ${JSON.stringify(abandonNeed)}`]
		}
		case 'repairable-release':
			return repairableReleaseProblems(ruleSet.values, ttlMs)
	}
}

function repairableReleaseProblems(values: { expiryAfterMs: number; step: number; deliveryBound: number }, ttlMs: number): string[] {
	const notWholeMs = Object.entries(values)
		.filter(([, value]) => !Number.isInteger(value) || value < 0)
		.map(([key, value]) => `consensus.ruleSet.values.${key} must be a whole number of milliseconds ≥ 0, got ${JSON.stringify(value)}`)
	if (notWholeMs.length > 0) {
		return notWholeMs
	}
	const { expiryAfterMs, step, deliveryBound } = values
	const problems: string[] = []
	if (step <= deliveryBound) {
		problems.push(`consensus.ruleSet.values.step (${step}) must exceed deliveryBound (${deliveryBound})`)
	}
	// TallyNet integration guide § 2: a vote signed after the code expires is refused, so `expiry` must fall inside its lifetime.
	if (expiryAfterMs >= ttlMs) {
		problems.push(`consensus.ruleSet.values.expiryAfterMs (${expiryAfterMs}) must be below the transaction code's lifetime, consensus.ttlMs (${ttlMs})`)
	}
	return problems
}

/**
 * Offset separating the **trading** stream's seed from every other stream (`trading.seed + runSeed +
 * TRADING_SEED_OFFSET`). A fresh large constant, distinct from `ECONOMY_SEED_OFFSET` (`1_000_003`,
 * `runner.ts`) and `PROPERTY_SEED_OFFSET` (`2_000_003`, `population/generate.ts`), so no two derived
 * streams in the package coincide.
 */
export const TRADING_SEED_OFFSET = 3_000_017

/** The call-due policy a trading run applies (read by the clearing/call-due tier, not the payment driver). */
export interface TradingCallDueSpec {
	/** Call a debt due once a tally's balance exceeds this fraction of its credit limit. */
	balanceFraction: number
	/** How many periods a called debt gets before it is counted as called-due value. */
	periods: number
}

/**
 * The trading-run block of a {@link SimScenario}: how many periods (days) the period-stepped trading driver
 * (`sim/trading-run.ts`) runs and the seed of its own independent PRNG stream. Requires a `population`
 * {@link NetworkSource} (per-entity economic properties come from the profiles). `relayMargin` and `callDue`
 * are read by the clearing/call-due tier (`feat-tallysim-trading-clearing`), not the payment driver.
 */
export interface TradingSpec {
	/** Number of periods (days) to run. */
	periods: number
	/**
	 * The trading/period PRNG seed — independent of the network / workload / conditions / consensus /
	 * identity streams (offset by {@link TRADING_SEED_OFFSET}). Every driver draw (payment sizes, payee
	 * selection, spend-order ties) comes from this one stream.
	 */
	seed: number
	/** Relay margin on clearing lifts (fraction of the amount); omitted ⇒ 0.001 (0.1%). Clearing tier only. */
	relayMargin?: number
	/** Call-due policy; omitted ⇒ `{ balanceFraction: 0.8, periods: 30 }`. Clearing tier only. */
	callDue?: TradingCallDueSpec
}

/**
 * A node's view of who it trusts as voters — **world-setup output**. The manager derives this once from the
 * generated graph ("as if handed out at birth"; see `docs/design.md` § Node / manager boundary) and hands each
 * node its own copy; the node then reads that copy at runtime and never reaches back into the whole graph at
 * payment time. Today every node's trusted list is the same global top-degree set (well-known-ness is measured
 * from degree — see `wellKnownEntities`), so both accessors ignore the id and return the one shared value; the
 * **per-node accessor is the interface that matters** — a node asks for *its own* list.
 */
export interface NodeTrustedVoters {
	/** The set of entity ids node `entityId` trusts as voters (node-local; read at runtime, never the global graph). */
	trustedVotersFor: (entityId: number) => Set<number>
	/**
	 * The single hub node `entityId` nominates under the `well-known` policy — the highest-degree entity in its
	 * own trusted set (ties → lower id) — or `undefined` when that set is empty. Resolved once at setup, so the
	 * runtime nomination reads a captured id, not the graph.
	 */
	hubFor: (entityId: number) => number | undefined
}

/**
 * Derive the {@link NodeTrustedVoters} for a network at **world setup** from the well-known `fraction`: the top
 * `round(fraction · entityCount)` entities by degree are the trusted set, and the highest-degree one is the
 * nominated hub (both deterministic, ties → lower id; the degree math lives in `wellKnownEntities` /
 * `highestDegreeEntity`, so the "ties → lower id" rule is not duplicated here). `fraction ≤ 0` (or an empty
 * network) ⇒ an empty trusted set and no hub, which the voter-model consumers degrade on gracefully (every
 * voter obscure, nobody nominated). This is the **one** place the trusted-voter derivation runs — the consensus
 * runtime reads the handed-out accessor (`ConsensusConfig.trustedVotersFor`), never re-derives from the graph.
 */
export function trustedVotersForNetwork(network: Network, fraction: number): NodeTrustedVoters {
	const wellKnown = wellKnownEntities(network, fraction)
	const hub = highestDegreeEntity(network, wellKnown)
	return {
		// Same set / hub per node TODAY (single-set model); the accessors are the per-node interface that matters.
		trustedVotersFor: (_entityId) => wellKnown,
		hubFor: (_entityId) => hub,
	}
}

/**
 * A discovery-simulation scenario: the same network + workload a {@link ScenarioSpec} carries, plus the
 * discovery-tier knobs (network conditions, the discovery time budget, and the conditions seed). It is
 * the full, reproducible description of one run of the real `tallynet` protocol over a simulated network
 * — enough to rebuild the run from a trace file alone — and is embedded verbatim in a trace file's
 * header (see `sim/trace-format.ts`).
 *
 * Defined here (not in `sim/`) so the oracle scenario model and the sim scenario model live side by
 * side; the discovery sweep runner (`tallysim-discovery-metrics`) adds its `SimSweepSpec` alongside it.
 */
export interface SimScenario {
	/** Where the network comes from — the same generator-recipe | materialised union the oracle uses. */
	network: NetworkSource
	/** The query batch. `kind` selects the discovery run: `'payment'` (route to a distinct payee) or
	 * `'clearing'` (a circular loop back to the origin). */
	workload: WorkloadSpec
	/** Network conditions (latency, drops, sleeping/late nodes); omitted ⇒ an ideal network. */
	conditions?: ConditionsSpec
	/** Discovery time budget mapped onto `OriginatorOptions`; depth rides on {@link WorkloadSpec.depth}. */
	budget?: { initialBudgetMs?: number; perHopBudgetMs?: number }
	/** Seed for the conditions stream — independent of the network / workload / economy seeds. */
	conditionsSeed?: number
	/**
	 * Consensus failure-injection + identity. **Presence is the "run consensus" switch** — omitted ⇒ the run
	 * is discovery-only. Optional and absent on a discovery-only scenario, so it round-trips through a trace
	 * header unchanged. See {@link ConsensusSpec}.
	 */
	consensus?: ConsensusSpec
	/**
	 * Seed for the **dedicated** consensus (refuser-selection) stream — independent of the network / workload
	 * / conditions / economy seeds (same discipline as {@link SimScenario.conditionsSeed}), so the refuser
	 * draw never shifts which network / queries / link-conditions a run gets. Optional; absent on a
	 * discovery-only scenario.
	 */
	consensusSeed?: number
	/**
	 * Which entity implementation the run uses — the name a `resolveEntity(name)` resolves (see `sim/entity.ts`).
	 * A whole-run choice (NOT a consensus-phase knob), so it lives top-level here, not on {@link ConsensusSpec}.
	 * Omitted ⇒ the default `'fast'` stand-in (`DEFAULT_ENTITY_NAME`); `'real'` names the `taleus-core`-backed
	 * entity, which resolves only once a host/CLI/test has called `registerRealEntity()`. Optional so it
	 * round-trips through a trace header unchanged (an absent field is exactly the fast default).
	 */
	entity?: string
	/**
	 * The trading-run block (see {@link TradingSpec}). Read only by the trading driver
	 * (`sim/trading-run.ts` — `runTradingRun` requires it); the oracle / discovery / consensus sweeps ignore
	 * it. Optional and absent elsewhere, so it round-trips through a trace header unchanged.
	 */
	trading?: TradingSpec
	/**
	 * How the run's parties reach each other (see {@link Medium}). Omitted ⇒ `'message'`. `'record'` is run by the
	 * discovery and consensus sweeps, on an entity that declares `record-medium` ({@link validateMedium}).
	 */
	medium?: Medium
	/** How a search runs on the record medium (see {@link SearchScenario}); the record medium only. Omitted ⇒ from the payer, unlimited. */
	search?: SearchScenario
}

/**
 * A discovery-simulation sweep: a base {@link SimScenario}, the parameter(s) to vary (same cartesian-product
 * `vary` dimensions the oracle {@link SweepSpec} uses), and the seeds to repeat each cell over. The sim
 * runner (`sim/sim-runner.ts`) yields one record per `(cell × seed)`. `concurrent` is a runner dep, **not**
 * a field here — it must never ride on `SimScenario` (which is embedded verbatim in trace headers).
 */
export interface SimSweepSpec {
	base: SimScenario
	vary: VarySpec[]
	seeds: number[]
}

/** One varied dimension: a dotted path into the base scenario and the numeric values to step it through. */
export interface VarySpec {
	/** Dotted path, e.g. `network.params.meanDegree`, `network.params.entityCount`, `workload.depth`. */
	path: string
	/** The values to set at `path`, one sweep cell per value (combined cartesian-wise with other dimensions). */
	values: number[]
}

/**
 * A sweep: a base scenario, the parameter(s) to vary, and the seeds to repeat each cell over. The runner
 * takes the **cartesian product** of every `vary` dimension's values — one record per
 * `(valueA, valueB, …, seed)` cell. One or two dimensions is the readable norm (and what plots want); the
 * runner imposes no arity cap, and the checked-in route-existence experiment uses three.
 */
export interface SweepSpec {
	base: ScenarioSpec
	vary: VarySpec[]
	seeds: number[]
}

/**
 * The "step the economy" seam: advances the economy (mutates balances) before a batch of oracle queries. Only
 * the {@link noOpEconomyStep} default ships. The real long-run trading model lives in the trading driver
 * (`sim/trading-run.ts`), NOT here — this seam is a one-shot plain-data balance mutation with no real entities
 * or protocol, so its only remaining use would be a cheap statistical warm-start for oracle sweeps (not built).
 * The runner gives it the run's {@link SeededRandom} so an implementation's draws stay on one reproducible stream.
 */
export interface EconomyStep {
	step(network: Network, rng: SeededRandom): void
}

/** The default {@link EconomyStep}: does nothing (balances stay as the generator set them). */
export const noOpEconomyStep: EconomyStep = {
	step(): void {
		// Intentionally empty: the oracle tier does not model trading. See sim/trading-run.ts for the real model.
	},
}
