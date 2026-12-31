import { ed25519 } from '@noble/curves/ed25519.js'
import {
	DEFAULT_CONSENSUS_METHOD,
	MapDriverRegistry,
	catalogResolver,
	cidOf,
	generate,
	makeNonce,
	payeeDecidesDriver,
	payeeDecidesRuleSet,
	proofFactPreimage,
	repairableReleaseDriver,
	repairableReleaseRuleSet,
	runStep,
	type Driver,
	type StepPorts,
	type LiftRef,
} from 'tallynet'
import { Database } from '@quereus/quereus'
import { PORTFOLIO_ID } from '../api/portfolio.js'
import { toText } from '../crypto/digest.js'
import { readSchema } from '../store/schema-node.js'
import { applySchema, databaseSql, registerCrypto } from '../store/strand.js'
import { newKey, type KeyPairText } from '../store/identity.js'
import { newParty, type Party } from '../store/test-harness.js'
import { quotesFrom, type Price } from '../api/prices.js'
import { answerableTarget, keyAgent } from '../tally/lifts.js'
import { answerReadyToPay, decodeInvoice, encodeInvoice, invoiceRecordValue, invoiceRows, mintInvoiceId, type IssuedInvoice } from './invoice.js'
import { TODAY, trading, type TradingTally } from '../tally/test-harness.js'
import { publishTradingVariables } from '../tally/trading.js'
import type { Quote } from './amounts.js'
import { NotAnAgent } from './agents.js'
import { tallyHold } from './hold.js'
import { routesFound, startReverseSearch, startReverseSearchFor, startSearch, takeAnswers, takeQuery, takeReverseQuery, type Recorded, type SearchParty } from './search.js'
import { PortfolioSettlementStore } from './settlement-store.js'
import { deliveryOn, recordDelivery, tallyFor, type LiftTally } from './tally.js'

/*
 * A lift whose only medium is the tallies: A pays C through B, over two real-schema tallies (A–B and
 * B–C), each party's settlement state in its portfolio. What a party's settlement node would send to a partner is recorded on the tally the two
 * share, and reaches the partner as its next step; value is set aside and settled in the tallies'
 * own rows. Every step runs on a node built for it alone.
 */

const TTL_MS = 600_000
const UNITS = 5000

interface LiftParty {
	readonly party: Party
	/** Its one agent key, named in its trading variables on each of its tallies. */
	readonly agent: KeyPairText
	/** Its per-lift key for this lift (the key the lift's core names for it). */
	readonly liftSecret: Uint8Array
	readonly liftKey: string
	readonly tallies: LiftTally[]
	/** Its settlement store, in its portfolio. */
	readonly store: PortfolioSettlementStore
	/** Its rates between units, from its signed prices, where it has any. */
	quote?: Quote
	/** An ID it hands payers: it names the party, and never signs. */
	readonly publicId: string
}

async function liftParty(label: string): Promise<LiftParty> {
	const liftSecret = ed25519.utils.randomSecretKey()
	const database = new Database()
	await registerCrypto(database)
	await applySchema(database, PORTFOLIO_ID, readSchema('portfolio'))
	return {
		party: newParty(label),
		agent: newKey(),
		liftSecret,
		liftKey: toText(ed25519.getPublicKey(liftSecret)),
		publicId: newKey().publicKey,
		tallies: [],
		store: new PortfolioSettlementStore({ sql: databaseSql(database), machine: `${label}-machine` }),
	}
}

/** A tally between two lift parties, each seeing it through its own replica. */
type Limits = { target?: number; bound?: number; reward?: number; clutch?: number }

async function tallyBetween(stock: LiftParty, foil: LiftParty, unit?: { denomination: string; divisor: number }, limits: Limits = {}): Promise<TradingTally> {
	const t = await trading({ parties: { jan: stock.party, sam: foil.party }, agentKeys: { jan: stock.agent, sam: foil.agent }, ...(unit ? { unit } : {}) })
	await t.tally.propose(t.authorizeAgents({ bound: 2 * UNITS, ...limits }))
	for (const [p, side] of [
		[stock, 'S'],
		[foil, 'F'],
	] as const) {
		p.tallies.push({
			id: t.cid,
			side,
			read: (sql, params) => t.tally.sees(p.party, sql, params),
			write: rows => t.tally.propose(rows),
		})
	}
	return t
}

const LATENCY_MS = 100
const AT = '2026-03-02T12:00:00.000Z'
/** Each case runs a world of real-schema tallies: seconds, more under a loaded run. */
const WORLD_TIMEOUT_MS = 30_000

class World {
	now = 0
	private readonly queue: { at: number; run: () => Promise<void> }[] = []

	constructor(
		readonly parties: readonly LiftParty[],
		readonly ruleSet: string,
		private readonly driverFor: (p: LiftParty) => Driver<unknown, unknown>,
	) {}

