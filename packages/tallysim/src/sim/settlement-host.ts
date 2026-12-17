/**
 * The simulator as a host of TallyNet's `SettlementNode` (integration guide `packages/tallynet/docs/integration.md`,
 * "guide § n" below): one node per entity, every port wired from TallyNet's public entries only, run on the sim's
 * virtual clock under its link conditions and faults. {@link SettlementHost.runLift} drives one payment end to
 * end — discover with a rule set, choose a plan, `start` it on the payer's node, drive the clock to idle, read
 * every route member's outcome and book each tally from what both of its ends released.
 *
 * Discovery stays on {@link InMemoryNetwork}, built discovery-only: its plans are keyed by node name, so a chosen
 * plan's member keys are translated to each entity's static settlement key before `start`. A static key per
 * entity is legal (guide § 3 needs the key stable for the lift); this host accepts linear lifts only, where no
 * entity is visited twice. The patterns follow TallyNet's reference host (`src/reference-host/`), which is on no
 * public entry and is copied, never imported.
 *
 * The voter is the payee: each of the three driver-backed rule sets decides on the payee's vote, so the payee
 * self-votes during discovery and comes out of it a `[P, V]` member.
 */
import {
	MapDriverRegistry,
	MemberTypes,
	catalogResolver,
	cidOf,
	defaultAcceptancePolicy,
	escalationLadderDriver,
	escalationLadderRuleSet,
	liftOutcome,
	payeeDecidesDriver,
	payeeDecidesRuleSet,
	proofFactPreimage,
	repairableReleaseDriver,
	repairableReleaseRuleSet,
	validateValues,
	SettlementNode,
	type AcceptancePolicy,
	type Address,
	type ConstraintRoute,
	type DependentMember,
	type DiscoveryHooks,
	type FactSigner,
	type KeyClass,
	type LiftRef,
	type Logger,
	type OriginatorOptions,
	type ParamValue,
	type ParticipantOptions,
	type Plan,
	type ProofFact,
	type RuleSet,
	type RuleSetResolver,
	type SignedFact,
	type TraceSink,
	type UniQuery,
} from 'tallynet'
import { MemorySettlementStore, SeededRandom, type VirtualClock } from 'tallynet/testing'
import type { Network } from '../model.js'
import type { ScenarioRuleSet } from '../scenario.js'
import type { ConditionsSpec } from './conditions.js'
import type { LiftResult } from './consensus-harness.js'
import type { BookingReport } from './consensus-metrics.js'
import type { TallyStore } from './entity.js'
import {
	SIM_RECOVERY_GIVEUP_MS,
	buildSimNetwork,
	issueQuery,
	type QueryOutcome,
	type QuerySpec,
	type SimFaultWiring,
	type SimNetwork,
} from './harness.js'
import { simMemberKey, simSecret, simSignText, simVerifier } from './identity.js'
import { buildTallyStore } from './ledger.js'
import { entityId, entityName, linkIdForTally } from './naming.js'
import { selectPlan } from './plan-select.js'
import { reconstructRoute, type LiftRoute } from './route.js'
import { RecordingHold } from './settlement-hold.js'
import { EntityLinkNonces, SettlementTransport } from './settlement-transport.js'
import type { LiftTerms } from './terms.js'

/** The rule set a lift proposes, with the values the originator supplies for it. */
export type RuleSetChoice =
	| { readonly name: 'payee-decides' }
	/** Legal only when `2 × abandonNeed > participants ≥ abandonNeed` on the chosen route. */
	| { readonly name: 'escalation-ladder'; readonly abandonNeed: number }
	/** `expiry` is stamped `clock.now() + expiryAfterMs` when the lift is proposed. */
	| { readonly name: 'repairable-release'; readonly expiryAfterMs: number; readonly step: number; readonly deliveryBound: number }

export type RuleSetName = RuleSetChoice['name']

