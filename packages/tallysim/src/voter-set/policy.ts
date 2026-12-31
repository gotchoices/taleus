/**
 * Voter-**selection** policies: given a route, a voting rule, an acceptance test, a trust reading and the hub
 * set, *which* concrete voter group (if any) is chosen for this route? The existence engine (`acceptance.ts`)
 * answers only "does an acceptable group exist, and what is the first-feasible one under the proposer bias" —
 * always the same few most-widely-trusted hubs. The policies here choose **among** the acceptable groups to
 * spread the voter load across many hubs, trading some acceptance for lower concentration / collusion exposure
 * (measured by `policy-metrics.ts`). Pure, platform-neutral core: no runner, no CLI, no filesystem.
 *
 * ── Scope: choosing rules only ─────────────────────────────────────────────────────────────────────────
 * Policies apply to the choosing rules (`single-referee`, `3-of-4`, `5-of-7`) only. `all-participants` has no
 * selection freedom — its voters ARE the route parties — so it is out of scope for the policy sweep (its low
 * concentration is already measured by the baseline `voter-set-acceptance` experiment). A selector throws a
 * clear error if a caller passes it.
 *
 * ── State: one selector per matrix cell, routes in draw order ──────────────────────────────────────────
 * A selector is **stateful per matrix cell** (one `rule × test × trust × fraction × policy-param` combination):
 * `share-cap` carries per-voter usage against its cap, `rotating-panel` (`least-used`) carries usage for its
 * ranking, and the seeded draws advance one injected PRNG. The cell's routes must be processed in a single
 * **deterministic order** (the route draw order). The same ordered input with a same-seeded PRNG reproduces the
 * same chosen sets exactly; *reordering* the routes can legitimately change them (`share-cap` caps whoever
 * filled up first) — cross-seed stability is the experiment's job (3 seeds), not this module's.
 *
 * ── The policies ───────────────────────────────────────────────────────────────────────────────────────
 * - **`minimal`** — the baseline column: exactly the existence engine's first-feasible chosen set, with every
 *   voter eligible. Byte-identical to `evaluateRoute`'s answer for the same inputs.
 * - **`share-cap` (k ∈ (0, 1])** — no voter may sit in more than a fraction `k` of the chosen sets:
 *   `cap = max(1, floor(k · routedCount))` chosen-set appearances per voter. Each route runs the same existence
 *   search with capped voters ineligible; if nothing feasible remains under the cap the route is
 *   **unacceptable** — that lost acceptance is the policy's price for spread. The search keeps its proposer
 *   bias among the still-eligible voters, so once the top hub caps out the next hub takes over: the cap rotates
 *   the load deterministically.
 *   NOTE: the `max(1, …)` clamp means the tightest achievable per-voter share is `1 / routedCount`; a bare
 *   `floor` would let a very small `k` on a small route count exclude *every* voter and force 0 % acceptance.
 *   If a study ever wants that un-clamped extreme, revisit the clamp.
 * - **`rotating-panel` (`uniform` | `least-used`)** — the group is drawn from the **panel pool**: the hubs
 *   every party on the route trusts (the real intersection of the parties' trusted sets ∩ the hub set, so it is
 *   correct for any trust reading, not only the two the study sweeps). Every pool member is trusted by every
 *   party, so any size-`n` draw passes every non-degenerate test (`u_p = 0`). `|pool| < n` ⇒ the route is
 *   unacceptable (not enough universally-trusted hubs). `uniform` draws `n` distinct hubs seeded; `least-used`
 *   takes the `n` least-used hubs (per-cell usage), ties broken by a seeded shuffle — the strongest spreader.
 * - **`mixed`** — the group is one seeded-drawn **on-route party** plus `n − 1` hubs drawn from the panel pool
 *   (excluding that party). The one on-route party contributes at most 1 to any *other* party's untrusted
 *   count, so the group fits the `split`/`stall` budget for `3-of-4` (`t = 1`) and `5-of-7` (`t = 2`) while
 *   diluting hub usage by one slot. The constructed group is **verified** against the test before being
 *   returned (cheap: `n ≤ 7`): under `single-referee` (`t = 0`, and `n = 1` means the group is the party
 *   *alone*) it fails whenever any party distrusts the drawn party — a legitimately degenerate corner the
 *   verification reports as unacceptable rather than mis-approving.
 */

import {
	acceptanceThreshold,
	ALL_PARTICIPANTS_LABEL,
	evaluateRoute,
	type AcceptanceTest,
	type VoterSetDecision,
	type VotingRule,
} from './acceptance.js'

/** How a `rotating-panel` selector picks from the panel pool. */
export type RotatingPanelMode = 'uniform' | 'least-used'

/** Which selection policy a selector runs — see the module docstring for each policy's meaning. */
export type SelectionPolicy =
	| { kind: 'minimal' }
	| { kind: 'share-cap'; k: number }
	| { kind: 'rotating-panel'; mode: RotatingPanelMode }
	| { kind: 'mixed' }