	ports(p: LiftParty): StepPorts<unknown, unknown> {
		const registry = new MapDriverRegistry<unknown, unknown>()
		registry.register(this.ruleSet, this.driverFor(p))
		return {
			now: () => this.now,
			nodeId: p.liftKey,
			selfIn: ref => Promise.resolve(ref.topology.members.find(m => m.address.key === p.liftKey)?.address),
			signer: {
				sign: (ref, fact, keyClass) =>
					Promise.resolve(
						fact.signer === p.liftKey && keyClass === 'routine'
							? { fact, sig: toText(ed25519.sign(proofFactPreimage(ref, fact), p.liftSecret)) }
							: undefined,
					),
			},
			verifier: {
				verify: (publicKey, digest, signature) => {
					try {
						return ed25519.verify(signature, digest, publicKey)
					} catch {
						return false
					}
				},
			},
			store: p.store,
			registry,
			resolver: catalogResolver(),
			resource: tallyHold({
				tallies: p.tallies,
				agentOn: () => keyAgent(p.agent),
				today: () => TODAY,
				expiryAfter: () => '2026-04-01',
				...(p.quote ? { quote: p.quote } : {}),
			}),
		}
	}

	/**
	 * One step for `p`. What it would send to a partner is recorded on their tally and wakes the
	 * partner; a deadline it set wakes `p` itself then.
	 */
	async step(p: LiftParty, act: Parameters<typeof runStep<unknown, unknown>>[1]): Promise<void> {
		const { outgoing, wakeAt } = await runStep(this.ports(p), act)
		for (const { delivery, to } of outgoing) {
			const nonce = Object.entries(delivery.liftRef.topology.links).find(
				([, link]) => (link.source === p.liftKey && link.target === to.key) || (link.target === p.liftKey && link.source === to.key),
			)?.[0]
			const tally = nonce && tallyFor(p.tallies, delivery.liftRef, nonce)
			if (!tally) continue
			await recordDelivery(tally, delivery)
			const partner = this.parties.find(q => q.liftKey === to.key)!
			const theirs = partner.tallies.find(t => t.id === tally.id)!
			this.later(this.now + LATENCY_MS, async () => {
				const arrived = await deliveryOn(theirs, delivery.liftRef.transactionCode)
				if (arrived) await this.step(partner, node => node.ingest(arrived))
			})
		}
		// One lift here, so a wake-up resumes all of the party's lifts.
		if (wakeAt !== undefined) this.later(wakeAt, () => this.step(p, node => node.resume()))
	}

	later(at: number, run: () => Promise<void>): void {
		this.queue.push({ at, run })
		this.queue.sort((x, y) => x.at - y.at)
	}

	/** Run queued work in time order until none is left or `until` is reached. */
	async runUntil(until: number): Promise<void> {
		while (this.queue.length > 0 && this.queue[0].at <= until) {
			const next = this.queue.shift()!
			this.now = Math.max(this.now, next.at)
			await next.run()
		}
		this.now = Math.max(this.now, until)
	}

	async outcome(p: LiftParty, tx: string): Promise<string | null | undefined> {
		let result: string | null | undefined
		await runStep(this.ports(p), async node => {
			result = await node.outcome(tx)
		})
		return result
	}
}

async function start(world: World, a: LiftParty, b: LiftParty, c: LiftParty, ab: TradingTally, bc: TradingTally, values: Record<string, number> = {}): Promise<LiftRef> {
	const sessionCode = generate(TTL_MS, { now: world.now })
	const terms = { L: { units: UNITS, denom: 'CHIP', divisor: 1 } }
	let started: LiftRef | undefined
	await world.step(a, async node => {
		started = await node.start({
			plan: {
				members: [
					{ types: ['P'], address: { key: a.liftKey } },
					{ types: ['P'], address: { key: b.liftKey } },
					{ types: ['P', 'V'], address: { key: c.liftKey } },
				],
				path: [
					{ nonce: makeNonce(sessionCode, ab.cid), intents: terms },
					{ nonce: makeNonce(sessionCode, bc.cid), intents: terms },
				],
			},
			query: {
				target: { address: { key: c.liftKey } },
				sessionCode,
				intents: {},
				maxDepth: 3,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: values,
				ttlMs: TTL_MS,
			},
			payload: null,
			linksRoot: '',
			ttlMs: TTL_MS,
		})
	})
	return started!
}