/** The host's {@link RuleSetChoice} for a scenario's rule set — the one scenario → host mapping (same names). */
export function ruleSetChoiceOf(ruleSet: ScenarioRuleSet): RuleSetChoice {
	switch (ruleSet.name) {
		case 'payee-decides':
			return { name: ruleSet.name }
		case 'escalation-ladder':
			return { name: ruleSet.name, abandonNeed: ruleSet.values.abandonNeed }
		case 'repairable-release':
			return { name: ruleSet.name, ...ruleSet.values }
	}
}

/** What happened to one tally of a settled lift, read from both of its ends' holds. */
export type TallyVerdict =
	/** Both ends released it with `success: true`: the value moved, and was booked. */
	| 'recorded'
	/** Every release of it was `success: false` (an end that never promised releases nothing): the value returned. */
	| 'void'
	/**
	 * The ends released it with different `success` — the release-lock divergence TallyNet has open
	 * (`bug-tallynet-release-lock-equivocation-divergence`) — or one end moved it while the other never set it
	 * aside. A protocol failure to count; nothing is booked.
	 */
	| 'split'
	/** An end set its value aside and has not released it: the value is still set aside. Nothing is booked. */
	| 'held'
	/** Neither end set its value aside (the lift never reached it): nothing is held and nothing is booked. */
	| 'unpromised'

/**
 * The legacy {@link BookingReport} counts, read per tally from the holds. A `void` tally returned its value, so
 * it is not pending: `recordedCount + pendingCount + void === tallyPath.length`, and a lift that voids whole
 * reports no pend, as legacy booking does. A pending (`held`, `split` or `unpromised`) tally where an end
 * released `success: true` is a `pendingProtocolFailure`, any other `pendingBothAbsent`. Beside them, the count
 * of each non-recorded verdict and every tally's verdict in `tallyPath` order.
 */
export interface SettlementBooking extends BookingReport {
	readonly void: number
	readonly split: number
	readonly held: number
	readonly unpromised: number
	readonly verdicts: readonly TallyVerdict[]
}

/**
 * One lift's end. `discovery` always rides along so a runner keeps its discovery metrics. A route whose
 * participant count makes the proposed values illegal (the ladder's `abandonNeed`, fixed before the route is
 * known) is its own result, never hidden: it is a property of the rule set a comparison should measure.
 */
export type SettlementLiftResult =
	| { readonly kind: 'not-found'; readonly discovery: QueryOutcome }
	| { readonly kind: 'values-illegal-for-route'; readonly discovery: QueryOutcome }
	| { readonly kind: 'settled'; readonly discovery: QueryOutcome; readonly lift: LiftResult; readonly booking: SettlementBooking }

/** A discovered lift with its plan chosen, ready for {@link SettlementHost.settle}. */
export interface ChosenLift {
	readonly discovery: QueryOutcome
	readonly query: UniQuery<LiftTerms>
	/** The chosen plan as discovery returned it: member keys are node names. */
	readonly plan: Plan<LiftTerms, unknown>
	readonly route: LiftRoute
	readonly amount: number
	readonly ttlMs: number
}

export type DiscoveredLift = Exclude<SettlementLiftResult, { kind: 'settled' }> | { readonly kind: 'chosen'; readonly lift: ChosenLift }

export interface LiftOptions {
	/** The transaction code's lifetime (ms), proposed at discovery and handed to `start`. */
	readonly ttlMs: number
}

export interface SettlementSimSettings {
	/** Seeds every entity's settlement key and transaction-code stream. */
	readonly identitySeed: number
	/** The population's discovery hooks; the host overrides `acceptsQuery` with the rule-set acceptance policy. */
	readonly hooks: DiscoveryHooks<LiftTerms, unknown> | ((nodeName: string) => DiscoveryHooks<LiftTerms, unknown>)
	/** Receives every node's log line — failed pushes and pulls, refused searches, signing failures. */
	readonly log: Logger
	readonly trace?: TraceSink
	readonly options?: Partial<OriginatorOptions & ParticipantOptions>
	/** Default {@link SIM_RECOVERY_GIVEUP_MS}. */
	readonly recoveryGiveupMs?: number
	readonly faults?: SimFaultWiring
}

