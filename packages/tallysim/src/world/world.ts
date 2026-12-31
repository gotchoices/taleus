/**
 * The `World`: a thin **manager** that holds one running simulation and a monotonic, issuer-tagged command
 * log, and sequences the existing `tallynet`/tallysim engine calls behind a single {@link Command} vocabulary.
 * It adds no lift / tally / policy logic of its own — it generates or loads a network, starts one payment
 * attempt, runs route discovery, lists the found plans, settles a caller-chosen plan (booking the commit into
 * the shared tally store exactly as the consensus sweep runner does — it reuses that runner's exported booker),
 * reads authoritative end-of-run state, and
 * hands back the recorded trace / metrics bytes. The host (8.23+) wires a transport and writes files; the
 * World stays platform-neutral (no Node globals). See `docs/design.md` § Control / the command set.
 *
 * ── Two sequences, kept distinct ──────────────────────────────────────────────────────────────────────────
 * - the **command log**: every dispatched {@link Command}, tagged with its {@link Issuer} and a strictly
 *   increasing `seq`.
 * - the **recorded trace**: the ordered {@link TraceEvent}s the sink captured while the attempt ran to
 *   completion internally. `step`/`run` play a presentation `cursor` over this; it is NOT the command log.
 *
 * ── Stepping is a cursor over a recorded trace, not a paused clock ─────────────────────────────────────────
 * The `VirtualClock` has no single-fire `step()`, and the whole simulator is deterministic, so each protocol
 * phase is run to completion *internally* (the sink records its ordered events) and `step`/`run` then advance a
 * presentation cursor over those events. The numeric state `query` returns is end-of-run; stepping does not
 * produce intermediate authoritative ledger states (a future mid-lift-pause mode is out of scope, and the
 * re-run model — 8.22 — makes it unnecessary).
 *
 * ── One attempt at a time ─────────────────────────────────────────────────────────────────────────────────
 * `startPayment` (and `generate` / `load`) resets the recorded trace, cursor and all attempt state and discards
 * the prior attempt's booked balances (`resetStore`): the World holds exactly one payment attempt. Concurrent
 * attempts, the macro long-run mode and freeze/resume are out of scope (see § Must not foreclose in the ticket)
 * — the command surface is shaped so they drop in additively.
 */

import type { TraceEvent, TraceSink } from 'tallynet'
import { VirtualClock } from 'tallynet/testing'
import { type Network, networkFromSerialized, networkToSerialized } from '../model.js'
import { Oracle } from '../oracle.js'
import { DEFAULT_CONSENSUS_IDENTITY_SEED, validateMedium, type Medium, type NetworkSource, type SearchScenario, type SimScenario, type WorkloadSpec } from '../scenario.js'
import { runLiftForOutcome, type LiftResult, type RunLiftOptions } from '../sim/consensus-harness.js'
import { bookCommittedLift, consensusConfigFor } from '../sim/consensus-runner.js'
import {
	buildSimNetwork,
	type ConsensusConfig,
	type QueryOutcome,
	type QuerySpec,
	runQuery,
	type SimFaultWiring,
	type SimNetwork,
} from '../sim/harness.js'
import { DEFAULT_ENTITY_NAME, messagePopulation, resolveEntity, type TallyStore } from '../sim/entity.js'
import { entityName } from '../sim/naming.js'
import { selectPlan } from '../sim/plan-select.js'
import { buildCircularOutcome } from '../sim/route.js'
import { buildTraceHeader, liftMemberKeys, makeNetworkSnapshot, type TraceLiftEntry, type TraceQueryEntry } from '../sim/trace-format.js'
import { analyzeLift } from '../sim/consensus-metrics.js'
import { analyzeQuery } from '../sim/protocol-metrics.js'
import { makeTraceWriter } from '../sim/trace-writer.js'
import type { GenerationReport } from '../population/generate.js'
import { materializeNetwork, materializeProfiledNetwork } from '../workload.js'
import type { ConditionsSpec } from '../sim/conditions.js'
import { capabilitiesForFaults, scenarioRefusal } from './capability.js'
import type { BuildConditions, Command, CommandLogEntry, CommandResult, FaultKind, FaultTarget, Issuer, WorldSnapshot } from './command.js'
import { type Fault, type FaultWiring, installFaults, isTallyTargetedKind, mergeFaultWiring } from './fault.js'
import { summarizePlans } from './plans.js'
import { queryEntity, queryMetrics, queryNetwork, queryPayment, type MetricsAnswer, type PaymentAnswer, type QueryAnswer, queryTally } from './state-query.js'
import { RecordAttempt, recordFaultError } from './record-attempt.js'
import { recordQueryResult, type RecordLiftResult, type RecordSearch } from '../sim/record-host.js'

/** The single run seed: the World drives one attempt, so the net is generated exactly from the command's `seed`. */
const RUN_SEED = 0

/**
 * The default base per-link request latency (ms) the World gives every live/MCP simulation, so a live-generated
 * trace carries real, spread-out event times instead of collapsing every event onto virtual-time 0. The viewer's
 * replay pipeline is time-based (phase boundaries, the active-set reducer and the playback head all key off event
 * `time`), so a zero-latency trace leaves the painter stuck on the search picture and the Settle/Outcome cards
 * blank. 200 ms matches the bundled sample scenarios (`public/samples/*.json` carry the same constant), and stays
 * well under the 600 000 ms session/transaction-code TTL even for a deep route (see the latency / code-TTL ceiling
 * in `experiments/commit-vs-found/README.md`). Base `conditions.latency` alone does NOT require the
 * `network-conditions` capability (only `sleepingFraction`/`lateFraction`/`dropFraction` do — see
 * `world/capability.ts`), so the `fast` entity still runs. A `constant` latency draws no conditions-stream random
 * (see `compileConditions`), so adding it is byte-stable: the two World byte-identity runs still match each other.
 */
const DEFAULT_BASE_LATENCY_MS = 200

/** A stub workload for the header scenario / consensus config: `consensusConfigFor` reads only the consensus block. */
const STUB_WORKLOAD: WorkloadSpec = { kind: 'payment', queries: 0, amount: { dist: 'constant', params: { value: 1 } }, depth: 0, seed: 0 }

