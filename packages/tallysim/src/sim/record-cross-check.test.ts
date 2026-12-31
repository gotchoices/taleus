import { SeededRandom } from 'tallynet/testing'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { materializeNetwork } from '../workload.js'
import { fastEntity } from './fast-entity.js'
import { drawPaymentQueries, type QuerySpec } from './harness.js'
import { realEntity } from './real-entity.js'
import { diffRecordCrossChecks, runRecordCrossCheck } from './record-cross-check.js'
import type { RecordBehaviour } from './record-behaviour.js'
import type { RecordSearchOptions } from './record-host.js'

/** The real side forms real-schema tallies and runs every lift over them: tens of seconds a case. */
const REAL_TIMEOUT_MS = 180_000

function network(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

const tally = (stock: number, foil: number, limit: number, balance = 0): Tally => ({ stock, foil, balance, stockCreditLimit: limit, foilCreditLimit: limit })

async function agree(net: Network, queries: readonly QuerySpec[], label: string, search?: RecordSearchOptions, behaviourOf?: (entity: number) => RecordBehaviour) {
	const options = { conditions: { latency: { kind: 'constant' as const, value: 50 } }, ...(search ? { search } : {}), ...(behaviourOf ? { behaviourOf } : {}), ttlMs: 60_000 }
	const fast = await runRecordCrossCheck(fastEntity, net, queries, options)
	const real = await runRecordCrossCheck(realEntity, net, queries, options)
	expect(diffRecordCrossChecks(fast, real, queries, label)).toBeNull()
	return fast
}

describe('record medium cross-check — fast and real agree payment by payment', () => {
	test(
		'a line spends a tally down, refuses the payment past it, and routes the other way',
		async () => {
			const line = network(4, [tally(0, 1, 30), tally(1, 2, 30), tally(2, 3, 30)])
			const queries = [
				{ from: 0, to: 3, amount: 20, depth: 4 },
				{ from: 0, to: 2, amount: 20, depth: 4 }, // 0 → 1 has 10 left
				{ from: 3, to: 0, amount: 25, depth: 4 },
				{ from: 1, to: 3, amount: 30, depth: 4 },
			]
			const checks = await agree(line, queries, 'line')
			expect(checks.map((check) => check.kind)).toEqual(['settled', 'not-found', 'settled', 'settled'])
			expect(checks[3].balances).toEqual([5, -25, -25])
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'a ring with opening balances: the shorter way round, then the longer once it is spent',
		async () => {
			const ring = network(5, [tally(0, 1, 20, 5), tally(1, 2, 20, -5), tally(2, 3, 20), tally(3, 4, 20, 10), tally(4, 0, 20)])
			const queries = [
				{ from: 0, to: 2, amount: 15, depth: 5 },
				{ from: 0, to: 2, amount: 15, depth: 5 },
				{ from: 2, to: 4, amount: 5, depth: 5 },
			]
			await agree(ring, queries, 'ring')
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'a ring searched from both ends, each party carrying it two tallies each way',
		async () => {
			const ring = network(6, [tally(0, 1, 40), tally(1, 2, 40), tally(2, 3, 40), tally(3, 4, 40), tally(4, 5, 40), tally(5, 0, 40)])
			const queries = [
				{ from: 0, to: 3, amount: 25, depth: 5 },
				{ from: 0, to: 3, amount: 25, depth: 5 },
				{ from: 4, to: 1, amount: 10, depth: 5 },
			]
			const checks = await agree(ring, queries, 'ring, both ends', { ends: 'both', spread: { forward: 2, reverse: 2 } })
			expect(checks.every((check) => check.kind === 'settled')).toBe(true)
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'a ring searched from the payer, the payee and the payee\'s partners, who answer for it where it recorded its ID with them',
		async () => {
			const ring = network(6, [tally(0, 1, 40), tally(1, 2, 40), tally(2, 3, 40), tally(3, 4, 40), tally(4, 5, 40), tally(5, 0, 40)])
			const queries = [
				{ from: 0, to: 3, amount: 25, depth: 5 },
				{ from: 0, to: 2, amount: 10, depth: 5 },
			]
			const checks = await agree(ring, queries, 'ring, both ends and partners', { ends: 'both+partners', spread: { forward: 2, reverse: 1 } })
			expect(checks.every((check) => check.kind === 'settled' && check.outcome === 'commit')).toBe(true)
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'bad actors on a line: a refuser, a non-relayer, a silent party and a deadbeat, each on the route of its own payment',
		async () => {
			const line = network(9, Array.from({ length: 8 }, (_, i) => tally(i, i + 1, 100)))
			const behaviours: Record<number, RecordBehaviour> = { 1: 'refuser', 3: 'non-relayer', 5: 'silent-after-promise', 7: 'deadbeat' }
			const queries = [0, 2, 4, 6].map((from) => ({ from, to: from + 2, amount: 10, depth: 5 }))
			const checks = await agree(line, queries, 'bad actors', undefined, (entity) => behaviours[entity] ?? 'cooperative')
			expect(checks.map((check) => check.outcome)).toEqual(['pending', 'pending', 'pending', 'commit'])
		},
		REAL_TIMEOUT_MS,
	)

	test(
		'a small scale-free network over a drawn payment sequence',
		async () => {
			const net = materializeNetwork(
				{ generator: 'scale-free', params: { entityCount: 8, edgesPerNode: 2 }, capacity: { kind: 'uniform', min: 20, max: 60, randomizeBalance: true }, seed: 11 },
				1,
			)
			const queries = drawPaymentQueries({ kind: 'payment', queries: 6, amount: { dist: 'uniform', params: { min: 5, max: 25 } }, depth: 4, seed: 0 }, net.entityCount, new SeededRandom(5))
			const checks = await agree(net, queries, 'scale-free')
			expect(checks.some((check) => check.outcome === 'commit')).toBe(true)
		},
		REAL_TIMEOUT_MS,
	)
})

describe('record medium cross-check — the differ', () => {
	const query = { from: 0, to: 1, amount: 5, depth: 2 }
	const check = { kind: 'settled' as const, routesFound: 1, queries: 1, reverseQueries: 0, answers: 1, tallyPath: [0], outcome: 'commit' as const, committed: 2, verdicts: ['recorded' as const], balances: [-5] }

	test('names the first differing payment and field', () => {
		expect(diffRecordCrossChecks([check], [{ ...check, balances: [5] }], [query], 'x')).toBe('x: payment 0 (0 → 1, 5) differs on balances: [-5] against [5]')
		expect(diffRecordCrossChecks([check], [check], [query], 'x')).toBeNull()
		expect(diffRecordCrossChecks([check], [], [query], 'x')).toBe('x: 1 payments against 0')
	})
})