interface SimRuleSets {
	readonly registry: MapDriverRegistry<LiftTerms, unknown>
	readonly resolver: RuleSetResolver
	readonly acceptance: AcceptancePolicy
}

/** The three catalog rule sets that ship a settlement driver, by the name a scenario gives. */
const RULE_SETS: Readonly<Record<RuleSetName, RuleSet>> = {
	'payee-decides': payeeDecidesRuleSet,
	'escalation-ladder': escalationLadderRuleSet,
	'repairable-release': repairableReleaseRuleSet,
}

/** One entity's settlement side: its node and the seams the host reads after a lift. */
interface SimMember {
	readonly entity: number
	readonly key: string
	readonly node: SettlementNode<LiftTerms, unknown>
	readonly hold: RecordingHold<LiftTerms, unknown>
}

/**
 * Build a discovery-only {@link SimNetwork} and the {@link SettlementHost} over it. One builder owns both: the
 * network needs the host's payee self-vote and acceptance policy, the host needs the network's clock and link
 * conditions. The arguments mirror {@link buildSimNetwork}'s.
 */
export function buildSettlementSim(
	network: Network,
	conditions: ConditionsSpec,
	conditionsSeed: number,
	settings: SettlementSimSettings,
): { sim: SimNetwork; host: SettlementHost } {
	const ruleSets = simRuleSets()
	const voting = { payee: -1 }
	const sim = buildSimNetwork(
		network,
		conditions,
		conditionsSeed,
		acceptingHooks(settings.hooks, ruleSets.acceptance, settings.log),
		{ selfVotes: (name) => entityId(name) === voting.payee },
		settings.trace,
		settings.options,
		settings.recoveryGiveupMs,
		settings.faults,
	)
	const host = new SettlementHost(network, sim, ruleSets, settings, (payee) => (voting.payee = payee))
	return { sim, host }
}

export class SettlementHost {
	/** The tally balances lifts book into; read it for an entity's position. */
	readonly store: TallyStore
	private readonly members: SimMember[]
	private readonly keyByName = new Map<string, string>()
	private readonly nonces: EntityLinkNonces
	private readonly clock: VirtualClock

	constructor(
		private readonly network: Network,
		private readonly sim: SimNetwork,
		ruleSets: SimRuleSets,
		settings: SettlementSimSettings,
		/** Which entity self-votes in the next discovery. Read only while a search runs. */
		private readonly setPayee: (entity: number) => void,
	) {
		this.store = buildTallyStore(network)
		this.clock = sim.net.clock
		this.nonces = new EntityLinkNonces(network)
		const transport = new SettlementTransport(this.clock, (linkId) => sim.resolveCondition(linkId), this.nonces, settings.log)
		this.members = Array.from({ length: network.entityCount }, (_, entity) =>
			wireMember(entity, { settings, ruleSets, clock: this.clock, transport }),
		)
		for (const member of this.members) this.keyByName.set(entityName(member.entity), member.key)
	}

	/** Discover, choose and settle one payment: {@link discover} then {@link settle}. */
	async runLift(q: QuerySpec, choice: RuleSetChoice, options: LiftOptions): Promise<SettlementLiftResult> {
		const found = await this.discover(q, choice, options)
		return found.kind === 'chosen' ? this.settle(found.lift) : found
	}