/** One payment attempt the World is driving. `shape` normalises `startPayment`'s optional `shape`. */
interface PaymentAttempt {
	from: number
	to: number
	amount: number
	depth: number
	shape: 'linear' | 'circular'
}

/** The package versions stamped into a saved trace's header (the host passes `packageVersions()`; tests pass stubs). */
export interface WorldVersions {
	tallysimVersion: string
	tallynetVersion: string
}

/** The phase a recorded {@link TraceEvent} belongs to, for `step { by: 'phase' }`. */
type Phase = 'discovery' | 'promise' | 'vote' | 'settle'

/**
 * The phase of one recorded event. Discovery events carry no `transactionCode`; consensus events always do (the
 * `forTransaction` split in `consensus-metrics.ts`). Among consensus events, a promise and a vote are their own
 * phases, and everything else (push/receive/release/recovery/settle/deadline) is the settle phase.
 */
function phaseOf(event: TraceEvent): Phase {
	if (!('transactionCode' in event)) {
		return 'discovery'
	}
	if (event.type === 'promise-signed') {
		return 'promise'
	}
	if (event.type === 'voter-vote') {
		return 'vote'
	}
	return 'settle'
}

/**
 * One running simulation, driven step by step through the {@link Command} vocabulary. Construct it with the
 * package versions used to stamp any saved trace header, then `await world.dispatch(command, issuer)`.
 */
export class World {
	private network?: Network
	private networkSource?: NetworkSource
	private oracle?: Oracle
	private store?: TallyStore
	private payment?: PaymentAttempt
	private sim?: SimNetwork
	private outcome?: QueryOutcome
	private lift?: LiftResult
	private chosenPlanIndex?: number
	private timing?: { startMs: number; endMs: number }
	private trace: TraceEvent[] = []
	private cursor = 0
	private readonly commandLog: CommandLogEntry[] = []
	// ── The injected-fault set + the attempt history it re-runs against ───────────────────────────────────────
	// The World is deterministic, so a fault is not applied to a paused engine: it carries an effective-from
	// simulated time and injecting/removing one re-runs the current attempt from a clean build (`rebuildAttempt`).
	/** The faults active on the current attempt, in insertion order. Cleared by `setup` / `startPayment`. */
	private faults: Fault[] = []
	/** The next fault id (monotonic, never reset within a World — ids stay globally unique across attempts). */
	private faultIdCounter = 0
	/** The wiring the last `discover` installed from `this.faults` (its `hasNonRelay` steers `proceed`). */
	private faultWiring?: FaultWiring
	/** Set when a post-fault re-run could no longer settle the caller's chosen plan index (surfaced by `query payment`). */
	private settleError?: string
	// ── Attempt history the re-run replays (an inject/remove re-drives whichever of these the caller had reached) ──
	/** Whether `discover` has run for the current attempt (⇒ a re-run re-discovers). */
	private discoverRequested = false
	/** Whether `proceed` has run for the current attempt (⇒ a re-run re-settles). */
	private proceedRequested = false
	/** The literal `planIndex` the caller passed to `proceed` (or `undefined` for the policy pick) — replayed verbatim. */
	private requestedPlanIndex?: number

	/**
	 * The entity each setup runs on, resolved at `setup()` time as `command.entity ?? this.entityName`. The
	 * constructor arg is the fallback/default; a `generate`/`load` carrying an explicit `entity` overrides it for
	 * that setup (and every attempt against it until the next setup). This — not `this.entityName` — is what every
	 * `resolveEntity(...)` site reads, so the service (one World per process) and the viewer can pick Real/Fast per
	 * run without reconstructing the World. Stamped into the saved-trace header by {@link scenario} so a replay /
	 * Run-it-live rebuilds the same kind.
	 */
	private setupEntity: string

	// ── The network conditions the active setup installed (carried from the `generate`/`load` command) ──────────
	// Set by `setup()` and overwritten only by the next `setup()` — a fresh `generate`/`load` replaces the lot, so a
	// bare `generate` with no conditions block resets to the default. `resetAttempt`/`resetHistory` deliberately do
	// NOT touch them, so a fault inject/remove re-run (`rebuildAttempt → discover`) reproduces the same conditioned
	// trace. All three are copied verbatim from the command's {@link BuildConditions} fragment.
	/** The conditions the run honours; `undefined` ⇒ the default base latency only (the pre-conditions path). */
	private conditions?: ConditionsSpec
	/** The dedicated conditions-stream seed; `undefined` ⇒ 0. Independent of the network seed. */
	private conditionsSeed?: number
	/** The discovery time budget mapped onto the originator options; `undefined` ⇒ no override. */
	private budget?: BuildConditions['budget']
	/** How the parties reach each other in the active setup (`generate`/`load`'s `medium`); the message medium by default. */
	private medium: Medium = 'message'
	/** How a search runs on the record medium in the active setup. */
	private search?: SearchScenario
	// ── The record medium's attempt (`world/record-attempt.ts`), in place of the message medium's sim/outcome/lift ──
	private recordAttempt?: RecordAttempt
	private recordSearch?: RecordSearch
	private recordLift?: RecordLiftResult

	/**
	 * @param versions   the package versions stamped into a saved trace header.
	 * @param entityName the DEFAULT entity implementation when a setup command names none (`'fast'` default). The
	 *   World runs the message medium, so only an entity with a message-medium population (today `'fast'`) can run
	 *   here; a setup naming another (the record-only `'real'`) is refused. A `generate`/`load`'s `entity` field
	 *   overrides it per setup (see {@link setupEntity}). Resolved lazily per use (`resolveEntity(this.setupEntity)`),
	 *   NOT in the constructor, so a test that registers the real entity after constructing the World still works —
	 *   matching how the sweep runner resolves per run. The World stays platform-neutral: it never imports the
	 *   node-only real entity.
	 */
	constructor(
		private readonly versions: WorldVersions,
		private readonly entityName: string = DEFAULT_ENTITY_NAME,
	) {
		// The active setup entity defaults to the constructor arg until a `generate`/`load` overrides it.
		this.setupEntity = entityName
	}

