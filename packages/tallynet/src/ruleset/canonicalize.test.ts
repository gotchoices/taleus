import { base58btc } from 'multiformats/bases/base58'
import { CID } from 'multiformats/cid'
import { canonicalize, validateStructure } from './canonicalize.js'
import { cidOf } from './encode.js'
import { app, boolLit, intLit, param, ratioLit, sym, type Expr } from './expr.js'
import type { RuleSet } from './model.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'

/**
 * A fresh, structurally valid rule set to mutate per test (the ChipNet fixture as a base). JSON
 * clone, not `structuredClone`: a rule set is plain JSON-like data, and under jest
 * `structuredClone` returns objects from another realm, which the encoder's plain-prototype check
 * (shared with `digest.ts`) correctly refuses.
 */
function base(): RuleSet {
	return JSON.parse(JSON.stringify(chipnetRuleSet)) as RuleSet
}

describe('canonicalize', () => {
	it('is idempotent on both worked examples', () => {
		for (const rs of [chipnetRuleSet, leadingCandidateRuleSet]) {
			const once = canonicalize(rs)
			expect(canonicalize(once)).toEqual(once)
		}
	})

	it('sorts and de-dupes the set-like string lists (requires, optional, facts, checked)', () => {
		const rs = base()
		rs.requires = ['vote.count', 'refusal.voids', 'vote.count']
		rs.optional = ['zeta', 'alpha', 'alpha']
		const out = canonicalize(rs)
		expect(out.requires).toEqual(['refusal.voids', 'vote.count'])
		expect(out.optional).toEqual(['alpha', 'zeta'])
		expect(out.facts).toEqual([...rs.facts].sort())
	})

	it('sorts an enum type’s value list as a set', () => {
		const rs = base()
		rs.params.mode = { type: { enum: ['b', 'a', 'b'] }, scope: 'lift', from: 'originator' }
		expect(canonicalize(rs).params.mode.type).toEqual({ enum: ['a', 'b'] })
	})

	it('sorts and de-dupes a member-set default as a set (same default, same CID)', () => {
		const rs = base()
		rs.params.cohort = { type: 'member-set', scope: 'lift', from: 'originator', default: ['b', 'a', 'b'] }
		expect(canonicalize(rs).params.cohort.default).toEqual(['a', 'b'])
	})

	it('sorts constraints by canonical bytes and de-dupes, leaving rank and deciders.order alone', () => {
		const c1: Expr = app('>', param('step'), param('deliveryBound'))
		const c2: Expr = app('<', param('grace'), param('expiry'))
		const rs = base()
		rs.params.step = { type: 'duration', scope: 'lift', from: 'originator' }
		rs.params.deliveryBound = { type: 'duration', scope: 'lift', from: 'originator' }
		rs.params.grace = { type: 'duration', scope: 'node', from: 'each', default: 5000 }
		rs.constraints = [c1, c2, c1]
		const forward = canonicalize(rs)
		rs.constraints = [c2, c1]
		const backward = canonicalize(rs)
		expect(forward.constraints).toEqual(backward.constraints)
		expect(forward.constraints).toHaveLength(2)
		// Ordered lists are untouched.
		expect(forward.rank).toEqual(chipnetRuleSet.rank)
		expect(forward.deciders.order).toEqual(['void', 'commit'])
	})

	it('omits empty optional collections entirely (empty equals absent)', () => {
		const rs = base()
		rs.optional = []
		rs.constraints = []
		rs.checked = []
		rs.licences = {}
		rs.limits = {}
		rs.deciders.order = []
		const out = canonicalize(rs)
		expect(out).not.toHaveProperty('optional')
		expect(out).not.toHaveProperty('constraints')
		expect(out).not.toHaveProperty('checked')
		expect(out).not.toHaveProperty('licences')
		expect(out).not.toHaveProperty('limits')
		expect(out.deciders).not.toHaveProperty('order')
		expect(out).toEqual(canonicalize({ ...base(), deciders: { conditions: base().deciders.conditions } }))
	})

	it('reduces ratios to lowest terms with the sign on the numerator', () => {
		const rs = base()
		rs.constraints = [app('>=', ratioLit(2, 4), ratioLit(1, -2))]
		const [constraint] = canonicalize(rs).constraints ?? []
		expect(constraint).toEqual(app('>=', ratioLit(1, 2), ratioLit(-1, 2)))
		rs.params.share = { type: 'ratio', scope: 'lift', from: 'originator', range: [[0, 10], [10, 4]], default: [0, -3] }
		const share = canonicalize(rs).params.share
		expect(share.range).toEqual([[0, 1], [5, 2]])
		expect(share.default).toEqual([0, 1])
	})

	it('normalises a CID string written in a non-canonical multibase', () => {
		const rs = base()
		const canonicalProse = rs.prose
		rs.prose = CID.parse(canonicalProse).toString(base58btc)
		expect(rs.prose.startsWith('z')).toBe(true)
		expect(canonicalize(rs).prose).toBe(canonicalProse)
	})
})