/**
 * The injected seeded PRNG surface the draws consume — structurally satisfied by `SeededRandom` from
 * `tallynet/testing` (which the runner seeds per cell). Injected so this module never touches a global
 * randomness source and stays platform-neutral.
 */
export interface PolicyRng {
	/** An integer in `[0, maxExclusive)`; `maxExclusive` must be a positive integer. */
	nextInt(maxExclusive: number): number
}

/**
 * One stateful per-cell selector: call it once per route, **in the cell's route draw order**. Same parameter
 * shape as {@link evaluateRoute} so the metrics layer is shared. Throws on an `all-participants` rule.
 */
export type PolicySelector = (
	route: number[],
	trustedFor: (p: number) => Set<number>,
	rule: VotingRule,
	test: AcceptanceTest,
	wellKnown: Set<number>,
	entityCount: number,
) => VoterSetDecision

/**
 * Create one stateful selector for one matrix cell. `routedCount` is the number of routed payments the cell
 * will process (known up front; `share-cap` derives its cap from it), and `rng` is the cell's seeded PRNG
 * (advanced by the seeded draws, in route order). The returned selector must then see the cell's routes in
 * their deterministic draw order — see the module docstring on state and order sensitivity.
 *
 * NOTE: one injected PRNG is advanced across the cell's routes in draw order, so a route's draw depends on how
 * many draws earlier routes consumed — deterministic for a fixed route order, but not per-route-index
 * independent. If the runner (13.97.2) ever needs seeding that is independent of earlier routes' consumption,
 * give this factory a seed (or an rng-factory keyed by route index) instead of a single rng.
 */
export function makePolicySelector(policy: SelectionPolicy, routedCount: number, rng: PolicyRng): PolicySelector {
	if (!Number.isInteger(routedCount) || routedCount < 0) {
		throw new Error(`makePolicySelector: routedCount must be a non-negative integer, got ${String(routedCount)}`)
	}
	switch (policy.kind) {
		case 'minimal': {
			return (route, trustedFor, rule, test, wellKnown, entityCount) => {
				rejectAllParticipants(rule)
				return evaluateRoute(route, trustedFor, rule, test, wellKnown, entityCount)
			}
		}
		case 'share-cap': {
			return makeShareCapSelector(policy.k, routedCount)
		}
		case 'rotating-panel': {
			return makeRotatingPanelSelector(policy.mode, rng)
		}
		case 'mixed': {
			return makeMixedSelector(rng)
		}
		default: {
			// Exhaustiveness guard: a new SelectionPolicy kind must add its own case here.
			throw new Error(`makePolicySelector: unknown policy kind ${String((policy as SelectionPolicy).kind)}`)
		}
	}
}

/** Fail loud on the one rule that has no selection freedom (see the module docstring's scope section). */
function rejectAllParticipants(rule: VotingRule): void {
	if (rule.label === ALL_PARTICIPANTS_LABEL) {
		throw new Error(
			'policy selector: all-participants has no selection freedom (its voters are the route parties) — evaluate it with evaluateRoute directly, not through a policy',
		)
	}
}

/** `share-cap`: the existence search with capped voters ineligible; per-cell usage state. */
function makeShareCapSelector(k: number, routedCount: number): PolicySelector {
	if (!(k > 0 && k <= 1)) {
		throw new Error(`makePolicySelector: share-cap k must be in (0, 1], got ${String(k)}`)
	}
	// NOTE: clamped to ≥ 1 — a bare floor would let a tiny k·routedCount exclude every voter and force 0 %
	// acceptance; the clamp keeps the tightest share at 1/routedCount so the trade-off curve stays meaningful.
	const cap = Math.max(1, Math.floor(k * routedCount))
	const usage = new Map<number, number>()
	const isEligible = (id: number): boolean => (usage.get(id) ?? 0) < cap

	return (route, trustedFor, rule, test, wellKnown, entityCount) => {
		rejectAllParticipants(rule)
		const decision = evaluateRoute(route, trustedFor, rule, test, wellKnown, entityCount, isEligible)
		if (decision.exists) {
			for (const id of decision.chosen as number[]) {
				usage.set(id, (usage.get(id) ?? 0) + 1)
			}
		}
		return decision
	}
}

