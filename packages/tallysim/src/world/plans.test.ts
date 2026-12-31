/**
 * The {@link summarizePlans} tests: each summary's `path` (ordered link nonces) and `terms` (per-hop intents),
 * exercised over real discovery output and the circular (self-payment) stand-in. The load-bearing property is
 * that the `path` nonces a client receives are the plan's own nonces verbatim, and that those nonces walk back —
 * through the in-package {@link reconstructRoute} decoder (the same `makeNonce(sessionCode, linkId)` inversion a
 * client's de-anonymiser performs) — to a contiguous node path from the originator, exactly as the viewer draws.
 */

import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { buildSim } from '../sim/sim-build.js'
import { runQuery } from '../sim/harness.js'
import { buildCircularOutcome, reconstructRoute } from '../sim/route.js'
import { summarizePlans } from './plans.js'
import type { LiftTerms } from '../sim/terms.js'

/** A tally between two entities, square (balance 0) with equal credit limits in both directions. */
function tally(stock: number, foil: number, limit = 100): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** A hand-built network with test provenance. */
function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A diamond: A(0)→D(3) routes two disjoint ways, A→B→D (tallies 0,1) and A→C→D (tallies 2,3). */
function diamond(): Network {
	return net(4, [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)])
}

/** A triangle 0–1–2–0, so a self-payment at 0 clears around the ring (tallies 0,1,2). */
function triangle(): Network {
	return net(3, [tally(0, 1), tally(1, 2), tally(2, 0)])
}

describe('summarizePlans — the plan path', () => {
	it('carries each plan\'s ordered link nonces verbatim, which reconstruct to a contiguous node path from the originator', async () => {
		const network = diamond()
		const sim = buildSim(network, {}, 0)
		const outcome = await runQuery(sim, { from: 0, to: 3, amount: 10, depth: 4 })
		expect(outcome.found).toBe(true)

		const summaries = summarizePlans(outcome.plans)
		expect(summaries).toHaveLength(2)
		summaries.forEach((summary, i) => {
			const plan = outcome.plans[i]
			// The summary ships the plan's own link nonces, index-aligned to the hops.
			expect(summary.path).toEqual(plan.path.map((link) => link.nonce))
			expect(summary.path).toHaveLength(summary.hops)
			// Those nonces reconstruct — via the in-package decoder — to a contiguous A(0) → … → D(3) route.
			const { route } = reconstructRoute(network, outcome.sessionCode, 0, plan)
			expect(route).toHaveLength(summary.hops + 1)
			expect(route[0]).toBe(0)
			expect(route[route.length - 1]).toBe(3)
		})
	})

	it('carries per-hop terms index-aligned to the path, all finite (unlimited ⇒ MAX_SAFE_INTEGER, never Infinity)', async () => {
		// An unlimited-capacity diamond: the link intents still carry a finite capFwd (finiteCap at construction),
		// so the summary JSON round-trips with no Infinity.
		const network = net(4, [
			{ stock: 0, foil: 1, balance: 0, stockCreditLimit: Infinity, foilCreditLimit: Infinity },
			{ stock: 1, foil: 3, balance: 0, stockCreditLimit: Infinity, foilCreditLimit: Infinity },
			{ stock: 0, foil: 2, balance: 0, stockCreditLimit: Infinity, foilCreditLimit: Infinity },
			{ stock: 2, foil: 3, balance: 0, stockCreditLimit: Infinity, foilCreditLimit: Infinity },
		])
		const sim = buildSim(network, {}, 0)
		const outcome = await runQuery(sim, { from: 0, to: 3, amount: 10, depth: 4 })
		const summaries = summarizePlans(outcome.plans)
		expect(summaries.length).toBeGreaterThan(0)
		for (const summary of summaries) {
			expect(summary.terms).toHaveLength(summary.hops)
			for (const hopTerms of summary.terms) {
				expect(Number.isFinite((hopTerms.L as LiftTerms).capFwd)).toBe(true)
			}
			// No Infinity survives the JSON round-trip a wire transport performs on the result.
			expect(JSON.stringify(summary.terms)).not.toMatch(/null|Infinity/)
		}
	})

	it('a circular plan carries the loop\'s link nonces with empty terms (no fabricated \'L\')', () => {
		const network = triangle()
		const sessionCode = 'session-ring'
		const outcome = buildCircularOutcome(network, sessionCode, 0)
		expect(outcome).toBeDefined()
		const plans = outcome?.plans ?? []

		const summaries = summarizePlans(plans)
		expect(summaries).toHaveLength(1)
		const loop = summaries[0]
		// The summary ships the loop's own nonces, which reconstruct to a closed cycle through the origin.
		expect(loop.path).toEqual(plans[0].path.map((link) => link.nonce))
		const { route } = reconstructRoute(network, sessionCode, 0, plans[0])
		expect(route[0]).toBe(0)
		expect(route[route.length - 1]).toBe(0)
		// Every hop's terms are the empty intents — a circular plan negotiates no 'L', and capacity is omitted.
		expect(loop.terms).toHaveLength(loop.hops)
		for (const hopTerms of loop.terms) {
			expect(hopTerms).toEqual({})
		}
		expect(loop.capacity).toBeUndefined()
	})
})
