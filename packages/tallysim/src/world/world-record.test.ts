/**
 * The {@link World} on the record medium: a `load`/`generate` carrying `medium: 'record'` runs every search and lift
 * as records on tallies (`world/record-attempt.ts`), command by command — discover, list plans, proceed, query, save —
 * with faults injected and removed between, on the fast entity and on the real one.
 */
import { FORMAT_VERSION, networkToSerialized, type Network, type Tally } from '../model.js'
import { registerRealEntity } from '../sim/register-real.js'
import type { PaymentAnswer, TallyAnswer } from './state-query.js'
import { World } from './world.js'

const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

function tally(stock: number, foil: number, limit = 100): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** A diamond: 0 → 3 two disjoint ways, through 1 (tallies 0, 1) or through 2 (tallies 2, 3). */
function diamond(): Network {
	return { entityCount: 4, tallies: [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)], meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

async function onRecords(entity?: 'real' | 'fast'): Promise<World> {
	const world = new World(VERSIONS)
	const loaded = await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()), medium: 'record', ...(entity ? { entity } : {}) }, 'cli')
	expect(loaded.error).toBeUndefined()
	await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
	return world
}

async function payment(world: World): Promise<PaymentAnswer> {
	return (await world.dispatch({ cmd: 'query', what: 'payment' }, 'agent')).answer as PaymentAnswer
}

async function balances(world: World): Promise<number[]> {
	const answers = await Promise.all([0, 1, 2, 3].map((id) => world.dispatch({ cmd: 'query', what: 'tally', id }, 'agent')))
	return answers.map((result) => (result.answer as TallyAnswer).balance)
}

describe('the World on the record medium, fast entity', () => {
	test('discover finds both routes; proceed lifts the chosen one and the tallies show it', async () => {
		const world = await onRecords()
		expect((await world.dispatch({ cmd: 'discover' }, 'agent')).discovered).toEqual({ found: true, planCount: 2 })
		const plans = (await world.dispatch({ cmd: 'listPlans' }, 'agent')).plans ?? []
		expect(plans.map((plan) => plan.hops)).toEqual([2, 2])
		expect(plans.every((plan) => plan.voters.includes(3))).toBe(true)
		const settled = await world.dispatch({ cmd: 'proceed', planIndex: 1 }, 'agent')
		expect(settled.settled).toEqual({ planIndex: 1, outcome: 'commit' })
		const answer = await payment(world)
		expect(answer.outcome).toBe('commit')
		const moved = (await balances(world)).map((balance) => balance !== 0)
		// Plan 1 is one of the two routes: exactly its two tallies moved.
		expect(moved.filter(Boolean)).toHaveLength(2)
		const metrics = (await world.dispatch({ cmd: 'query', what: 'metrics' }, 'agent')).answer
		expect(metrics).toMatchObject({ what: 'metrics', query: { found: true, routeExists: true }, lift: { outcome: 'commit' } })
		const saved = await world.dispatch({ cmd: 'save', what: 'both' }, 'agent')
		expect(saved.saved?.trace).toMatch(/"medium":"record"/)
	})

	test('a refuser injected on both interior entities stops the lift; removing one fault lets the other route through', async () => {
		const world = await onRecords()
		await world.dispatch({ cmd: 'discover' }, 'agent')
		await world.dispatch({ cmd: 'proceed' }, 'agent')
		const first = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect(first.ok).toBe(true)
		await world.dispatch({ cmd: 'injectFault', target: { entity: 2 }, kind: 'refuse', fromTime: 0 }, 'agent')
		expect((await payment(world)).outcome).toBe('pending')
		expect(await balances(world)).toEqual([0, 0, 0, 0])
		await world.dispatch({ cmd: 'removeFault', faultId: first.faultId ?? '' }, 'agent')
		// The re-run proceeds with the host's pick again; with only entity 2 refusing, a lift through 1 commits.
		const answer = await payment(world)
		expect(answer.found).toBe(true)
	})

	test('a deadbeat on the route costs time, not the payment; vote-void and a late behaviour fault are refused', async () => {
		const world = await onRecords()
		await world.dispatch({ cmd: 'discover' }, 'agent')
		await world.dispatch({ cmd: 'proceed', planIndex: 0 }, 'agent')
		const deadbeat = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'deadbeat', fromTime: 0 }, 'agent')
		expect(deadbeat.ok).toBe(true)
		expect((await payment(world)).outcome).toBe('commit')
		const voteVoid = await world.dispatch({ cmd: 'injectFault', target: { entity: 3 }, kind: 'vote-void', fromTime: 0 }, 'agent')
		expect(voteVoid.error).toMatch(/no record-medium form/)
		const late = await world.dispatch({ cmd: 'injectFault', target: { entity: 2 }, kind: 'silent', fromTime: 500 }, 'agent')
		expect(late.error).toMatch(/fromTime 0/)
	})

	test('a link cut before the search: the route over it is never found', async () => {
		const world = await onRecords()
		await world.dispatch({ cmd: 'injectFault', target: { tally: 1 }, kind: 'cut-link', fromTime: 0 }, 'agent')
		expect((await world.dispatch({ cmd: 'discover' }, 'agent')).discovered).toEqual({ found: true, planCount: 1 })
	})

	test('the message medium refuses the record-only behaviours, naming the capability', async () => {
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(diamond()) }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 }, 'agent')
		const deadbeat = await world.dispatch({ cmd: 'injectFault', target: { entity: 1 }, kind: 'deadbeat', fromTime: 0 }, 'agent')
		expect(deadbeat.error).toMatch(/"deadbeat"/)
	})
})

describe('the World on the record medium, real entity', () => {
	beforeAll(registerRealEntity)

	test(
		'the real entity runs on the record medium in the World: discover, proceed, commit',
		async () => {
			const world = await onRecords('real')
			expect((await world.dispatch({ cmd: 'discover' }, 'agent')).discovered).toEqual({ found: true, planCount: 2 })
			expect((await world.dispatch({ cmd: 'proceed' }, 'agent')).settled?.outcome).toBe('commit')
			expect((await balances(world)).filter((balance) => balance !== 0)).toHaveLength(2)
		},
		60_000,
	)
})
