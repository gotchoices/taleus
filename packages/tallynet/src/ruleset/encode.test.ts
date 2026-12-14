import { encode as dagCborEncode } from '@ipld/dag-cbor'
import { base58btc } from 'multiformats/bases/base58'
import { CID } from 'multiformats/cid'
import { canonicalize } from './canonicalize.js'
import { cidOf, decodeRuleSet, encodeRuleSet } from './encode.js'
import { app, intLit, param, sym } from './expr.js'
import type { Licence, RuleSet } from './model.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'

/**
 * The pinned names of the two worked examples. A change here means the canonical byte layout
 * changed, which renames **every** rule set in the wild — never an accident to wave through.
 */
const CHIPNET_CID = 'bafyreidsqeb57kdj2r5i7f2laon5k6gmnemnyp4sbdvbz3oozlq53jhosq'
const LEADING_CID = 'bafyreiady6yqgcbgq5gojrjd7gytgkyxm3cfizuaqrtwefqqr4rf4uozhe'

// JSON clone, not `structuredClone`: under jest the latter returns objects from another realm,
// which the encoder's plain-prototype check (shared with `digest.ts`) correctly refuses.
function clone(rs: RuleSet): RuleSet {
	return JSON.parse(JSON.stringify(rs)) as RuleSet
}

function toHex(bytes: Uint8Array): string {
	let out = ''
	for (const b of bytes) {
		out += b.toString(16).padStart(2, '0')
	}
	return out
}

describe('cidOf — pinned example CIDs', () => {
	it('names the two worked examples stably (CIDv1, dag-cbor, sha2-256, base32)', () => {
		expect(cidOf(chipnetRuleSet)).toBe(CHIPNET_CID)
		expect(cidOf(leadingCandidateRuleSet)).toBe(LEADING_CID)
	})

	it('produces a parseable CIDv1 with the dag-cbor codec and sha2-256 multihash', () => {
		const cid = CID.parse(cidOf(chipnetRuleSet))
		expect(cid.version).toBe(1)
		expect(cid.code).toBe(0x71)
		expect(cid.multihash.code).toBe(0x12)
	})
})

describe('encode/decode round trip', () => {
	it.each([
		['chipnet', chipnetRuleSet],
		['leading candidate', leadingCandidateRuleSet],
	])('%s: re-serialising a decoded rule set yields identical bytes and CID', (_name, rs) => {
		const bytes = encodeRuleSet(rs)
		const decoded = decodeRuleSet(bytes)
		expect(toHex(encodeRuleSet(decoded))).toBe(toHex(bytes))
		expect(cidOf(decoded)).toBe(cidOf(rs))
		expect(decoded).toEqual(canonicalize(rs))
	})

	it('splits deciders.order back out of the flat wire map', () => {
		const decoded = decodeRuleSet(encodeRuleSet(chipnetRuleSet))
		expect(decoded.deciders.order).toEqual(['void', 'commit'])
		expect(Object.keys(decoded.deciders.conditions).sort()).toEqual(['commit', 'void'])
	})

	it('rejects bytes that are not a rule-set map', () => {
		expect(() => decodeRuleSet(dagCborEncode([1, 2]))).toThrow(/decoded bytes are not a map/)
		expect(() => decodeRuleSet(dagCborEncode({ language: 'x' }))).toThrow(/'deciders' is not a map/)
	})
})