	/** The command log so far (read-only copy): every dispatched command with its issuer and `seq`. */
	log(): CommandLogEntry[] {
		return [...this.commandLog]
	}

	/**
	 * A read-only {@link WorldSnapshot} of the current state — the installed network (serialised), the active
	 * fault set, the payment attempt's state, and the command log — built WITHOUT appending to the command log
	 * (unlike {@link dispatch}, which logs every command). A live transport hands this to a newly-attached client
	 * so it renders the current state directly instead of replaying every event from zero. The `payment` field
	 * reuses the exact `query { what: 'payment' }` reader, so a late client reads the attempt identically to one
	 * that watched from the start.
	 */
	snapshot(): WorldSnapshot {
		return {
			network: this.network !== undefined ? networkToSerialized(this.network) : undefined,
			faults: this.faults.map((fault) => ({ id: fault.id, target: fault.target, kind: fault.kind, fromTime: fault.fromTime })),
			payment: this.paymentAnswer(),
			log: this.log(),
		}
	}

	/**
	 * Dispatch one command: append it to the command log, run it, and return its {@link CommandResult}. A command
	 * never throws across this boundary — a reachable failure comes back as `ok: false` with a reason, and any
	 * unexpected throw is caught and reported the same way.
	 */
	async dispatch(command: Command, issuer: Issuer): Promise<CommandResult> {
		const seq = this.commandLog.length
		this.commandLog.push({ seq, issuer, cmd: command.cmd })
		try {
			const outcome = await this.run(command)
			return { seq, issuer, cmd: command.cmd, ok: true, ...outcome }
		} catch (error) {
			return { seq, issuer, cmd: command.cmd, ok: false, error: (error as Error).message }
		}
	}

	/** Interpret one command into its result payload (the `ok`/`seq`/`issuer`/`cmd` header is added by `dispatch`). */
	private async run(command: Command): Promise<Partial<CommandResult>> {
		switch (command.cmd) {
			case 'generate': {
				if ('population' in command) {
					// A population recipe (host-resolved: `population` + the `profiles` its mix names, inline). Materialise
					// the FULL profiled network so the generation report (shortfalls / flow closure) can ride the setup
					// acknowledgement; install only its plain `.network` (the oracle path never sees the property table).
					const source: NetworkSource = { population: command.population, profiles: command.profiles, seed: command.seed }
					const profiled = materializeProfiledNetwork(source, RUN_SEED)
					return this.setup(profiled.network, source, command.entity, buildConditionsOf(command), profiled.report)
				}
				const source: NetworkSource = { generator: command.generator, params: command.params, capacity: command.capacity, seed: command.seed }
				return this.setup(materializeNetwork(source, RUN_SEED), source, command.entity, buildConditionsOf(command))
			}
			case 'load': {
				return this.setup(networkFromSerialized(command.network), undefined, command.entity, buildConditionsOf(command))
			}
			case 'startPayment': {
				return this.startPayment(command)
			}
			case 'discover': {
				return this.discover()
			}
			case 'listPlans': {
				return this.listPlans()
			}
			case 'proceed': {
				return this.proceed(command.planIndex)
			}
			case 'step': {
				const crossed = command.by === 'phase' ? this.stepPhase() : this.stepEvent()
				return { cursor: { position: this.cursor, total: this.trace.length, crossed } }
			}
			case 'run': {
				const crossed = this.trace.slice(this.cursor)
				this.cursor = this.trace.length
				return { cursor: { position: this.cursor, total: this.trace.length, crossed } }
			}
			case 'query': {
				return { answer: this.answerQuery(command.what, command.id) }
			}
			case 'save': {
				return this.save(command.what)
			}
			case 'injectFault': {
				return this.injectFault(command)
			}
			case 'removeFault': {
				return this.removeFault(command.faultId)
			}
			default: {
				// Unreachable for a well-typed Command; guards the unvalidated clients (the `world` CLI parses a
				// script straight to `dispatch` with no schema check), so a mistyped `cmd` is a clean `ok: false`
				// (dispatch catches this) rather than a silent `ok: true` no-op.
				throw new Error(`unknown command: ${(command as { cmd: string }).cmd}`)
			}
		}
	}

	/**
	 * Install a network (from `generate` or `load`), set the active setup entity + network conditions, and clear all
	 * attempt state. `entity` is the command's explicit choice or `undefined` to fall back to the constructor
	 * default (an entity without a message-medium population is refused here); it is resolved into {@link setupEntity} BEFORE `resetStore` so the pre-discover store reads
	 * use it. `build` carries the command's {@link BuildConditions} fragment — the three values are stored verbatim,
	 * overwriting whatever a prior setup left (so a bare `generate` with no conditions resets to the default).
	 */
	private setup(network: Network, source: NetworkSource | undefined, entity: string | undefined, build: BuildConditions, report?: GenerationReport): Partial<CommandResult> {
		const chosen = entity ?? this.entityName
		const medium = build.medium ?? 'message'
		this.assertRunsOn(chosen, medium)
		validateMedium({ network: { materialized: network }, workload: STUB_WORKLOAD, medium, ...(build.search ? { search: build.search } : {}), ...(build.budget ? { budget: build.budget } : {}) })
		this.setupEntity = chosen
		this.medium = medium
		this.search = build.search
		this.network = network
		this.networkSource = source
		this.conditions = build.conditions
		this.conditionsSeed = build.conditionsSeed
		this.budget = build.budget
		this.oracle = Oracle.fromNetwork(network)
		this.payment = undefined
		this.resetHistory()
		this.resetAttempt()
		this.resetStore()
		const setup: { entityCount: number; tallyCount: number; report?: GenerationReport } = {
			entityCount: network.entityCount,
			tallyCount: network.tallies.length,
		}
		// Only a population `generate` has a report; the generator-recipe / `load` paths omit it, so their setup
		// acknowledgement stays byte-identical to before this variant existed.
		if (report !== undefined) {
			setup.report = report
		}
		return { setup }
	}

