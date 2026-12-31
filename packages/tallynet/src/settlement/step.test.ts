import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToBase64url as toText } from '../base64url.js'
import { DEFAULT_CONSENSUS_METHOD } from '../discovery/types.js'
import { payeeDecidesRuleSet, repairableReleaseRuleSet } from '../ruleset/catalog.js'
import { proofFactPreimage, type LiftRef } from '../ruleset/chit-proof.js'
import { cidOf } from '../ruleset/encode.js'
import { catalogResolver } from '../ruleset/resolver.js'
import { generate } from '../session-code.js'
import type { Driver } from './driver.js'
import { payeeDecidesDriver } from './drivers/payee-decides.js'
import { repairableReleaseDriver } from './drivers/repairable-release.js'
import { MapDriverRegistry } from './registry.js'
import { MemorySettlementStore } from './store.js'
import { runStep, type StepPorts } from './step.js'

/*
 * TallyNet's settlement run with nothing kept in memory between steps: every arrival and every
 * deadline builds a fresh node over the party's stored state, takes one step and disposes it. The
 * store and the value holds survive between steps, as the tally strands and the party's records do.
 */

const LATENCY_MS = 100
const TTL_MS = 600_000

interface Party {
	readonly label: string
	readonly key: string
	readonly secret: Uint8Array
	readonly store: MemorySettlementStore
	/** The value this party set aside per tally, and what became of it: the tally's own state. */
	readonly holds: string[]
	readonly releases: { tally: string; success: boolean }[]
	readonly driver: Driver<unknown, unknown>
	/** Steps this party ran, each on a node built for that step alone. */
	steps: number
}

function party(label: string, driver: Driver<unknown, unknown>): Party {
	const secret = ed25519.utils.randomSecretKey()
	return { label, key: toText(ed25519.getPublicKey(secret)), secret, store: new MemorySettlementStore(), holds: [], releases: [], driver, steps: 0 }
}

/** A world of parties on virtual time: deliveries and wake-ups queued, each run as a fresh step. */
class World {
	now = 0
	private readonly queue: { at: number; run: () => Promise<void> }[] = []
	private readonly byKey = new Map<string, Party>()

	constructor(readonly parties: readonly Party[], readonly ruleSet: string) {
		for (const p of parties) this.byKey.set(p.key, p)
	}

