/**
 * The **fast entity on the record medium** (docs/design.md § Record medium): each tally is one plain shared
 * record — its balance and credit limits, the route queries and answers recorded on it, each lift's core and
 * facts, the value set aside and its outcome — and each party's steps read and write only the records of its
 * own tallies. Route search runs TallyNet's `considerQuery` / `considerAnswer`; settlement runs one step at a
 * time on a fresh `SettlementNode` ({@link runRecordStep}). Between steps a party keeps only its settlement
 * store and its random stream; nothing of a search or a lift lives in its memory.
 *
 * Terms are the message medium's capacity terms (`terms.ts`), so a route is found here exactly where the
 * capacity hooks allow one there. The payee answers for itself (a search reaches it), and the amount a route
 * moves rides on every link's terms, so the hold sets aside what its own tally's link names.
 */
import { decode } from '@ipld/dag-cbor'
import {
	DEFAULT_CONSENSUS_METHOD,
	canonicalEncode,
	MemberTypes,
	considerAnswer,
	considerQuery,
	makeNonce,
	nobleHasher,
	planKey,
	type DigestValue,
	type DiscoveryHooks,
	type FactDelivery,
	type FindAddressFunc,
	type Logger,
	type OnwardQuery,
	type Plan,
	type ProofFact,
	type ResourceContext,
	type RouteQuery,
	type SearchPorts,
	type TrxParticipantResource,
	type UniQuery,
} from 'tallynet'
import { MemorySettlementStore, SeededRandom } from 'tallynet/testing'
import { applyLiftToBalance, capFoilToStock, capStockToFoil, type BalanceState } from '../capacity.js'
import { simMemberKey, simSecret, simVerifier } from './identity.js'
import { entityName, linkIdForTally } from './naming.js'
import type { LiftStep, RecordParty, RecordPopulation, RecordSetup, Recorded, SearchSpec, SearchStep } from './record-entity.js'
import { joiningNonce, runRecordStep, type RecordStepPorts, type RecordStepResult } from './record-step.js'
import { decodeDelivery, encodeDelivery } from './settlement-transport.js'
import { acceptsRuleSetOf, seedOf, simFactSigner, simRuleSets, type SimRuleSets, type TallyVerdict } from './settlement-host.js'
import { finiteCap, makeCapacityHooks, type LiftTerms } from './terms.js'

type Route = Plan<LiftTerms, unknown>
type Query = RouteQuery<LiftTerms, unknown>

const LIFT_CODE = 'L'
const NO_STEP: SearchStep = { recorded: [], routes: [] }

/** Build the fast population on the record medium: one shared record per tally, one party per entity. */
export function fastRecordPopulation(setup: RecordSetup): RecordPopulation {
	const network = setup.network
	const records = network.tallies.map((tally) => new FastTallyRecord(tally.stock, tally.foil, { ...tally }))
	const incident: number[][] = Array.from({ length: network.entityCount }, () => [])
	network.tallies.forEach((tally, index) => {
		incident[tally.stock].push(index)
		if (tally.foil !== tally.stock) incident[tally.foil].push(index)
	})
	const ruleSets = simRuleSets()
	const parties = incident.map((own, entity) => new FastRecordParty(entity, own, records, ruleSets, setup))
	return {
		party: (entity) => parties[entity],
		linkIdOf: linkIdForTally,
		verdictOf: (tally, transactionCode) => Promise.resolve(records[tally].verdictOf(transactionCode)),
		balanceOf: (tally) => Promise.resolve(records[tally].balance()),
	}
}

/** What a tally's record holds of one lift's value: who set it aside, how much, and what became of it. */
interface ValueHeld {
	readonly giver: number
	readonly amount: number
	outcome?: 'lift' | 'void'
	/** Each end's release, by entity. */
	readonly releases: Map<number, boolean>
}

/**
 * One tally's shared record, written by both partners. Every value is stored encoded (JSON for search
 * records, DAG-CBOR for lift deliveries) and decoded on reading, so no object reference passes between
 * parties through it.
 */