	/**
	 * Start one payment attempt, discarding the prior attempt's trace, cursor, settlement and booked balances.
	 * Fails cleanly (`ok:false`) with no network installed, or with `from`/the resolved `to` outside the
	 * installed network's entity ids — otherwise the attempt would silently start with no route ever
	 * discoverable, surfacing only later as `discover`'s unrelated "no payment to discover".
	 */
	private startPayment(command: Extract<Command, { cmd: 'startPayment' }>): Partial<CommandResult> {
		if (this.network === undefined) {
			return fail('no network to pay over (generate/load a network first)')
		}
		const { entityCount } = this.network
		const shape: 'linear' | 'circular' = command.shape === 'circular' ? 'circular' : 'linear'
		// A circular attempt routes as a cycle back to the origin, so the query target is the origin itself.
		const to = shape === 'circular' ? command.from : command.to
		const outOfRange = (id: number): boolean => !Number.isInteger(id) || id < 0 || id >= entityCount
		if (outOfRange(command.from)) {
			return fail(`from (${command.from}) is out of range: entity ids are 0..${entityCount - 1}`)
		}
		if (outOfRange(to)) {
			return fail(`to (${to}) is out of range: entity ids are 0..${entityCount - 1}`)
		}
		this.payment = { from: command.from, to, amount: command.amount, depth: command.depth, shape }
		this.resetHistory()
		this.resetAttempt()
		this.resetStore()
		return {}
	}

	/** Refuse an entity that does not run on `medium`, naming the medium it does run on. */
	private assertRunsOn(entityName: string, medium: Medium): void {
		const entity = resolveEntity(entityName)
		if (medium === 'message' && entity.instantiate === undefined) {
			throw new Error(`entity '${entityName}' runs on the record medium only — set medium: 'record', or use 'fast'`)
		}
		if (medium === 'record' && entity.records === undefined) {
			throw new Error(`entity '${entityName}' does not run on the record medium`)
		}
	}

	/** Run route discovery (consensus enabled, origin self-voting) on the current payment, recording its trace. */
	private async discover(): Promise<Partial<CommandResult>> {
		if (this.network === undefined || this.payment === undefined) {
			return fail('no payment to discover (generate/load a network and startPayment first)')
		}
		if (this.medium === 'record') {
			return this.discoverOnRecords(this.network, this.payment)
		}
		// Capability gate: refuse up front, before any node is built, when the chosen entity cannot answer a
		// question this scenario (or an injected fault) needs. The fast entity refuses a bad-actors scenario or a
		// `refuse`/`vote-void`/`non-relay` fault here (and `injectFault` pre-checks the same gate so a refused
		// fault surfaces at inject time rather than only on the next discover). Names the entity + every missing
		// capability + the knob that needed it.
		const refusal = scenarioRefusal(resolveEntity(this.setupEntity), this.scenario(), capabilitiesForFaults(this.faults))
		if (refusal !== undefined) {
			return fail(refusal)
		}
		// Remember that discovery ran, so an inject/remove re-runs it (a fault may land in the discovery phase).
		this.discoverRequested = true
		const { from, amount, depth, shape } = this.payment
		const cfg = consensusConfigFor(this.scenario(), this.network, RUN_SEED)
		// OR-in the origin self-vote so `mintRecord` never sees an empty voter set (mirrors `cli/trace.ts`).
		const consensus: ConsensusConfig = { ...cfg, selfVotesFor: (id) => id === from || (cfg.selfVotesFor?.(id) ?? false) }
		this.trace = []
		this.cursor = 0
		this.lift = undefined
		this.chosenPlanIndex = undefined
		this.settleError = undefined
		// Install any injected faults onto a fresh clock, merge the behaviour predicates into `consensus`, and
		// thread the clock + link layer into `buildSim`. With no faults we pass NO `faults` object, so the
		// build is byte-identical to the pre-fault path (the harness makes its own clock, the base map is unchanged).
		let faultsArg: SimFaultWiring | undefined
		if (this.faults.length > 0) {
			const clock = new VirtualClock()
			const wiring = installFaults(this.faults, this.network, clock)
			this.faultWiring = wiring
			mergeFaultWiring(consensus, wiring)
			faultsArg = wiring.linkCondition !== undefined ? { clock, linkCondition: wiring.linkCondition } : { clock }
		} else {
			this.faultWiring = undefined
		}
		const sink: TraceSink = (event) => {
			this.trace.push(event)
		}
		// Single instantiate: the store, discovery hooks and consensus ports come from ONE `instantiate`. The fast
		// store is consensus-independent, so reassigning `this.store` here (over resetStore's seed) is byte-identical
		// in content. The args to `buildSimNetwork`
		// match the old `buildSim` call exactly (`recoveryGiveupMs` is undefined for the World's stub scenario).
		const entity = resolveEntity(this.setupEntity)
		const population = messagePopulation(entity, { network: this.network, consensus })
		this.store = population.store
		// Effective run conditions. With NO conditions block (`this.conditions === undefined`): pass the single
		// default base latency, conditions seed `RUN_SEED`, and NO options — byte-identical to the pre-conditions
		// path (a `constant` latency draws no conditions rng, so this stays deterministic). With a conditions block:
		// pass it VERBATIM, offset its dedicated seed by `RUN_SEED`, and pass the budget (when set) as the originator
		// options.
		// NOTE: no-merge rule — the World does NOT inject the default base latency into a supplied conditions block
		// that omits `latency`. A supplied block means awake links deliver instantly (events near t=0); keeping the
		// default injection off a supplied block is what keeps the byte-identity contract crisp (`conditions ===
		// undefined` ⇔ today's path). "Always include a latency" is a form concern, handled in the viewer ticket.
		const conditions: ConditionsSpec = this.conditions ?? { latency: { kind: 'constant', value: DEFAULT_BASE_LATENCY_MS } }
		const conditionsSeed = this.conditions === undefined ? RUN_SEED : (this.conditionsSeed ?? 0) + RUN_SEED
		const options = this.conditions === undefined ? undefined : this.budget
		this.sim = buildSimNetwork(
			this.network,
			conditions,
			conditionsSeed,
			population.hooks,
			population.consensusPorts,
			sink,
			options,
			consensus.recoveryGiveupMs,
			faultsArg,
		)
		const query: QuerySpec = { from, to: this.payment.to, amount, depth }
		const startMs = this.sim.net.clock.now()
		const base = await runQuery(this.sim, query)
		if (shape === 'circular') {
			// This World/consensus path still uses the graph-built ring stand-in (the discovery sweep finds loops
			// over the real protocol; wiring that in here is `feat-tallysim-clearing-trace`): build the ring
			// straight from the graph off the minted session code.
			this.outcome = buildCircularOutcome(this.network, base.sessionCode, from) ?? { sessionCode: base.sessionCode, plans: [], found: false }
		} else {
			this.outcome = base
		}
		this.timing = { startMs, endMs: this.sim.net.clock.now() }
		return { discovered: { found: this.outcome.found, planCount: this.outcome.plans.length } }
	}

