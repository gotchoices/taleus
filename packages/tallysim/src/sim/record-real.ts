/**
 * The **real entity on the record medium** (docs/design.md § Record medium): every tally a real-schema Taleus
 * tally, formed by the two parties' own engines over `taleus-core`'s in-memory strand fabric, and every lift
 * step `taleus-core`'s own lift code over it — route search by `startSearch` / `takeQuery` / `takeAnswers`,
 * settlement one step at a time by `runStep`, value set aside and settled by `tallyHold` in the tally's own rows,
 * the party's settlement state in its portfolio (`PortfolioSettlementStore`). The simulator adds nothing but
 * keys and the medium: what a party records on a tally is a row both replicas validate, and its partner takes
 * it up when the medium carries it there.
 *
 * Node-only (it imports `taleus-core` and Quereus), like the message medium's real entity, and for small
 * networks: each tally is a pair of databases checking every row against the schema.
 *
 * A sim tally maps onto the real one so the two entities agree on what may move: each side's credit limit is
 * the limit it grants, each side's lift bound (its target too, so no reward fee) is that same limit, so a
 * party's room to take value in through lifts is exactly the sim's directed capacity toward it; the setup
 * balance is one opening chit. An unlimited limit becomes {@link UNLIMITED_UNITS}.
 */
import cryptoPlugin from '@optimystic/quereus-plugin-crypto/plugin'
import { ed25519 } from '@noble/curves/ed25519.js'
import { Database, isSqlValue, registerPlugin, type SqlValue } from '@quereus/quereus'
import {
	MemoryFabric,
	PORTFOLIO_ID,
	PortfolioSettlementStore,
	deliveryOn,
	localSigner,
	openTaleus,
	portfolioDeclaration,
	recordDelivery,
	answerableTarget,
	startReverseSearch,
	startReverseSearchFor,
	startSearch,
	takeAnswers,
	takeQuery,
	takeReverseQuery,
	tallyFor,
	tallyHold,
	type Amount,
	type LiftTally,
	type Recorded as CoreRecorded,
	type Result,
	type SearchParty,
	type Taleus,
	type Tally as EngineTally,
} from 'taleus-core'
import draft1Schema from 'taleus-core/schema-text/draft1'
import portfolioSchema from 'taleus-core/schema-text/portfolio'
import { amountsSet, defaultHooks, joiningNonce, runStep, type LiftTerms, type Logger, type Plan, type StepPorts, type UniQuery } from 'tallynet'
import { SeededRandom } from 'tallynet/testing'
import type { BalanceState } from '../capacity.js'
import type { Network, Tally } from '../model.js'
import { simMemberKey, simSecret, simVerifier } from './identity.js'
import { entityName } from './naming.js'
import { RECORD_UNIT, mergedSteps, searchQueryOf, type LiftStep, type RecordParty, type RecordPopulation, type RecordSetup, type Recorded, type SearchSpec, type SearchStep } from './record-entity.js'
import { carriesOnward, holdBehaving, promisedIn, type PromisedLift, type RecordBehaviour } from './record-behaviour.js'
import { acceptsRuleSetOf, seedOf, simFactSigner, simRuleSets, type SimRuleSets, type TallyVerdict } from './settlement-host.js'

/** A lift's terms on one tally: TallyNet's standard terms, units in the tally's own unit. */
type Terms = LiftTerms
type AgentSigner = ReturnType<SearchParty['agentOn']>

const DENOMINATION = RECORD_UNIT.denom
const DIVISOR = RECORD_UNIT.divisor
/** The day every tally dates its rows: the sim's clock runs in ms from 0, and no lift outlives a day. */
const TODAY = '2026-03-02'
const NOW_ISO = `${TODAY}T12:00:00.000Z`
/** When a conditional chit is stale (advisory). */
const EXPIRY = '2026-04-01'
/** An unlimited credit limit, as a whole number the schema can hold. */
export const UNLIMITED_UNITS = 1_000_000_000_000
const CALL_DAYS = 21

/** A Stroc document standing in for a tally contract (canonical DAG-JSON and its true CID), as `taleus-core`'s tests use. */
const CONTRACT_DOCUMENT = {
	cid: 'baguqeeraxb5azc4wbx5uvyaka7ip54fohmbltmwgo7hmbzkskfkmssbxxqga',
	json: '{"author":"test.invalid","language":"en","stroc":"1.0","text":"A contract for tests: it binds nobody.","title":"Test Tally Contract"}',
}