describe('CID invariance — same rule set, same name', () => {
	it('set-list order and duplicates never change the CID', () => {
		const rs = clone(chipnetRuleSet)
		rs.requires = [...rs.requires].reverse().concat(rs.requires[0])
		rs.facts = [...rs.facts].reverse()
		expect(cidOf(rs)).toBe(CHIPNET_CID)
	})

	it('constraints order and duplicates never change the CID', () => {
		const rs = clone(leadingCandidateRuleSet)
		rs.constraints = [...(rs.constraints ?? [])].reverse().concat(rs.constraints ?? [])
		expect(cidOf(rs)).toBe(LEADING_CID)
	})

	it('map-key insertion order never changes the CID (two differently-built equal models)', () => {
		const rs = chipnetRuleSet
		const rebuilt: RuleSet = {
			prose: rs.prose,
			params: { expiry: { from: 'originator', scope: 'lift', type: 'duration' }, voter: rs.params.voter },
			rank: rs.rank,
			deciders: { order: rs.deciders.order, conditions: { commit: rs.deciders.conditions.commit, void: rs.deciders.conditions.void } },
			facts: [...rs.facts].reverse(),
			requires: [...rs.requires].reverse(),
			label: rs.label,
			language: rs.language,
		}
		expect(cidOf(rebuilt)).toBe(CHIPNET_CID)
	})

	it('an empty optional collection has the same CID as an absent one', () => {
		const rs = clone(chipnetRuleSet)
		rs.optional = []
		rs.constraints = []
		rs.licences = {}
		expect(cidOf(rs)).toBe(CHIPNET_CID)
	})

	it('a prose CID in a non-canonical multibase normalises to the same CID', () => {
		const rs = clone(chipnetRuleSet)
		rs.prose = CID.parse(rs.prose).toString(base58btc)
		expect(cidOf(rs)).toBe(CHIPNET_CID)
	})

	it('a ratio and its unreduced form have the same CID', () => {
		const lhs = clone(chipnetRuleSet)
		const rhs = clone(chipnetRuleSet)
		lhs.constraints = [app('>=', { k: 'ratio', v: [1, 2] }, param('expiry'))]
		rhs.constraints = [app('>=', { k: 'ratio', v: [2, 4] }, param('expiry'))]
		expect(cidOf(lhs)).toBe(cidOf(rhs))
	})
})

describe('CID sensitivity — any semantic change renames the rule set', () => {
	it('changing an operator changes the CID', () => {
		const rs = clone(leadingCandidateRuleSet)
		rs.constraints = [app('>=', param('step'), param('deliveryBound'))] // was '>'
		expect(cidOf(rs)).not.toBe(LEADING_CID)
	})

	it('changing an argument changes the CID', () => {
		const rs = clone(leadingCandidateRuleSet)
		rs.limits = { 'answer(e)': app('+', param('expiry'), intLit(1)) }
		expect(cidOf(rs)).not.toBe(LEADING_CID)
	})

	it('a sym is not a param: swapping the kind changes the CID', () => {
		const lhs = clone(chipnetRuleSet)
		const rhs = clone(chipnetRuleSet)
		lhs.constraints = [app('present', sym('expiry'))]
		rhs.constraints = [app('present', param('expiry'))]
		expect(cidOf(lhs)).not.toBe(cidOf(rhs))
	})

	it('changing a param range changes the CID', () => {
		const lhs = clone(chipnetRuleSet)
		const rhs = clone(chipnetRuleSet)
		lhs.params.expiry.range = [60000, 604800000]
		rhs.params.expiry.range = [60000, 604800001]
		expect(cidOf(lhs)).not.toBe(cidOf(rhs))
		expect(cidOf(lhs)).not.toBe(CHIPNET_CID)
	})

	it('reordering rank changes the CID (ordered, first match wins)', () => {
		const rs = clone(leadingCandidateRuleSet)
		rs.rank = [rs.rank[1], rs.rank[0], ...rs.rank.slice(2)]
		expect(cidOf(rs)).not.toBe(LEADING_CID)
	})

	it('reordering deciders.order changes the CID (ordered, semantic tie-break)', () => {
		const rs = clone(chipnetRuleSet)
		rs.deciders.order = ['commit', 'void']
		expect(cidOf(rs)).not.toBe(CHIPNET_CID)
	})
})

/**
 * The ChipNet fixture extended with every key the vocabulary ticket added: map-form facts
 * (`extends`, `names`), `conflicts`, a licence list (any-of), licence `key`/`human`, a licence
 * `expects` carrying a clock predicate, a rank rule tagged `agreed`, and `ship`.
 */
