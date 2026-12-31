import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { fastEntity } from './fast-entity.js'
import type { RecordBehaviour } from './record-behaviour.js'
import { buildRecordHost, logInto, type RecordHost, type RecordLiftResult } from './record-host.js'
import type { SimEntity } from './entity.js'

/** Past the node's 30 s promise margin, short enough that a deadline falls inside the test. */
const TTL_MS = 60_000
const PAYMENT = { from: 0, to: 3, amount: 10, depth: 5 }
const PAYEE_DECIDES = { name: 'payee-decides' } as const

function line(n: number): Network {
	const tallies: Tally[] = []
	for (let i = 0; i < n - 1; i++) tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: 1000, foilCreditLimit: 1000 })
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

export async function lineWith(entity: SimEntity, behaviours: Readonly<Record<number, RecordBehaviour>>, logs: string[]): Promise<RecordHost> {
	return buildRecordHost(line(4), entity, {
		identitySeed: 7,
		log: logInto(logs),
		conditions: { latency: { kind: 'constant', value: 10 } },
		behaviourOf: (party) => behaviours[party] ?? 'cooperative',
	})
}

export function settled(result: RecordLiftResult): Extract<RecordLiftResult, { kind: 'settled' }> {
	if (result.kind !== 'settled') throw new Error(`lift did not settle: ${result.kind}`)
	return result
}

const balances = (host: RecordHost) => Promise.all([0, 1, 2].map(async (tally) => (await host.population.balanceOf(tally)).balance))

describe('bad actors on the record medium, fast entity', () => {
	test('a refuser on the route never promises: nothing it would give is set aside, nothing moves, and the lift stays undecided', async () => {
		const logs: string[] = []
		const host = await lineWith(fastEntity, { 1: 'refuser' }, logs)
		const { lift, booking } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(lift.outcome).toBe('pending')
		// payee-decides waits for every promise: the payer's and the payee's partner's value stay set aside.
		expect(booking.verdicts).toEqual(['held', 'unpromised', 'held'])
		expect(await balances(host)).toEqual([0, 0, 0])
		expect(host.stats.stepErrors).toBe(0)
	})

	test('a non-relayer settles its own tallies but never carries the outcome: the payer never hears the lift committed', async () => {
		const logs: string[] = []
		const host = await lineWith(fastEntity, { 1: 'non-relayer' }, logs)
		const { lift, booking } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(lift.outcome).toBe('pending')
		expect(lift.cooperatingCommitted).toBe(3)
		// Value is recorded on the shared tallies all the same: the non-relayer itself released the payer's.
		expect(booking.verdicts).toEqual(['recorded', 'recorded', 'recorded'])
		expect(await balances(host)).toEqual([-10, -10, -10])
		expect(host.stats.stepErrors).toBe(0)
	})

	test('a party silent after promising leaves the value it was given set aside for good; the payee side settles', async () => {
		const logs: string[] = []
		const host = await lineWith(fastEntity, { 1: 'silent-after-promise' }, logs)
		const { lift, booking } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(lift.outcome).toBe('pending')
		expect(booking.verdicts).toEqual(['held', 'recorded', 'recorded'])
		expect(await balances(host)).toEqual([0, -10, -10])
		expect(host.stats.stepErrors).toBe(0)
	})

	test('a deadbeat comes back once the code has expired, takes up what arrived, and every tally settles', async () => {
		const logs: string[] = []
		const host = await lineWith(fastEntity, { 1: 'deadbeat' }, logs)
		const { lift, booking } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect(lift.outcome).toBe('commit')
		expect(booking.verdicts).toEqual(['recorded', 'recorded', 'recorded'])
		expect(await balances(host)).toEqual([-10, -10, -10])
		expect(host.stats.stepErrors).toBe(0)
	})
})
