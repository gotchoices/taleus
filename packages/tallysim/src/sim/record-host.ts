/**
 * The simulator as host of the **record medium** (docs/design.md § Record medium): it starts a search or a lift
 * on the payer, carries every record a step makes to the partner on that tally (on the run's clock, under its
 * link conditions), wakes a party at the deadline a step set, and reads what the tallies hold when the run is
 * idle. It makes no lift or search decision of its own: the parties' steps (`record-entity.ts`) make them all.
 *
 * {@link RecordHost.search} runs one route search to idle and returns the routes the searcher found, with what
 * the search cost on the medium. {@link RecordHost.runLift} searches, chooses a route the rule set's values are
 * legal for, starts the lift on the payer and runs it to idle, then reads each route member's outcome and each
 * tally's verdict from its shared record. A party acts under one static member key, so the host takes linear
 * lifts only (no entity twice on a route).
 */
import { cidOf, generate, planKey, type Logger, type ParamValue, type Plan, type TraceSink, type UniQuery } from 'tallynet'
import { SeededRandom } from 'tallynet/testing'
import type { Network } from '../model.js'
import type { SearchEnds } from '../scenario.js'
import type { LiftResult } from './consensus-harness.js'
import { zeroPruneReasons, type ProtocolQueryResult } from './protocol-metrics.js'
import { compileConditions, type ConditionsSpec } from './conditions.js'
import type { SimEntity } from './entity.js'
import type { LinkCondition } from 'tallynet/testing'
import { composeFaultCondition, type QuerySpec } from './harness.js'
import { simSecret } from './identity.js'
import type { LiftStep, RecordParty, RecordPopulation, Recorded, SearchSpec, SearchSpread, SearchStep } from './record-entity.js'
import { behaving, type RecordBehaviour } from './record-behaviour.js'
import { RecordMedium, type RecordMediumOptions, type RecordMediumStats } from './record-medium.js'
import { reconstructRoute, type LiftRoute } from './route.js'
import {
	RULE_SETS,
	bookingOf,
	legacyOutcome,
	legalPlans,
	seedOf,
	valuesFor,
	type LiftOptions,
	type RuleSetChoice,
	type SettlementBooking,
	type TallyVerdict,
} from './settlement-host.js'

/** What a search cost on the medium, and when its parts happened (virtual ms). */
export interface RecordSearchCost {
	readonly startMs: number
	/** The last step the search caused. */
	readonly endMs: number
	/** When the searcher first held a complete route; absent when none came back. */
	readonly firstRouteMs?: number
	/** Route queries recorded the searcher's way (one per search per tally per asker at most). */
	readonly queries: number
	/** Reverse queries recorded, spreading from the payee's end. */
	readonly reverseQueries: number
	/** Route answers recorded. */
	readonly answers: number
	/** Steps the search's records caused, the searcher's start included. */
	readonly steps: number
	/** Distinct parties that took a step. */
	readonly partiesTouched: number
	/** The most tallies any query travelled to reach a party: the search's depth. */
	readonly deepestQuery: number
}

/** One search's end: the query, the distinct complete routes the searcher holds, and the cost. */
export interface RecordSearch {
	readonly sessionCode: string
	readonly query: UniQuery<unknown>
	readonly routes: readonly Plan<unknown, unknown>[]
	readonly cost: RecordSearchCost
}

/** One lift's end on the record medium (the message medium's `SettlementLiftResult`, by the same kinds). */
export type RecordLiftResult =
	| { readonly kind: 'not-found'; readonly search: RecordSearch }
	| { readonly kind: 'values-illegal-for-route'; readonly search: RecordSearch }
	| {
			readonly kind: 'settled'
			readonly search: RecordSearch
			/** Which of the search's routes (in the order they came back) the lift took. */
			readonly planIndex: number
			readonly lift: LiftResult
			readonly booking: SettlementBooking
	  }

