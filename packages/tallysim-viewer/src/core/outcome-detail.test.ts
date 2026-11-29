import { FORMAT_VERSION, type Network, type Tally } from 'tallysim'
import { harmByHop, voidReasonSentence } from './outcome-detail.js'

/** A minimal network wrapper so each test states only the tallies it cares about (mirrors hops.test.ts). */
function networkOf(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION } }
}

/** A finite tally with the given endpoints — only `stock`/`foil` matter for hops (capacity is ignored). */
function tally(stock: number, foil: number): Tally {
	return { stock, foil, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }
}

describe('voidReasonSentence — a reason CODE becomes one plain sentence', () => {
	it('maps each known VoidReason code to a plain sentence (never the bare code)', () => {
		expect(voidReasonSentence('refused-promise')).toBe('a partner refused to promise')
		expect(voidReasonSentence('voted-no-commit')).toBe('a voter voted not to commit')
		expect(voidReasonSentence('stalled')).toBe('the lift stalled — some voters could never be reached')
		expect(voidReasonSentence('expired')).toBe("the lift's deadline passed before it could settle")
	})

	it('falls back to a generic sentence for an unknown or undefined reason (no bare code leaks through)', () => {
		expect(voidReasonSentence(undefined)).toBe('the lift did not commit')
		expect(voidReasonSentence('some-future-code')).toBe('the lift did not commit')
		expect(voidReasonSentence('')).toBe('the lift did not commit')
	})
})

describe('harmByHop — route members bucketed by hop-from-fault + containment', () => {
	// A chain 0—1—2—3—4; fault at entity 0, so hops are 0:0, 1:1, 2:2, 3:3, 4:4.
	const chain = networkOf(5, [tally(0, 1), tally(1, 2), tally(2, 3), tally(3, 4)])

	it('buckets each route member as 0 / 1 / 2+ by its hop from the fault seed', () => {
		const result = harmByHop({ network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3, 4] })
		expect(result.buckets).toEqual({ hop0: 1, hop1: 1, hop2plus: 3 }) // 0→hop0, 1→hop1, {2,3,4}→hop2+
	})

	it('PASSES containment when the shortfall is within the fault\'s direct reach (hop 0 + hop 1)', () => {
		// 1 stranded member, and 2 members sit at hop ≤ 1 (entities 0 and 1): 1 <= 2 ⇒ contained.
		const result = harmByHop({ network: chain, faultSeeds: [0], routeMembers: [0, 1, 2], stranded: 1 })
		expect(result.contained).toBe(true)
		expect(result.stranded).toBe(1)
	})

	it('FAILS containment when the shortfall exceeds the fault\'s direct reach (the break-it-and-see alarm)', () => {
		// 3 stranded but only hop0(1) + hop1(1) = 2 members are within direct reach: 3 > 2 ⇒ NOT contained.
		const result = harmByHop({ network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3], stranded: 3 })
		expect(result.contained).toBe(false)
	})

	it('PASSES trivially when nothing is stranded (a clean commit / clean void)', () => {
		const result = harmByHop({ network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3, 4] })
		expect(result.stranded).toBe(0)
		expect(result.contained).toBe(true)
	})

	it('seeds from every fault at hop 0 (a tally fault\'s two endpoints are both hop 0)', () => {
		// Fault the middle tally (1—2): seeds [1, 2] both at hop 0. Then 0 and 3 are hop 1, 4 is hop 2.
		const result = harmByHop({ network: chain, faultSeeds: [1, 2], routeMembers: [0, 1, 2, 3, 4] })
		expect(result.buckets).toEqual({ hop0: 2, hop1: 2, hop2plus: 1 }) // {1,2}→0, {0,3}→1, {4}→2+
	})

	it('buckets a route member unreachable from the fault as 2+ (shares no tally with the fault)', () => {
		// Entity 4 sits in its own component; the fault is at entity 0. Entity 4 is unreachable ⇒ 2+.
		const split = networkOf(5, [tally(0, 1), tally(1, 2)])
		const result = harmByHop({ network: split, faultSeeds: [0], routeMembers: [0, 1, 4] })
		expect(result.buckets).toEqual({ hop0: 1, hop1: 1, hop2plus: 1 }) // 0→0, 1→1, 4 unreachable→2+
	})

	it('clamps a negative shortfall to zero (defensive — committed should never exceed members)', () => {
		const result = harmByHop({ network: chain, faultSeeds: [0], routeMembers: [0, 1], stranded: -5 })
		expect(result.stranded).toBe(0)
		expect(result.contained).toBe(true)
	})
})