function richRuleSet(): RuleSet {
	const rs = clone(chipnetRuleSet)
	rs.facts = [...rs.facts, 'seal', { 'link(i)': { extends: 'link(i-1)' } }, { 'secede(arc)': { names: 'member' } }]
	rs.conflicts = [
		['vote.void', 'vote.commit'],
		['seal', 'secede(arc)'],
	]
	rs.licences = {
		seal: [
			{ by: sym('participant'), key: 'high', human: true },
			{ by: app('slot', intLit(0)) },
		],
		'link(i)': { by: app('slot', sym('i')), expects: app('after', param('expiry')) },
	}
	rs.rank = [
		{ if: app('all', sym('seal'), sym('participant')), then: 'value', agreed: true },
		{ else: true, then: 'lift-outcome' },
	]
	rs.ship = app('all', sym('seal'), sym('participant'))
	return rs
}

describe('new vocabulary — round trip and CID invariance', () => {
	it('a rule set exercising every new key round-trips to identical bytes, CID and canonical model', () => {
		const rs = richRuleSet()
		const bytes = encodeRuleSet(rs)
		const decoded = decodeRuleSet(bytes)
		expect(toHex(encodeRuleSet(decoded))).toBe(toHex(bytes))
		expect(cidOf(decoded)).toBe(cidOf(rs))
		expect(decoded).toEqual(canonicalize(rs))
	})

	it('an empty conflicts list has the same CID as an absent one', () => {
		const rs = clone(chipnetRuleSet)
		rs.conflicts = []
		expect(cidOf(rs)).toBe(CHIPNET_CID)
	})

	it("a licence written with its defaults (key: 'routine', human: false) names the same rule set", () => {
		const lhs = richRuleSet()
		const rhs = richRuleSet()
		rhs.licences!['link(i)'] = { ...(rhs.licences!['link(i)'] as Licence), key: 'routine', human: false }
		expect(cidOf(rhs)).toBe(cidOf(lhs))
	})

	it("a rank rule written with agreed: false names the same rule set as one without it", () => {
		const lhs = richRuleSet()
		const rhs = richRuleSet()
		lhs.rank = [{ if: app('any', sym('refuse'), sym('participant')), then: 'none' }, ...lhs.rank]
		rhs.rank = [{ if: app('any', sym('refuse'), sym('participant')), then: 'none', agreed: false }, ...rhs.rank]
		expect(cidOf(rhs)).toBe(cidOf(lhs))
	})

	it('a one-licence list and a duplicated list both collapse to the bare licence (same CID)', () => {
		const bare = richRuleSet()
		const singleton = richRuleSet()
		singleton.licences!['link(i)'] = [singleton.licences!['link(i)'] as Licence]
		expect(cidOf(singleton)).toBe(cidOf(bare))
		const duplicated = richRuleSet()
		const licence = duplicated.licences!['link(i)'] as Licence
		duplicated.licences!['link(i)'] = [licence, JSON.parse(JSON.stringify(licence)) as Licence]
		expect(cidOf(duplicated)).toBe(cidOf(bare))
	})

	it('licence-list order never changes the CID (the list is a set)', () => {
		const forward = richRuleSet()
		const backward = richRuleSet()
		backward.licences!.seal = [...(backward.licences!.seal as Licence[])].reverse()
		expect(cidOf(backward)).toBe(cidOf(forward))
	})

	it('facts order (map entries included) and conflicts member/pair order never change the CID', () => {
		const lhs = richRuleSet()
		const rhs = richRuleSet()
		rhs.facts = [...rhs.facts].reverse()
		rhs.conflicts = [
			['secede(arc)', 'seal'],
			['vote.commit', 'vote.void'],
		]
		expect(cidOf(rhs)).toBe(cidOf(lhs))
	})

	it('the pinned fixture CIDs are untouched by the new vocabulary (no new key present, no drift)', () => {
		expect(cidOf(chipnetRuleSet)).toBe(CHIPNET_CID)
		expect(cidOf(leadingCandidateRuleSet)).toBe(LEADING_CID)
	})
})
