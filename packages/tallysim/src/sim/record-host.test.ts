import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { fastEntity } from './fast-entity.js'
import { buildRecordHost, type RecordHost, type RecordLiftResult } from './record-host.js'
import type { RecordHostSettings } from './record-host.js'

/** Past the node's 30 s promise margin. */
const TTL_MS = 60_000
const PAYMENT = { from: 0, to: 3, amount: 10, depth: 5 }
const PAYEE_DECIDES = { name: 'payee-decides' } as const

/** Entities `0 … n−1` in a line, tally `i` held by `i` (stock) and `i + 1` (foil). */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i < n - 1; i++) tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

function build(network: Network, logs: string[], settings: Partial<RecordHostSettings> = {}): Promise<RecordHost> {
	return buildRecordHost(network, fastEntity, {
		identitySeed: 7,
		log: (message, ...args) => logs.push([message, ...args.map(String)].join(' ')),
		conditions: { latency: { kind: 'constant', value: 10 } },
		...settings,
	})
}

function settled(result: RecordLiftResult): Extract<RecordLiftResult, { kind: 'settled' }> {
	if (result.kind !== 'settled') throw new Error(`lift did not settle: ${result.kind}`)
	return result
}

const balances = async (host: RecordHost, tallies: readonly number[]) =>
	Promise.all(tallies.map(async (tally) => (await host.population.balanceOf(tally)).balance))

describe('record host, fast entity', () => {
	test('a search along a line finds the one route, each party stepping once per record that reaches it', async () => {
		const logs: string[] = []
		const host = await build(line(4), logs)
		const search = await host.search(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS })
		expect(search.routes).toHaveLength(1)
		expect(search.routes[0].path).toHaveLength(3)
		// Three queries out (0→1→2→3) and three answers back; four parties touched.
		expect([search.cost.queries, search.cost.answers, search.cost.partiesTouched, search.cost.deepestQuery]).toEqual([3, 3, 4, 3])
		// 10 ms per tally each way.
		expect(search.cost.firstRouteMs).toBe(60)
		expect(logs).toEqual([])
	})

	test('a payee-decides lift commits at every member and moves value on every tally', async () => {
		const logs: string[] = []
		const host = await build(line(4), logs)
		const { lift, booking } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect([lift.outcome, lift.cooperatingMembers, lift.cooperatingCommitted]).toEqual(['commit', 4, 4])
		expect(booking.verdicts).toEqual(['recorded', 'recorded', 'recorded'])
		expect(await balances(host, lift.tallyPath)).toEqual([-10, -10, -10])
		expect(host.stats.stepErrors).toBe(0)
		expect(logs).toEqual([])
	})

	test('a tally without the capacity for the amount finds no route', async () => {
		const logs: string[] = []
		const host = await build(line(4, 5), logs)
		const result = await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS })
		expect(result.kind).toBe('not-found')
	})

	test('a link dropped for the whole run delivers nothing: no route crosses it', async () => {
		const logs: string[] = []
		const host = await build(line(4), logs, { conditions: { dropFraction: 1 } })
		const result = await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS })
		expect(result.kind).toBe('not-found')
		expect(host.stats.lost).toBeGreaterThan(0)
	})

	test('repairable-release with the payee voting commit settles every tally', async () => {
		const logs: string[] = []
		const host = await build(line(3), logs)
		const choice = { name: 'repairable-release', expiryAfterMs: 30_000, step: 2_000, deliveryBound: 500 } as const
		const { lift, booking } = settled(await host.runLift({ from: 0, to: 2, amount: 7, depth: 4 }, choice, { ttlMs: TTL_MS }))
		expect(lift.outcome).toBe('commit')
		expect(booking.verdicts).toEqual(['recorded', 'recorded'])
	})

	test('two lifts in sequence: the second sees the capacity the first used', async () => {
		const logs: string[] = []
		const host = await build(line(3, 15), logs)
		const first = settled(await host.runLift({ from: 0, to: 2, amount: 10, depth: 4 }, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(first.lift.outcome).toBe('commit')
		// 0 → 2 again: cap(stock→foil) = balance + foilLimit = −10 + 15 = 5 < 10.
		expect((await host.runLift({ from: 0, to: 2, amount: 10, depth: 4 }, PAYEE_DECIDES, { ttlMs: TTL_MS })).kind).toBe('not-found')
		// The other way has room: 15 + 10.
		expect(settled(await host.runLift({ from: 2, to: 0, amount: 20, depth: 4 }, PAYEE_DECIDES, { ttlMs: TTL_MS })).lift.outcome).toBe('commit')
		expect(await balances(host, [0, 1])).toEqual([10, 10])
	})

	test('a search from both ends finds the same route, the two ends meeting in the middle', async () => {
		const logs: string[] = []
		const host = await build(line(4), logs, { search: { ends: 'both' } })
		const search = await host.search(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS })
		expect(search.routes).toHaveLength(1)
		expect(search.routes[0].path).toHaveLength(3)
		expect(search.cost.reverseQueries).toBeGreaterThan(0)
		expect(logs).toEqual([])
	})

	test('each party carries a search only as far as its spread: one end alone falls short where two ends meet', async () => {
		const logs: string[] = []
		const short = { forward: 1, reverse: 2 }
		const oneEnded = await build(line(4), logs, { search: { ends: 'payer', spread: short } })
		expect((await oneEnded.search(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS })).routes).toHaveLength(0)
		const twoEnded = await build(line(4), logs, { search: { ends: 'both', spread: short } })
		const { lift } = settled(await twoEnded.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(lift.outcome).toBe('commit')
		expect(await balances(twoEnded, lift.tallyPath)).toEqual([-10, -10, -10])
		expect(logs).toEqual([])
	})

	test('the payee\'s tally partners search on its behalf too, and the lift along their route commits', async () => {
		const logs: string[] = []
		const host = await build(line(4), logs, { search: { ends: 'both+partners' } })
		const { lift, search } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(search.routes).toHaveLength(1)
		expect(lift.outcome).toBe('commit')
		expect(logs).toEqual([])
	})
})