	/**
	 * Search on the record medium: a fresh attempt over the installed network (its setup balances), under the
	 * conditions and the faults injected so far.
	 */
	private async discoverOnRecords(network: Network, payment: PaymentAttempt): Promise<Partial<CommandResult>> {
		const refusal = scenarioRefusal(resolveEntity(this.setupEntity), this.scenario(), capabilitiesForFaults(this.faults))
		if (refusal !== undefined) {
			return fail(refusal)
		}
		if (payment.shape === 'circular') {
			return fail('the record medium lifts linear payments only (a loop closes on its own searcher)')
		}
		this.discoverRequested = true
		this.recordLift = undefined
		this.chosenPlanIndex = undefined
		this.settleError = undefined
		const attempt = await RecordAttempt.open({
			network,
			entity: resolveEntity(this.setupEntity),
			identitySeed: DEFAULT_CONSENSUS_IDENTITY_SEED,
			conditions: this.conditions ?? { latency: { kind: 'constant', value: DEFAULT_BASE_LATENCY_MS } },
			conditionsSeed: this.conditions === undefined ? RUN_SEED : (this.conditionsSeed ?? 0) + RUN_SEED,
			...(this.search ? { search: this.search } : {}),
			faults: this.faults,
		})
		this.recordAttempt = attempt
		this.recordSearch = await attempt.discover(this.querySpec(payment))
		this.trace = [...attempt.trace]
		this.cursor = 0
		return { discovered: { found: this.recordSearch.routes.length > 0, planCount: this.recordSearch.routes.length } }
	}

	/** Lift on the record medium along the chosen route (or the host's pick), booking on the tallies' shared records. */
	private async proceedOnRecords(planIndex: number | undefined): Promise<Partial<CommandResult>> {
		const attempt = this.recordAttempt
		const search = this.recordSearch
		if (attempt === undefined || search === undefined || this.payment === undefined) {
			return fail('discover first (nothing to settle)')
		}
		if (this.recordLift !== undefined) {
			return fail('payment already settled (startPayment again to settle a different plan)')
		}
		this.proceedRequested = true
		this.requestedPlanIndex = planIndex
		if (search.routes.length === 0) {
			return { settled: { planIndex: -1, outcome: 'skipped' } }
		}
		if (planIndex !== undefined && (planIndex < 0 || planIndex >= search.routes.length)) {
			this.settleError = `planIndex out of range (have ${search.routes.length} plan(s), got ${planIndex})`
			return fail(this.settleError)
		}
		const result = await attempt.proceed(this.querySpec(this.payment), search, planIndex)
		this.trace = [...attempt.trace]
		if (result.kind !== 'settled') {
			return fail(`no lift: ${result.kind}`)
		}
		this.recordLift = result
		this.chosenPlanIndex = result.planIndex
		return { settled: { planIndex: this.chosenPlanIndex, outcome: result.lift.outcome } }
	}

	private querySpec(payment: PaymentAttempt): QuerySpec {
		return { from: payment.from, to: payment.to, amount: payment.amount, depth: payment.depth }
	}

	/** List the found plans, each with capacity / hops / voters, in discovery order. */
	private listPlans(): Partial<CommandResult> {
		if (this.medium === 'record') {
			if (this.recordAttempt === undefined || this.recordSearch === undefined) return fail('discover first (no route discovery has run for the current payment)')
			if (this.recordSearch.routes.length === 0) return fail('no route found')
			return { plans: this.recordAttempt.plans(this.recordSearch) }
		}
		if (this.outcome === undefined) {
			return fail('discover first (no route discovery has run for the current payment)')
		}
		if (this.outcome.plans.length === 0) {
			return fail('no route found')
		}
		return { plans: summarizePlans(this.outcome.plans) }
	}

