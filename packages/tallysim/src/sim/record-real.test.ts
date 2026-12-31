import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { realEntity } from './real-entity.js'
import { buildRecordHost, logInto, type RecordHost, type RecordLiftResult, type RecordSearchOptions } from './record-host.js'

/** Each case forms real-schema tallies (two databases each) and runs lifts over them: seconds. */
const REAL_TIMEOUT_MS = 60_000
const TTL_MS = 60_000
const PAYEE_DECIDES = { name: 'payee-decides' } as const

function network(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

const tally = (stock: number, foil: number, balance = 0, limit = 1000): Tally => ({ stock, foil, balance, stockCreditLimit: limit, foilCreditLimit: limit })

function settled(result: RecordLiftResult): Extract<RecordLiftResult, { kind: 'settled' }> {
	if (result.kind !== 'settled') throw new Error(`lift did not settle: ${result.kind}`)
	return result
}

async function build(net: Network, logs: string[], search?: RecordSearchOptions): Promise<RecordHost> {
	return buildRecordHost(net, realEntity, { identitySeed: 7, log: logInto(logs), conditions: { latency: { kind: 'constant', value: 10 } }, ...(search ? { search } : {}) })
}

const balances = (host: RecordHost, tallies: readonly number[]) => Promise.all(tallies.map(async (t) => (await host.population.balanceOf(t)).balance))

describe('the real entity on the record medium', () => {
	test(
		'0 pays 3 along a line: the search finds the route, the lift commits, each tally settles a lift chit',
		async () => {
			const logs: string[] = []
			const host = await build(network(4, [tally(0, 1), tally(1, 2), tally(2, 3)]), logs)
			const { lift, booking, search } = settled(await host.runLift({ from: 0, to: 3, amount: 10, depth: 5 }, PAYEE_DECIDES, { ttlMs: TTL_MS }))
			expect(search.routes).toHaveLength(1)
			expect([lift.outcome, lift.cooperatingCommitted]).toEqual(['commit', 4])
			expect(booking.verdicts).toEqual(['recorded', 'recorded', 'recorded'])
			// Value flows stock → foil on every tally: the balance (what the foil owes the stock) falls by 10.
			expect(await balances(host, [0, 1, 2])).toEqual([-10, -10, -10])
			expect(host.stats.stepErrors).toBe(0)
			expect(logs).toEqual([])
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'an opening balance and the credit limits bound what may move: a lift past the room finds no route',
		async () => {
			const logs: string[] = []
			// The foil owes the stock 40 of a 50 limit, so 2 → 0 (foil → stock on both) has room for 10 only.
			const host = await build(network(3, [tally(0, 1, 40, 50), tally(1, 2, 40, 50)]), logs)
			expect(await balances(host, [0, 1])).toEqual([40, 40])
			expect((await host.runLift({ from: 2, to: 0, amount: 11, depth: 4 }, PAYEE_DECIDES, { ttlMs: TTL_MS })).kind).toBe('not-found')
			expect(settled(await host.runLift({ from: 2, to: 0, amount: 10, depth: 4 }, PAYEE_DECIDES, { ttlMs: TTL_MS })).lift.outcome).toBe('commit')
			expect(await balances(host, [0, 1])).toEqual([50, 50])
			expect(logs).toEqual([])
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'a search from both ends, each party carrying it two tallies, meets in the middle and the lift commits',
		async () => {
			const logs: string[] = []
			const host = await build(network(5, [tally(0, 1), tally(1, 2), tally(2, 3), tally(3, 4)]), logs, { ends: 'both', spread: { forward: 2, reverse: 2 } })
			const { lift, search } = settled(await host.runLift({ from: 0, to: 4, amount: 10, depth: 5 }, PAYEE_DECIDES, { ttlMs: TTL_MS }))
			expect(search.routes).toHaveLength(1)
			expect(search.cost.reverseQueries).toBeGreaterThan(0)
			expect(lift.outcome).toBe('commit')
			expect(await balances(host, [0, 1, 2, 3])).toEqual([-10, -10, -10, -10])
			expect(logs).toEqual([])
		},
		REAL_TIMEOUT_MS,
	)
})
