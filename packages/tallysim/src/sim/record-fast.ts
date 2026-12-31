/**
 * The **fast entity on the record medium** (docs/design.md § Record medium): each tally is one plain shared
 * record — its balance and credit limits, the route queries and answers recorded on it, each lift's core and
 * facts, the value set aside and its outcome — and each party's steps read and write only the records of its
 * own tallies. Route search runs TallyNet's `considerQuery` / `considerAnswer`; settlement runs one step at a
 * time on a fresh `SettlementNode` ({@link runStep}). Between steps a party keeps only its settlement
 * store and its random stream; nothing of a search or a lift lives in its memory.
 *
 * Terms are TallyNet's standard lift terms (`tallynet/terms`), as the real entity's are: an amount on each tally in
 * its unit (every tally here in {@link RECORD_UNIT}), offered on the way out where the partner has room
 * (`offerOut`) and set on the way back from each party's own charges (`amountsOnReturn`). A party's room to take
 * value in on a tally is the sim's directed capacity toward it, read as MyCHIPs trading variables (`standingOf`):
 * so a route is found here exactly where the message medium's capacity hooks find one. The payee answers for
 * itself (a search reaches it), and the hold sets aside what its own tally's link names.
 */
import { decode } from '@ipld/dag-cbor'
import {
	canonicalEncode,
	MemberTypes,
	considerAnswer,
	considerQuery,
	considerReverse,
	startReverse,
	startReverseFor,
	offerIn,
	offerToPayee,
	type HeldQuery,
	type Match,
	type ReverseStep,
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
	amountsOnReturn,
	amountsSet,
	defaultHooks,
	intakeAt,
	joiningNonce,
	offerOut,
	runStep,
	type Charges,
	type LiftTerms,
	type Standing,
	type StepPorts,
	type StepResult,
} from 'tallynet'
import { MemorySettlementStore, SeededRandom } from 'tallynet/testing'
import { applyLiftToBalance, type BalanceState } from '../capacity.js'
import { simMemberKey, simSecret, simVerifier } from './identity.js'
import { entityName, linkIdForTally } from './naming.js'
import { RECORD_UNIT, mergedSteps, searchQueryOf, type LiftStep, type RecordParty, type RecordPopulation, type RecordSetup, type Recorded, type SearchSpec, type SearchStep } from './record-entity.js'
import { carriesOnward, holdBehaving, promisedIn, type PromisedLift, type RecordBehaviour } from './record-behaviour.js'
import { decodeDelivery, encodeDelivery } from './settlement-transport.js'
import { acceptsRuleSetOf, seedOf, simFactSigner, simRuleSets, type SimRuleSets, type TallyVerdict } from './settlement-host.js'
import { finiteCap } from './terms.js'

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

	/**
	 * `entity`'s standing here as MyCHIPs trading variables: it takes value in up to the credit it grants its partner
	 * (its target and bound both, so free of reward), from its own side of the balance (positive: its partner owes
	 * it). What that lets it take in is exactly the sim's directed capacity toward it. An unlimited grant reads as
	 * room without limit, whatever the balance.
	 */
	standingOf(entity: number): Standing {
		const fromStock = entity === this.stock
		const grant = fromStock ? this.state.stockCreditLimit : this.state.foilCreditLimit
		if (!Number.isFinite(grant)) return { target: finiteCap(grant), bound: finiteCap(grant), reward: 0, balance: 0 }
		return { target: grant, bound: grant, reward: 0, balance: fromStock ? this.state.balance : -this.state.balance }
	}

	/** What `entity` can take in here through lifts: its room as receiver. */
	roomOf(entity: number): number {
		const { free, rewarded } = intakeAt(this.standingOf(entity))
		return free + rewarded
	}

	/** `asker`'s query of the search here, the searcher's way or (`reverse`) the payee's. */
	queryBy(asker: number, sessionCode: string, reverse = false): Query | undefined {
		const text = this.queries.get(`${sessionCode}|${asker}|${reverse ? 'r' : 'f'}`)
		return text === undefined ? undefined : (JSON.parse(text) as Query)
	}

	/** Record `asker`'s query; false when it already recorded one for this search here, that way. */
	recordQuery(asker: number, record: Query, reverse = false): boolean {
		const key = `${record.query.sessionCode}|${asker}|${reverse ? 'r' : 'f'}`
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

	/** Every lift the tally holds. */
	transactionCodes(): string[] {
		return [...this.lifts.keys()]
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
	/** The queries of the searches this party started: its own start, for a search from the payee's end to join. */
	private readonly searches = new Map<string, UniQuery<LiftTerms>>()
	private readonly behaviour: RecordBehaviour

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
		this.hooks = { ...defaultHooks<LiftTerms, unknown>(), acceptsQuery: acceptsRuleSetOf(ruleSets.acceptance, setup.log, this.name) }
		this.behaviour = setup.behaviourOf?.(entity) ?? 'cooperative'
	}

	async startSearch(spec: SearchSpec): Promise<SearchStep & { query: UniQuery<unknown> }> {
		const query = searchQueryOf(spec)
		this.searches.set(spec.sessionCode, query)
		const step = await considerQuery(this.searchPorts(spec.sessionCode), { query, plan: { path: [], members: [] } })
		if (!step.taken) return { ...NO_STEP, query }
		return { recorded: this.recordOnward(step.onward), routes: step.answer, query }
	}

	async startReverse(spec: SearchSpec): Promise<SearchStep> {
		const step = await startReverse(this.searchPorts(spec.sessionCode), searchQueryOf(spec))
		return step.taken ? { recorded: this.recordOnward(step.onward, true), routes: [] } : NO_STEP
	}

	async startReverseFor(spec: SearchSpec, payeeTally: number): Promise<SearchStep> {
		const query = searchQueryOf(spec)
		const landing = query.intents[LIFT_CODE]
		const payee = this.partnerOn(payeeTally)
		const terms = offerToPayee(RECORD_UNIT, landing, this.records[payeeTally].roomOf(payee))
		if (!terms) return NO_STEP
		const match: Match = { member: { types: [MemberTypes.participant, MemberTypes.voter], address: { key: spec.target } } }
		const toPayee = { linkId: linkIdForTally(payeeTally), intents: { [LIFT_CODE]: terms }, payee: match }
		return this.reverseStep(spec.sessionCode, (ports, forward) => startReverseFor(ports, query, toPayee, forward))
	}

	async takeQuery(tally: number, sessionCode: string): Promise<SearchStep> {
		const record = this.records[tally].queryBy(this.partnerOn(tally), sessionCode)
		if (record === undefined) return NO_STEP
		const step = await considerQuery(this.searchPorts(sessionCode), record, linkIdForTally(tally), this.heldBy(sessionCode, true))
		if (!step.taken) return NO_STEP
		return { recorded: [...this.recordAnswer(tally, sessionCode, step.answer), ...this.recordOnward(step.onward)], routes: [] }
	}

	async takeReverse(tally: number, sessionCode: string): Promise<SearchStep> {
		const record = this.records[tally].queryBy(this.partnerOn(tally), sessionCode, true)
		if (record === undefined) return NO_STEP
		return this.reverseStep(sessionCode, (ports, forward) => considerReverse(ports, record, linkIdForTally(tally), forward))
	}

	/**
	 * A reverse step: joined to the searcher's query this party holds (its own start, or one a partner recorded)
	 * and answered on the tally that query came by — at the searcher, the routes come back — or carried upstream.
	 */
	private async reverseStep(
		sessionCode: string,
		take: (ports: SearchPorts<LiftTerms, unknown>, forward: HeldQuery<LiftTerms, unknown>[]) => Promise<ReverseStep<LiftTerms, unknown>>,
	): Promise<SearchStep> {
		const own = this.searches.get(sessionCode)
		const forward = [...(own ? [{ record: { query: own, plan: { path: [], members: [] } } }] : []), ...this.heldBy(sessionCode, false)]
		const step = await take(this.searchPorts(sessionCode), forward)
		if (!step.taken) return NO_STEP
		const recorded: Recorded[] = []
		const routes: Route[] = []
		for (const join of step.joins) {
			const tally = join.linkId === undefined ? undefined : this.own.find((own) => linkIdForTally(own) === join.linkId)
			if (tally === undefined) routes.push(...join.plans.filter((route) => amountsSet(route)))
			else recorded.push(...this.recordAnswer(tally, sessionCode, join.plans))
		}
		return { recorded: [...recorded, ...this.recordOnward(step.onward, true)], routes }
	}

	/** The queries of a search the party's partners recorded on its tallies, one way. */
	private heldBy(sessionCode: string, reverse: boolean): HeldQuery<LiftTerms, unknown>[] {
		return this.own.flatMap((tally) => {
			const record = this.records[tally].queryBy(this.partnerOn(tally), sessionCode, reverse)
			return record ? [{ linkId: linkIdForTally(tally), record }] : []
		})
	}

	async takeAnswers(tally: number, sessionCode: string): Promise<SearchStep> {
		const onward = this.records[tally].queryBy(this.entity, sessionCode)
		if (onward === undefined) return NO_STEP
		const inbound = this.inboundOf(onward)
		const answers = this.records[tally].answersBy(this.partnerOn(tally), sessionCode)
		const step = await considerAnswer(this.searchPorts(sessionCode), onward, answers, inbound === undefined ? undefined : linkIdForTally(inbound))
		if (!step.taken) return NO_STEP
		if (inbound === undefined) return { recorded: [], routes: step.answer.filter((route) => amountsSet(route)) }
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

	liftsPromised(): Promise<readonly PromisedLift[]> {
		return promisedIn(this.store, this.memberKey)
	}

	async catchUp(): Promise<LiftStep> {
		const steps: LiftStep[] = []
		for (const tally of this.own) {
			for (const transactionCode of this.records[tally].transactionCodes()) steps.push(await this.takeLift(tally, transactionCode))
		}
		steps.push(await this.resume())
		return mergedSteps(steps)
	}

	async outcome(transactionCode: string): Promise<string | null | undefined> {
		let outcome: string | null | undefined
		await runStep(this.stepPorts(), async (node) => {
			outcome = await node.outcome(transactionCode)
		})
		return outcome
	}

	/** The search's ports for one step in search `sessionCode`: on the way back, amounts set from this party's own charges. */
	private searchPorts(sessionCode: string): SearchPorts<LiftTerms, unknown> {
		const amounts = amountsOnReturn<unknown>(this.charges(sessionCode))
		const hooks: DiscoveryHooks<LiftTerms, unknown> = {
			...this.hooks,
			annotateReturn: (ctx) => amounts({ plan: ctx.plan, ...(ctx.inboundNonce === undefined ? {} : { inboundNonce: ctx.inboundNonce }) }),
		}
		return {
			hooks,
			hasher: nobleHasher,
			findAddress: this.findAddress(),
			now: this.setup.now,
			ownKeys: [this.memberKey],
			...(this.setup.spread ? { spread: this.setup.spread } : {}),
		}
	}

	/** What this party takes in and charges on each of its tallies, by the tally's nonce in the search: no fees. */
	private charges(sessionCode: string): Charges {
		const nonces = this.own.map((tally) => [makeNonce(sessionCode, linkIdForTally(tally)), tally] as const)
		return {
			intake: new Map(nonces.map(([nonce, tally]) => [nonce, intakeAt(this.records[tally].standingOf(this.entity))])),
			clutch: new Map(nonces.map(([nonce]) => [nonce, 0])),
		}
	}

	/**
	 * This party in a search: itself (the payee votes), whether it is the target, and its candidate tallies — the
	 * searcher's way, each its partner has room on; the payee's way (`reverse`, given over `linkId`), each it has
	 * room to take value in on, the payee itself only those it has room on for the landing amount.
	 */
	private findAddress(): FindAddressFunc<LiftTerms, unknown> {
		return (query, linkId, direction) => {
			const isTarget = query.target.address.key === this.memberKey
			const types = isTarget ? [MemberTypes.participant, MemberTypes.voter] : [MemberTypes.participant]
			const landing = query.intents[LIFT_CODE]
			const reverse = direction === 'reverse'
			const candidates = this.own.flatMap((tally) => {
				const id = linkIdForTally(tally)
				if (reverse && id === linkId) return []
				const terms = !landing ? undefined : reverse ? this.offerUpstream(tally, landing, linkId) : offerOut(RECORD_UNIT, landing, RECORD_UNIT, this.records[tally].roomOf(this.partnerOn(tally)))
				return terms ? [{ id, intents: { [LIFT_CODE]: terms } }] : []
			})
			const peerMatch = reverse || !this.setup.partnersAnswer ? [] : this.answeringFor(query.target.address.key, candidates)
			return Promise.resolve({ self: { member: { types, address: { key: this.memberKey } } }, selfIsMatch: isTarget && !reverse, peerMatch, candidates })
		}
	}

	/**
	 * Where every party recorded its ID with its partners: each offered tally whose partner is the target, answered for
	 * here as the payee (in the landing unit, the payee its partner's member key).
	 */
	private answeringFor(target: string, candidates: readonly { id: string; intents: Record<string, LiftTerms> }[]): { match: Match; link: { id: string; intents: Record<string, LiftTerms> } }[] {
		return candidates.flatMap((candidate) => {
			const tally = this.own.find((own) => linkIdForTally(own) === candidate.id)
			if (tally === undefined || this.partnerKey(tally) !== target) return []
			return [{ match: { member: { types: [MemberTypes.participant, MemberTypes.voter], address: { key: target } } }, link: candidate }]
		})
	}

	/** What this party offers to take value in on over `tally` on a search from the payee's end, giving it on `outLinkId` (none at the payee). */
	private offerUpstream(tally: number, landing: LiftTerms, outLinkId: string | undefined): LiftTerms | undefined {
		const room = this.records[tally].roomOf(this.entity)
		return outLinkId === undefined ? offerToPayee(RECORD_UNIT, landing, room) : offerIn(RECORD_UNIT, RECORD_UNIT, room)
	}

	/** Record each onward query on a tally that carries none of this search from this party yet, that way. */
	private recordOnward(onward: readonly OnwardQuery<LiftTerms, unknown>[], reverse = false): Recorded[] {
		const recorded: Recorded[] = []
		for (const { linkId, record } of onward) {
			const tally = this.own.find((own) => linkIdForTally(own) === linkId)
			if (tally === undefined || !this.records[tally].recordQuery(this.entity, record, reverse)) continue
			recorded.push({ tally, kind: reverse ? 'reverse' : 'query', code: record.query.sessionCode })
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

	/** The key the partner on `tally` is paid under: the one it recorded with its ID on the tally they share. */
	private partnerKey(tally: number): string {
		return simMemberKey(simSecret(this.setup.identitySeed, entityName(this.partnerOn(tally))))
	}

	private partnerOn(tally: number): number {
		const record = this.records[tally]
		return record.stock === this.entity ? record.foil : record.stock
	}

	/** One settlement step: what the node would send is recorded on the tally shared with its recipient. */
	private async liftStep(act: Parameters<typeof runStep<unknown, unknown>>[1]): Promise<LiftStep> {
		return this.recordOutgoing(await runStep(this.stepPorts(), act))
	}

	private recordOutgoing(result: StepResult): LiftStep {
		const recorded: Recorded[] = []
		for (const { delivery, to } of result.outgoing) {
			const { liftRef } = delivery
			const nonce = joiningNonce(liftRef, this.memberKey, to.key)
			const tally = nonce === undefined ? undefined : this.tallyOfNonce(liftRef.sessionCode, nonce)
			if (tally === undefined) {
				this.log(`lift ${liftRef.transactionCode}: no tally of ours joins member ${to.key}; delivery not recorded`)
				continue
			}
			if (!carriesOnward(delivery, this.behaviour)) continue
			if (this.records[tally].recordDelivery(delivery)) recorded.push({ tally, kind: 'lift', code: liftRef.transactionCode })
		}
		return result.wakeAt === undefined ? { recorded } : { recorded, wakeAt: result.wakeAt }
	}

	private stepPorts(): StepPorts<unknown, unknown> {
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
		}
	}

	/** The value port over this party's tally records: set aside where it gives, record each tally's outcome. */
	private hold(): TrxParticipantResource<unknown, unknown> {
		return holdBehaving(this.cooperativeHold(), this.behaviour)
	}

	private cooperativeHold(): TrxParticipantResource<unknown, unknown> {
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

/** The units a route moves on a link, from its `L` terms; a link without them is malformed. */
function amountOf(intents: Readonly<Record<string, unknown>>): number {
	const terms = intents[LIFT_CODE]
	const amount = typeof terms === 'object' && terms !== null && 'units' in terms ? terms.units : undefined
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
