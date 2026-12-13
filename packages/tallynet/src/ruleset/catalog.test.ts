import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { cidOf } from './encode.js'
import { shortName } from './short-name.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
import {
	catalogFixtures,
	commitWinsRuleSet,
	correctedMajorityRuleSet,
	localLiftL0RuleSet,
	localLiftL0SeekFirstRuleSet,
	payeeDecidesRuleSet,
	repairableReleaseRuleSet,
	voidWinsRuleSet,
} from './catalog.js'
import { parseEntry } from './catalog-index.js'

/**
 * Pinned names for the catalog fixtures. Each `cid` is a content hash of exactly that rule set's
 * canonical bytes and each `short-name` is derived from it, so a change to any value here means the
 * rule set's bytes changed — which **renames that rule set in the wild** (every signature over the
 * old CID no longer names it). That is never an accident to wave through: if one of these breaks,
 * either a fixture was edited on purpose (update the pin and the matching `catalog/<slug>.md` front
 * matter, and run `yarn catalog:index`) or the canonical encoder changed (far more serious).
 *
 * The two worked examples (`chipnet-today`, `leading-mix-final`) are re-exported from `examples.ts` and
 * their CIDs are already pinned in `encode.test.ts` / `short-name.test.ts`; they are NOT re-pinned
 * here (asserted below to be the very same objects) so the two pins cannot diverge.
 */
const PINS: Record<string, { cid: string; short: string }> = {
	'corrected-majority': {
		cid: 'bafyreie7v6suyeplkocc46piy6mnxnisv5haq4fc4bxqktokihozq7ic6i',
		short: 'tr0:vpc7-t0qj',
	},
	'commit-wins': {
		cid: 'bafyreigcldsz33adrhq7rabzrya4cy5llbxaoqcvge4ow5phoruw5ilgzu',
		short: 'tr0:d5qa-2spd',
	},
	'void-wins': {
		cid: 'bafyreif4sj6njfztwg2cpcqrs4ig7mrlsnfhgqd7hbgaddkd6zgsyhvb4i',
		short: 'tr0:9mp1-x8f2',
	},
	'payee-decides': {
		cid: 'bafyreidm3mwbzkilu2zkcut34yqagenfoncddr2asvxspauj3g3fjwnnzi',
		short: 'tr0:psad-kbea',
	},
	'local-lift-l0': {
		cid: 'bafyreicykcp3esh24faazug7fpyw57acyvq6ep4cve5d5nozigvwmsjux4',
		short: 'tr0:ndk4-jd5z',
	},
	'local-lift-l0-seek-first': {
		cid: 'bafyreicer6pjf2zvogka7f4c4df3hcl22wo2zrk66sawxqhdptad57jnzm',
		short: 'tr0:r0zf-tbeb',
	},
	'repairable-release': {
		cid: 'bafyreieew532wj3gmqrd62erajtsc3jt2wmatn4nav5nk3rgi5fiqjaujm',
		short: 'tr0:9a42-852b',
	},
}

const CATALOG_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../catalog')
const FINDINGS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../formal/findings')

function knownFindings(): ReadonlySet<string> {
	return new Set(readdirSync(FINDINGS_DIR).filter((name) => name.endsWith('.md')))
}

describe('catalog fixtures — pinned names', () => {
	it.each(Object.entries(PINS))('%s has a stable CID and short name', (slug, pin) => {
		const rs = catalogFixtures[slug]
		expect(rs).toBeDefined()
		expect(cidOf(rs)).toBe(pin.cid)
		expect(shortName(rs)).toBe(pin.short)
	})

	it('re-exports the two worked examples by reference (their pins live in encode/short-name tests)', () => {
		expect(catalogFixtures['chipnet-today']).toBe(chipnetRuleSet)
		expect(catalogFixtures['leading-mix-final']).toBe(leadingCandidateRuleSet)
	})

	it('names every registry entry distinctly (no two fixtures collide on a CID)', () => {
		const cids = Object.values(catalogFixtures).map(cidOf)
		expect(new Set(cids).size).toBe(cids.length)
	})

	it('pins every new fixture (the registry minus the two re-exports)', () => {
		const pinned = new Set(Object.keys(PINS))
		const reExports = new Set(['chipnet-today', 'leading-mix-final'])
		for (const slug of Object.keys(catalogFixtures)) {
			if (!reExports.has(slug)) {
				expect(pinned.has(slug)).toBe(true)
			}
		}
	})

	it('order flips alone separate the corrected-majority family (order-free, commit-wins, void-wins)', () => {
		const cids = [correctedMajorityRuleSet, commitWinsRuleSet, voidWinsRuleSet].map(cidOf)
		expect(new Set(cids).size).toBe(3)
	})

	it('the seek-first clause alone renames the local lift', () => {
		expect(cidOf(localLiftL0RuleSet)).not.toBe(cidOf(localLiftL0SeekFirstRuleSet))
	})

	it('the repair ranking renames the leading mix', () => {
		expect(cidOf(repairableReleaseRuleSet)).not.toBe(cidOf(leadingCandidateRuleSet))
	})
})

describe('catalog entry cross-check — front matter CID/short-name equals the fixture', () => {
	it('every entry file with a registered fixture agrees on its CID and short name', () => {
		const findings = knownFindings()
		const entryFiles = readdirSync(CATALOG_DIR).filter((name) => name.endsWith('.md') && name !== 'README.md')
		// Guard: at least the exemplar entry ships in this ticket.
		expect(entryFiles).toContain('payee-decides.md')

		for (const filename of entryFiles) {
			const entry = parseEntry(readFileSync(join(CATALOG_DIR, filename), 'utf8'), filename, findings)
			const fixture = catalogFixtures[entry.slug]
			if (fixture === undefined) {
				// A not-yet-expressible entry (no fixture) must not claim a CID/short name.
				expect(entry.cid).toBeUndefined()
				expect(entry.shortName).toBeUndefined()
				continue
			}
			expect(entry.cid).toBe(cidOf(fixture))
			expect(entry.shortName).toBe(shortName(fixture))
		}
	})

	it('catches a drifted front-matter CID (a wrong value fails the cross-check)', () => {
		const findings = knownFindings()
		const entry = parseEntry(readFileSync(join(CATALOG_DIR, 'payee-decides.md'), 'utf8'), 'payee-decides.md', findings)
		// The exact predicate the cross-check above applies: the entry's front-matter CID must equal
		// the fixture's computed CID. It holds for the real file …
		const agrees = (cid: string | undefined): boolean => cid === cidOf(payeeDecidesRuleSet)
		expect(agrees(entry.cid)).toBe(true)
		// … and the same check rejects a drifted value (here, another fixture's CID), so a stale
		// front-matter CID would fail the loop above rather than slip through.
		expect(agrees(cidOf(correctedMajorityRuleSet))).toBe(false)
	})
})

describe('catalog entry base links', () => {
	it('every base resolves to another entry slug (no dangling base links)', () => {
		const findings = knownFindings()
		const entryFiles = readdirSync(CATALOG_DIR).filter((name) => name.endsWith('.md') && name !== 'README.md')
		const entries = entryFiles.map((filename) =>
			parseEntry(readFileSync(join(CATALOG_DIR, filename), 'utf8'), filename, findings),
		)
		const slugs = new Set(entries.map((entry) => entry.slug))
		const dangling = entries
			.filter((entry) => entry.base !== undefined && !slugs.has(entry.base))
			.map((entry) => `${entry.slug} -> ${entry.base}`)
		expect(dangling).toEqual([])
	})
})
