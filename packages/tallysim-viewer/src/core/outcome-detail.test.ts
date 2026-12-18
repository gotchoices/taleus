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

describe('harmByHop — route members bucketed by hop-from-fault + outcome-aware containment', () => {
	// A chain 0—1—2—3—4; fault at entity 0, so hops are 0:0, 1:1, 2:2, 3:3, 4:4.
	const chain = networkOf(5, [tally(0, 1), tally(1, 2), tally(2, 3), tally(3, 4)])

	it('buckets each route member as 0 / 1 / 2+ by its hop from the fault seed', () => {
		// A clean commit (everyone committed) just to pin the bucketing; harm is 0 here.
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3, 4],
			outcome: 'commit', cooperatingCommitted: 5, cooperatingMembers: 5,
		})
		expect(result.buckets).toEqual({ hop0: 1, hop1: 1, hop2plus: 3 }) // 0→hop0, 1→hop1, {2,3,4}→hop2+
	})

	it('a clean COMMIT harms nobody (everyone committed) ⇒ contained', () => {
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3, 4],
			outcome: 'commit', cooperatingCommitted: 5, cooperatingMembers: 5,
		})
		expect(result.harmed).toBe(0)
		expect(result.contained).toBe(true)
	})

	it('a TORN commit FAILS when the un-committed members exceed the fault\'s direct reach', () => {
		// 3 members failed to commit (committed 2 of 5) but only hop0(1) + hop1(1) = 2 sit within reach: 3 > 2 ⇒ ✗.
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3],
			outcome: 'commit', cooperatingCommitted: 2, cooperatingMembers: 5,
		})
		expect(result.harmed).toBe(3)
		expect(result.contained).toBe(false)
	})

	it('a TORN commit within the fault\'s direct reach PASSES (shortfall ≤ hop 0 + hop 1)', () => {
		// 1 member failed to commit, and 2 members sit at hop ≤ 1 (entities 0 and 1): 1 <= 2 ⇒ contained.
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2],
			outcome: 'commit', cooperatingCommitted: 4, cooperatingMembers: 5,
		})
		expect(result.harmed).toBe(1)
		expect(result.contained).toBe(true)
	})

	it('a clean VOID over a long route harms nobody — NOT a false ✗ (the regression this ticket fixes)', () => {
		// The exact shape that produced the old false-✗: a voided long chain where members sit at hop 2+. In a
		// clean void NO member commits (cooperatingCommitted 0), so harm is 0, NOT "every member stranded".
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3, 4],
			outcome: 'void', cooperatingCommitted: 0, cooperatingMembers: 5,
		})
		expect(result.harmed).toBe(0)
		expect(result.contained).toBe(true) // locks out the inverted alarm forever
		expect(result.contained).not.toBe(false)
	})

	it('a TORN void (members committed despite the overall void) beyond reach FAILS', () => {
		// Broken atomicity: 3 members committed under an overall VOID (harmed = cooperatingCommitted = 3), but only
		// hop0(1) + hop1(1) = 2 sit within the fault's direct reach: 3 > 2 ⇒ ✗. The divergence model catches this
		// torn void, where a "treat non-commit as 0 harm" gate would silently pass it.
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3],
			outcome: 'void', cooperatingCommitted: 3, cooperatingMembers: 5,
		})
		expect(result.harmed).toBe(3)
		expect(result.contained).toBe(false)
	})

	it('a PENDING lift reports no harm (no decision ⇒ nothing to diverge from) ⇒ contained', () => {
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1, 2, 3, 4],
			outcome: 'pending', cooperatingCommitted: 0, cooperatingMembers: 5,
		})
		expect(result.harmed).toBe(0)
		expect(result.contained).toBe(true)
	})

	it('seeds from every fault at hop 0 (a tally fault\'s two endpoints are both hop 0)', () => {
		// Fault the middle tally (1—2): seeds [1, 2] both at hop 0. Then 0 and 3 are hop 1, 4 is hop 2.
		const result = harmByHop({
			network: chain, faultSeeds: [1, 2], routeMembers: [0, 1, 2, 3, 4],
			outcome: 'commit', cooperatingCommitted: 5, cooperatingMembers: 5,
		})
		expect(result.buckets).toEqual({ hop0: 2, hop1: 2, hop2plus: 1 }) // {1,2}→0, {0,3}→1, {4}→2+
	})

	it('buckets a route member unreachable from the fault as 2+ (shares no tally with the fault)', () => {
		// Entity 4 sits in its own component; the fault is at entity 0. Entity 4 is unreachable ⇒ 2+.
		const split = networkOf(5, [tally(0, 1), tally(1, 2)])
		const result = harmByHop({
			network: split, faultSeeds: [0], routeMembers: [0, 1, 4],
			outcome: 'commit', cooperatingCommitted: 3, cooperatingMembers: 3,
		})
		expect(result.buckets).toEqual({ hop0: 1, hop1: 1, hop2plus: 1 }) // 0→0, 1→1, 4 unreachable→2+
	})

	it('clamps a negative commit shortfall to zero (defensive — committed should never exceed members)', () => {
		const result = harmByHop({
			network: chain, faultSeeds: [0], routeMembers: [0, 1],
			outcome: 'commit', cooperatingCommitted: 7, cooperatingMembers: 2,
		})
		expect(result.harmed).toBe(0)
		expect(result.contained).toBe(true)
	})
})