export interface RecordHostSettings {
	/** Seeds every party's settlement key and transaction-code stream, and the searchers' session codes. */
	readonly identitySeed: number
	readonly log: Logger
	readonly trace?: TraceSink
	readonly conditions?: ConditionsSpec
	readonly conditionsSeed?: number
	readonly medium?: RecordMediumOptions
	/** Which ends a search starts from, and how far each party carries it. */
	readonly search?: RecordSearchOptions
	/** How each party behaves; every party is cooperative where absent. */
	readonly behaviourOf?: (entity: number) => RecordBehaviour
	/** A timed fault's condition for link `linkId` at `now`, over the compiled conditions (the World's faults). */
	readonly linkFault?: (linkId: string, now: number) => LinkCondition | undefined
}

/** Which ends a search starts from ({@link SearchEnds}), and how far each party carries it. */
export interface RecordSearchOptions {
	readonly ends?: SearchEnds
	readonly spread?: SearchSpread
}

/** Build the chosen entity's record population over `network` and the host that drives it. */
export async function buildRecordHost(network: Network, entity: SimEntity, settings: RecordHostSettings): Promise<RecordHost> {
	if (entity.records === undefined) throw new Error(`entity '${entity.name}' does not run on the record medium`)
	const compiled = compileConditions(network, settings.conditions ?? {}, settings.conditionsSeed ?? 0).conditions
	const linkFault = settings.linkFault
	const conditionOf = linkFault ? (linkId: string, now: number) => composeFaultCondition(linkFault(linkId, now), compiled[linkId]) : (linkId: string) => compiled[linkId]
	const medium = new RecordMedium(network, conditionOf, settings.log, settings.medium)
	const population = await entity.records({
		network,
		identitySeed: settings.identitySeed,
		now: () => medium.now(),
		log: settings.log,
		...(settings.trace ? { trace: settings.trace } : {}),
		...(settings.search?.spread ? { spread: settings.search.spread } : {}),
		// A payee's partners search on its behalf only where it recorded its ID with them, and then they answer for it too.
		...(settings.search?.ends === 'both+partners' ? { partnersAnswer: true } : {}),
		...(settings.behaviourOf ? { behaviourOf: settings.behaviourOf } : {}),
	})
	const sessions = new SeededRandom(seedOf(simSecret(settings.identitySeed, 'record-host:sessions')))
	const behaviourOf = settings.behaviourOf ?? (() => 'cooperative')
	const parties = new Map<number, RecordParty>()
	const behaved: RecordPopulation = {
		linkIdOf: (tally) => population.linkIdOf(tally),
		verdictOf: (tally, transactionCode) => population.verdictOf(tally, transactionCode),
		balanceOf: (tally) => population.balanceOf(tally),
		party: (entity) => {
			let party = parties.get(entity)
			if (party === undefined) {
				party = behaving(population.party(entity), behaviourOf(entity), () => medium.now())
				parties.set(entity, party)
			}
			return party
		},
	}
	return new RecordHost(network, behaved, medium, sessions, settings.search?.ends ?? 'payer')
}

export class RecordHost {
	/** Pending wake-ups by `entity@time`, so a deadline several steps set wakes the party once. */
	private readonly wakes = new Set<string>()

	constructor(
		private readonly network: Network,
		readonly population: RecordPopulation,
		readonly medium: RecordMedium,
		/** The searchers' session-code stream. */
		private readonly sessions: SeededRandom,
		private readonly ends: SearchEnds = 'payer',
	) {}

	get stats(): RecordMediumStats {
		return this.medium.stats
	}

	/** Search for a route from `q.from` to `q.to` proposing `choice`, run to idle. */
	search(q: QuerySpec, choice: RuleSetChoice, options: LiftOptions): Promise<RecordSearch> {
		return this.searchWith(q, choice, valuesFor(choice, this.medium.now()), options)
	}

