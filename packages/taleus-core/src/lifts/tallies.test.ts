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
	type LiftRef,
} from 'tallynet'
import { Database } from '@quereus/quereus'
import { PORTFOLIO_ID } from '../api/portfolio.js'
import { toText } from '../crypto/digest.js'
import { readSchema } from '../store/schema-node.js'
import { applySchema, registerCrypto } from '../store/strand.js'
import { newKey, type KeyPairText } from '../store/identity.js'
import { newParty, type Party } from '../store/test-harness.js'
import { TODAY, trading, type TradingTally } from '../tally/test-harness.js'
import { tallyHold } from './hold.js'
import { PortfolioSettlementStore } from './settlement-store.js'
import { runStep, type StepPorts } from './step.js'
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
		tallies: [],
		store: new PortfolioSettlementStore({ database, machine: `${label}-machine` }),
	}
}

/** A tally between two lift parties, each seeing it through its own replica. */
async function tallyBetween(stock: LiftParty, foil: LiftParty): Promise<TradingTally> {
	const t = await trading({ parties: { jan: stock.party, sam: foil.party }, agentKeys: { jan: stock.agent, sam: foil.agent } })
	await t.tally.propose(t.authorizeAgents())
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

class World {
	private readonly queue: (() => Promise<void>)[] = []
	private readonly ruleSet = cidOf(payeeDecidesRuleSet)

	constructor(readonly parties: readonly LiftParty[]) {}

	ports(p: LiftParty): StepPorts<unknown, unknown> {
		const registry = new MapDriverRegistry<unknown, unknown>()
		registry.register(this.ruleSet, payeeDecidesDriver())
		return {
			now: () => 0,
			nodeId: p.liftKey,
			selfIn: ref => Promise.resolve(ref.topology.members.find(m => m.address.key === p.liftKey)?.address),
			signer: {
				sign: async (ref, fact, keyClass) =>
					fact.signer === p.liftKey && keyClass === 'routine'
						? { fact, sig: toText(ed25519.sign(proofFactPreimage(ref, fact), p.liftSecret)) }
						: undefined,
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
			resource: tallyHold({ tallies: p.tallies, agentOn: () => p.agent, today: () => TODAY, expiryAfter: () => '2026-04-01' }),
		}
	}

	/** One step for `p`. What it would send to a partner is recorded on their tally, and wakes the partner. */
	async step(p: LiftParty, act: Parameters<typeof runStep<unknown, unknown>>[1]): Promise<void> {
		const { outgoing } = await runStep(this.ports(p), act)
		for (const { delivery, to } of outgoing) {
			const nonce = Object.entries(delivery.liftRef.topology.links).find(
				([, link]) => (link.source === p.liftKey && link.target === to.key) || (link.target === p.liftKey && link.source === to.key),
			)?.[0]
			const tally = nonce && tallyFor(p.tallies, delivery.liftRef, nonce)
			if (!tally) continue
			await recordDelivery(tally, delivery)
			const partner = this.parties.find(q => q.liftKey === to.key)!
			const theirs = partner.tallies.find(t => t.id === tally.id)!
			this.queue.push(async () => {
				const arrived = await deliveryOn(theirs, delivery.liftRef.transactionCode)
				if (arrived) await this.step(partner, node => node.ingest(arrived))
			})
		}
	}

	async drain(): Promise<void> {
		while (this.queue.length > 0) await this.queue.shift()!()
	}

	async outcome(p: LiftParty, tx: string): Promise<string | null | undefined> {
		let result: string | null | undefined
		await runStep(this.ports(p), async node => {
			result = await node.outcome(tx)
		})
		return result
	}
}

async function start(world: World, a: LiftParty, b: LiftParty, c: LiftParty, ab: TradingTally, bc: TradingTally): Promise<LiftRef> {
	const sessionCode = generate(TTL_MS, { now: 0 })
	const terms = { L: { units: UNITS } }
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
				ruleSet: cidOf(payeeDecidesRuleSet),
				ruleSetValues: {},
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
		const world = new World([a, b, c])
		const lift = await start(world, a, b, c, ab, bc)
		await world.drain()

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
	})
})