	ports(p: Party): StepPorts<unknown, unknown> {
		const registry = new MapDriverRegistry<unknown, unknown>()
		registry.register(this.ruleSet, p.driver)
		return {
			now: () => this.now,
			nodeId: p.key,
			selfIn: (ref) => Promise.resolve(ref.topology.members.find((m) => m.address.key === p.key)?.address),
			signer: {
				sign: (ref, fact, keyClass) =>
					Promise.resolve(
						fact.signer === p.key && keyClass === 'routine' ? { fact, sig: toText(ed25519.sign(proofFactPreimage(ref, fact), p.secret)) } : undefined,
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
			resource: {
				promise: (ctx) => {
					for (const link of [...ctx.outLinks, ...ctx.inLinks]) p.holds.push(link.nonce)
				},
				release: (ctx) => {
					p.releases.push({ tally: ctx.outLinks[0]?.nonce ?? ctx.inLinks[0]?.nonce ?? '?', success: ctx.success })
				},
			},
		}
	}

	/** Run one step for `p` and queue what it leaves: deliveries to partners, and its own wake-up. */
	async step(p: Party, act: Parameters<typeof runStep<unknown, unknown>>[1]): Promise<void> {
		p.steps++
		const { outgoing, wakeAt } = await runStep(this.ports(p), act)
		for (const { delivery, to } of outgoing) {
			const peer = this.byKey.get(to.key)
			if (peer) this.later(this.now + LATENCY_MS, () => this.step(peer, (node) => node.ingest(delivery, { key: p.key })))
		}
		// Each party here is in one lift, so a wake-up resumes all of its lifts.
		if (wakeAt !== undefined) this.later(wakeAt, () => this.step(p, (node) => node.resume()))
	}

	private later(at: number, run: () => Promise<void>): void {
		this.queue.push({ at, run })
		this.queue.sort((a, b) => a.at - b.at)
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

	async outcome(p: Party, tx: string): Promise<string | null | undefined> {
		let result: string | null | undefined
		await runStep(this.ports(p), async (node) => {
			result = await node.outcome(tx)
		})
		return result
	}
}

/** A → B → C, the payee C the sole voter: tally n0 between A and B, n1 between B and C. */
async function startLinear(world: World, values: Record<string, number>): Promise<LiftRef> {
	const [a, b, c] = world.parties as [Party, Party, Party]
	const sessionCode = generate(TTL_MS, { now: world.now })
	const members = [
		{ types: ['P' as const], address: { key: a.key } },
		{ types: ['P' as const], address: { key: b.key } },
		{ types: ['P' as const, 'V' as const], address: { key: c.key } },
	]
	let started: LiftRef | undefined
	await world.step(a, async (node) => {
		started = await node.start({
			plan: { members, path: [{ nonce: 'n0', intents: {} }, { nonce: 'n1', intents: {} }] },
			query: {
				target: { address: { key: c.key } },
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

const sorted = (releases: { tally: string; success: boolean }[]) => [...releases].sort((x, y) => x.tally.localeCompare(y.tally))
const factsOf = async (p: Party, tx: string) => JSON.stringify(await p.store.getFacts(tx))

describe('a lift settled one fresh step at a time', () => {
	it('payee-decides: every party commits and releases each tally once, with no node surviving a step', async () => {
		const parties = ['A', 'B', 'C'].map((l) => party(l, payeeDecidesDriver()))
		const world = new World(parties, cidOf(payeeDecidesRuleSet))
		const lift = await startLinear(world, {})
		await world.runUntil(60_000)

		const [a, b, c] = parties as [Party, Party, Party]
		for (const p of parties) expect(await world.outcome(p, lift.transactionCode)).toBe('commit')
		expect(sorted(a.releases)).toEqual([{ tally: 'n0', success: true }])
		expect(sorted(b.releases)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sorted(c.releases)).toEqual([{ tally: 'n1', success: true }])
		// Three promises and the payee's commit, the same on every party.
		expect(await a.store.getFacts(lift.transactionCode)).toHaveLength(4)
		expect(await factsOf(b, lift.transactionCode)).toBe(await factsOf(a, lift.transactionCode))
		expect(await factsOf(c, lift.transactionCode)).toBe(await factsOf(a, lift.transactionCode))
		// Every step ran on a node built for it alone: A started the lift, then took in B's promise and
		// the outcome; B took in A's promise, then C's commit; C needed one step, everything reaching it
		// at once. Each held its value on its outgoing tally before releasing it.
		expect([a.steps, b.steps, c.steps]).toEqual([3, 2, 1])
		expect(a.holds).toEqual(['n0'])
		expect(b.holds.sort()).toEqual(['n0', 'n1'])
	})

	it('payee-decides, the payee silent: the lift stays undecided and no party is woken again, long past its code', async () => {
		const parties = [party('A', payeeDecidesDriver()), party('B', payeeDecidesDriver()), party('C', payeeDecidesDriver({ payeeVote: () => 'wait' }))]
		const world = new World(parties, cidOf(payeeDecidesRuleSet))
		const lift = await startLinear(world, {})
		await world.runUntil(60_000)
		const stepped = parties.map((p) => p.steps)
		// Days past the code's expiry: nothing has been scheduled, so nothing runs.
		await world.runUntil(5 * 24 * 3600 * 1000)
		expect(parties.map((p) => p.steps)).toEqual(stepped)
		for (const p of parties) expect(await world.outcome(p, lift.transactionCode)).toBeNull()
	})

	it('repairable-release, the payee silent: a recorded deadline wakes the receiver, which releases its tally', async () => {
		const values = { expiry: 10_000, step: 2_000, deliveryBound: 500 }
		const parties = [
			party('A', repairableReleaseDriver()),
			party('B', repairableReleaseDriver()),
			party('C', repairableReleaseDriver({ payeeVote: () => 'wait' })),
		]
		const world = new World(parties, cidOf(repairableReleaseRuleSet))
		const lift = await startLinear(world, values)
		// B's release of n0 falls due at expiry + grace + step × position(n0) = 10000 + 5000 + 2000.
		await world.runUntil(16_000)
		const b = parties[1]
		expect(await b.store.getReleaseDecision(lift.transactionCode, 'n0')).toBeUndefined()
		await world.runUntil(20_000)
		expect(await b.store.getReleaseDecision(lift.transactionCode, 'n0')).toBe('none')
		expect(sorted(b.releases)).toEqual([{ tally: 'n0', success: false }])
		expect(await world.outcome(b, lift.transactionCode)).toBeNull()
	})
})