/** Build the real population on the record medium: form every tally between its two parties' engines. */
export async function realRecordPopulation(setup: RecordSetup): Promise<RecordPopulation> {
	const fabric = new MemoryFabric(draft1Schema)
	const ruleSets = simRuleSets()
	const parties: RealRecordParty[] = []
	for (let entity = 0; entity < setup.network.entityCount; entity++) {
		parties.push(await RealRecordParty.open(entity, fabric, ruleSets, setup))
	}
	const cids: string[] = []
	for (const [index, tally] of setup.network.tallies.entries()) {
		cids.push(await formTally(fabric, parties[tally.stock], parties[tally.foil], tally, index))
	}
	if (setup.partnersAnswer) {
		for (const party of parties) await party.recordAnswerableTargets()
	}
	return new RealRecordPopulation(setup.network, parties, cids)
}

class RealRecordPopulation implements RecordPopulation {
	constructor(
		private readonly network: Network,
		private readonly parties: readonly RealRecordParty[],
		private readonly cids: readonly string[],
	) {}

	party(entity: number): RecordParty {
		return this.parties[entity]
	}

	linkIdOf(tally: number): string {
		return this.cids[tally]
	}

	async verdictOf(tally: number, transactionCode: string): Promise<TallyVerdict> {
		const view = this.parties[this.network.tallies[tally].stock].tallyAt(tally)
		const has = async (table: 'PendingLift' | 'Ledger' | 'LiftVoid') =>
			(await view.read(`select 1 from App.${table} where LiftId = ?`, [transactionCode])).length > 0
		if (!(await has('PendingLift'))) return 'unpromised'
		if (await has('Ledger')) return (await has('LiftVoid')) ? 'split' : 'recorded'
		return (await has('LiftVoid')) ? 'void' : 'held'
	}

	async balanceOf(tally: number): Promise<BalanceState> {
		const { stock, stockCreditLimit, foilCreditLimit } = this.network.tallies[tally]
		const [row] = await this.parties[stock].tallyAt(tally).read<{ Balance: number }>('select Balance from App.SettledBalance')
		return { balance: Number(row?.Balance ?? 0), stockCreditLimit, foilCreditLimit }
	}
}

/** One real party: its engine, its agent, its portfolio, and its side of each of its tallies. */
class RealRecordParty implements RecordParty {
	readonly memberKey: string
	private readonly name: string
	private readonly secret: Uint8Array
	private readonly agent: AgentSigner
	private readonly agentKey: string
	/** This party's tallies by sim tally index, and in the order it joined them. */
	private readonly byIndex = new Map<number, LiftTally>()
	private readonly tallies: LiftTally[] = []
	private readonly random: SeededRandom
	private readonly log: Logger
	private readonly search: SearchParty
	/** The queries of the searches this party started: its own start, for a search from the payee's end to join. */
	private readonly searches = new Map<string, UniQuery<Terms>>()
	private readonly behaviour: RecordBehaviour

	private constructor(
		readonly entity: number,
		readonly engine: Taleus,
		private readonly fabric: MemoryFabric,
		private readonly store: PortfolioSettlementStore,
		private readonly ruleSets: SimRuleSets,
		private readonly setup: RecordSetup,
	) {
		this.name = entityName(entity)
		this.secret = simSecret(setup.identitySeed, this.name)
		this.memberKey = simMemberKey(this.secret)
		const agentSecret = simSecret(setup.identitySeed, `${this.name}:agent`)
		this.agentKey = simMemberKey(agentSecret)
		this.agent = { publicKey: this.agentKey, sign: (message) => Promise.resolve(ed25519.sign(message, agentSecret)) }
		this.random = new SeededRandom(seedOf(simSecret(setup.identitySeed, `${this.name}:random`)))
		this.log = (message, ...args) => setup.log(`entity ${this.name}: ${message}`, ...args)
		this.behaviour = setup.behaviourOf?.(entity) ?? 'cooperative'
		this.search = {
			tallies: this.tallies,
			agentOn: () => this.agent,
			memberKey: () => this.memberKey,
			targets: [this.memberKey],
			ownKeys: [this.memberKey],
			now: setup.now,
			today: () => TODAY,
			hooks: { ...defaultHooks<Terms, null>(), acceptsQuery: acceptsRuleSetOf(ruleSets.acceptance, setup.log, this.name) },
			searchOf: (sessionCode) => this.searches.get(sessionCode),
			...(setup.spread ? { spread: setup.spread } : {}),
		}
	}