class FastTallyRecord {
	/** Route queries by `session|asker`, never changed once recorded. */
	private readonly queries = new Map<string, string>()
	/** Route answers by `session|answerer`, appended. */
	private readonly answers = new Map<string, string[]>()
	/** Lift cores and facts by transaction code: the core once, each fact once (keyed by its signature). */
	private readonly lifts = new Map<string, { core: Uint8Array; facts: Map<string, Uint8Array> }>()
	private readonly values = new Map<string, ValueHeld>()

	constructor(
		readonly stock: number,
		readonly foil: number,
		private readonly state: BalanceState,
	) {}

	balance(): BalanceState {
		return { balance: this.state.balance, stockCreditLimit: this.state.stockCreditLimit, foilCreditLimit: this.state.foilCreditLimit }
	}

	/** Directed capacity for value flowing from `entity` to its partner here. */
	capacityFrom(entity: number): { capFwd: number; capBack: number } {
		const fromStock = entity === this.stock
		const stockToFoil = finiteCap(capStockToFoil(this.state))
		const foilToStock = finiteCap(capFoilToStock(this.state))
		return fromStock ? { capFwd: stockToFoil, capBack: foilToStock } : { capFwd: foilToStock, capBack: stockToFoil }
	}

	queryBy(asker: number, sessionCode: string): Query | undefined {
		const text = this.queries.get(`${sessionCode}|${asker}`)
		return text === undefined ? undefined : (JSON.parse(text) as Query)
	}

	/** Record `asker`'s query; false when it already recorded one for this search here. */
	recordQuery(asker: number, record: Query): boolean {
		const key = `${record.query.sessionCode}|${asker}`
		if (this.queries.has(key)) return false
		this.queries.set(key, JSON.stringify(record))
		return true
	}

	answersBy(answerer: number, sessionCode: string): Route[] {
		return (this.answers.get(`${sessionCode}|${answerer}`) ?? []).flatMap((text) => JSON.parse(text) as Route[])
	}

	/** Append the routes `answerer` has not answered with here yet; false when none is new. */
	recordAnswer(answerer: number, sessionCode: string, routes: readonly Route[]): boolean {
		const given = new Set(this.answersBy(answerer, sessionCode).map((route) => planKey(route)))
		const fresh = routes.filter((route) => !given.has(planKey(route)))
		if (fresh.length === 0) return false
		const key = `${sessionCode}|${answerer}`
		this.answers.set(key, [...(this.answers.get(key) ?? []), JSON.stringify(fresh)])
		return true
	}

	/** Record a delivery's core (once) and each fact not held yet; false when nothing was new. */
	recordDelivery(delivery: FactDelivery): boolean {
		const code = delivery.liftRef.transactionCode
		let lift = this.lifts.get(code)
		let changed = false
		if (lift === undefined) {
			lift = { core: encodeDelivery({ liftRef: delivery.liftRef, facts: [] }), facts: new Map() }
			this.lifts.set(code, lift)
			changed = true
		}
		for (const fact of delivery.facts) {
			if (lift.facts.has(fact.sig)) continue
			lift.facts.set(fact.sig, encodeFact(fact))
			changed = true
		}
		return changed
	}

	/** What the tally holds of a lift, as one delivery to take in. */
	deliveryOf(transactionCode: string): FactDelivery | undefined {
		const lift = this.lifts.get(transactionCode)
		if (lift === undefined) return undefined
		const { liftRef } = decodeDelivery(lift.core)
		return { liftRef, facts: [...lift.facts.values()].map(decodeFact) }
	}

	/** `giver` sets `amount` aside for the lift; once only. */
	setAside(transactionCode: string, giver: number, amount: number): void {
		if (!this.values.has(transactionCode)) this.values.set(transactionCode, { giver, amount, releases: new Map() })
	}

