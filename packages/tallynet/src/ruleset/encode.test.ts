import { encode as dagCborEncode } from '@ipld/dag-cbor'
import { base58btc } from 'multiformats/bases/base58'
import { CID } from 'multiformats/cid'
import { canonicalize } from './canonicalize.js'
import { cidOf, decodeRuleSet, encodeRuleSet } from './encode.js'
import { app, intLit, param, sym } from './expr.js'
import type { RuleSet } from './model.js'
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
