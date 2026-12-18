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

/** A search's best route, not yet started. */
export interface FoundRoute {
	readonly plan: Plan<ReferenceTerms, ReferencePayload>
	readonly query: UniQuery<ReferenceTerms>
	/** How many satisfying routes the search returned (`plan` is the best of them). */
	readonly routesFound: number
}

export interface StartedLift extends FoundRoute {
	readonly liftRef: LiftRef
}

/**
 * Search, then start the best route ({@link findRoute}, {@link startRoute}): one lift at a time. A
 * scenario running two at once searches both first, since a search drives the clock to idle — through
 * every lift already started, a waiting one's recovery loop to its give-up included.
 */
export async function startLift(clock: VirtualClock, payer: ReferenceMember, request: LiftRequest): Promise<StartedLift> {
	return startRoute(payer, await findRoute(clock, payer, request), request.ttlMs)
}

/**
 * Search and choose `plans[0]` (discover returns them best-first). The search runs on virtual timers, so
 * the clock is driven to idle while it runs. Throws when no route satisfies the request.
 */
export async function findRoute(clock: VirtualClock, payer: ReferenceMember, request: LiftRequest): Promise<FoundRoute> {
	const search = payer.discovery.discover(request.target, { [LIFT_INTENT]: { units: request.units } }, {
		ruleSet: request.ruleSet,
		ruleSetValues: request.ruleSetValues ?? {},
	})
	await clock.runUntilIdle()
	const { query, plans } = await search
	const plan = plans[0]
	if (!plan) throw new Error(`${payer.nodeId} found no route to ${request.target.address.key}`)
	return { plan, query, routesFound: plans.length }
}

/**
 * Start a found route; `ttlMs` as {@link LiftRequest.ttlMs}. Returns once the originator's own promise is
 * stored and pushed, before any other member has heard of the lift.
 */
export async function startRoute(payer: ReferenceMember, route: FoundRoute, ttlMs?: number): Promise<StartedLift> {
	const liftRef = await payer.node.start({ plan: route.plan, query: route.query, ttlMs })
	return { ...route, liftRef }
}
