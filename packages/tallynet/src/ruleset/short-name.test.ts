import { code as dagCborCode } from '@ipld/dag-cbor'
import { CID } from 'multiformats/cid'
import { create as createMultihashDigest } from 'multiformats/hashes/digest'
import { cidOf } from './encode.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
import { matchShortName, shortName, shortNameOf } from './short-name.js'
import type { RuleSet } from './model.js'

/**
 * The pinned short names of the two worked examples. `shortName` is a pure function of `cidOf` +
 * `language`, so this breaks alongside the CID pin in `encode.test.ts` — that coupling is
 * intended, not a bug: a change here renames every rule set in the wild.
 */
const CHIPNET_SHORT = 'tr0:w7et-9vmm'
const LEADING_SHORT = 'tr0:a1pj-e0x8'

// JSON clone, not `structuredClone` — see `encode.test.ts`.
function clone(rs: RuleSet): RuleSet {
	return JSON.parse(JSON.stringify(rs)) as RuleSet
}

function makeCid(digest: Uint8Array, code = 0x12): string {
	return CID.create(1, dagCborCode, createMultihashDigest(code, digest)).toString()
}

describe('shortName — pinned snapshots', () => {
	it('names the two worked examples stably (the doc\'s k3x9-p2mf is illustrative only)', () => {
		expect(shortName(chipnetRuleSet)).toBe(CHIPNET_SHORT)
		expect(shortName(leadingCandidateRuleSet)).toBe(LEADING_SHORT)
	})

	it('both fixtures share the tallynet.rules/0 prefix', () => {
		expect(shortName(chipnetRuleSet).split(':')[0]).toBe('tr0')
		expect(shortName(leadingCandidateRuleSet).split(':')[0]).toBe('tr0')
	})
})

describe('prefix tracks language', () => {
	it('a version bump changes only the prefix', () => {
		const rs = clone(chipnetRuleSet)
		rs.language = 'tallynet.rules/1'
		expect(shortName(rs).split(':')[0]).toBe('tr1')
	})

	it('a different dotted name yields its own initials', () => {
		const rs = clone(chipnetRuleSet)
		rs.language = 'example.lifts/0'
		expect(shortName(rs).split(':')[0]).toBe('el0')
	})

	it('a single-segment name yields a one-letter initial', () => {
		const rs = clone(chipnetRuleSet)
		rs.language = 'foo/2'
		expect(shortName(rs).split(':')[0]).toBe('f2')
	})

	it('a multi-digit version is carried verbatim', () => {
		const rs = clone(chipnetRuleSet)
		rs.language = 'tallynet.rules/10'
		expect(shortName(rs).split(':')[0]).toBe('tr10')
	})

	it.each(['', 'foo', '/0', 'foo/', 'a..b/0'])('rejects malformed language %p', (language) => {
		const rs = clone(chipnetRuleSet)
		rs.language = language
		expect(() => shortName(rs)).toThrow()
	})
})

describe('tail invariants', () => {
	it.each([
		['chipnet', chipnetRuleSet],
		['leading candidate', leadingCandidateRuleSet],
	])('%s: tail is 8 Crockford symbols grouped 4-4', (_name, rs) => {
		const short = shortName(rs)
		const tail = short.split(':')[1]
		expect(tail).toMatch(/^[0-9a-hjkmnp-tv-z]{4}-[0-9a-hjkmnp-tv-z]{4}$/)
		expect(tail.replace('-', '')).toHaveLength(8)
	})
})

