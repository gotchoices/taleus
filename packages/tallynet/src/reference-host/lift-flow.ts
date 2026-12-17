/**
 * The originator's flow, end to end as an engine runs it (guide § 2): discover → choose the best plan →
 * `start`. Plus the payee's half that comes first: an invoice, the per-lift key the payer searches for.
 */
import type { LiftRef, Plan, Target, UniQuery } from 'tallynet'
import type { VirtualClock } from 'tallynet/testing'
import type { ReferencePayload, ReferenceTerms } from './member-host.js'
import type { ReferenceMember } from './reference-network.js'
import { LIFT_INTENT } from './tally-graph.js'

/**
 * The search target a payee hands its payer out of band: a fresh member key minted under the payee's own
 * invoice label (log item 4). A circular lift is the payer invoicing itself.
 */
export function invoice(payee: ReferenceMember, label: string): Target {
	return { address: { key: payee.vault.mint(label).routine } }
}

export interface LiftRequest {
	readonly target: Target
	/** The lift's value, an integer decimal string. */
	readonly units: string
	/** The CID of the rule set to propose. */
	readonly ruleSet: string
	readonly ruleSetValues?: UniQuery<ReferenceTerms>['ruleSetValues']
	/**
	 * The transaction code's lifetime (ms), handed to `start`. Unset, `start` falls back to the query's
	 * `ttlMs` hint (`discover`'s `ttlMs` option, unset here) and then to the library's start TTL.
	 */
	readonly ttlMs?: number
}

export interface StartedLift {
	readonly liftRef: LiftRef
	readonly plan: Plan<ReferenceTerms, ReferencePayload>
	readonly query: UniQuery<ReferenceTerms>
	/** How many satisfying routes the search returned (the plan started is the best of them). */
	readonly routesFound: number
}

/**
 * Search, choose `plans[0]` (discover returns them best-first) and start it. The search runs on virtual
 * timers, so the clock is driven to idle while it runs; `start` returns once the originator's own promise
 * is stored and pushed, before any other member has heard of the lift.
 */
export async function startLift(clock: VirtualClock, payer: ReferenceMember, request: LiftRequest): Promise<StartedLift> {
	const search = payer.discovery.discover(request.target, { [LIFT_INTENT]: { units: request.units } }, {
		ruleSet: request.ruleSet,
		ruleSetValues: request.ruleSetValues ?? {},
	})
	await clock.runUntilIdle()
	const { query, plans } = await search
	const plan = plans[0]
	if (!plan) throw new Error(`${payer.nodeId} found no route to ${request.target.address.key}`)
	const liftRef = await payer.node.start({ plan, query, ttlMs: request.ttlMs })
	return { liftRef, plan, query, routesFound: plans.length }
}