	/**
	 * An end records the lift's outcome here. The first outcome recorded stands and moves the value on a
	 * lift; a later one is kept only as that end's release, so a disagreement shows as a split.
	 */
	release(transactionCode: string, end: number, success: boolean): void {
		const held = this.values.get(transactionCode)
		if (held === undefined) return // nothing set aside here: nothing to settle or release
		if (!held.releases.has(end)) held.releases.set(end, success)
		if (held.outcome !== undefined) return
		held.outcome = success ? 'lift' : 'void'
		if (success) applyLiftToBalance(this.state, held.giver === this.stock, held.amount)
	}

	verdictOf(transactionCode: string): TallyVerdict {
		const held = this.values.get(transactionCode)
		if (held === undefined) return 'unpromised'
		if (held.outcome === undefined) return 'held'
		if ([...held.releases.values()].some((success) => success !== (held.outcome === 'lift'))) return 'split'
		return held.outcome === 'lift' ? 'recorded' : 'void'
	}
}

/** One fast party: its own tallies' records, its settlement store and its random stream. */
class FastRecordParty implements RecordParty {
	readonly memberKey: string
	private readonly name: string
	private readonly secret: Uint8Array
	private readonly store = new MemorySettlementStore()
	private readonly random: SeededRandom
	private readonly hooks: DiscoveryHooks<LiftTerms, unknown>
	private readonly log: Logger

	constructor(
		readonly entity: number,
		/** This party's tally indices, in tally order. */
		private readonly own: readonly number[],
		private readonly records: readonly FastTallyRecord[],
		private readonly ruleSets: SimRuleSets,
		private readonly setup: RecordSetup,
	) {
		this.name = entityName(entity)
		this.secret = simSecret(setup.identitySeed, this.name)
		this.memberKey = simMemberKey(this.secret)
		this.random = new SeededRandom(seedOf(simSecret(setup.identitySeed, `${this.name}:random`)))
		this.log = (message, ...args) => setup.log(`entity ${this.name}: ${message}`, ...args)
		this.hooks = searchHooks(acceptsRuleSetOf(ruleSets.acceptance, setup.log, this.name))
	}

	async startSearch(spec: SearchSpec): Promise<SearchStep & { query: UniQuery<unknown> }> {
		const query: UniQuery<LiftTerms> = {
			target: { address: { key: spec.target } },
			sessionCode: spec.sessionCode,
			intents: { [LIFT_CODE]: { capFwd: 0, capBack: 0, amount: spec.amount } },
			maxDepth: spec.maxDepth,
			method: DEFAULT_CONSENSUS_METHOD,
			ruleSet: spec.ruleSet,
			ruleSetValues: spec.ruleSetValues,
			ttlMs: spec.ttlMs,
		}
		const step = await considerQuery(this.searchPorts(), { query, plan: { path: [], members: [] } })
		if (!step.taken) return { ...NO_STEP, query }
		return { recorded: this.recordOnward(step.onward), routes: step.answer, query }
	}

	async takeQuery(tally: number, sessionCode: string): Promise<SearchStep> {
		const record = this.records[tally].queryBy(this.partnerOn(tally), sessionCode)
		if (record === undefined) return NO_STEP
		const step = await considerQuery(this.searchPorts(), record, linkIdForTally(tally))
		if (!step.taken) return NO_STEP
		return { recorded: [...this.recordAnswer(tally, sessionCode, step.answer), ...this.recordOnward(step.onward)], routes: [] }
	}

	async takeAnswers(tally: number, sessionCode: string): Promise<SearchStep> {
		const onward = this.records[tally].queryBy(this.entity, sessionCode)
		if (onward === undefined) return NO_STEP
		const inbound = this.inboundOf(onward)
		const answers = this.records[tally].answersBy(this.partnerOn(tally), sessionCode)
		const step = await considerAnswer(this.searchPorts(), onward, answers, inbound === undefined ? undefined : linkIdForTally(inbound))
		if (!step.taken) return NO_STEP
		if (inbound === undefined) return { recorded: [], routes: step.answer }
		return { recorded: this.recordAnswer(inbound, sessionCode, step.answer), routes: [] }
	}