describe('a lift whose only medium is the tallies', () => {
	it('A pays C through B: each tally sets the value aside, then settles it, and every party reads commit', async () => {
		const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
		const ab = await tallyBetween(a, b)
		const bc = await tallyBetween(b, c)
		const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
		const lift = await start(world, a, b, c, ab, bc)
		await world.runUntil(60_000)

		const tx = lift.transactionCode
		for (const p of [a, b, c]) expect(await world.outcome(p, tx)).toBe('commit')
		// On each tally the giver (its stock side) set 5000 aside, and it is now settled as a lift chit.
		for (const [t, giver] of [
			[ab, a],
			[bc, b],
		] as const) {
			await expect(t.tally.sees(giver.party, "select Issuer, Units, Kind from App.Ledger where Kind = 'lift'")).resolves.toEqual([
				{ Issuer: 'S', Units: UNITS, Kind: 'lift' },
			])
			await expect(t.tally.seesOne(giver.party, 'select Balance from App.SettledBalance')).resolves.toEqual({ Balance: -UNITS })
			await expect(t.tally.sees(giver.party, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
			// The lift's core and its facts are on the tally: the proof the lift chit cites.
			await expect(t.tally.sees(giver.party, 'select TransactionCode from App.Lift')).resolves.toEqual([{ TransactionCode: tx }])
		}
		// A's conditional chit names A's per-lift key, signed by A's agent: the link only B can see.
		await expect(ab.tally.sees(b.party, 'select LiftKey, SignerKey from App.PendingLift')).resolves.toEqual([
			{ LiftKey: a.liftKey, SignerKey: a.agent.publicKey },
		])
	}, WORLD_TIMEOUT_MS)

	async function threeParties() {
		const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
		return { a, b, c, ab: await tallyBetween(a, b), bc: await tallyBetween(b, c) }
	}
	const open = (t: TradingTally, p: LiftParty) => t.tally.sees(p.party, 'select LiftId from App.OpenPendingLift')
	const settled = (t: TradingTally, p: LiftParty) => t.tally.seesOne(p.party, 'select Balance from App.SettledBalance')

	it('the payee voids: every tally releases what was set aside, and nothing settles', async () => {
		const { a, b, c, ab, bc } = await threeParties()
		const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), p =>
			payeeDecidesDriver({ payeeVote: view => (p === c && view.ctx.participants.every(m => view.ctx.facts.some(f => f.kind === 'promise' && f.signer === m)) ? 'void' : 'wait') }),
		)
		const lift = await start(world, a, b, c, ab, bc)
		await world.runUntil(60_000)

		for (const p of [a, b, c]) expect(await world.outcome(p, lift.transactionCode)).toBe('void')
		for (const [t, giver] of [
			[ab, a],
			[bc, b],
		] as const) {
			await expect(t.tally.sees(giver.party, 'select LiftId from App.LiftVoid')).resolves.toEqual([{ LiftId: lift.transactionCode }])
			await expect(open(t, giver)).resolves.toEqual([])
			await expect(settled(t, giver)).resolves.toEqual({ Balance: 0 })
		}
	}, WORLD_TIMEOUT_MS)

	it('repairable-release, the payee silent: B’s deadline releases what A set aside; the payee’s own tally stays held', async () => {
		const values = { expiry: 10_000, step: 2_000, deliveryBound: 500 }
		const { a, b, c, ab, bc } = await threeParties()
		const world = new World([a, b, c], cidOf(repairableReleaseRuleSet), p =>
			p === c ? repairableReleaseDriver({ payeeVote: () => 'wait' }) : repairableReleaseDriver(),
		)
		const lift = await start(world, a, b, c, ab, bc, values)
		// B, receiving on A–B, may release it at expiry + grace + step × position = 10000 + 5000 + 2000.
		await world.runUntil(16_000)
		await expect(open(ab, a)).resolves.toEqual([{ LiftId: lift.transactionCode }])
		await world.runUntil(30_000)
		await expect(ab.tally.sees(a.party, 'select LiftId from App.LiftVoid')).resolves.toEqual([{ LiftId: lift.transactionCode }])
		await expect(open(ab, a)).resolves.toEqual([])
		await expect(settled(ab, a)).resolves.toEqual({ Balance: 0 })
		// The payee's tally has no release: it stays held until the lift is decided.
		await expect(open(bc, b)).resolves.toEqual([{ LiftId: lift.transactionCode }])
		expect(await world.outcome(b, lift.transactionCode)).toBeNull()
	}, WORLD_TIMEOUT_MS)
})