	/** Search, choose a legal route, start the lift on the payer and run it to idle; read outcomes and verdicts. */
	async runLift(q: QuerySpec, choice: RuleSetChoice, options: LiftOptions): Promise<RecordLiftResult> {
		const values = valuesFor(choice, this.medium.now())
		const search = await this.searchWith(q, choice, values, options)
		if (search.routes.length === 0) return { kind: 'not-found', search }
		const chosen = this.choose(search, q.from, legalPlans(search.routes, RULE_SETS[choice.name], values))
		if (chosen === undefined) return { kind: 'values-illegal-for-route', search }
		return this.liftAlong(q, search, chosen, options)
	}

	/**
	 * Lift along the route at `planIndex` among those `search` found (in the order they came back), or — omitted —
	 * the one {@link runLift} would choose.
	 */
	async settle(q: QuerySpec, search: RecordSearch, options: LiftOptions, planIndex?: number): Promise<RecordLiftResult> {
		if (search.routes.length === 0) return { kind: 'not-found', search }
		const plan = planIndex === undefined ? undefined : search.routes[planIndex]
		if (planIndex !== undefined && plan === undefined) throw new Error(`no route ${planIndex} (have ${search.routes.length})`)
		const chosen = plan === undefined ? this.choose(search, q.from, search.routes) : this.routed(search, q.from, plan)
		if (chosen === undefined) return { kind: 'values-illegal-for-route', search }
		return this.liftAlong(q, search, chosen, options)
	}

	/** The members' keys on `route`, in route order: how the lift names them. */
	memberKeysOf(route: readonly number[]): string[] {
		return route.map((entity) => this.party(entity).memberKey)
	}

	private async liftAlong(q: QuerySpec, search: RecordSearch, chosen: { plan: Plan<unknown, unknown>; route: LiftRoute }, options: LiftOptions): Promise<RecordLiftResult> {
		const started = await this.party(q.from).startLift(chosen.plan, search.query, options.ttlMs)
		this.carryLift(q.from, started)
		await this.medium.runUntilIdle()
		const transactionCode = started.transactionCode
		const lift = await this.liftResult(transactionCode, search.sessionCode, chosen.route, q.amount)
		const booking = await this.booking(transactionCode, chosen.route.tallyPath)
		return { kind: 'settled', search, planIndex: search.routes.indexOf(chosen.plan), lift, booking }
	}

	private routed(search: RecordSearch, from: number, plan: Plan<unknown, unknown>): { plan: Plan<unknown, unknown>; route: LiftRoute } {
		return { plan, route: reconstructRoute(this.network, search.sessionCode, from, plan, (tally) => this.population.linkIdOf(tally)) }
	}

	private async searchWith(q: QuerySpec, choice: RuleSetChoice, values: Record<string, ParamValue>, options: LiftOptions): Promise<RecordSearch> {
		if (q.from === q.to) throw new Error(`record host: circular search at entity ${q.from} — only linear lifts are supported`)
		const tracker = new SearchTracker(q.from, this.medium.now())
		const sessionCode = generate(options.ttlMs, { now: this.medium.now(), random: this.sessions })
		const spec: SearchSpec = {
			target: this.party(q.to).memberKey,
			amount: q.amount,
			maxDepth: q.depth,
			sessionCode,
			ruleSet: cidOf(RULE_SETS[choice.name]),
			ruleSetValues: values,
			ttlMs: options.ttlMs,
		}
		const started = await this.party(q.from).startSearch(spec)
		tracker.took(q.from, this.medium.now(), started)
		this.carrySearch(q.from, started.recorded, 1, tracker)
		await this.startOtherEnds(q, spec, tracker)
		await this.medium.runUntilIdle()
		return { sessionCode, query: started.query, routes: tracker.routes(), cost: tracker.cost() }
	}

	/** The payee (and its tally partners), handed the payer's query, search from their end too. */
	private async startOtherEnds(q: QuerySpec, spec: SearchSpec, tracker: SearchTracker): Promise<void> {
		if (this.ends === 'payer') return
		const fromPayee = await this.party(q.to).startReverse(spec)
		tracker.took(q.to, this.medium.now(), fromPayee)
		this.carrySearch(q.to, fromPayee.recorded, 1, tracker)
		if (this.ends !== 'both+partners') return
		for (const [tally, { stock, foil }] of this.network.tallies.entries()) {
			if (stock !== q.to && foil !== q.to) continue
			const partner = stock === q.to ? foil : stock
			const fromPartner = await this.party(partner).startReverseFor(spec, tally)
			tracker.took(partner, this.medium.now(), fromPartner)
			this.carrySearch(partner, fromPartner.recorded, 2, tracker)
		}
	}