	async startLift(plan: Plan<unknown, unknown>, query: UniQuery<unknown>, ttlMs: number): Promise<LiftStep & { transactionCode: string }> {
		let transactionCode: string | undefined
		const step = await this.liftStep(async (node) => {
			transactionCode = (await node.start({ plan, query, ttlMs })).transactionCode
		})
		if (transactionCode === undefined) throw new Error(`entity ${this.name}: start returned no lift`)
		return { ...step, transactionCode }
	}

	takeLift(tally: number, transactionCode: string): Promise<LiftStep> {
		const delivery = this.records[tally].deliveryOf(transactionCode)
		return delivery === undefined ? Promise.resolve({ recorded: [] }) : this.liftStep((node) => node.ingest(delivery))
	}

	resume(): Promise<LiftStep> {
		return this.liftStep((node) => node.resume())
	}

	async outcome(transactionCode: string): Promise<string | null | undefined> {
		let outcome: string | null | undefined
		await runRecordStep(this.stepPorts(), async (node) => {
			outcome = await node.outcome(transactionCode)
		})
		return outcome
	}

	private searchPorts(): SearchPorts<LiftTerms, unknown> {
		return { hooks: this.hooks, hasher: nobleHasher, findAddress: this.findAddress(), now: this.setup.now, ownKeys: [this.memberKey] }
	}

	/** This party in a search: itself (the payee votes), whether it is the target, and each of its tallies with its capacity. */
	private findAddress(): FindAddressFunc<LiftTerms, unknown> {
		return (query) => {
			const isTarget = query.target.address.key === this.memberKey
			const types = isTarget ? [MemberTypes.participant, MemberTypes.voter] : [MemberTypes.participant]
			return Promise.resolve({
				self: { member: { types, address: { key: this.memberKey } } },
				selfIsMatch: isTarget,
				peerMatch: [],
				candidates: this.own.map((tally) => ({
					id: linkIdForTally(tally),
					intents: { [LIFT_CODE]: { ...this.records[tally].capacityFrom(this.entity), amount: 0 } },
				})),
			})
		}
	}

	/** Record each onward query on a tally that carries none of this search from this party yet. */
	private recordOnward(onward: readonly OnwardQuery<LiftTerms, unknown>[]): Recorded[] {
		const recorded: Recorded[] = []
		for (const { linkId, record } of onward) {
			const tally = this.own.find((own) => linkIdForTally(own) === linkId)
			if (tally === undefined || !this.records[tally].recordQuery(this.entity, record)) continue
			recorded.push({ tally, kind: 'query', code: record.query.sessionCode })
		}
		return recorded
	}

	private recordAnswer(tally: number, sessionCode: string, routes: readonly Route[]): Recorded[] {
		return this.records[tally].recordAnswer(this.entity, sessionCode, routes) ? [{ tally, kind: 'answer', code: sessionCode }] : []
	}

	/** The tally this party's own query was spread from: the one whose nonce precedes it on the route. */
	private inboundOf(onward: Query): number | undefined {
		const path = onward.plan.path
		if (path.length < 2) return undefined
		const nonce = path[path.length - 2].nonce
		return this.tallyOfNonce(onward.query.sessionCode, nonce)
	}

	private tallyOfNonce(sessionCode: string, nonce: string): number | undefined {
		return this.own.find((tally) => makeNonce(sessionCode, linkIdForTally(tally)) === nonce)
	}

	private partnerOn(tally: number): number {
		const record = this.records[tally]
		return record.stock === this.entity ? record.foil : record.stock
	}

	/** One settlement step: what the node would send is recorded on the tally shared with its recipient. */
	private async liftStep(act: Parameters<typeof runRecordStep>[1]): Promise<LiftStep> {
		return this.recordOutgoing(await runRecordStep(this.stepPorts(), act))
	}