	/** Settle the caller-chosen plan (default: the policy's shortest pick), booking a commit into the tally store. */
	private async proceed(planIndex?: number): Promise<Partial<CommandResult>> {
		if (this.medium === 'record') {
			return this.proceedOnRecords(planIndex)
		}
		if (this.network === undefined || this.sim === undefined || this.outcome === undefined || this.payment === undefined || this.store === undefined) {
			return fail('discover first (nothing to settle)')
		}
		// Capture the narrowed engine locals so they survive the `await runLiftForOutcome` below (TS widens `this.*`
		// back to `| undefined` across an await); the exported booker takes them explicitly.
		const sim = this.sim
		const network = this.network
		const store = this.store
		if (this.lift !== undefined) {
			// Settle-once: a second proceed would re-run the lift on the same sim and double-book the store
			// (balances move twice, consensus events append twice). To settle a different plan, startPayment again.
			return fail('payment already settled (startPayment again to settle a different plan)')
		}
		if (this.outcome.plans.length === 0) {
			// No plan to settle: skip the lift (leave `lift` undefined ⇒ `query payment` reads found:false). Still
			// record the proceed as attempt history, so a later inject/remove faithfully re-drives it.
			this.proceedRequested = true
			this.requestedPlanIndex = planIndex
			return { settled: { planIndex: -1, outcome: 'skipped' } }
		}
		const chosen = planIndex ?? this.defaultPlanIndex()
		if (chosen < 0 || chosen >= this.outcome.plans.length) {
			// A re-run after a fault injection can shrink the plan set below the caller's explicit index. Record the
			// reason so `query payment` reports the attempt as unsettled rather than silently settling a different route.
			this.settleError = `planIndex out of range (have ${this.outcome.plans.length} plan(s), got ${chosen})`
			return fail(this.settleError)
		}
		// Record the proceed (index and all) as attempt history before running the lift, so an inject/remove replays it.
		this.proceedRequested = true
		this.requestedPlanIndex = planIndex
		const query: QuerySpec = { from: this.payment.from, to: this.payment.to, amount: this.payment.amount, depth: this.payment.depth }
		// No-fault path: exactly `{ planIndex: chosen }`, byte-identical to before. A `non-relay` fault adds the
		// honest completion denominator (`nonCooperating`) plus `contactPoints`, so a stranded cooperating member
		// can still pull the settled record (matching the design's "where a pull has somewhere to reach, it heals").
		const liftOptions: RunLiftOptions = { planIndex: chosen }
		if (this.faultWiring?.hasNonRelay) {
			liftOptions.nonCooperating = this.faultWiring.nonCooperating
			liftOptions.contactPoints = true
		}
		const result = await runLiftForOutcome(sim, network, this.outcome, query, liftOptions)
		if (result === undefined) {
			return fail('lift produced no result')
		}
		this.lift = result
		this.chosenPlanIndex = chosen
		if (result.outcome === 'commit') {
			await bookCommittedLift(sim, network, store, result)
		}
		// The cursor is left unchanged — it keeps playing into the newly-appended consensus events.
		return { settled: { planIndex: chosen, outcome: result.outcome } }
	}

	/** The policy's default plan index (the shortest plan's position in `outcome.plans`). */
	private defaultPlanIndex(): number {
		const plans = this.outcome?.plans ?? []
		const chosen = selectPlan(plans, 'shortest')
		if (chosen === undefined) {
			return 0
		}
		const index = plans.indexOf(chosen)
		return index < 0 ? 0 : index
	}

	/** Cross one recorded event (empty at the end of the trace). */
	private stepEvent(): TraceEvent[] {
		if (this.cursor >= this.trace.length) {
			return []
		}
		const event = this.trace[this.cursor]
		this.cursor++
		return [event]
	}

	/** Cross the contiguous run of same-phase events from the cursor, landing at the first event of the next phase. */
	private stepPhase(): TraceEvent[] {
		if (this.cursor >= this.trace.length) {
			return []
		}
		const start = this.cursor
		const phase = phaseOf(this.trace[start])
		let i = start
		while (i < this.trace.length && phaseOf(this.trace[i]) === phase) {
			i++
		}
		this.cursor = i
		return this.trace.slice(start, i)
	}

	/** Answer one `query { what, id }` from the completed internal run's authoritative state. */
	private answerQuery(what: 'entity' | 'tally' | 'payment' | 'metrics' | 'network', id?: number): QueryAnswer {
		switch (what) {
			case 'entity': {
				return queryEntity(this.tallyView(), this.network, id ?? -1)
			}
			case 'tally': {
				return queryTally(this.tallyView(), this.network, id ?? -1)
			}
			case 'payment': {
				return this.paymentAnswer()
			}
			case 'metrics': {
				return this.medium === 'record' ? this.recordMetrics() : queryMetrics(this.trace, this.outcome, this.routeExists(), this.timing, this.lift)
			}
			case 'network': {
				// The in-memory network's serialised form — the same bytes `snapshot()` holds; read it, never re-derive from the store.
				return queryNetwork(this.network)
			}
		}
	}

	/** Where `query tally` / `query entity` read a tally's shared record: the record attempt on the record medium (setup balances before one). */
	private tallyView(): Pick<TallyStore, 'record'> | undefined {
		if (this.medium === 'message') return this.store
		const network = this.network
		if (network === undefined) return undefined
		const attempt = this.recordAttempt
		return { record: (tally) => (attempt ? attempt.record(tally) : network.tallies[tally]) }
	}

	/** `query metrics` on the record medium: the search's cost and the lift's settlement metrics. */
	private recordMetrics(): MetricsAnswer {
		const answer: MetricsAnswer = { what: 'metrics' }
		if (this.recordSearch !== undefined) answer.query = recordQueryResult(this.recordSearch, this.routeExists())
		if (this.recordLift?.kind === 'settled') answer.lift = analyzeLift(this.trace, this.recordLift.lift, this.recordLift.booking)
		return answer
	}

	/** The oracle's ground-truth verdict for the current payment (only computed when the attempt is non-degenerate). */
	private routeExists(): boolean {
		if (this.oracle === undefined || this.payment === undefined || this.network === undefined) {
			return false
		}
		const { from, to, amount, depth, shape } = this.payment
		if (!(amount > 0)) {
			return false
		}
		const n = this.network.entityCount
		if (from < 0 || from >= n || to < 0 || to >= n) {
			return false
		}
		return shape === 'circular' ? this.oracle.selfPayment(from, amount, depth).exists : this.oracle.routeExistence(from, to, amount, depth).exists
	}

	/** Build the requested save bytes (trace and/or metrics). Core returns the bytes; the host writes disk (8.23). */
	private save(what: 'trace' | 'metrics' | 'both'): Partial<CommandResult> {
		if (this.network === undefined || this.payment === undefined || (this.medium === 'message' ? this.outcome === undefined : this.recordSearch === undefined)) {
			return fail('discover first (nothing to save)')
		}
		const saved: { trace?: string; metrics?: string } = {}
		if (what === 'trace' || what === 'both') {
			saved.trace = this.saveTrace()
		}
		if (what === 'metrics' || what === 'both') {
			saved.metrics = this.saveMetrics()
		}
		return { saved }
	}