	/**
	 * Search for routes proposing `choice`, drive the clock to idle, and choose the shortest plan among those
	 * whose route makes the proposed values legal.
	 * NOTE: the payee's self-vote is one host-wide setting read during the search; if searches ever overlap
	 * on one clock, key the self-vote by session instead.
	 */
	async discover(q: QuerySpec, choice: RuleSetChoice, options: LiftOptions): Promise<DiscoveredLift> {
		if (q.from === q.to) throw new Error(`settlement host: circular lift at entity ${q.from} — only linear lifts are supported`)
		const ruleSet = RULE_SETS[choice.name]
		const values = valuesFor(choice, this.clock.now())
		this.setPayee(q.to)
		const pending = issueQuery(this.sim, q, { ruleSet: cidOf(ruleSet), ruleSetValues: values, ttlMs: options.ttlMs })
		await this.clock.runUntilIdle()
		const discovery = await pending
		if (!discovery.found) return { kind: 'not-found', discovery }
		const plan = selectPlan(legalPlans(discovery.plans, ruleSet, values))
		if (plan === undefined) return { kind: 'values-illegal-for-route', discovery }
		if (discovery.query === undefined) throw new Error(`settlement host: search ${discovery.sessionCode} returned no query`)
		const route = reconstructRoute(this.network, discovery.sessionCode, q.from, plan)
		return { kind: 'chosen', lift: { discovery, query: discovery.query, plan, route, amount: q.amount, ttlMs: options.ttlMs } }
	}

	/** `start` the chosen lift on the payer's node, drive the clock to idle, read the outcomes and book. */
	async settle(chosen: ChosenLift): Promise<SettlementLiftResult> {
		const { route, tallyPath } = chosen.route
		const payer = this.members[route[0]]
		const plan = keyedPlan(chosen.plan, (name) => this.keyOf(name))
		const liftRef = await payer.node.start({ plan, query: chosen.query, ttlMs: chosen.ttlMs })
		await this.clock.runUntilIdle()
		const outcomes = await this.outcomesOf(liftRef.transactionCode, route)
		const lift: LiftResult = {
			transactionCode: liftRef.transactionCode,
			sessionCode: liftRef.sessionCode,
			route,
			tallyPath,
			amount: chosen.amount,
			outcome: legacyOutcome(outcomes.get(route[0]) ?? null),
			cooperatingMembers: outcomes.size,
			cooperatingCommitted: [...outcomes.values()].filter((outcome) => outcome === 'commit').length,
		}
		const booking = await this.book(liftRef, chosen.route, chosen.amount)
		this.nonces.forget(liftRef.sessionCode)
		return { kind: 'settled', discovery: chosen.discovery, lift, booking }
	}

	/** `entity`'s recording hold, for the guide § 3 balance check. */
	holdOf(entity: number): RecordingHold<LiftTerms, unknown> {
		return this.members[entity].hold
	}

	/** Stop every node's timers; call when the run ends and a later one shares the clock. */
	dispose(): void {
		for (const member of this.members) member.node.dispose()
	}

	/** Each distinct route entity's decided outcome name, `null` while undecided or never heard of. */
	private async outcomesOf(transactionCode: string, route: readonly number[]): Promise<Map<number, string | null>> {
		const outcomes = new Map<number, string | null>()
		for (const entity of new Set(route)) {
			const ctx = await this.members[entity].node.liftContext(transactionCode)
			outcomes.set(entity, ctx === undefined ? null : liftOutcome(ctx))
		}
		return outcomes
	}

	/** Classify each tally from both ends' holds, book the recorded ones and project them into discovery. */
	private async book(liftRef: LiftRef, { route, tallyPath }: LiftRoute, amount: number): Promise<SettlementBooking> {
		const ends = this.tallyEnds(liftRef, route)
		const verdicts = tallyPath.map((tally) => verdictOf(this.endsOf(tally).map((end) => ends.get(tally)?.get(end) ?? untouchedEnd())))
		for (let hop = 0; hop < tallyPath.length; hop++) {
			if (verdicts[hop] === 'recorded') await this.bookTally(tallyPath[hop], route[hop], amount)
		}
		const committedEnd = tallyPath.map((tally) => [...(ends.get(tally)?.values() ?? [])].some((end) => end.successes.includes(true)))
		return bookingOf(verdicts, committedEnd)
	}