	private recordOutgoing(result: RecordStepResult): LiftStep {
		const recorded: Recorded[] = []
		for (const { delivery, to } of result.outgoing) {
			const { liftRef } = delivery
			const nonce = joiningNonce(liftRef, this.memberKey, to.key)
			const tally = nonce === undefined ? undefined : this.tallyOfNonce(liftRef.sessionCode, nonce)
			if (tally === undefined) {
				this.log(`lift ${liftRef.transactionCode}: no tally of ours joins member ${to.key}; delivery not recorded`)
				continue
			}
			if (this.records[tally].recordDelivery(delivery)) recorded.push({ tally, kind: 'lift', code: liftRef.transactionCode })
		}
		return result.wakeAt === undefined ? { recorded } : { recorded, wakeAt: result.wakeAt }
	}

	private stepPorts(): RecordStepPorts {
		const memberKey = this.memberKey
		return {
			now: this.setup.now,
			nodeId: this.name,
			selfIn: (liftRef) => Promise.resolve(liftRef.topology.members.some((member) => member.address.key === memberKey) ? { key: memberKey } : undefined),
			signer: simFactSigner(memberKey, this.secret, this.log),
			verifier: simVerifier,
			store: this.store,
			random: this.random,
			registry: this.ruleSets.registry,
			resolver: this.ruleSets.resolver,
			log: this.log,
			resource: this.hold(),
			payload: null,
			...(this.setup.trace ? { trace: this.setup.trace } : {}),
			...(this.setup.recoveryGiveupMs !== undefined ? { recoveryGiveupMs: this.setup.recoveryGiveupMs } : {}),
		}
	}

	/** The value port over this party's tally records: set aside where it gives, record each tally's outcome. */
	private hold(): TrxParticipantResource<unknown, unknown> {
		return {
			promise: (ctx) => {
				for (const link of ctx.outLinks) {
					const tally = this.tallyOfNonce(ctx.record.sessionCode, link.nonce)
					if (tally !== undefined) this.records[tally].setAside(ctx.record.transactionCode, this.entity, amountOf(link.intents))
				}
			},
			release: (ctx: ResourceContext<unknown, unknown> & { success: boolean }) => {
				const link = ctx.outLinks[0] ?? ctx.inLinks[0]
				const tally = link === undefined ? undefined : this.tallyOfNonce(ctx.record.sessionCode, link.nonce)
				if (tally !== undefined) this.records[tally].release(ctx.record.transactionCode, this.entity, ctx.success)
			},
		}
	}
}

/**
 * The capacity hooks, gated by the rule-set acceptance policy, with the query's amount stamped onto every link
 * a party offers: the value port reads what a lift moves on a tally from that tally's link.
 */
function searchHooks(acceptsQuery: (query: UniQuery<LiftTerms>) => boolean): DiscoveryHooks<LiftTerms, unknown> {
	const base = makeCapacityHooks()
	return {
		...base,
		acceptsQuery,
		negotiateIntent: (ctx) => {
			const terms = base.negotiateIntent(ctx)
			return terms === undefined ? undefined : { ...terms, amount: ctx.query.intents[ctx.code].amount }
		},
	}
}

/** The amount a route moves on a link, from its `L` terms; a link without one is malformed. */
function amountOf(intents: Readonly<Record<string, unknown>>): number {
	const terms = intents[LIFT_CODE]
	const amount = typeof terms === 'object' && terms !== null && 'amount' in terms ? terms.amount : undefined
	if (typeof amount !== 'number' || !Number.isInteger(amount) || amount <= 0) {
		throw new Error(`a lift's route names no amount for this tally: ${JSON.stringify(intents)}`)
	}
	return amount
}

/** A fact as canonical DAG-CBOR; `ProofFact`'s interfaces do not meet `DigestValue`'s index signature, hence the cast. */
function encodeFact(fact: ProofFact): Uint8Array {
	return canonicalEncode(fact as unknown as DigestValue)
}

function decodeFact(bytes: Uint8Array): ProofFact {
	return decode<ProofFact>(bytes)
}