	/** The recorded NDJSON trace (header + network snapshot + one line per recorded event), as a string. */
	private saveTrace(): string {
		const network = this.network as Network
		const payment = this.payment as PaymentAttempt
		const sessionCode = this.medium === 'record' ? (this.recordSearch as RecordSearch).sessionCode : (this.outcome as QueryOutcome).sessionCode
		const queryEntry: TraceQueryEntry = { sessionCode, from: payment.from, to: payment.to, amount: payment.amount, depth: payment.depth }
		const liftEntry = this.currentLiftEntry()
		const header = buildTraceHeader({
			tallysimVersion: this.versions.tallysimVersion,
			tallynetVersion: this.versions.tallynetVersion,
			scenario: this.scenario(),
			runSeed: RUN_SEED,
			queries: [queryEntry],
			lifts: liftEntry !== undefined ? [liftEntry] : undefined,
		})
		const snapshot = makeNetworkSnapshot(network)
		const lines: string[] = []
		const writer = makeTraceWriter(header, snapshot, (line) => lines.push(line))
		for (const event of this.trace) {
			writer.sink(event)
		}
		return lines.join('\n')
	}

	/** The `query payment` answer (also the snapshot's `payment`), carrying the settled lift's header entry. */
	private paymentAnswer(): PaymentAnswer {
		if (this.medium === 'record') {
			const found = this.recordSearch === undefined ? undefined : { found: this.recordSearch.routes.length > 0 }
			const lift = this.recordLift?.kind === 'settled' ? this.recordLift.lift : undefined
			return queryPayment(this.payment, found, lift, this.chosenPlanIndex, this.trace, this.settleError, this.currentLiftEntry())
		}
		return queryPayment(this.payment, this.outcome, this.lift, this.chosenPlanIndex, this.trace, this.settleError, this.currentLiftEntry())
	}

	/** The settled lift's header entry, on either medium; none before a lift settles. */
	private currentLiftEntry(): TraceLiftEntry | undefined {
		if (this.medium === 'message') return this.lift !== undefined ? this.liftEntry(this.lift) : undefined
		if (this.recordLift?.kind !== 'settled' || this.recordAttempt === undefined) return undefined
		const lift = this.recordLift.lift
		const attempt = this.recordAttempt
		return {
			sessionCode: lift.sessionCode,
			transactionCode: lift.transactionCode,
			route: lift.route,
			tallyPath: lift.tallyPath,
			memberKeys: liftMemberKeys(lift.route, (id) => attempt.memberKeyOf(id)),
			amount: lift.amount,
		}
	}

	/** The header lift entry for a settled lift (mirrors `cli/trace.ts`'s `recordLift`). */
	private liftEntry(lift: LiftResult): TraceLiftEntry {
		const sim = this.sim as SimNetwork
		return {
			sessionCode: lift.sessionCode,
			transactionCode: lift.transactionCode,
			route: lift.route,
			tallyPath: lift.tallyPath,
			memberKeys: liftMemberKeys(lift.route, (id) => sim.net.memberKey(entityName(id))),
			amount: lift.amount,
		}
	}

	/** The metrics JSON for the attempt: `{ query, lift? }`. */
	private saveMetrics(): string {
		if (this.medium === 'record') {
			const { query, lift } = this.recordMetrics()
			return JSON.stringify({ query, lift })
		}
		const query = this.outcome !== undefined && this.timing !== undefined ? analyzeQuery(this.trace, this.outcome, this.routeExists(), this.timing) : undefined
		const lift = this.lift !== undefined ? analyzeLift(this.trace, this.lift) : undefined
		return JSON.stringify({ query, lift })
	}

	/** The header scenario: the generator recipe when known (round-trips cleanly), else the materialised network. */
	private scenario(): SimScenario {
		// NOTE: a `load`ed net has no recipe, so the header scenario embeds the materialised network; if its credit
		// limits are Infinity (unlimited) they serialise lossily to null in the header's scenario copy. Harmless
		// today — the authoritative network *snapshot* line round-trips correctly and is what replay reads; the
		// header scenario is provenance only. If a consumer ever rebuilds a net from the header scenario, carry the
		// generator recipe through `load` (or snapshot the limits) instead of materialising here.
		const source: NetworkSource = this.networkSource ?? { materialized: this.network as Network }
		// Stamp the active setup entity so a saved trace header round-trips the participant kind (replay / Run-it-live
		// rebuild the same Real/Fast choice). `SimScenario.entity` round-trips through the header unchanged.
		const scenario: SimScenario = { network: source, workload: STUB_WORKLOAD, consensus: { identitySeed: DEFAULT_CONSENSUS_IDENTITY_SEED }, entity: this.setupEntity }
		// Stamp the conditions the run used, so a Save ▸ Output of a conditioned live run carries the same conditions a
		// recorded `tallysim trace` would. Added only when set, so a no-conditions run's header stays byte-identical
		// (and so the capability gate, which reads this scenario, sees `conditions` only when the run actually has one).
		if (this.conditions !== undefined) {
			scenario.conditions = this.conditions
		}
		if (this.conditionsSeed !== undefined) {
			scenario.conditionsSeed = this.conditionsSeed
		}
		if (this.budget !== undefined) {
			scenario.budget = this.budget
		}
		if (this.medium === 'record') {
			scenario.medium = 'record'
			// The record medium runs TallyNet's settlement (the scenario's consensus path for its capability reasons).
			scenario.consensus = { path: 'settlement', ruleSet: { name: 'payee-decides' } }
		}
		if (this.search !== undefined) {
			scenario.search = this.search
		}
		return scenario
	}

	/**
	 * Rebuild the shared tally store from the current network's setup balances (clears any booked balances). This
	 * store serves ONLY the PRE-discover reads (`query tally` / `query entity` at `setup` / `startPayment`, before
	 * any `discover`): without it those reads would see a zeroed store instead of the setup topology + capacities.
	 * It is a throwaway, NOT the finalise target — `discover` REASSIGNS `this.store` to its single-instantiate
	 * population store (which shares strands with the consensus ports) before any `proceed` books, so a commit is
	 * always booked into the port-sharing store, never this one. For the fast entity the two stores are identical
	 * in content (the fast store is consensus-independent), so no byte drift.
	 */
	private resetStore(): void {
		this.store = this.network !== undefined && this.medium === 'message' ? messagePopulation(resolveEntity(this.setupEntity), { network: this.network }).store : undefined
	}

