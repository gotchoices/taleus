/**
 * Summarise the plans a discovery query returned, so a {@link World} client can choose one to settle without
 * re-deriving anything. Each {@link PlanSummary} reports the plan's **capacity**, **hop count** and **voters**
 * — read straight off the plan's own negotiated per-hop terms and its folded `['V']` members, never a
 * whole-graph lookup (the no-god-view rule: the summary sees only what discovery handed the originator). See
 * `docs/design.md` § Control / the command set.
 *
 * The `index` is the plan's position in `outcome.plans` — discovery order — which is exactly what a
 * `proceed { planIndex }` command addresses.
 */

import { MemberTypes, type Plan } from 'tallynet'
import type { LiftTerms } from '../sim/terms.js'

/** The single lift intent code this tier negotiates (matches `sim/harness.ts`'s `LIFT_CODE`). */
const LIFT_CODE = 'L'

/** One found plan, summarised for a caller choosing which to settle. */
export interface PlanSummary {
	/** Discovery order — the index `proceed.planIndex` addresses. */
	index: number
	/** Hop count = `plan.path.length`. */
	hops: number
	/**
	 * The plan's bottleneck forward capacity: the minimum negotiated `capFwd` over its hops. **Omitted** when a
	 * link carries no `'L'` intent — a circular plan from `buildCircularOutcome` sets every link's `intents: {}`,
	 * and reaching into the whole graph to fill it in would break the no-god-view rule, so it stays absent there.
	 */
	capacity?: number
	/** Entity ids of the plan's `['V']` voters (an off-route referee with a non-numeric key is skipped). */
	voters: number[]
}

/** Summarise each plan in discovery order. */
export function summarizePlans(plans: Plan<LiftTerms, unknown>[]): PlanSummary[] {
	return plans.map((plan, index) => summarizePlan(plan, index))
}

/** One plan's summary: hop count, bottleneck forward capacity (when every hop carries an `'L'` intent), voters. */
function summarizePlan(plan: Plan<LiftTerms, unknown>, index: number): PlanSummary {
	const summary: PlanSummary = { index, hops: plan.path.length, voters: planVoters(plan) }
	const capacity = planCapacity(plan)
	if (capacity !== undefined) {
		summary.capacity = capacity
	}
	return summary
}

/**
 * The minimum forward capacity over a plan's hops, read from each hop's own negotiated `'L'` terms. Returns
 * `undefined` when the plan has no hops, or when any hop carries no `'L'` intent (a circular plan's links carry
 * `intents: {}`) — the honest "capacity unknown from the plan alone" answer, not a whole-graph read.
 */
function planCapacity(plan: Plan<LiftTerms, unknown>): number | undefined {
	if (plan.path.length === 0) {
		return undefined
	}
	let min = Infinity
	for (const link of plan.path) {
		const terms = link.intents[LIFT_CODE]
		if (terms === undefined) {
			return undefined
		}
		if (terms.capFwd < min) {
			min = terms.capFwd
		}
	}
	return min
}

/**
 * The plan's voter entity ids: the `['V']` members, each read as `Number(member.address.key)`. In a discovered
 * plan a member's key IS its node name (`String(id)`), so `Number()` recovers the id; an off-route referee with
 * a non-numeric key yields `NaN` and is skipped (it is not an entity on this graph).
 */
function planVoters(plan: Plan<LiftTerms, unknown>): number[] {
	const voters: number[] = []
	for (const member of plan.members) {
		if (!member.types.includes(MemberTypes.voter)) {
			continue
		}
		const id = Number(member.address.key)
		if (!Number.isNaN(id)) {
			voters.push(id)
		}
	}
	return voters
}