describe('matchShortName', () => {
	const language = 'tallynet.rules/0'

	it('matches the exact typed short name', () => {
		const cid = cidOf(chipnetRuleSet)
		const short = shortNameOf(cid, language)
		expect(matchShortName(short, [cid])).toEqual({ kind: 'match', cid })
	})

	it('matches with the prefix stripped, dashes removed, and uppercased', () => {
		const cid = cidOf(chipnetRuleSet)
		const short = shortNameOf(cid, language)
		const tail = short.split(':')[1]
		expect(matchShortName(tail.replace('-', ''), [cid])).toEqual({ kind: 'match', cid })
		expect(matchShortName(tail.toUpperCase(), [cid])).toEqual({ kind: 'match', cid })
	})

	it('matches a wrong prefix with the right tail (prefix is unverifiable, display-only)', () => {
		const cid = cidOf(chipnetRuleSet)
		const tail = shortNameOf(cid, language).split(':')[1]
		expect(matchShortName(`wrongprefix:${tail}`, [cid])).toEqual({ kind: 'match', cid })
	})

	it('applies the o -> 0 reader substitution before matching', () => {
		// An all-zero digest's tail encodes to all-zero symbols.
		const cid = makeCid(new Uint8Array(32))
		const short = shortNameOf(cid, language)
		expect(short.split(':')[1]).toBe('0000-0000')
		expect(matchShortName('oooo-oooo', [cid])).toEqual({ kind: 'match', cid })
	})

	it('applies the i/l -> 1 reader substitutions before matching', () => {
		// A digest tail of [8, 66, 16, 132, 33] encodes to all-'1' symbols.
		const digest = new Uint8Array(32)
		digest.set([8, 66, 16, 132, 33], 27)
		const cid = makeCid(digest)
		const short = shortNameOf(cid, language)
		expect(short.split(':')[1]).toBe('1111-1111')
		expect(matchShortName('iiii-llll', [cid])).toEqual({ kind: 'match', cid })
	})

	it('returns none for an empty catalog', () => {
		const cid = cidOf(chipnetRuleSet)
		const short = shortNameOf(cid, language)
		expect(matchShortName(short, [])).toEqual({ kind: 'none' })
	})

	it.each(['', 'ab', 'k3x9p2mfzz', 'k3x9-p2mu'])('returns none for malformed input %p', (short) => {
		const cid = cidOf(chipnetRuleSet)
		expect(matchShortName(short, [cid])).toEqual({ kind: 'none' })
	})

	it('returns none for a pasted full CID (too long)', () => {
		const cid = cidOf(chipnetRuleSet)
		expect(matchShortName(cid, [cid])).toEqual({ kind: 'none' })
	})

	it('returns ambiguous for two distinct CIDs sharing a tail', () => {
		const tailBytes = [10, 20, 30, 40, 50]
		const digestA = new Uint8Array(32).fill(1)
		digestA.set(tailBytes, 27)
		const digestB = new Uint8Array(32).fill(2)
		digestB.set(tailBytes, 27)
		const cidA = makeCid(digestA)
		const cidB = makeCid(digestB)
		expect(cidA).not.toBe(cidB)

		const short = shortNameOf(cidA, language)
		const result = matchShortName(short, [cidA, cidB])
		expect(result.kind).toBe('ambiguous')
		if (result.kind === 'ambiguous') {
			expect(result.cids).toEqual([cidA, cidB].sort())
		}
	})

	it('dedupes a repeated CID into a single match', () => {
		const cid = cidOf(chipnetRuleSet)
		const short = shortNameOf(cid, language)
		expect(matchShortName(short, [cid, cid])).toEqual({ kind: 'match', cid })
	})
})

describe('error paths', () => {
	it('throws on a malformed CID string', () => {
		expect(() => shortNameOf('not-a-cid', 'tallynet.rules/0')).toThrow()
	})

	it('throws on a CID whose multihash is not sha2-256', () => {
		const cid = makeCid(new Uint8Array(32), 0x1b)
		expect(() => shortNameOf(cid, 'tallynet.rules/0')).toThrow(/sha2-256/)
	})

	it('throws on a CID with a digest shorter than the tail', () => {
		const cid = makeCid(new Uint8Array([1, 2, 3]))
		expect(() => shortNameOf(cid, 'tallynet.rules/0')).toThrow(/digest too short/)
	})
})
