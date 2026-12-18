import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { linkIdForTally } from './naming.js'
import { buildSettlementSim, type SettlementLiftResult } from './settlement-host.js'
import { makeCapacityHooks } from './terms.js'

/** Past the node's 30 s promise margin. */
const TTL_MS = 60_000
const PAYMENT = { from: 0, to: 3, amount: 10, depth: 5 }
const PAYEE_DECIDES = { name: 'payee-decides' } as const

/** Entities `0 … n−1` in a line, tally `i` held by `i` (stock) and `i + 1` (foil). */
function line(n: number): Network {
	const tallies: Tally[] = []
	for (let i = 0; i < n - 1; i++) tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: 1000, foilCreditLimit: 1000 })
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

function build(logs: string[]): ReturnType<typeof buildSettlementSim> {
	return buildSettlementSim(line(4), { latency: { kind: 'constant', value: 10 } }, 0, {
		identitySeed: 7,
		hooks: makeCapacityHooks(),
		log: (message) => logs.push(message),
	})
}

function settled(result: SettlementLiftResult): Extract<SettlementLiftResult, { kind: 'settled' }> {
	if (result.kind !== 'settled') throw new Error(`lift did not settle: ${result.kind}`)
	return result
}

describe('settlement host', () => {
	test('a payee-decides lift along a four-entity line commits at every member and books every tally', async () => {
		const logs: string[] = []
		const { host } = build(logs)
		const { lift, booking } = settled(await host.runLift(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS }))
		expect([lift.outcome, lift.cooperatingMembers, lift.cooperatingCommitted]).toEqual(['commit', 4, 4])
		expect(booking.verdicts).toEqual(['recorded', 'recorded', 'recorded'])
		expect(lift.tallyPath.map((tally) => host.store.record(tally).balance)).toEqual([-10, -10, -10])
		for (let entity = 0; entity < 4; entity++) host.holdOf(entity).assertBalanced()
		expect(logs).toEqual([])
		host.dispose()
	})

	test('a link dropped after discovery leaves the lift undecided and books nothing', async () => {
		const logs: string[] = []
		const { sim, host } = build(logs)
		const found = await host.discover(PAYMENT, PAYEE_DECIDES, { ttlMs: TTL_MS })
		if (found.kind !== 'chosen') throw new Error(`no route: ${found.kind}`)
		sim.conditions[linkIdForTally(1)] = { drop: true }
		const { lift, booking } = settled(await host.settle(found.lift))
		expect(lift.cooperatingCommitted).toBe(0)
		expect(booking.verdicts).toEqual(['held', 'held', 'unpromised'])
		expect(booking.recordedCount).toBe(0)
		expect(lift.tallyPath.map((tally) => host.store.record(tally).balance)).toEqual([0, 0, 0])
		for (let entity = 0; entity < 4; entity++) host.holdOf(entity).assertBalanced()
		host.dispose()
	})
})
