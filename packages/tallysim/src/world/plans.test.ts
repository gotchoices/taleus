/**
 * The {@link summarizePlans} tests: each summary's `path` (ordered link nonces) and `terms` (per-hop intents),
 * exercised over real discovery output and the circular (self-payment) stand-in. The load-bearing property is
 * that the `path` nonces a client receives walk back — through the same `makeNonce(sessionCode, linkId)` a
 * de-anonymiser recomputes — to a contiguous node path from the originator, exactly as the viewer draws it.
 */

import { makeNonce } from 'tallynet'
import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { buildSimNetwork, runQuery } from '../sim/harness.js'
import { linkIdForTally } from '../sim/naming.js'
import { buildCircularOutcome } from '../sim/route.js'
import { summarizePlans } from './plans.js'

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

/**
 * Walk a plan's ordered link nonces from `from`, returning the node (entity id) sequence — the de-anonymiser's
 * job, replicated inline so this stays in `tallysim` (the viewer's `createDeanonymiser` lives downstream). The
 * reverse map is `makeNonce(sessionCode, linkIdForTally(i)) → i` for every tally; a nonce that does not resolve
 * or a non-contiguous step (a tally not incident to the current node) yields `undefined`.
 */
function walkPath(network: Network, sessionCode: string, from: number, path: string[]): number[] | undefined {
	const nonceToTally = new Map<string, number>()
	for (let i = 0; i < network.tallies.length; i++) {
		nonceToTally.set(makeNonce(sessionCode, linkIdForTally(i)), i)
	}
	const nodes = [from]
	let current = from
	for (const nonce of path) {
		const resolved = nonceToTally.get(nonce)
		if (resolved === undefined) {
			return undefined
		}
		const { stock, foil } = network.tallies[resolved]
		const next = stock === current ? foil : foil === current ? stock : undefined
		if (next === undefined) {
			return undefined
		}
		nodes.push(next)
		current = next
	}
	return nodes
}

describe('summarizePlans — the plan path', () => {
	it('carries each plan\'s ordered link nonces, which walk to a contiguous node path from the originator', async () => {
		const network = diamond()
		const sim = buildSimNetwork(network, {}, 0)
		const outcome = await runQuery(sim, { from: 0, to: 3, amount: 10, depth: 4 })
		expect(outcome.found).toBe(true)

		const summaries = summarizePlans(outcome.plans)
		expect(summaries).toHaveLength(2)
		for (const summary of summaries) {
			// path is index-aligned to the hops, and every nonce resolves.
			expect(summary.path).toHaveLength(summary.hops)
			const walked = walkPath(network, outcome.sessionCode, 0, summary.path)
			// A contiguous route A(0) → … → D(3): length hops + 1, origin 0, terminus 3.
			expect(walked).toBeDefined()
			expect(walked).toHaveLength(summary.hops + 1)
			expect(walked?.[0]).toBe(0)
			expect(walked?.[walked.length - 1]).toBe(3)
		}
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
		const sim = buildSimNetwork(network, {}, 0)
		const outcome = await runQuery(sim, { from: 0, to: 3, amount: 10, depth: 4 })
		const summaries = summarizePlans(outcome.plans)
		expect(summaries.length).toBeGreaterThan(0)
		for (const summary of summaries) {
			expect(summary.terms).toHaveLength(summary.hops)
			for (const hopTerms of summary.terms) {
				expect(Number.isFinite(hopTerms.L.capFwd)).toBe(true)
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

		const summaries = summarizePlans(outcome?.plans ?? [])
		expect(summaries).toHaveLength(1)
		const loop = summaries[0]
		// The loop's nonces walk back to a closed cycle through the origin (first === last === 0).
		const walked = walkPath(network, sessionCode, 0, loop.path)
		expect(walked).toBeDefined()
		expect(walked?.[0]).toBe(0)
		expect(walked?.[walked.length - 1]).toBe(0)
		// Every hop's terms are the empty intents — a circular plan negotiates no 'L', and capacity is omitted.
		expect(loop.terms).toHaveLength(loop.hops)
		for (const hopTerms of loop.terms) {
			expect(hopTerms).toEqual({})
		}
		expect(loop.capacity).toBeUndefined()
	})
})