	/**
	 * What the route entities' holds saw in this lift, as tally → entity → {@link TallyEnd}. Each entity maps its
	 * own link nonces only; a nonce that is none of its tallies is a host bug and throws.
	 */
	private tallyEnds(liftRef: LiftRef, route: readonly number[]): Map<number, Map<number, TallyEnd>> {
		const { transactionCode, sessionCode } = liftRef
		const byTally = new Map<number, Map<number, TallyEnd>>()
		const endOf = (entity: number, nonce: string): TallyEnd => {
			const tally = this.nonces.tallyOf(entity, sessionCode, nonce)
			if (tally === undefined) throw new Error(`lift ${transactionCode}: entity ${entityName(entity)} held or released link ${nonce}, none of its tallies`)
			const ends = byTally.get(tally) ?? new Map<number, TallyEnd>()
			const end = ends.get(entity) ?? untouchedEnd()
			byTally.set(tally, ends.set(entity, end))
			return end
		}
		for (const entity of new Set(route)) {
			const { holds, releases } = this.members[entity].hold
			for (const entry of holds.filter((hold) => hold.transactionCode === transactionCode)) {
				for (const nonce of entry.nonces) endOf(entity, nonce).promised = true
			}
			for (const entry of releases.filter((release) => release.transactionCode === transactionCode)) {
				for (const nonce of entry.nonces) endOf(entity, nonce).successes.push(entry.success)
			}
		}
		return byTally
	}

	private endsOf(tally: number): [number, number] {
		const { stock, foil } = this.network.tallies[tally]
		return [stock, foil]
	}

	private async bookTally(tally: number, payer: number, amount: number): Promise<void> {
		await this.store.settle(this.network, tally, payer, amount)
		const stock = this.network.tallies[tally].stock
		this.sim.net.updateLinkTerms(linkIdForTally(tally), entityName(stock), this.store.project(this.network, tally))
	}

	/** The settlement key of node `name`; throws rather than let a name pass through as a key. */
	private keyOf(name: string): string {
		const key = this.keyByName.get(name)
		if (key === undefined) throw new Error(`settlement host: no entity named ${name}`)
		return key
	}
}

interface MemberWiring {
	readonly settings: SettlementSimSettings
	readonly ruleSets: SimRuleSets
	readonly clock: VirtualClock
	readonly transport: SettlementTransport
}

/** Build `entity`'s node with every guide § 3 port and register it on the fact transport. */
function wireMember(entity: number, { settings, ruleSets, clock, transport }: MemberWiring): SimMember {
	const name = entityName(entity)
	const secret = simSecret(settings.identitySeed, name)
	const key = simMemberKey(secret)
	const log: Logger = (message, ...args) => settings.log(`entity ${name}: ${message}`, ...args)
	const store = new MemorySettlementStore()
	const hold = new RecordingHold<LiftTerms, unknown>()
	const selfIn = (liftRef: LiftRef): Promise<Address | undefined> =>
		Promise.resolve(liftRef.topology.members.some((member) => member.address.key === key) ? { key } : undefined)
	const node = new SettlementNode<LiftTerms, unknown>({
		nodeId: name,
		selfIn,
		signer: simFactSigner(key, secret, highKeyOf(settings.identitySeed, name), log),
		verifier: simVerifier,
		store,
		...transport.portsFor({ entity, selfIn, liftRef: (transactionCode) => store.getLiftRef(transactionCode) }),
		clock,
		// Its own stream, apart from the key, so minting a transaction code never shifts a key and codes replay.
		random: new SeededRandom(seedOf(simSecret(settings.identitySeed, `${name}:random`))),
		registry: ruleSets.registry,
		resolver: ruleSets.resolver,
		trace: settings.trace,
		log,
		resource: hold,
		payload: null,
		// NOTE: the legacy path's give-up, sized for its first-tick heal. This node's recovery backoff doubles from
		// 5 000 ms to a 300 000 ms cap, so by expiry it is long and 60 000 ms past expiry allows a stuck lift a pull
		// or two at most. If an experiment reads late settlement recovery, set `consensus.recoveryGiveupMs`.
		recoveryGiveupMs: settings.recoveryGiveupMs ?? SIM_RECOVERY_GIVEUP_MS,
	})
	transport.register(entity, key, node)
	return { entity, key, node, hold }
}

