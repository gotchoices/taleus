/**
 * One payment attempt of the {@link import('./world.js').World} on the **record medium** (docs/design.md § Record
 * medium; § Control): a record host built for the attempt over the installed network, with the World's conditions and
 * injected faults, running the search and then the lift one record at a time. The World drives it command by command
 * exactly as it drives the message medium — discover, list plans, proceed, query, save — and every inject/remove of a
 * fault rebuilds the attempt, deterministically.
 *
 * Faults on the record medium: the link faults (`offline`, `slow`, `cut-link`, `slow-link`) are the timed link
 * conditions the message medium uses; the behaviour faults are a party's behaviour on its tallies for the whole attempt
 * (`refuse`, `non-relay`, `silent`, `deadbeat`; `sim/record-behaviour.ts`). A behaviour fault takes effect from the
 * start, so it must carry `fromTime: 0`; `vote-void` has no record-medium form.
 */
import { VirtualClock } from 'tallynet/testing'
import type { TraceEvent } from 'tallynet'
import type { BalanceState } from '../capacity.js'
import type { Network } from '../model.js'
import type { SearchScenario } from '../scenario.js'
import type { ConditionsSpec } from '../sim/conditions.js'
import type { SimEntity } from '../sim/entity.js'
import type { QuerySpec } from '../sim/harness.js'
import type { RecordBehaviour } from '../sim/record-behaviour.js'
import { assertNoStepErrors, buildRecordHost, logInto, type RecordHost, type RecordLiftResult, type RecordSearch } from '../sim/record-host.js'
import type { FaultKind } from './command.js'
import { installFaults, type Fault } from './fault.js'
import type { PlanSummary } from './plans.js'

/** The code lifetime a World lift proposes on the record medium. */
const RECORD_TTL_MS = 600_000
const RULE_SET = { name: 'payee-decides' } as const

/** The behaviour each behaviour fault kind gives its party on the record medium. */
const BEHAVIOUR_OF_FAULT: Partial<Record<FaultKind, RecordBehaviour>> = {
	refuse: 'refuser',
	'non-relay': 'non-relayer',
	silent: 'silent-after-promise',
	deadbeat: 'deadbeat',
}

/** Why `fault` cannot run on the record medium, or `undefined` when it can. */
export function recordFaultError(fault: { kind: FaultKind; fromTime: number }): string | undefined {
	if (fault.kind === 'vote-void') return 'vote-void has no record-medium form (a payee voting void needs its own rule-set driver)'
	if (BEHAVIOUR_OF_FAULT[fault.kind] !== undefined && fault.fromTime !== 0) {
		return `${fault.kind} on the record medium is the party's behaviour for the whole attempt: use fromTime 0`
	}
	return undefined
}

export interface RecordAttemptSetup {
	readonly network: Network
	readonly entity: SimEntity
	readonly identitySeed: number
	readonly conditions?: ConditionsSpec
	readonly conditionsSeed?: number
	readonly search?: SearchScenario
	readonly faults: readonly Fault[]
}

/** One attempt's search and lift on the record medium, and what its tallies hold after. */
export class RecordAttempt {
	private lift?: RecordLiftResult
	/** Each tally's balance and limits after the last step, as the shared records hold them. */
	private balances: BalanceState[] = []

	private constructor(
		private readonly host: RecordHost,
		private readonly network: Network,
		private readonly logs: string[],
		/** The attempt's settlement trace events, in the order the steps emitted them. */
		readonly trace: readonly TraceEvent[],
	) {}

	/** Build the attempt's host, with every tally's setup balance read back. */
	static async open(setup: RecordAttemptSetup): Promise<RecordAttempt> {
		const logs: string[] = []
		const trace: TraceEvent[] = []
		const behaviours = new Map<number, RecordBehaviour>()
		for (const fault of setup.faults) {
			const behaviour = BEHAVIOUR_OF_FAULT[fault.kind]
			if (behaviour !== undefined && 'entity' in fault.target) behaviours.set(fault.target.entity, behaviour)
		}
		const { linkCondition } = installFaults(setup.faults, setup.network, new VirtualClock())
		const host = await buildRecordHost(setup.network, setup.entity, {
			identitySeed: setup.identitySeed,
			log: logInto(logs),
			trace: (event) => {
				trace.push(event)
			},
			...(setup.conditions ? { conditions: setup.conditions } : {}),
			...(setup.conditionsSeed !== undefined ? { conditionsSeed: setup.conditionsSeed } : {}),
			...(setup.search ? { search: setup.search } : {}),
			behaviourOf: (entity) => behaviours.get(entity) ?? 'cooperative',
			...(linkCondition ? { linkFault: linkCondition } : {}),
		})
		const attempt = new RecordAttempt(host, setup.network, logs, trace)
		await attempt.readBalances()
		return attempt
	}

	/** Search for the payment, run to idle. */
	async discover(query: QuerySpec): Promise<RecordSearch> {
		const search = await this.host.search(query, RULE_SET, { ttlMs: RECORD_TTL_MS })
		assertNoStepErrors(this.host, this.logs)
		return search
	}

	/** Lift along the route at `planIndex` of `search` (or the host's choice), run to idle; read the tallies after. */
	async proceed(query: QuerySpec, search: RecordSearch, planIndex?: number): Promise<RecordLiftResult> {
		this.lift = await this.host.settle(query, search, { ttlMs: RECORD_TTL_MS }, planIndex)
		assertNoStepErrors(this.host, this.logs)
		await this.readBalances()
		return this.lift
	}

	/** The key `entity` is a lift member under. */
	memberKeyOf(entity: number): string {
		return this.host.memberKeysOf([entity])[0]
	}

	/** The shared record of `tally`, as last read: the `query tally` / `query entity` source. */
	record(tally: number): BalanceState {
		return this.balances[tally]
	}

	/** One summary per route `search` found, in the order they came back. */
	plans(search: RecordSearch): PlanSummary[] {
		const voterOf = new Map(Array.from({ length: this.network.entityCount }, (_, entity) => [this.memberKeyOf(entity), entity] as const))
		return search.routes.map((plan, index) => ({
			index,
			hops: plan.path.length,
			path: plan.path.map((link) => link.nonce),
			terms: plan.path.map((link) => link.intents),
			voters: plan.members.filter((member) => member.types.includes('V')).flatMap((member) => {
				const entity = voterOf.get(member.address.key)
				return entity === undefined ? [] : [entity]
			}),
		}))
	}

	private async readBalances(): Promise<void> {
		const balances: BalanceState[] = []
		for (let tally = 0; tally < this.network.tallies.length; tally++) balances.push(await this.host.population.balanceOf(tally))
		this.balances = balances
	}
}
