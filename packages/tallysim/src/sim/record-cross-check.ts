/**
 * The **fast↔real cross-check on the record medium**: run the same payment sequence over the same network on two
 * entities' record populations (`record-fast.ts`, `record-real.ts`), and diff what each payment did — whether a
 * route was found and how many, the route the lift took, every member's outcome, each tally's verdict, the
 * search's cost on the medium, and every tally's balance after the payment. Agreement on small networks is what
 * lets the fast entity stand in for the real one on large ones (docs/spec.md § What is real).
 *
 * Observer/setup: it reads the whole network and drives whole runs. It takes {@link SimEntity} instances and never
 * imports the node-only real entity, so the neutral barrel stays free of `taleus-core`.
 */
import type { Network } from '../model.js'
import type { ConditionsSpec } from './conditions.js'
import type { SimEntity } from './entity.js'
import type { QuerySpec } from './harness.js'
import { assertNoStepErrors, buildRecordHost, logInto, type RecordHost, type RecordSearchOptions } from './record-host.js'
import type { RecordBehaviour } from './record-behaviour.js'
import type { RuleSetChoice, TallyVerdict } from './settlement-host.js'

/** One payment's comparable shape. */
export interface RecordPaymentCheck {
	readonly kind: 'not-found' | 'values-illegal-for-route' | 'settled'
	readonly routesFound: number
	readonly queries: number
	readonly reverseQueries: number
	readonly answers: number
	readonly tallyPath?: readonly number[]
	readonly outcome?: 'commit' | 'void' | 'pending'
	readonly committed?: number
	readonly verdicts?: readonly TallyVerdict[]
	/** Every tally's balance after the payment. */
	readonly balances: readonly number[]
}

export interface RecordCrossCheckOptions {
	readonly choice?: RuleSetChoice
	readonly ttlMs?: number
	readonly conditions?: ConditionsSpec
	readonly identitySeed?: number
	readonly search?: RecordSearchOptions
	readonly behaviourOf?: (entity: number) => RecordBehaviour
}

const DEFAULT_TTL_MS = 600_000

/** Run `queries` in order on `entity`'s record population over `network`, one check per payment. */
export async function runRecordCrossCheck(
	entity: SimEntity,
	network: Network,
	queries: readonly QuerySpec[],
	options: RecordCrossCheckOptions = {},
): Promise<RecordPaymentCheck[]> {
	const logs: string[] = []
	const host = await buildRecordHost(network, entity, {
		identitySeed: options.identitySeed ?? 7,
		log: logInto(logs),
		...(options.conditions ? { conditions: options.conditions } : {}),
		...(options.search ? { search: options.search } : {}),
		...(options.behaviourOf ? { behaviourOf: options.behaviourOf } : {}),
	})
	const checks: RecordPaymentCheck[] = []
	for (const query of queries) {
		const result = await host.runLift(query, options.choice ?? { name: 'payee-decides' }, { ttlMs: options.ttlMs ?? DEFAULT_TTL_MS })
		const base = { kind: result.kind, routesFound: result.search.routes.length, queries: result.search.cost.queries, reverseQueries: result.search.cost.reverseQueries, answers: result.search.cost.answers }
		const settled =
			result.kind === 'settled'
				? { tallyPath: result.lift.tallyPath, outcome: result.lift.outcome, committed: result.lift.cooperatingCommitted, verdicts: result.booking.verdicts }
				: {}
		checks.push({ ...base, ...settled, balances: await allBalances(host, network) })
	}
	assertNoStepErrors(host, logs)
	return checks
}

/** The first disagreement between two runs of the same sequence, named; `null` when they agree throughout. */
export function diffRecordCrossChecks(a: readonly RecordPaymentCheck[], b: readonly RecordPaymentCheck[], queries: readonly QuerySpec[], label: string): string | null {
	if (a.length !== b.length) return `${label}: ${a.length} payments against ${b.length}`
	for (let i = 0; i < a.length; i++) {
		for (const field of Object.keys({ ...a[i], ...b[i] }) as (keyof RecordPaymentCheck)[]) {
			const [left, right] = [JSON.stringify(a[i][field]), JSON.stringify(b[i][field])]
			if (left !== right) {
				const { from, to, amount } = queries[i]
				return `${label}: payment ${i} (${from} → ${to}, ${amount}) differs on ${field}: ${left} against ${right}`
			}
		}
	}
	return null
}

async function allBalances(host: RecordHost, network: Network): Promise<number[]> {
	const balances: number[] = []
	for (let tally = 0; tally < network.tallies.length; tally++) balances.push((await host.population.balanceOf(tally)).balance)
	return balances
}