/** The three driver-backed rule sets: registry, catalog resolver, and an acceptance policy for exactly these (guide § 4). */
function simRuleSets(): SimRuleSets {
	const registry = new MapDriverRegistry<LiftTerms, unknown>()
	registry.register(cidOf(payeeDecidesRuleSet), payeeDecidesDriver<LiftTerms, unknown>())
	registry.register(cidOf(escalationLadderRuleSet), escalationLadderDriver<LiftTerms, unknown>())
	registry.register(cidOf(repairableReleaseRuleSet), repairableReleaseDriver<LiftTerms, unknown>())
	const resolver = catalogResolver()
	const acceptance = defaultAcceptancePolicy({ knownCids: Object.values(RULE_SETS).map((ruleSet) => cidOf(ruleSet)), resolver })
	return { registry, resolver, acceptance }
}

/** The population's hooks with the acceptance policy as the discovery-time gate (guide § 4). */
function acceptingHooks(
	hooks: SettlementSimSettings['hooks'],
	acceptance: AcceptancePolicy,
	log: Logger,
): (nodeName: string) => DiscoveryHooks<LiftTerms, unknown> {
	return (nodeName) => ({
		...(typeof hooks === 'function' ? hooks(nodeName) : hooks),
		acceptsQuery: (query) => {
			const verdict = acceptance.accepts(query.ruleSet, { cid: query.ruleSet, values: query.ruleSetValues })
			if (!verdict.accepted) log(`entity ${nodeName}: declined search ${query.sessionCode}: ${verdict.reason ?? 'no reason given'}`)
			return verdict.accepted
		},
	})
}

/** The values the originator proposes for `choice` at time `now`. */
function valuesFor(choice: RuleSetChoice, now: number): Record<string, ParamValue> {
	switch (choice.name) {
		case 'payee-decides':
			return {}
		case 'escalation-ladder':
			return { abandonNeed: choice.abandonNeed }
		case 'repairable-release':
			return { expiry: now + choice.expiryAfterMs, step: choice.step, deliveryBound: choice.deliveryBound }
	}
}

/**
 * The plans whose route makes `values` legal. The node re-runs the route-dependent constraints at `start` and
 * throws on a violation, so a plan is checked here first, with the route the node will derive from it.
 */
function legalPlans(plans: Plan<LiftTerms, unknown>[], ruleSet: RuleSet, values: Record<string, ParamValue>): Plan<LiftTerms, unknown>[] {
	const cid = cidOf(ruleSet)
	return plans.filter((plan) => validateValues(ruleSet, { cid, values }, constraintRouteOf(plan)).length === 0)
}

/** The node's own route reading (`constraintRouteFrom`): one link per hop, participants by member type. */
function constraintRouteOf(plan: Plan<LiftTerms, unknown>): ConstraintRoute {
	const participants = plan.members.filter((member) => member.types.includes(MemberTypes.participant)).length
	return { routeLength: plan.path.length, roleSizes: { participant: participants } }
}

/**
 * `plan` with every member key and nominee translated from node name to settlement key. Path nonces need no
 * translation (both ends salt the same link id with the session code). No `physical` address is stamped: facts
 * reach members along the lift's links. A name met twice is an entity visited twice — a circular plan, which
 * this host does not take.
 */