describe('validateStructure rejections', () => {
	it('rejects a non-integer number anywhere, with a path', () => {
		const rs = base()
		rs.params.expiry.default = 1.5
		expect(() => validateStructure(rs)).toThrow(/non-integer number.*\$\.params\.expiry\.default/)
	})

	it('rejects a bigint (rule-set integers are plain numbers)', () => {
		const rs = base()
		rs.params.expiry.default = 5n as unknown as number
		expect(() => validateStructure(rs)).toThrow(/bigint.*\$\.params\.expiry\.default/)
	})

	it('rejects a ratio with a zero denominator', () => {
		const rs = base()
		rs.constraints = [ratioLit(1, 0)]
		expect(() => validateStructure(rs)).toThrow(/denominator must not be zero.*constraints\[0\]/)
	})

	it("rejects the reserved outcome name 'order'", () => {
		const rs = base()
		rs.deciders.conditions.order = boolLit(true)
		expect(() => validateStructure(rs)).toThrow(/'order' is a reserved outcome name/)
	})

	it('rejects an unparseable CID string instead of keeping it', () => {
		const rs = base()
		rs.prose = 'not-a-cid'
		expect(() => validateStructure(rs)).toThrow(/not a parseable CID string.*\$\.prose/)
		const withChecked = base()
		withChecked.checked = ['also-not-a-cid']
		expect(() => validateStructure(withChecked)).toThrow(/\$\.checked\[0\]/)
	})

	it('rejects a missing required key', () => {
		const rs = base()
		delete (rs as Partial<RuleSet>).rank
		expect(() => validateStructure(rs)).toThrow(/missing required key 'rank'/)
	})

	it('rejects an unknown top-level key (round-trip safety)', () => {
		const rs = base() as RuleSet & { extra?: string }
		rs.extra = 'surprise'
		expect(() => validateStructure(rs)).toThrow(/unknown key 'extra'/)
	})

	it('rejects a malformed rank rule and a malformed expression node', () => {
		const rs = base()
		rs.rank = [{ then: 'value' } as unknown as RuleSet['rank'][number]]
		expect(() => validateStructure(rs)).toThrow(/either 'if' or 'else'/)
		const bad = base()
		bad.constraints = [{ k: 'mystery', v: 1 } as unknown as Expr]
		expect(() => validateStructure(bad)).toThrow(/unknown expression kind "mystery"/)
	})

	it('rejects a range on a type without a bound shape', () => {
		const rs = base()
		rs.params.voter.range = [1, 2]
		expect(() => validateStructure(rs)).toThrow(/range is not supported for type "member-set"/)
	})

	it('rejects a default that is not of its declared shape', () => {
		const rs = base()
		rs.params.expiry.default = [1, 2] // duration default must be a plain integer
		expect(() => validateStructure(rs)).toThrow(/\$\.params\.expiry\.default/)
	})

	it('accepts both worked examples', () => {
		expect(() => validateStructure(chipnetRuleSet)).not.toThrow()
		expect(() => validateStructure(leadingCandidateRuleSet)).not.toThrow()
	})

	it('sym and param are distinct node kinds (a param reference is not an opaque symbol)', () => {
		expect(sym('voter')).not.toEqual(param('voter'))
	})
})

