import { base58btc } from 'multiformats/bases/base58'
import { CID } from 'multiformats/cid'
import { canonicalize, validateRuleSet, validateStructure } from './canonicalize.js'
import { cidOf } from './encode.js'
import { app, boolLit, intLit, param, ratioLit, sym, type Expr } from './expr.js'
import type { Licence, RuleSet } from './model.js'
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

describe('canonicalize — conflicts, facts maps, licence lists, new defaults', () => {
	it('sorts each conflict pair within itself and the pair list by canonical bytes, de-duping', () => {
		const rs = base()
		rs.conflicts = [
			['vote.void', 'vote.commit'],
			['refuse', 'promise'],
			['vote.commit', 'vote.void'], // same unordered pair as the first entry
		]
		expect(canonicalize(rs).conflicts).toEqual([
			['promise', 'refuse'],
			['vote.commit', 'vote.void'],
		])
	})

	it('omits an empty conflicts list entirely (empty equals absent)', () => {
		const rs = base()
		rs.conflicts = []
		expect(canonicalize(rs)).not.toHaveProperty('conflicts')
	})

	it('collapses a no-extras fact map to the bare string and sorts mixed facts by fact key', () => {
		const rs = base()
		rs.facts = [{ 'vote.void': {} }, 'promise', { 'link(i)': { extends: 'link(i-1)' } }, 'refuse', 'vote.commit']
		expect(canonicalize(rs).facts).toEqual([
			{ 'link(i)': { extends: 'link(i-1)' } },
			'promise',
			'refuse',
			'vote.commit',
			'vote.void',
		])
	})

	it('de-dups facts by fact key across bare and map forms of the same entry', () => {
		const rs = base()
		rs.facts = [...rs.facts, 'promise', { promise: {} }]
		expect(canonicalize(rs).facts).toEqual([...base().facts].sort())
	})

	it('collapses a one-licence list, de-dups duplicates, and sorts a list regardless of written order', () => {
		const l1: Licence = { by: app('receiver', sym('e')) }
		const l2: Licence = { by: app('giver', sym('e')) }
		const singleton = base()
		singleton.licences = { promise: [l1] }
		expect(canonicalize(singleton).licences).toEqual({ promise: l1 })
		const duplicated = base()
		duplicated.licences = { promise: [l1, { by: app('receiver', sym('e')) }] }
		expect(canonicalize(duplicated).licences).toEqual({ promise: l1 })
		const forward = base()
		forward.licences = { promise: [l1, l2] }
		const backward = base()
		backward.licences = { promise: [l2, l1] }
		expect(canonicalize(forward).licences).toEqual(canonicalize(backward).licences)
		expect((canonicalize(forward).licences?.promise as Licence[]).length).toBe(2)
	})

	it("drops a licence's default key: 'routine' and human: false, keeping non-defaults", () => {
		const rs = base()
		rs.licences = {
			promise: { by: sym('participant'), key: 'routine', human: false },
			refuse: { by: sym('participant'), key: 'high', human: true },
		}
		const out = canonicalize(rs).licences as Record<string, Licence>
		expect(out.promise).toEqual({ by: sym('participant') })
		expect(out.refuse).toEqual({ by: sym('participant'), key: 'high', human: true })
	})

	it("drops a rank rule's agreed: false, keeping agreed: true", () => {
		const rs = base()
		rs.rank = [
			{ if: app('any', sym('refuse'), sym('participant')), then: 'none', agreed: false },
			{ if: app('all', sym('promise'), sym('participant')), then: 'value', agreed: true },
			{ else: true, then: 'lift-outcome' },
		]
		const out = canonicalize(rs).rank
		expect(out[0]).toEqual({ if: app('any', sym('refuse'), sym('participant')), then: 'none' })
		expect(out[1]).toEqual({ if: app('all', sym('promise'), sym('participant')), then: 'value', agreed: true })
	})

	it('canonicalises ship (ratios reduced) and keeps it; clock predicates are permitted there', () => {
		const rs = base()
		rs.ship = app('and', app('after', param('expiry')), app('>=', ratioLit(2, 4), ratioLit(1, 2)))
		expect(canonicalize(rs).ship).toEqual(
			app('and', app('after', param('expiry')), app('>=', ratioLit(1, 2), ratioLit(1, 2))),
		)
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

	it("rejects the reserved fact name 'vouch' (a tally partner's confirmation)", () => {
		const rs = base()
		rs.facts = [...rs.facts, 'vouch']
		expect(() => validateStructure(rs)).toThrow(/'vouch' is reserved.*\$\.facts\[\d+\]/)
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

describe('validateStructure rejections — conflicts, ship, licence key/human, agreed, fact maps', () => {
	it('rejects a conflict member that names no listed fact, with the member path', () => {
		const rs = base()
		rs.conflicts = [['promise', 'nope']]
		expect(() => validateStructure(rs)).toThrow(/conflict names 'nope', which is not a listed fact.*\$\.conflicts\[0\]\[1\]/)
	})

	it('rejects a self-pair and a wrong-arity conflict entry', () => {
		const self = base()
		self.conflicts = [['promise', 'promise']]
		expect(() => validateStructure(self)).toThrow(/a fact cannot conflict with itself.*\$\.conflicts\[0\]/)
		const arity = base()
		arity.conflicts = [['promise', 'refuse', 'vote.void'] as unknown as [string, string]]
		expect(() => validateStructure(arity)).toThrow(/a conflict entry is a pair of two fact names.*\$\.conflicts\[0\]/)
	})

	it('rejects a ship that is not an expression node', () => {
		const rs = base()
		rs.ship = 42 as unknown as Expr
		expect(() => validateStructure(rs)).toThrow(/expected a plain map.*\$\.ship/)
	})

	it("rejects a licence key outside 'routine'/'high' and a non-boolean human", () => {
		const badKey = base()
		badKey.licences = { promise: { by: sym('participant'), key: 'medium' as unknown as 'high' } }
		expect(() => validateStructure(badKey)).toThrow(/a licence 'key' is 'routine' or 'high'.*\$\.licences\.promise\.key/)
		const badHuman = base()
		badHuman.licences = { promise: { by: sym('participant'), human: 'yes' as unknown as boolean } }
		expect(() => validateStructure(badHuman)).toThrow(/a licence 'human' must be a boolean.*\$\.licences\.promise\.human/)
	})

	it("rejects 'agreed' on an else rule (targeted message) and a non-boolean 'agreed'", () => {
		const onElse = base()
		onElse.rank = [{ else: true, then: 'lift-outcome', agreed: true } as unknown as RuleSet['rank'][number]]
		expect(() => validateStructure(onElse)).toThrow(/'agreed' belongs on an 'if' rule.*\$\.rank\[0\]\.agreed/)
		const nonBool = base()
		nonBool.rank = [
			{ if: boolLit(true), then: 'value', agreed: 1 as unknown as boolean },
			{ else: true, then: 'lift-outcome' },
		]
		expect(() => validateStructure(nonBool)).toThrow(/'agreed' must be a boolean.*\$\.rank\[0\]\.agreed/)
	})

	it('rejects malformed fact map entries: two keys, a bad names value, an empty extends', () => {
		const twoKeys = base()
		twoKeys.facts = [...twoKeys.facts, { a: {}, b: {} }]
		expect(() => validateStructure(twoKeys)).toThrow(/a fact map entry has exactly one key.*\$\.facts\[4\]/)
		const badNames = base()
		badNames.facts = [...badNames.facts, { 'secede(arc)': { names: 'signer' as unknown as 'member' } }]
		expect(() => validateStructure(badNames)).toThrow(/'names' must be literally the string 'member'.*\$\.facts\[4\]\.secede\(arc\)\.names/)
		const emptyExtends = base()
		emptyExtends.facts = [...emptyExtends.facts, { 'link(i)': { extends: '' } }]
		expect(() => validateStructure(emptyExtends)).toThrow(/'extends' must be a non-empty fact-name string.*\$\.facts\[4\]\.link\(i\)\.extends/)
	})

	it('rejects the same fact key listed twice with different extras (de-dup never drops meaning)', () => {
		const rs = base()
		rs.facts = [...rs.facts, { 'link(i)': { extends: 'link(i-1)' } }, { 'link(i)': { names: 'member' } }]
		expect(() => validateStructure(rs)).toThrow(/fact 'link\(i\)' is listed twice with different extras.*\$\.facts\[5\]/)
		// … but an identical repeat (bare vs no-extras map) is fine — it de-dups.
		const identical = base()
		identical.facts = [...identical.facts, { promise: {} }]
		expect(() => validateStructure(identical)).not.toThrow()
	})

	it('rejects an empty licence list', () => {
		const rs = base()
		rs.licences = { promise: [] }
		expect(() => validateStructure(rs)).toThrow(/a licence list needs at least one licence.*\$\.licences\.promise/)
	})
})

describe("validateStructure rejections — well-formedness rules 14, 15 and 18 (rule-language.md § 4)", () => {
	it("rule 14: a clock predicate outside a licence 'expects' or 'ship' is rejected", () => {
		const rs = base()
		rs.deciders.conditions.commit = app('after', param('expiry'))
		expect(() => validateStructure(rs)).toThrow(/clock predicate 'after' is signer-only.*\$\.deciders\.conditions\.commit/)
		const inRank = base()
		inRank.rank = [{ if: app('before', param('expiry')), then: 'none' }, { else: true, then: 'lift-outcome' }]
		expect(() => validateStructure(inRank)).toThrow(/clock predicate 'before'.*\$\.rank\[0\]\.if/)
	})

	it("rule 14: a clock predicate inside 'expects' and 'ship' is accepted (never validator-evaluated)", () => {
		const rs = base()
		rs.licences = { promise: { by: sym('participant'), expects: app('after', param('expiry')) } }
		rs.ship = app('after', param('expiry'))
		expect(() => validateStructure(rs)).not.toThrow()
	})

	it("state(…) compared to 'released' or 'reversed' is rejected: those are not states", () => {
		const rs = base()
		rs.rank = [{ if: app('=', app('state', sym('e')), sym('released')), then: 'none' }, { else: true, then: 'lift-outcome' }]
		expect(() => validateStructure(rs)).toThrow(/'released' is not a state.*present.*\$\.rank\[0\]\.if/)
		const ne = base()
		ne.deciders.conditions.commit = app('!=', sym('reversed'), app('state', sym('e')))
		expect(() => validateStructure(ne)).toThrow(/'reversed' is not a state.*\$\.deciders\.conditions\.commit/)
		// The three lift-decision values stay accepted.
		const ok = base()
		ok.rank = [{ if: app('=', app('state', sym('e')), sym('committed')), then: 'value' }, { else: true, then: 'lift-outcome' }]
		expect(() => validateStructure(ok)).not.toThrow()
	})

	it("rule 15: an op spelled 'names' in a validator-read slot is rejected", () => {
		const rs = base()
		rs.rank = [{ if: app('names', sym('secede(arc)')), then: 'none' }, { else: true, then: 'lift-outcome' }]
		expect(() => validateStructure(rs)).toThrow(/'names' field is information-only.*\$\.rank\[0\]\.if/)
	})

	it("rule 15: an op spelled 'names' inside 'expects' and 'ship' is accepted (never validator-evaluated)", () => {
		const rs = base()
		rs.licences = { promise: { by: sym('participant'), expects: app('names', sym('secede(arc)')) } }
		rs.ship = app('names', sym('secede(arc)'))
		expect(() => validateStructure(rs)).not.toThrow()
	})

	it("rule 18: a double(…) rank rule above an 'agreed' rule is rejected, naming the agreed index", () => {
		const rs = base()
		rs.rank = [
			{ if: app('double', sym('voter')), then: 'none' },
			{ if: app('all', sym('promise'), sym('participant')), then: 'value', agreed: true },
			{ else: true, then: 'lift-outcome' },
		]
		expect(() => validateStructure(rs)).toThrow(
			/double signature may not stand above the 'agreed' rule at rank\[1\] at \$\.rank\[0\]\.if/,
		)
	})

	it("rule 18: a present(reverse(…)) nested under and(…) above an 'agreed' rule is rejected", () => {
		const rs = base()
		rs.rank = [
			{ if: app('and', boolLit(true), app('present', app('reverse', sym('e')))), then: 'none' },
			{ if: app('all', sym('promise'), sym('participant')), then: 'value', agreed: true },
			{ else: true, then: 'lift-outcome' },
		]
		expect(() => validateStructure(rs)).toThrow(/double signature may not stand above the 'agreed' rule at rank\[1\]/)
	})

	it("rule 18: a double-signature rule below the agreed rule is fine", () => {
		const rs = base()
		rs.rank = [
			{ if: app('all', sym('promise'), sym('participant')), then: 'value', agreed: true },
			{ if: app('double', sym('voter')), then: 'none' },
			{ else: true, then: 'lift-outcome' },
		]
		expect(() => validateStructure(rs)).not.toThrow()
	})
})

describe('validateRuleSet — the collecting validator', () => {
	it('returns every violation of a multi-fault document, not just the first', () => {
		const rs = base() as RuleSet & { extra?: number }
		rs.prose = 'not-a-cid'
		rs.extra = 1
		delete (rs as Partial<RuleSet>).rank
		const violations = validateRuleSet(rs)
		expect(violations.length).toBeGreaterThanOrEqual(3)
		expect(violations).toEqual(expect.arrayContaining([
			expect.objectContaining({ path: '$.prose' }),
			expect.objectContaining({ path: '$.extra' }),
			expect.objectContaining({ path: '$', message: "missing required key 'rank'" }),
		]))
	})

	it('returns a single violation at $ for a non-map input, never throwing', () => {
		for (const input of [null, [1, 2], 42, 'rule set', undefined]) {
			expect(validateRuleSet(input)).toEqual([{ path: '$', message: 'a rule set must be a plain map' }])
		}
	})

	it('runs the consistency pass only when the shape is clean (a shape fault reports alone)', () => {
		const rs = base()
		rs.prose = 'not-a-cid'
		rs.constraints = [param('nope')] // a dangling ref the consistency pass would catch
		const violations = validateRuleSet(rs)
		expect(violations).toEqual([expect.objectContaining({ path: '$.prose' })])
		expect(violations.some((v) => v.message.includes('undeclared parameter'))).toBe(false)
	})

	it('validateStructure throws one error listing every violation, one per line', () => {
		const rs = base() as RuleSet & { extra?: number }
		rs.prose = 'not-a-cid'
		rs.extra = 1
		let message = ''
		try {
			validateStructure(rs)
		} catch (error) {
			message = (error as Error).message
		}
		const lines = message.split('\n')
		expect(lines.length).toBeGreaterThanOrEqual(2)
		for (const line of lines) {
			expect(line).toMatch(/^rule set: .+ at \$/)
		}
		expect(message).toMatch(/unknown key 'extra' at \$\.extra/)
		expect(message).toMatch(/not a parseable CID string.* at \$\.prose/)
	})
})