function keyedPlan(plan: Plan<LiftTerms, unknown>, keyOf: (name: string) => string): Plan<LiftTerms, unknown> {
	const seen = new Set<string>()
	const members = plan.members.map((member): DependentMember => {
		if (seen.has(member.address.key)) throw new Error(`settlement host: entity ${member.address.key} is visited twice — only linear plans are supported`)
		seen.add(member.address.key)
		return {
			...member,
			address: { key: keyOf(member.address.key) },
			...(member.dependsOn && { dependsOn: member.dependsOn.map((address) => ({ key: keyOf(address.key) })) }),
		}
	})
	return { ...plan, members }
}

/**
 * The entity's `FactSigner`: routine facts under its own key only. A `key: high` fact is never machine-signed —
 * no person exists in the sim — but the high key's public half is published, since under a rule set with any
 * high licence (the ladder's human rungs) a node without one refuses to `start` and skips its promise (guide § 3).
 */
function simFactSigner(key: string, secret: Uint8Array, highKey: () => string, log: Logger): FactSigner {
	return {
		sign: (liftRef, fact, keyClass) => Promise.resolve(signRoutine(key, secret, liftRef, fact, keyClass, log)),
		highPublicKey: (_liftRef, member) => Promise.resolve(member === key ? highKey() : undefined),
	}
}

/** The port never throws (guide § 3): a failure is logged and reads as "no such key". `signerKey` is omitted: it equals `fact.signer`. */
function signRoutine(key: string, secret: Uint8Array, liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass, log: Logger): ProofFact | undefined {
	if (keyClass === 'high' || fact.signer !== key) return undefined
	try {
		return { fact, sig: simSignText(proofFactPreimage(liftRef, fact), secret) }
	} catch (error) {
		log(`signing ${fact.kind} failed`, error)
		return undefined
	}
}

/** The entity's high public key, derived on first use: only a rule set with a high licence asks. */
function highKeyOf(identitySeed: number, name: string): () => string {
	let high: string | undefined
	return () => (high ??= simMemberKey(simSecret(identitySeed, `${name}:high`)))
}

/** A 32-bit `SeededRandom` seed from the first four bytes of a derived secret. */
function seedOf(bytes: Uint8Array): number {
	return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0)
}

function legacyOutcome(outcome: string | null): LiftResult['outcome'] {
	if (outcome === null) return 'pending'
	if (outcome === 'commit' || outcome === 'void') return outcome
	throw new Error(`settlement host: unexpected lift outcome ${outcome}`)
}

/** One end of a tally in one lift: whether it set the tally's value aside, and each `success` it released with. */
interface TallyEnd {
	promised: boolean
	readonly successes: boolean[]
}

function untouchedEnd(): TallyEnd {
	return { promised: false, successes: [] }
}

/** One tally's verdict from its two ends. An end that never promised has nothing set aside and nothing to release. */
function verdictOf(ends: readonly TallyEnd[]): TallyVerdict {
	if (ends.some((end) => end.promised && end.successes.length === 0)) return 'held'
	const all = ends.flatMap((end) => end.successes)
	if (all.length === 0) return 'unpromised'
	if (all.every((success) => !success)) return 'void'
	if (all.every((success) => success) && ends.every((end) => end.successes.length > 0)) return 'recorded'
	return 'split'
}

/** The report for `verdicts`; `committedEnd[i]` says an end of tally `i` released it with `success: true`. */
function bookingOf(verdicts: readonly TallyVerdict[], committedEnd: readonly boolean[]): SettlementBooking {
	const count = (verdict: TallyVerdict): number => verdicts.filter((each) => each === verdict).length
	const pending = (verdict: TallyVerdict): boolean => verdict === 'held' || verdict === 'split' || verdict === 'unpromised'
	const pendingCount = verdicts.filter(pending).length
	const pendingProtocolFailure = verdicts.filter((verdict, i) => pending(verdict) && committedEnd[i]).length
	return {
		recordedCount: count('recorded'),
		pendingCount,
		pendingProtocolFailure,
		pendingBothAbsent: pendingCount - pendingProtocolFailure,
		void: count('void'),
		split: count('split'),
		held: count('held'),
		unpromised: count('unpromised'),
		verdicts,
	}
}