	static async open(entity: number, fabric: MemoryFabric, ruleSets: SimRuleSets, setup: RecordSetup): Promise<RealRecordParty> {
		const name = entityName(entity)
		const partySecret = simSecret(setup.identitySeed, `${name}:party`)
		let ids = 0
		const engine = await openTaleus({
			store: fabric.provider(name),
			signer: localSigner({ publicKey: simMemberKey(partySecret), secretKey: partySecret }),
			sid: `sid:${name}`,
			now: () => TODAY,
			clock: () => NOW_ISO,
			newId: () => `${name}:${++ids}`,
		})
		const store = new PortfolioSettlementStore({ sql: await portfolioSql(), machine: `${name}-machine`, now: () => new Date(NOW_ISO) })
		return new RealRecordParty(entity, engine, fabric, store, ruleSets, setup)
	}

	/** This party's agent key, which its trading variables on every tally authorize. */
	get agentPublicKey(): string {
		return this.agentKey
	}

	/** Join this party's side of a formed tally to its lift work. */
	async holdTally(index: number, ref: Parameters<Taleus['open']>[0], cid: string, side: 'S' | 'F'): Promise<void> {
		const store = await this.fabric.provider(this.name).open(ref)
		const tally: LiftTally = {
			id: cid,
			side,
			read: (sql, params) => store.query(sql, params),
			write: async (rows) => {
				await store.apply(rows)
			},
		}
		this.byIndex.set(index, tally)
		this.tallies.push(tally)
	}

	tallyAt(index: number): LiftTally {
		const tally = this.byIndex.get(index)
		if (tally === undefined) throw new Error(`entity ${this.name} holds no side of tally ${index}`)
		return tally
	}

	async startSearch(spec: SearchSpec): Promise<SearchStep & { query: UniQuery<unknown> }> {
		const query = searchQueryOf(spec)
		this.searches.set(spec.sessionCode, query)
		const started = await startSearch(this.search, query)
		return { recorded: this.simRecorded(started.recorded), routes: complete(started.routes), query }
	}

	async startReverse(spec: SearchSpec): Promise<SearchStep> {
		return { recorded: this.simRecorded(await startReverseSearch(this.search, searchQueryOf(spec))), routes: [] }
	}

	/** On the payee's behalf, from the payee's answerable target this party holds on `payeeTally` (`partnersAnswer`). */
	async startReverseFor(spec: SearchSpec, payeeTally: number): Promise<SearchStep> {
		const step = await startReverseSearchFor(this.search, searchQueryOf(spec), this.tallyAt(payeeTally))
		return { recorded: this.simRecorded(step.recorded), routes: complete(step.routes) }
	}

	/** Record this party's ID — its member key, paid under that key — as an answerable target on each of its tallies. */
	async recordAnswerableTargets(): Promise<void> {
		for (const tally of this.tallies) {
			await tally.write([
				await answerableTarget({ tallyCid: tally.id, target: this.memberKey, holder: tally.side, memberKey: this.memberKey, at: NOW_ISO, agent: this.agent }),
			])
		}
	}

	async takeReverse(tally: number, sessionCode: string): Promise<SearchStep> {
		const step = await takeReverseQuery(this.search, this.tallyAt(tally), sessionCode)
		return { recorded: this.simRecorded(step.recorded), routes: complete(step.routes) }
	}

	async takeQuery(tally: number, sessionCode: string): Promise<SearchStep> {
		return { recorded: this.simRecorded(await takeQuery(this.search, this.tallyAt(tally), sessionCode)), routes: [] }
	}

	async takeAnswers(tally: number, sessionCode: string): Promise<SearchStep> {
		const step = await takeAnswers(this.search, this.tallyAt(tally), sessionCode)
		return { recorded: this.simRecorded(step.recorded), routes: complete(step.routes) }
	}