describe('validateStructure internal-consistency rejections', () => {
	it('rejects a dangling param ref in deciders.conditions', () => {
		const rs = base()
		rs.deciders.conditions.commit = app('>', param('nope'), intLit(0))
		expect(() => validateStructure(rs)).toThrow(/undeclared parameter 'nope'.*\$\.deciders\.conditions\.commit/)
	})

	it('rejects a dangling param ref in licences.by, .requires and .expects', () => {
		const byBad = base()
		byBad.licences = { 'release(e)': { by: param('nope') } }
		expect(() => validateStructure(byBad)).toThrow(/undeclared parameter 'nope'.*\$\.licences\.release\(e\)\.by/)
		const requiresBad = base()
		requiresBad.licences = { 'release(e)': { by: boolLit(true), requires: param('nope') } }
		expect(() => validateStructure(requiresBad)).toThrow(/undeclared parameter 'nope'.*\$\.licences\.release\(e\)\.requires/)
		const expectsBad = base()
		expectsBad.licences = { 'release(e)': { by: boolLit(true), expects: param('nope') } }
		expect(() => validateStructure(expectsBad)).toThrow(/undeclared parameter 'nope'.*\$\.licences\.release\(e\)\.expects/)
	})

	it('rejects a dangling param ref in rank[i].if', () => {
		const rs = base()
		rs.rank = [{ if: app('>', param('nope'), intLit(0)), then: 'value' }]
		expect(() => validateStructure(rs)).toThrow(/undeclared parameter 'nope'.*\$\.rank\[0\]\.if/)
	})

	it('rejects a dangling param ref in constraints[i]', () => {
		const rs = base()
		rs.constraints = [app('>', param('nope'), intLit(0))]
		expect(() => validateStructure(rs)).toThrow(/undeclared parameter 'nope'.*\$\.constraints\[0\]/)
	})

	it('rejects a dangling param ref in limits[*]', () => {
		const rs = base()
		rs.limits = { 'answer(e)': param('nope') }
		expect(() => validateStructure(rs)).toThrow(/undeclared parameter 'nope'.*\$\.limits\.answer\(e\)/)
	})

	it('finds a param ref nested inside app args, descending the path', () => {
		const rs = base()
		rs.constraints = [app('>', app('+', intLit(1), param('nope')), intLit(0))]
		expect(() => validateStructure(rs)).toThrow(/undeclared parameter 'nope'.*\$\.constraints\[0\]\.args\[0\]\.args\[1\]/)
	})

	it('rejects a deciders.order entry naming no declared outcome', () => {
		const rs = base()
		rs.deciders.order = ['void', 'commit', 'nope']
		expect(() => validateStructure(rs)).toThrow(/tie-break outcome 'nope' is not a declared outcome.*\$\.deciders\.order\[2\]/)
	})

	it('accepts a declared order of all-declared outcomes, and an absent/empty order', () => {
		const rs = base()
		rs.deciders.order = ['commit', 'void']
		expect(() => validateStructure(rs)).not.toThrow()
		const noOrder = base()
		delete noOrder.deciders.order
		expect(() => validateStructure(noOrder)).not.toThrow()
		const emptyOrder = base()
		emptyOrder.deciders.order = []
		expect(() => validateStructure(emptyOrder)).not.toThrow()
	})

	it('does not reject an empty params map when there is no param ref anywhere', () => {
		const rs = base()
		rs.params = {}
		rs.deciders = { conditions: { commit: boolLit(true) } }
		rs.constraints = []
		expect(() => validateStructure(rs)).not.toThrow()
	})

	it('rejects a param ref anywhere when params is empty', () => {
		const rs = base()
		rs.params = {}
		expect(() => validateStructure(rs)).toThrow(/undeclared parameter/)
	})

	it('still computes a CID for both worked examples (this pass only throws, never transforms — ' +
		'encode.test.ts pins the exact CID, confirming it is unchanged)', () => {
		for (const rs of [chipnetRuleSet, leadingCandidateRuleSet]) {
			expect(() => cidOf(rs)).not.toThrow()
		}
	})
})