	private party(entity: number): RecordParty {
		return this.population.party(entity)
	}

	/** Carry each search record to the partner on its tally, who takes it up as its next step. */
	private carrySearch(from: number, recorded: readonly Recorded[], depth: number, tracker: SearchTracker): void {
		for (const record of recorded) {
			tracker.recorded(record, depth)
			this.medium.carry(record.tally, from, async (partner) => {
				const party = this.party(partner)
				const step = await this.takeSearchRecord(party, record)
				tracker.took(partner, this.medium.now(), step)
				this.carrySearch(partner, step.recorded, depth + 1, tracker)
			})
		}
	}

	private takeSearchRecord(party: RecordParty, record: Recorded): Promise<SearchStep> {
		switch (record.kind) {
			case 'query':
				return party.takeQuery(record.tally, record.code)
			case 'reverse':
				return party.takeReverse(record.tally, record.code)
			case 'answer':
				return party.takeAnswers(record.tally, record.code)
			case 'lift':
				throw new Error(`record host: a lift record (${record.code}) carried as a search record`)
		}
	}

	/** Carry each lift record to the partner on its tally, and wake the party at the deadline it set. */
	private carryLift(entity: number, step: LiftStep): void {
		for (const record of step.recorded) {
			this.medium.carry(record.tally, entity, async (partner) => this.carryLift(partner, await this.party(partner).takeLift(record.tally, record.code)))
		}
		if (step.wakeAt !== undefined) this.wakeAt(entity, step.wakeAt)
		if (step.returnAt !== undefined) this.returnAt(entity, step.returnAt)
	}

	/** An away party comes back at `at` and takes up what its tallies hold: the host's own event, once per party and time. */
	private returnAt(entity: number, at: number): void {
		const key = `${entity}@${at}:return`
		if (this.wakes.has(key)) return
		this.wakes.add(key)
		this.medium.wake(at, async () => {
			this.wakes.delete(key)
			this.carryLift(entity, await this.party(entity).catchUp())
		})
	}

	private wakeAt(entity: number, at: number): void {
		const key = `${entity}@${at}`
		if (this.wakes.has(key)) return
		this.wakes.add(key)
		this.medium.wake(at, async () => {
			this.wakes.delete(key)
			this.carryLift(entity, await this.party(entity).resume())
		})
	}

	/** The shortest legal route; among equals the one whose tally path sorts first, so every entity chooses alike. */
	private choose(search: RecordSearch, from: number, plans: readonly Plan<unknown, unknown>[]): { plan: Plan<unknown, unknown>; route: LiftRoute } | undefined {
		const candidates = plans.map((plan) => this.routed(search, from, plan))
		candidates.sort((a, b) => a.route.tallyPath.length - b.route.tallyPath.length || compareTallyPaths(a.route.tallyPath, b.route.tallyPath))
		const chosen = candidates[0]
		if (chosen !== undefined && new Set(chosen.route.route).size !== chosen.route.route.length) {
			throw new Error(`record host: route ${chosen.route.route.join('→')} visits an entity twice — only linear lifts are supported`)
		}
		return chosen
	}

	private async liftResult(transactionCode: string, sessionCode: string, route: LiftRoute, amount: number): Promise<LiftResult> {
		const outcomes: (string | null | undefined)[] = []
		for (const entity of route.route) outcomes.push(await this.party(entity).outcome(transactionCode))
		return {
			transactionCode,
			sessionCode,
			route: route.route,
			tallyPath: route.tallyPath,
			amount,
			outcome: legacyOutcome(outcomes[0] ?? null),
			cooperatingMembers: outcomes.length,
			cooperatingCommitted: outcomes.filter((outcome) => outcome === 'commit').length,
		}
	}