	async startLift(plan: Plan<unknown, unknown>, query: UniQuery<unknown>, ttlMs: number): Promise<LiftStep & { transactionCode: string }> {
		let transactionCode: string | undefined
		const step = await this.liftStep(async (node) => {
			transactionCode = (await node.start({ plan, query, payload: null, ttlMs })).transactionCode
		})
		if (transactionCode === undefined) throw new Error(`entity ${this.name}: start returned no lift`)
		return { ...step, transactionCode }
	}

	async takeLift(tally: number, transactionCode: string): Promise<LiftStep> {
		const arrived = await deliveryOn(this.tallyAt(tally), transactionCode)
		return arrived === undefined ? { recorded: [] } : this.liftStep((node) => node.ingest(arrived))
	}

	resume(): Promise<LiftStep> {
		return this.liftStep((node) => node.resume())
	}

	liftsPromised(): Promise<readonly PromisedLift[]> {
		return promisedIn(this.store, this.memberKey)
	}

	async catchUp(): Promise<LiftStep> {
		const steps: LiftStep[] = []
		for (const [index, tally] of this.byIndex) {
			const lifts = await tally.read<{ TransactionCode: string }>('select TransactionCode from App.Lift')
			for (const { TransactionCode } of lifts) steps.push(await this.takeLift(index, TransactionCode))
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

	/** One settlement step: what the node would send is recorded on the tally shared with its recipient. */
	private async liftStep(act: Parameters<typeof runStep<unknown, unknown>>[1]): Promise<LiftStep> {
		const { outgoing, wakeAt } = await runStep(this.stepPorts(), act)
		const recorded: Recorded[] = []
		for (const { delivery, to } of outgoing) {
			const { liftRef } = delivery
			const nonce = joiningNonce(liftRef, this.memberKey, to.key)
			const tally = nonce === undefined ? undefined : tallyFor(this.tallies, liftRef, nonce)
			if (tally === undefined) {
				this.log(`lift ${liftRef.transactionCode}: no tally of ours joins member ${to.key}; delivery not recorded`)
				continue
			}
			if (!carriesOnward(delivery, this.behaviour)) continue
			const before = await liftRowCount(tally, liftRef.transactionCode)
			await recordDelivery(tally, delivery)
			if ((await liftRowCount(tally, liftRef.transactionCode)) > before) {
				recorded.push({ tally: this.indexOf(tally), kind: 'lift', code: liftRef.transactionCode })
			}
		}
		return wakeAt === undefined ? { recorded } : { recorded, wakeAt }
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
			resource: holdBehaving(tallyHold({ tallies: this.tallies, agentOn: () => this.agent, today: () => TODAY, expiryAfter: () => EXPIRY }), this.behaviour),
			payload: null,
			...(this.setup.trace ? { trace: this.setup.trace } : {}),
		}
	}

	/** A search from the payer's end only records queries and answers; a reverse query here is a host bug. */
	private simRecorded(recorded: readonly CoreRecorded[]): Recorded[] {
		return recorded.map((record) => ({ tally: this.indexOf(record.tally), kind: record.kind, code: record.sessionCode }))
	}

	private indexOf(tally: LiftTally): number {
		for (const [index, held] of this.byIndex) if (held === tally) return index
		throw new Error(`entity ${this.name}: tally ${tally.id} is none of its own`)
	}
}

/**
 * Form one tally between its stock and foil parties, the way the two would: invitation, seating, naming,
 * credit, contract, trading variables naming each party's agent, and the opening balance as one chit. Returns
 * the tally's CID, the link id its lift nonces are made from.
 */
async function formTally(fabric: MemoryFabric, stock: RealRecordParty, foil: RealRecordParty, tally: Tally, index: number): Promise<string> {
	const invited = must(await stock.engine.invite({ as: 'stock', denomination: DENOMINATION }), `tally ${index}: invite`)
	const foilTally = must(await foil.engine.accept(invited.ticket), `tally ${index}: accept`)
	const stockTally = await stock.engine.open(invited.ref)
	must(await stockTally.establish(), `tally ${index}: establish`)
	const stockLimit = finiteUnits(tally.stockCreditLimit)
	const foilLimit = finiteUnits(tally.foilCreditLimit)
	must(await stockTally.offerCredit({ limit: chips(stockLimit), callDays: CALL_DAYS }), `tally ${index}: stock credit`)
	must(await foilTally.offerCredit({ limit: chips(foilLimit), callDays: CALL_DAYS }), `tally ${index}: foil credit`)
	must(
		await stockTally.offerContract({ contractCid: CONTRACT_DOCUMENT.cid, documents: [CONTRACT_DOCUMENT], denomination: DENOMINATION, denominationDivisor: DIVISOR }),
		`tally ${index}: contract`,
	)
	must(await foilTally.acceptContract(), `tally ${index}: accept contract`)
	await authorizeAgent(stockTally, stockLimit, stock.agentPublicKey, index)
	await authorizeAgent(foilTally, foilLimit, foil.agentPublicKey, index)
	await openingBalance(stockTally, foilTally, tally.balance, index)
	const [core] = await (await fabric.provider(entityName(stock.entity)).open(invited.ref)).query<{ Cid: string }>('select Cid from App.TallyCore')
	if (core === undefined) throw new Error(`tally ${index}: formed, yet holds no core`)
	await stock.holdTally(index, invited.ref, core.Cid, 'S')
	await foil.holdTally(index, invited.ref, core.Cid, 'F')
	return core.Cid
}

/** A side's trading variables: it will take in up to the credit it grants, free, through its one agent. */
async function authorizeAgent(tally: EngineTally, limit: number, agent: string, index: number): Promise<void> {
	must(await tally.setTradingPolicy({ target: chips(limit), bound: chips(limit), agents: [agent] }), `tally ${index}: trading variables`)
}

/** The setup balance (units the foil owes the stock) as one chit from whichever side owes. */
async function openingBalance(stockTally: EngineTally, foilTally: EngineTally, balance: number, index: number): Promise<void> {
	if (balance === 0) return
	const payer = balance > 0 ? foilTally : stockTally
	must(await payer.pay({ amount: chips(Math.abs(balance)), memo: 'opening balance' }), `tally ${index}: opening balance`)
}

function must<T>(result: Result<T>, what: string): T {
	if (!result.ok) throw new Error(`${what} refused: ${result.refusal.code} (${result.refusal.message})`)
	return result.value
}

const chips = (units: number): Amount => ({ units, denomination: DENOMINATION })

function finiteUnits(limit: number): number {
	if (!Number.isFinite(limit)) return UNLIMITED_UNITS
	if (!Number.isInteger(limit) || limit < 0) throw new Error(`the real entity needs whole, non-negative credit limits, got ${limit}`)
	return limit
}

/** The routes complete for a lift: every party on them set the amount on its incoming tally. */
function complete(routes: readonly Plan<Terms, null>[]): Plan<unknown, unknown>[] {
	return routes.filter((route) => amountsSet(route))
}

/** How many rows of the lift (its core and its facts) the tally holds: a delivery that adds none is not carried. */
async function liftRowCount(tally: LiftTally, transactionCode: string): Promise<number> {
	const [lift] = await tally.read<{ N: number }>('select count(*) as N from App.Lift where TransactionCode = ?', [transactionCode])
	const [facts] = await tally.read<{ N: number }>('select count(*) as N from App.LiftFact where TransactionCode = ?', [transactionCode])
	return Number(lift?.N ?? 0) + Number(facts?.N ?? 0)
}

/** A fresh portfolio database, the schema applied as `taleus` the way the cadre's extension holds it. */
async function portfolioSql(): Promise<ConstructorParameters<typeof PortfolioSettlementStore>[0]['sql']> {
	const db = new Database()
	await registerPlugin(db, cryptoPlugin)
	await db.exec(portfolioDeclaration(portfolioSchema))
	await db.exec(`apply schema ${PORTFOLIO_ID}`)
	return {
		read: async <T>(sql: string, params?: unknown[]): Promise<T[]> => {
			const rows: T[] = []
			for await (const row of db.eval(sql, sqlValues(params))) rows.push(row as T)
			return rows
		},
		exec: async (sql, params) => {
			await db.exec(sql, sqlValues(params))
		},
	}
}

/** Statement parameters as Quereus values; anything else is a caller's bug. */
function sqlValues(params: readonly unknown[] = []): SqlValue[] {
	return params.map((param) => {
		if (!isSqlValue(param)) throw new Error(`not an SQL value: ${typeof param}`)
		return param
	})
}
