/**
 * Spread + collusion metrics for the voter-**selection** policy study (`policy.ts`): everything the baseline
 * voter-set summary reports, plus how evenly the chosen sets spread across voters and how exposed the cell is
 * to a small colluding coalition. A pure module — per-route decisions in, one summary out — in the exact mould
 * of `metrics.ts` (whose `summarizeVoterSetRun` it delegates to for the shared fields, so the two can never
 * drift and the baseline's observable behaviour is untouched).
 *
 * ── Per-voter load ─────────────────────────────────────────────────────────────────────────────────────
 * One sample per **distinct** voter appearing in any acceptable chosen set: how many acceptable chosen sets it
 * appears in. Summarised as a `DistributionSummary`. Its `max` equals `topVoterShare · acceptableRoutes` by
 * construction (both are the most-used voter's appearance count).
 *
 * ── Collusion exposure ─────────────────────────────────────────────────────────────────────────────────
 * The share of acceptable lifts the single worst **smallest splitting coalition** sits inside. For a
 * fixed-size rule the smallest coalition able to split is `s = max(1, 2Q − n)` voters: any two quorums share
 * `2Q − n` voters, so `2Q − n` split-complicit liars suffice (`tallynet`'s voting-rules split budget;
 * `BallotTwoLiars` is the `3-of-4` case, `s = 2`). Then
 * `collusionExposure = max over all s-subsets C of (acceptable chosen sets ⊇ C) / acceptableRoutes`,
 * with `collusionCoalitionSize = s` stored alongside. Implementation: each acceptable chosen set contributes
 * its `C(|set|, s)` subsets (`|set| ≤ 7`, `s ≤ 3` ⇒ ≤ 35 each) to a support count keyed by the
 * ascending-sorted subset; a set smaller than `s` contributes none (it cannot host an `s`-coalition).
 * Deterministic: sets are sorted before enumeration and the result is a max, which no key order affects.
 * Sanity anchor: at `s = 1` this equals `topVoterShare` exactly.
 *
 * ── Composition note ───────────────────────────────────────────────────────────────────────────────────
 * The inherited `composition.onRoute` distribution already answers "how often is a chosen voter also a party
 * on the route" — the hub-with-a-stake-in-the-lift edge case — so policies that draw hubs need no extra metric
 * for it; read that distribution.
 *
 * Degenerate guards exactly as `metrics.ts`: a share over zero routed payments (or zero acceptable routes) is
 * **0, never NaN**, and a distribution over zero samples reports `count: 0`.
 */

import { summarizeDistribution, type DistributionSummary } from '../metrics.js'
import { summarizeVoterSetRun, type RouteOutcome, type VoterSetRunMetrics } from './metrics.js'

/**
 * The policy study's run metrics: the full baseline {@link VoterSetRunMetrics} (shares, per-length buckets,
 * composition, concentration) plus the spread/collusion fields above.
 */
export interface VoterSetPolicyRunMetrics extends VoterSetRunMetrics {
	/** Distribution of per-voter appearance counts over acceptable chosen sets (one sample per distinct voter). */
	voterLoad: DistributionSummary
	/** The smallest splitting coalition's size for the rule: `s = max(1, 2Q − n)`. */
	collusionCoalitionSize: number
	/** Share of acceptable routes whose chosen set contains the single most-supported `s`-coalition (0 when none). */
	collusionExposure: number
}

/**
 * Aggregate one policy cell's per-route {@link RouteOutcome}s (+ the no-route count) into a
 * {@link VoterSetPolicyRunMetrics}. `rule` supplies the `n`/`Q` the coalition size derives from — the policy
 * sweep runs fixed-size choosing rules, so one `(n, Q)` describes the whole cell. Delegates the shared fields
 * to {@link summarizeVoterSetRun} unchanged.
 */
export function summarizeVoterSetPolicyRun(
	outcomes: readonly RouteOutcome[],
	noRouteCount: number,
	rule: { n: number; Q: number },
): VoterSetPolicyRunMetrics {
	const base = summarizeVoterSetRun(outcomes, noRouteCount)
	// The acceptable chosen sets in encounter order, each copied + sorted ascending (the engine already emits
	// them sorted; hand-built decisions may not be — sorting here keeps the subset keys canonical regardless).
	const acceptableChosenSets: number[][] = []
	for (const { decision } of outcomes) {
		if (decision.exists) {
			acceptableChosenSets.push([...(decision.chosen ?? [])].sort((a, b) => a - b))
		}
	}
	const s = Math.max(1, 2 * rule.Q - rule.n)
	return {
		...base,
		voterLoad: voterLoadDistribution(acceptableChosenSets),
		collusionCoalitionSize: s,
		collusionExposure: collusionExposure(acceptableChosenSets, s),
	}
}

/** Per-voter appearance counts over the acceptable chosen sets, summarised (samples keyed ascending by id). */
function voterLoadDistribution(acceptableChosenSets: readonly number[][]): DistributionSummary {
	const appearances = new Map<number, number>()
	for (const set of acceptableChosenSets) {
		for (const id of set) {
			appearances.set(id, (appearances.get(id) ?? 0) + 1)
		}
	}
	// Explicit id-ascending order (never Map insertion order) — summarizeDistribution sorts values anyway, but
	// the sample list itself stays deterministic for any caller that inspects it in a debugger.
	const samples = [...appearances.entries()].sort((a, b) => a[0] - b[0]).map(([, count]) => count)
	return summarizeDistribution(samples)
}

/** The max support share of any `s`-subset across the acceptable chosen sets (see the module docstring). */
function collusionExposure(acceptableChosenSets: readonly number[][], s: number): number {
	const acceptableRoutes = acceptableChosenSets.length
	if (acceptableRoutes === 0) {
		return 0
	}
	const support = new Map<string, number>()
	let maxSupport = 0
	for (const set of acceptableChosenSets) {
		if (s > set.length) {
			continue // too small to host an s-coalition — contributes no subset
		}
		for (const subset of combinationsOf(set, s)) {
			const key = subset.join(',')
			const count = (support.get(key) ?? 0) + 1
			support.set(key, count)
			if (count > maxSupport) {
				maxSupport = count
			}
		}
	}
	return maxSupport / acceptableRoutes
}

/** Every `k`-element combination of `items` (in `items` order). Bounded tiny here: `|items| ≤ 7`, `k ≤ 3`. */
function combinationsOf(items: readonly number[], k: number): number[][] {
	if (k === 0) {
		return [[]]
	}
	const out: number[][] = []
	for (let i = 0; i + k <= items.length; i++) {
		for (const rest of combinationsOf(items.slice(i + 1), k - 1)) {
			out.push([items[i], ...rest])
		}
	}
	return out
}