	/**
	 * Clear the current payment attempt's derived state (sim, outcome, lift, trace, cursor, timing) plus the
	 * last-build fault wiring and settle error. It does NOT touch the attempt history (`discoverRequested` /
	 * `proceedRequested` / `requestedPlanIndex`) or the injected `faults` — `rebuildAttempt` relies on both
	 * surviving a reset so it can replay the attempt from a clean build with the current fault set active.
	 */
	private resetAttempt(): void {
		this.recordAttempt = undefined
		this.recordSearch = undefined
		this.recordLift = undefined
		this.sim = undefined
		this.outcome = undefined
		this.lift = undefined
		this.chosenPlanIndex = undefined
		this.timing = undefined
		this.trace = []
		this.cursor = 0
		this.settleError = undefined
		this.faultWiring = undefined
	}

	/** Clear the attempt history + the injected fault set (on `setup` / `startPayment` — a brand-new attempt). */
	private resetHistory(): void {
		this.discoverRequested = false
		this.proceedRequested = false
		this.requestedPlanIndex = undefined
		this.faults = []
	}

	/** The simulated time of the event the playback cursor sits on (0 before any event / past the end). */
	private cursorTime(): number {
		return this.trace[this.cursor]?.time ?? 0
	}

	/**
	 * Re-run the current attempt from a clean build with the current fault set active: reset the derived state and
	 * the tally store, then replay whichever of discover / proceed the caller had reached. The World is deterministic, so
	 * this reproduces the same trace + outcome for the same fault set — the whole basis of inject/remove.
	 */
	private async rebuildAttempt(): Promise<void> {
		this.resetAttempt()
		this.resetStore()
		if (this.discoverRequested) {
			await this.discover()
		}
		if (this.proceedRequested) {
			await this.proceed(this.requestedPlanIndex)
		}
	}

	/**
	 * The pairing + range error for a fault's `(kind, target)`, or `undefined` when they are valid. A tally-targeted
	 * kind (`cut-link` / `slow-link`) needs an in-range `{ tally }`; every other kind needs an in-range `{ entity }`.
	 */
	private faultTargetError(kind: FaultKind, target: FaultTarget): string | undefined {
		const network = this.network
		if (network === undefined) {
			return 'no network (generate/load first)'
		}
		if (isTallyTargetedKind(kind)) {
			if (!('tally' in target)) {
				return `${kind} targets a tally, not an entity`
			}
			if (target.tally < 0 || target.tally >= network.tallies.length) {
				return `tally out of range (have ${network.tallies.length} tally(ies), got ${target.tally})`
			}
			return undefined
		}
		if (!('entity' in target)) {
			return `${kind} targets an entity, not a tally`
		}
		if (target.entity < 0 || target.entity >= network.entityCount) {
			return `entity out of range (have ${network.entityCount} entity(ies), got ${target.entity})`
		}
		return undefined
	}

	/**
	 * Inject a timed fault and re-run the attempt with it active. `fromTime: 'atCursor'` resolves to the cursor
	 * event's simulated time NOW (the resolved number is stored, so determinism never depends on the cursor at
	 * replay). Returns the new fault's id; a bad target or a negative `fromTime` fails without mutating the set.
	 */
	private async injectFault(command: Extract<Command, { cmd: 'injectFault' }>): Promise<Partial<CommandResult>> {
		if (this.network === undefined || this.payment === undefined) {
			return fail('no payment to fault (generate/load a network and startPayment first)')
		}
		const targetError = this.faultTargetError(command.kind, command.target)
		if (targetError !== undefined) {
			return fail(targetError)
		}
		// NOTE: `atCursor` with the cursor PAST the end of the trace (e.g. after `run`) resolves to 0 (cursorTime's
		// `?? 0`), i.e. "from the start" — the opposite of "never fires". Harmless today (the re-run replays the
		// whole attempt anyway); if a UI ever offers "inject from the end", resolve past-end to the last event time.
		const fromTime = command.fromTime === 'atCursor' ? this.cursorTime() : command.fromTime
		if (!(fromTime >= 0)) {
			return fail(`fromTime must be >= 0 (got ${command.fromTime})`)
		}
		const recordError = this.medium === 'record' ? recordFaultError({ kind: command.kind, fromTime }) : undefined
		if (recordError !== undefined) {
			return fail(recordError)
		}
		// Capability gate, surfaced here at inject time: a `refuse`/`vote-void`/`non-relay` fault needs `bad-actors`,
		// which the fast entity no longer declares, so refuse cleanly as `ok:false` and leave the fault set
		// unmutated. Without this the refusal is swallowed inside `rebuildAttempt → discover()` (discover's own
		// `fail(refusal)` return is discarded), leaving the attempt broken and the first symptom a later `proceed`'s
		// "discover first". The prospective fault is folded in so the check reflects the set AFTER this inject.
		const refusal = scenarioRefusal(resolveEntity(this.setupEntity), this.scenario(), capabilitiesForFaults([...this.faults, { kind: command.kind }]))
		if (refusal !== undefined) {
			return fail(refusal)
		}
		const id = `f${this.faultIdCounter++}`
		this.faults.push({ id, target: command.target, kind: command.kind, fromTime })
		await this.rebuildAttempt()
		return { faultId: id }
	}

	/** Remove a fault by id and re-run the attempt without it. An unknown id fails (`ok:false`); the set is unchanged. */
	private async removeFault(faultId: string): Promise<Partial<CommandResult>> {
		const before = this.faults.length
		this.faults = this.faults.filter((fault) => fault.id !== faultId)
		if (this.faults.length === before) {
			return fail(`no such fault: ${faultId}`)
		}
		await this.rebuildAttempt()
		return {}
	}
}

/** A reachable command failure: `ok: false` with a plain-language reason. */
function fail(error: string): Partial<CommandResult> {
	return { ok: false, error }
}

/** The {@link BuildConditions} fragment a `generate`/`load` command carries (all three fields optional). */
function buildConditionsOf(command: Extract<Command, { cmd: 'generate' | 'load' }>): BuildConditions {
	return { conditions: command.conditions, conditionsSeed: command.conditionsSeed, budget: command.budget, medium: command.medium, search: command.search }
}