/** `rotating-panel`: draw the whole group from the universally-trusted hub pool; see the module docstring. */
function makeRotatingPanelSelector(mode: RotatingPanelMode, rng: PolicyRng): PolicySelector {
	const usage = new Map<number, number>() // least-used ranking state; unread by `uniform`

	return (route, trustedFor, rule, test, wellKnown, entityCount) => {
		rejectAllParticipants(rule)
		const { n } = rule
		if (acceptanceThreshold(rule, test) < 0) {
			return { exists: false } // degenerate rule/test combination: no set can ever pass (u ≥ 0 > t)
		}
		const pool = panelPool(route, trustedFor, wellKnown, entityCount)
		if (pool.length < n) {
			return { exists: false } // fewer universally-trusted hubs than the rule needs
		}
		let chosen: number[]
		if (mode === 'uniform') {
			chosen = drawDistinct(pool, n, rng)
		} else {
			// least-used: seeded shuffle first, then a STABLE sort by usage ascending — the shuffle is the
			// tie-break, so equal-usage hubs rotate rather than always yielding the lowest id.
			const ranked = shuffled(pool, rng)
			ranked.sort((a, b) => (usage.get(a) ?? 0) - (usage.get(b) ?? 0))
			chosen = ranked.slice(0, n)
			for (const id of chosen) {
				usage.set(id, (usage.get(id) ?? 0) + 1)
			}
		}
		chosen.sort((a, b) => a - b)
		return decisionFromChosen(chosen, new Set(route), wellKnown)
	}
}

/** `mixed`: one seeded on-route party + `n − 1` pool hubs, verified against the test before returning. */
function makeMixedSelector(rng: PolicyRng): PolicySelector {
	return (route, trustedFor, rule, test, wellKnown, entityCount) => {
		rejectAllParticipants(rule)
		const { n } = rule
		const t = acceptanceThreshold(rule, test)
		const party = route[rng.nextInt(route.length)]
		const pool = panelPool(route, trustedFor, wellKnown, entityCount).filter((id) => id !== party)
		if (pool.length < n - 1) {
			return { exists: false } // not enough universally-trusted hubs to fill the non-party slots
		}
		const chosen = [party, ...drawDistinct(pool, n - 1, rng)].sort((a, b) => a - b)
		// Verify (don't assume) acceptance: the pool hubs contribute u = 0 everywhere, so only the drawn party
		// can be distrusted (u ≤ 1 per other party) — but single-referee's t = 0 and degenerate t < 0 fail here.
		for (const p of route) {
			const trusted = trustedFor(p)
			let u = 0
			for (const v of chosen) {
				if (!trusted.has(v)) {
					u++
				}
			}
			if (u > t) {
				return { exists: false }
			}
		}
		return decisionFromChosen(chosen, new Set(route), wellKnown)
	}
}

/**
 * The panel pool: hubs (members of `wellKnown` within the entity universe) that **every** route party trusts —
 * the real per-party intersection, so it is correct for any trust reading (under the `well-known` /
 * `partners+well-known` readings every party trusts every hub, and the pool is simply the hub set). Returned
 * ascending by id for determinism; the per-party trusted sets are materialised once per route.
 */
function panelPool(
	route: number[],
	trustedFor: (p: number) => Set<number>,
	wellKnown: Set<number>,
	entityCount: number,
): number[] {
	const partySets = route.map((p) => trustedFor(p))
	const hubs = [...wellKnown].filter((id) => id >= 0 && id < entityCount).sort((a, b) => a - b)
	return hubs.filter((hub) => partySets.every((trusted) => trusted.has(hub)))
}

/** `count` distinct seeded draws from `pool` (a partial Fisher–Yates); requires `count ≤ pool.length`. */
function drawDistinct(pool: readonly number[], count: number, rng: PolicyRng): number[] {
	const arr = [...pool]
	for (let i = 0; i < count; i++) {
		const j = i + rng.nextInt(arr.length - i)
		const tmp = arr[i]
		arr[i] = arr[j]
		arr[j] = tmp
	}
	return arr.slice(0, count)
}

/** A full seeded Fisher–Yates shuffle of `pool` (fresh array; the input is untouched). */
function shuffled(pool: readonly number[], rng: PolicyRng): number[] {
	const arr = [...pool]
	for (let i = 0; i < arr.length - 1; i++) {
		const j = i + rng.nextInt(arr.length - i)
		const tmp = arr[i]
		arr[i] = arr[j]
		arr[j] = tmp
	}
	return arr
}

/**
 * Build the {@link VoterSetDecision} for a policy-constructed `chosen` set (ids ascending): the same
 * composition counts `acceptance.ts` computes for its own chosen sets. (Re-stated here rather than exported
 * from `acceptance.ts` — the baseline engine file stays byte-behaviour-frozen apart from the eligibility
 * predicate.) A chosen hub that is itself a route party is a valid voter with a stake in the lift; it counts
 * in `onRouteCount` and surfaces in the metrics' `composition.onRoute` distribution.
 */
function decisionFromChosen(chosen: number[], routeSet: Set<number>, wellKnown: Set<number>): VoterSetDecision {
	let onRouteCount = 0
	let wellKnownCount = 0
	for (const id of chosen) {
		if (routeSet.has(id)) {
			onRouteCount++
		}
		if (wellKnown.has(id)) {
			wellKnownCount++
		}
	}
	return {
		exists: true,
		chosen,
		onRouteCount,
		outsiderCount: chosen.length - onRouteCount,
		wellKnownCount,
	}
}