	/** Each tally's verdict from its shared record. A split is the one pending verdict where an end moved the value. */
	private async booking(transactionCode: string, tallyPath: readonly number[]): Promise<SettlementBooking> {
		const verdicts: TallyVerdict[] = []
		for (const tally of tallyPath) verdicts.push(await this.population.verdictOf(tally, transactionCode))
		return bookingOf(
			verdicts,
			verdicts.map((verdict) => verdict === 'split'),
		)
	}
}

/** One search's result in the discovery metrics' shape: its cost read onto messages, parties touched and depth. */
export function recordQueryResult(search: RecordSearch, routeExists: boolean): ProtocolQueryResult {
	const { cost, routes } = search
	const found = routes.length > 0
	return {
		routeExists,
		found,
		plansFound: routes.length,
		...(found ? { foundShortestPathLength: Math.min(...routes.map((route) => route.path.length)) } : {}),
		...(cost.firstRouteMs !== undefined ? { timeToFirstPlanMs: cost.firstRouteMs - cost.startMs } : {}),
		timeToCompletionMs: cost.endMs - cost.startMs,
		messages: cost.queries + cost.reverseQueries + cost.answers,
		nodesTouched: cost.partiesTouched,
		roundsUsed: cost.deepestQuery,
		pruneReasons: zeroPruneReasons(),
	}
}

/** A logger that keeps each line, its arguments rendered, in `lines`; `forward` sees every line too. */
export function logInto(lines: string[], forward?: Logger): Logger {
	return (message, ...args) => {
		lines.push([message, ...args.map((arg) => (arg instanceof Error ? arg.stack ?? arg.message : String(arg)))].join(' '))
		forward?.(message, ...args)
	}
}

/** A step that threw is a host or entity bug: fail the run, quoting the log. */
export function assertNoStepErrors(host: RecordHost, logs: readonly string[]): void {
	if (host.stats.stepErrors > 0) {
		throw new Error(`record medium: ${host.stats.stepErrors} step(s) failed:\n${logs.slice(0, 5).join('\n')}`)
	}
}

/** Lexicographic order of two equal-length tally paths. */
function compareTallyPaths(a: readonly number[], b: readonly number[]): number {
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return a[i] - b[i]
	}
	return 0
}

/** What one search did on the medium, gathered as its steps run. */
class SearchTracker {
	private readonly found = new Map<string, Plan<unknown, unknown>>()
	private readonly touched = new Set<number>()
	private queries = 0
	private reverseQueries = 0
	private answers = 0
	private steps = 0
	private deepest = 0
	private endMs: number
	private firstRouteMs: number | undefined

	constructor(
		private readonly searcher: number,
		private readonly startMs: number,
	) {
		this.endMs = startMs
	}

	recorded(record: Recorded, depth: number): void {
		if (record.kind === 'query' || record.kind === 'reverse') {
			if (record.kind === 'query') this.queries++
			else this.reverseQueries++
			this.deepest = Math.max(this.deepest, depth)
		} else {
			this.answers++
		}
	}

	took(party: number, at: number, step: SearchStep): void {
		this.steps++
		this.touched.add(party)
		this.endMs = Math.max(this.endMs, at)
		if (party !== this.searcher) return
		for (const route of step.routes) {
			if (this.firstRouteMs === undefined) this.firstRouteMs = at
			const key = planKey(route)
			if (!this.found.has(key)) this.found.set(key, route)
		}
	}

	routes(): Plan<unknown, unknown>[] {
		return [...this.found.values()]
	}

	cost(): RecordSearchCost {
		return {
			startMs: this.startMs,
			endMs: this.endMs,
			...(this.firstRouteMs !== undefined ? { firstRouteMs: this.firstRouteMs } : {}),
			queries: this.queries,
			reverseQueries: this.reverseQueries,
			answers: this.answers,
			steps: this.steps,
			partiesTouched: this.touched.size,
			deepestQuery: this.deepest,
		}
	}
}