describe('a route search whose only medium is the tallies', () => {
	const USD = { denomination: 'iso4217:USD', divisor: 100 }
	const MILLICHIP = { denomination: 'CHIP', divisor: 1000 }

	/** A party as its search steps see it: the payee answers for its own target (its per-lift key here). */
	const searcher = (world: World, p: LiftParty, targets: string[], quotes: Price[]): SearchParty => {
		const rates = quotesFrom(quotes, () => new Date('2026-03-02T12:00:00Z'))
		const quote: Quote = (fromDenom, toDenom) => rates(fromDenom, toDenom, TODAY)
		// The same prices serve its search and its check before it promises.
		p.quote = quote
		return {
			tallies: p.tallies,
			agentOn: () => keyAgent(p.agent),
			memberKey: () => p.liftKey,
			targets,
			now: () => world.now,
			today: () => TODAY,
			quote,
		}
	}

	/** Each row a step records reaches the partner on that tally, which takes it up as its next step. */
	function carry(world: World, parties: Map<LiftParty, SearchParty>, from: LiftParty, recorded: readonly Recorded[]): void {
		for (const { tally, kind, sessionCode } of recorded) {
			const partner = [...parties.keys()].find(q => q !== from && q.tallies.some(t => t.id === tally.id))!
			const theirs = partner.tallies.find(t => t.id === tally.id)!
			world.later(world.now + LATENCY_MS, async () => {
				const them = parties.get(partner)!
				const next =
					kind === 'query'
						? await takeQuery(them, theirs, sessionCode)
						: kind === 'reverse'
							? (await takeReverseQuery(them, theirs, sessionCode)).recorded
							: (await takeAnswers(them, theirs, sessionCode)).recorded
				carry(world, parties, partner, next)
			})
		}
	}

	/**
	 * A searches for C's target, which B may answer for, C wanting `units` in B–C's unit; `prices` are
	 * B's. Returns the routes A found and the world to lift in.
	 */
	async function search(
		units: { ab?: typeof USD; bc?: typeof USD; want: number; abBound?: number },
		prices: Price[] = [],
		limits: { ab?: Limits; bc?: Limits; before?: (ab: TradingTally) => Promise<void> } = {},
	) {
		const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
		const ab = await tallyBetween(a, b, units.ab, { ...(units.abBound === undefined ? {} : { bound: units.abBound }), ...limits.ab })
		const bc = await tallyBetween(b, c, units.bc, limits.bc)
		await limits.before?.(ab)
		const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
		// C hands A an ID (in an invoice) and lets B, its partner, answer for it under C's key in lifts.
		await bc.tally.propose([await answerableTarget({ tallyCid: bc.cid, target: c.publicId, holder: 'F', memberKey: c.liftKey, at: AT, agent: keyAgent(c.agent) })])
		const parties = new Map([a, b, c].map(p => [p, searcher(world, p, p === c ? [c.publicId] : [], p === b ? prices : [])]))
		const landing = units.bc ?? { denomination: 'CHIP', divisor: 1 }
		const query = {
			target: { address: { key: c.publicId } },
			sessionCode: generate(TTL_MS, { now: world.now }),
			intents: { L: { units: units.want, denom: landing.denomination, divisor: landing.divisor } },
			maxDepth: 4,
			method: DEFAULT_CONSENSUS_METHOD,
			ruleSet: world.ruleSet,
			ruleSetValues: {},
			ttlMs: TTL_MS,
		}
		const started = await startSearch(parties.get(a)!, query)
		carry(world, parties, a, started.recorded)
		await world.runUntil(10_000)
		return { a, b, c, ab, bc, world, query, routes: await routesFound(parties.get(a)!, query) }
	}

	async function liftAlong(found: Pick<Awaited<ReturnType<typeof search>>, 'world' | 'a' | 'routes' | 'query'>): Promise<string> {
		let lift: LiftRef | undefined
		await found.world.step(found.a, async node => {
			lift = await node.start({ plan: found.routes[0], query: found.query, payload: null, linksRoot: '', ttlMs: TTL_MS })
		})
		await found.world.runUntil(60_000)
		return lift!.transactionCode
	}

	it('A finds C through B, B answering for C’s target, and the lift along that route commits', async () => {
		const found = await search({ want: UNITS })
		const { a, b, c, ab, bc, query } = found
		const [route] = found.routes
		expect(route.path.map(link => link.nonce)).toEqual([makeNonce(query.sessionCode, ab.cid), makeNonce(query.sessionCode, bc.cid)])
		expect(route.members.map(m => [m.address.key, m.types])).toEqual([
			[a.liftKey, ['P']],
			[b.liftKey, ['P']],
			[c.liftKey, ['P', 'V']],
		])
		// B answered on A–B without the query ever reaching C.
		await expect(bc.tally.sees(b.party, 'select count(*) as N from App.LiftQuery')).resolves.toEqual([{ N: 0 }])
		const tx = await liftAlong(found)
		for (const p of [a, b, c]) expect(await found.world.outcome(p, tx)).toBe('commit')
	}, WORLD_TIMEOUT_MS)

	/** B gives up 1 CHIP (1000 milliCHIPs) for $2 (200 cents). */
	const price: Price = {
		give: { denom: 'CHIP', divisor: 1000 },
		receive: { denom: 'iso4217:USD', divisor: 100 },
		giveUnits: 1000,
		receiveUnits: 200,
		expires: '2026-12-31T00:00:00Z',
		setAt: '2026-03-01T00:00:00Z',
		approval: { ownerKey: 'owner', signature: 'checked elsewhere' },
	}

	it('crosses units at B’s signed price: C gets 5 CHIP, A pays the dollars B asks for them', async () => {
		const found = await search({ ab: USD, bc: MILLICHIP, want: 5000 }, [price])
		const [route] = found.routes
		expect(route.path.map(link => link.intents.L)).toEqual([
			{ units: 1000, denom: 'iso4217:USD', divisor: 100 },
			{ units: 5000, denom: 'CHIP', divisor: 1000 },
		])
		const tx = await liftAlong(found)
		for (const p of [found.a, found.b, found.c]) expect(await found.world.outcome(p, tx)).toBe('commit')
		await expect(found.ab.tally.sees(found.a.party, "select Units from App.Ledger where Kind = 'lift'")).resolves.toEqual([{ Units: 1000 }])
		await expect(found.bc.tally.sees(found.b.party, "select Units from App.Ledger where Kind = 'lift'")).resolves.toEqual([{ Units: 5000 }])
	}, WORLD_TIMEOUT_MS)

	it('converts one denomination between two divisors without a price', async () => {
		// C wants 5 CHIP as 5000 milliCHIPs; A–B counts whole CHIP, so A pays 5.
		const found = await search({ bc: MILLICHIP, want: 5000 })
		expect(found.routes[0].path.map(link => link.intents.L.units)).toEqual([5, 5000])
	}, WORLD_TIMEOUT_MS)

	describe('fees (MyCHIPs learn-lift § Lift Costing)', () => {
		// Every party's trading variables: free up to 1000, a 2% reward past that, a 1% clutch on giving.
		// Only B, in the middle, charges: the payer and the payee carry nothing for anyone.
		const charging: Limits = { target: 1000, bound: 10_000, reward: 20_000, clutch: 10_000 }

		it('B charges its clutch on what it gives and its reward past its target on what it takes in; A pays for both', async () => {
			const found = await search({ want: UNITS }, [], { ab: charging, bc: charging })
			// B gives 5000 on B–C; its 1% clutch makes 5051; on A–B the first 1000 are free and the
			// other 4051 carry its 2% reward: 4134. A pays 5134.
			expect(found.routes[0].path.map(link => link.intents.L.units)).toEqual([5134, UNITS])
			const tx = await liftAlong(found)
			for (const p of [found.a, found.b, found.c]) expect(await found.world.outcome(p, tx)).toBe('commit')
			await expect(found.ab.tally.sees(found.a.party, "select Units from App.Ledger where Kind = 'lift'")).resolves.toEqual([{ Units: 5134 }])
		}, WORLD_TIMEOUT_MS)

		it('charges nothing for repaying what B owes on A–B: an IOU is repaid at par', async () => {
			// B owes A 3000 on A–B (its own chit), so the first 3000 it takes in repay that, then 1000 more
			// to its target: 4000 free. Only the last 1051 carry the reward: 1073. A pays 5073.
			const found = await search({ want: UNITS }, [], {
				ab: charging,
				bc: charging,
				before: async ab => ab.tally.propose([ab.chit({ seq: 1, units: 3000, issuer: 'F' })]),
			})
			expect(found.routes[0].path.map(link => link.intents.L.units)).toEqual([5073, UNITS])
		}, WORLD_TIMEOUT_MS)

		it('a party whose reward has risen since the search will not promise at the old price, and nothing moves', async () => {
			const found = await search({ want: UNITS }, [], { ab: charging, bc: charging })
			// B raises its reward on A–B to 5% after the route came back priced at 2%.
			await found.ab.tally.propose([
				publishTradingVariables({
					sid: found.b.party.sid,
					tallyCid: found.ab.cid,
					revision: 2,
					target: 1000,
					bound: 10_000,
					reward: 50_000,
					clutch: 10_000,
					agents: [found.b.agent.publicKey],
					signer: found.b.party.keys[0],
				}),
			])
			const tx = await liftAlong(found)
			expect(await found.world.outcome(found.a, tx)).not.toBe('commit')
			await expect(found.ab.tally.sees(found.a.party, "select Units from App.Ledger where Kind = 'lift'")).resolves.toEqual([])
			await expect(found.bc.tally.sees(found.b.party, 'select LiftId from App.PendingLift')).resolves.toEqual([])
		}, WORLD_TIMEOUT_MS)

		it('finds no route through a party whose clutch refuses to give', async () => {
			const found = await search({ want: UNITS }, [], { ab: charging, bc: { ...charging, clutch: 1_000_000 } })
			expect(found.routes).toEqual([])
		}, WORLD_TIMEOUT_MS)
	})

	it('finds no route across units where the party between holds no price for them', async () => {
		const found = await search({ ab: USD, bc: MILLICHIP, want: 5000 })
		expect(found.routes).toEqual([])
	}, WORLD_TIMEOUT_MS)

	it('drops the route on the way back where the converted amount is more than B can take in', async () => {
		// On the way out A–B passes on room alone (its amount is not known in dollars yet); on the way
		// back B needs 1000 cents there, and its trading variables let it take in 500.
		expect((await search({ ab: USD, bc: MILLICHIP, want: 5000, abBound: 500 }, [price])).routes).toEqual([])
		// With room for exactly the 1000 cents, the route stands.
		expect((await search({ ab: USD, bc: MILLICHIP, want: 5000, abBound: 1000 }, [price])).routes).toHaveLength(1)
	}, WORLD_TIMEOUT_MS)

	describe('where the payee chose to be paid', () => {
		it('B answers for C’s ID with the key C is paid under, never the ID itself', async () => {
			const found = await search({ want: UNITS })
			expect(found.routes[0].members.map(m => m.address.key)).toEqual([found.a.liftKey, found.b.liftKey, found.c.liftKey])
			expect(found.routes[0].members.map(m => m.address.key)).not.toContain(found.c.publicId)
		}, WORLD_TIMEOUT_MS)

		it('an invoice: C issues it on B–C, its QR carries a node and a token, and A pays it from what the node answers', async () => {
			const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
			await tallyBetween(a, b)
			const bc = await tallyBetween(b, c)
			const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			// C issues: a minted ID, paid under its machine's key, on B–C only; it keeps the invoice in its portfolio.
			const issued: IssuedInvoice = {
				token: mintInvoiceId(),
				details: { id: mintInvoiceId(), amount: { units: UNITS, denom: 'CHIP', divisor: 1 }, memo: 'two coffees', until: '2026-03-31' },
				memberKey: c.liftKey,
				tallies: [bc.cid],
			}
			for (const { tally, rows } of await invoiceRows(issued, c.tallies, () => keyAgent(c.agent), AT)) await tally.write(rows)
			const portfolio = [invoiceRecordValue(issued)]
			const qr = encodeInvoice({ token: issued.token, reach: ['/dns4/c-cadron.example/tcp/4001'] })

			// A scans it, reaches C's node and says it is ready to pay; the node answers with the rest.
			const answer = answerReadyToPay(portfolio, { token: decodeInvoice(qr).token! }, TODAY)
			if (!('details' in answer)) throw new Error(answer.refused)
			const query = {
				target: { address: { key: answer.details.id } },
				sessionCode: generate(TTL_MS, { now: world.now }),
				intents: { L: answer.details.amount! },
				maxDepth: 4,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: {},
				ttlMs: TTL_MS,
			}
			const parties = new Map([a, b, c].map(p => [p, searcher(world, p, p === c ? [issued.details.id] : [], [])]))
			carry(world, parties, a, (await startSearch(parties.get(a)!, query)).recorded)
			await world.runUntil(10_000)
			const routes = await routesFound(parties.get(a)!, query)
			expect(routes[0].members.map(m => m.address.key)).toEqual([a.liftKey, b.liftKey, c.liftKey])
			const tx = await liftAlong({ world, a, routes, query })
			for (const p of [a, b, c]) expect(await world.outcome(p, tx)).toBe('commit')
		}, WORLD_TIMEOUT_MS)

		it('B, reached for C, searches from its tally to C under C’s member key, and that end alone reaches A', async () => {
			const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
			await tallyBetween(a, b)
			const bc = await tallyBetween(b, c)
			await bc.tally.propose([await answerableTarget({ tallyCid: bc.cid, target: c.publicId, holder: 'F', memberKey: c.liftKey, at: AT, agent: keyAgent(c.agent) })])
			const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			const query = {
				target: { address: { key: c.publicId } },
				sessionCode: generate(TTL_MS, { now: world.now }),
				intents: { L: { units: UNITS, denom: 'CHIP', divisor: 1 } },
				maxDepth: 4,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: {},
				ttlMs: TTL_MS,
			}
			const parties = new Map([
				[a, { ...searcher(world, a, [], []), searchOf: (session: string) => (session === query.sessionCode ? query : undefined) }],
				[b, searcher(world, b, [], [])],
				[c, searcher(world, c, [c.publicId], [])],
			])
			const started = await startReverseSearchFor(parties.get(b)!, query, b.tallies.find(t => t.id === bc.cid)!)
			carry(world, parties, b, started.recorded)
			await world.runUntil(10_000)
			const routes = await routesFound(parties.get(a)!, query)
			expect(routes[0]!.members.map(m => m.address.key)).toEqual([a.liftKey, b.liftKey, c.liftKey])
			const tx = await liftAlong({ world, a, routes, query })
			for (const p of [a, b, c]) expect(await world.outcome(p, tx)).toBe('commit')
		}, WORLD_TIMEOUT_MS)

		/** C has two tallies, B–C and C–D, and records its ID on C–D only: that is where it will be paid. */
		async function choosing() {
			const [a, b, c, d] = (await Promise.all(['A', 'B', 'C', 'D'].map(liftParty))) as [LiftParty, LiftParty, LiftParty, LiftParty]
			const ab = await tallyBetween(a, b)
			const bc = await tallyBetween(b, c)
			const dc = await tallyBetween(d, c)
			await dc.tally.propose([await answerableTarget({ tallyCid: dc.cid, target: c.publicId, holder: 'F', memberKey: c.liftKey, at: AT, agent: keyAgent(c.agent) })])
			return { a, b, c, d, ab, bc, dc }
		}

		it('a search reaching C over a tally it did not choose finds no route', async () => {
			const { a, b, c, d } = await choosing()
			const world = new World([a, b, c, d], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			const parties = new Map([a, b, c, d].map(p => [p, searcher(world, p, p === c ? [c.publicId] : [], [])]))
			const query = {
				target: { address: { key: c.publicId } },
				sessionCode: generate(TTL_MS, { now: world.now }),
				intents: { L: { units: UNITS, denom: 'CHIP', divisor: 1 } },
				maxDepth: 4,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: {},
				ttlMs: TTL_MS,
			}
			carry(world, parties, a, (await startSearch(parties.get(a)!, query)).recorded)
			await world.runUntil(10_000)
			expect(await routesFound(parties.get(a)!, query)).toEqual([])
		}, WORLD_TIMEOUT_MS)

		it('and C will not promise on a lift routed to it over that tally', async () => {
			const { a, b, c, d, ab, bc } = await choosing()
			const world = new World([a, b, c, d], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			const lift = await start(world, a, b, c, ab, bc)
			await world.runUntil(60_000)
			expect(await world.outcome(c, lift.transactionCode)).not.toBe('commit')
			await expect(bc.tally.sees(b.party, "select Units from App.Ledger where Kind = 'lift'")).resolves.toEqual([])
		}, WORLD_TIMEOUT_MS)
	})

	describe('only an agent of its party acts on a tally', () => {
		it('a machine of B not named in its trading variables declines B’s part, and one that is named takes it', async () => {
			const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
			const ab = await tallyBetween(a, b)
			await tallyBetween(b, c)
			const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			const query = {
				target: { address: { key: c.liftKey } },
				sessionCode: generate(TTL_MS, { now: world.now }),
				intents: { L: { units: UNITS, denom: 'CHIP', divisor: 1 } },
				maxDepth: 4,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: {},
				ttlMs: TTL_MS,
			}
			await startSearch(searcher(world, a, [], []), query)
			const theirs = b.tallies.find(t => t.id === ab.cid)!
			// Another machine of B's cadre, which B's trading variables do not name.
			const stranger = { ...searcher(world, b, [], []), agentOn: () => keyAgent(newKey()) }
			await expect(takeQuery(stranger, theirs, query.sessionCode)).rejects.toBeInstanceOf(NotAnAgent)
			await expect(ab.tally.sees(a.party, 'select count(*) as N from App.LiftAnswer')).resolves.toEqual([{ N: 0 }])
			const recorded = await takeQuery(searcher(world, b, [], []), theirs, query.sessionCode)
			expect(recorded.length).toBeGreaterThan(0)
		}, WORLD_TIMEOUT_MS)
	})

	describe('from both ends', () => {
		/**
		 * A pays C through B, C wanting 5 CHIP on B–C, B converting from dollars on A–B at its price. C,
		 * handed A's query (as by the one message of a lift), searches from its own end; A searches from
		 * its end only if `forward`.
		 */
		async function bothEnds(forward: boolean) {
			const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
			const ab = await tallyBetween(a, b, USD)
			const bc = await tallyBetween(b, c, MILLICHIP)
			const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			const query = {
				target: { address: { key: c.liftKey } },
				sessionCode: generate(TTL_MS, { now: world.now }),
				intents: { L: { units: 5000, denom: 'CHIP', divisor: 1000 } },
				maxDepth: 4,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: {},
				ttlMs: TTL_MS,
			}
			const parties = new Map([
				[a, { ...searcher(world, a, [], []), searchOf: (session: string) => (session === query.sessionCode ? query : undefined) }],
				[b, searcher(world, b, [], [price])],
				[c, searcher(world, c, [c.liftKey], [])],
			])
			if (forward) carry(world, parties, a, (await startSearch(parties.get(a)!, query)).recorded)
			carry(world, parties, c, await startReverseSearch(parties.get(c)!, query))
			await world.runUntil(10_000)
			return { a, b, c, ab, bc, world, query, routes: await routesFound(parties.get(a)!, query) }
		}

		it('the payee’s end alone reaches back to the searcher, with exact amounts all the way', async () => {
			const found = await bothEnds(false)
			expect(found.routes).toHaveLength(1)
			expect(found.routes[0].path.map(link => link.intents.L)).toEqual([
				{ units: 1000, denom: 'iso4217:USD', divisor: 100 },
				{ units: 5000, denom: 'CHIP', divisor: 1000 },
			])
			// Only reverse queries were recorded: the payee's on B–C, B's on A–B.
			await expect(found.ab.tally.sees(found.a.party, 'select Reverse from App.LiftQuery')).resolves.toEqual([{ Reverse: 1 }])
			await expect(found.bc.tally.sees(found.b.party, 'select Reverse from App.LiftQuery')).resolves.toEqual([{ Reverse: 1 }])
		}, WORLD_TIMEOUT_MS)

		it('both ends together find the route one end finds, and the lift along it commits', async () => {
			const found = await bothEnds(true)
			expect(found.routes[0].path.map(link => link.intents.L.units)).toEqual([1000, 5000])
			expect(found.routes[0].members.map(m => m.address.key)).toEqual([found.a.liftKey, found.b.liftKey, found.c.liftKey])
			const tx = await liftAlong(found)
			for (const p of [found.a, found.b, found.c]) expect(await found.world.outcome(p, tx)).toBe('commit')
		}, WORLD_TIMEOUT_MS)
	})

	describe('a circular lift across units', () => {
		/** `seller` gives up `give` (whole units) for `receive`, as a price. */
		const priced = (give: { denom: string; divisor: number }, giveUnits: number, receive: { denom: string; divisor: number }, receiveUnits: number): Price => ({
			give,
			receive,
			giveUnits,
			receiveUnits,
			expires: '2026-12-31T00:00:00Z',
			setAt: '2026-03-01T00:00:00Z',
			approval: { ownerKey: 'owner', signature: 'checked elsewhere' },
		})
		const CHIP = { denom: 'CHIP', divisor: 1000 }
		const DOLLAR = { denom: 'iso4217:USD', divisor: 100 }

		/**
		 * A ring A → B → C → A: CHIP on A–B and B–C, dollars on C–A. C converts at $2 a CHIP; A searches
		 * for its own target, $10 back on C–A, and holds `aPrice` for the CHIP it gives.
		 */
		async function ring(aPrice: Price) {
			const [a, b, c] = (await Promise.all(['A', 'B', 'C'].map(liftParty))) as [LiftParty, LiftParty, LiftParty]
			const ab = await tallyBetween(a, b, MILLICHIP)
			await tallyBetween(b, c, MILLICHIP)
			const ca = await tallyBetween(c, a, USD)
			const world = new World([a, b, c], cidOf(payeeDecidesRuleSet), () => payeeDecidesDriver())
			const parties = new Map([
				[a, searcher(world, a, [a.liftKey], [aPrice])],
				[b, searcher(world, b, [], [])],
				[c, searcher(world, c, [], [priced(DOLLAR, 200, CHIP, 1000)])],
			])
			const query = {
				target: { address: { key: a.liftKey } },
				sessionCode: generate(TTL_MS, { now: world.now }),
				intents: { L: { units: 1000, ...DOLLAR } },
				maxDepth: 4,
				method: DEFAULT_CONSENSUS_METHOD,
				ruleSet: world.ruleSet,
				ruleSetValues: {},
				ttlMs: TTL_MS,
			}
			carry(world, parties, a, (await startSearch(parties.get(a)!, query)).recorded)
			await world.runUntil(10_000)
			return { a, b, c, ab, ca, world, query, routes: await routesFound(parties.get(a)!, query) }
		}

		it('closes on its originator: A gives 5 CHIP and gets $10 back, which its own price allows', async () => {
			const found = await ring(priced(CHIP, 1000, DOLLAR, 200))
			expect(found.routes[0].path.map(link => link.intents.L)).toEqual([
				{ units: 5000, ...CHIP },
				{ units: 5000, ...CHIP },
				{ units: 1000, ...DOLLAR },
			])
			const tx = await liftAlong(found)
			for (const p of [found.a, found.b, found.c]) expect(await found.world.outcome(p, tx)).toBe('commit')
			await expect(found.ca.tally.sees(found.a.party, "select Units from App.Ledger where Kind = 'lift'")).resolves.toEqual([{ Units: 1000 }])
		}, WORLD_TIMEOUT_MS)

		it('A, acting on its own, will not start a loop its own price says loses: $10 back for CHIP it values at $12.50', async () => {
			const found = await ring(priced(CHIP, 1000, DOLLAR, 250))
			expect(found.routes).toHaveLength(1)
			await expect(liftAlong(found)).rejects.toThrow()
			await expect(found.ab.tally.sees(found.a.party, 'select LiftId from App.PendingLift')).resolves.toEqual([])
		}, WORLD_TIMEOUT_MS)
	})
})
