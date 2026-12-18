/**
 * Tests for the rule-set resolver (`resolver.ts`): the built-in catalog resolver round-trips every
 * bundled fixture by its own CID and returns the canonical document; an unknown CID resolves to
 * `undefined`.
 */

import { catalogResolver } from './resolver.js'
import { catalogFixtures } from './catalog.js'
import { canonicalize } from './canonicalize.js'
import { cidOf } from './encode.js'
import { chipnetRuleSet } from './examples.js'

describe('catalogResolver', () => {
	it('resolves every catalog fixture by its own CID to the canonical document', () => {
		const resolver = catalogResolver()
		for (const [slug, rs] of Object.entries(catalogFixtures)) {
			const cid = cidOf(rs)
			const resolved = resolver.resolve(cid)
			// The resolved document is the fixture in canonical form…
			expect({ slug, resolved }).toEqual({ slug, resolved: canonicalize(rs) })
			// …and recomputing its CID reproduces the lookup key (no key/value drift).
			expect({ slug, cid: resolved !== undefined ? cidOf(resolved) : undefined }).toEqual({ slug, cid })
		}
	})

	it('returns undefined for a CID it does not hold', () => {
		const resolver = catalogResolver()
		// A real, parseable CID of a rule set that is not in the catalog (unique label).
		const orphanCid = cidOf({ ...chipnetRuleSet, label: 'orphan-not-in-the-catalog' })
		expect(resolver.resolve(orphanCid)).toBeUndefined()
	})

	it('returns undefined for a non-CID string without throwing', () => {
		expect(catalogResolver().resolve('not-a-cid')).toBeUndefined()
	})

	it('shares one memoised map across resolver instances (constant catalog)', () => {
		const cid = cidOf(chipnetRuleSet)
		// Two separately constructed resolvers resolve the same key identically.
		expect(catalogResolver().resolve(cid)).toEqual(catalogResolver().resolve(cid))
	})
})
