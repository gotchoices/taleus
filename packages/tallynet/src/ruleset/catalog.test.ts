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
	recoveryEquivAnyRuleSet,
	recoveryEquivSubmajorityRuleSet,
	recoveryVoidSetRuleSet,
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
	// Repinned this ticket: shortlist A gained its measured unwind (reverse fact + licence + rank
	// rule), so the bytes — and hence the name — changed on purpose.
	'payee-decides': {
		cid: 'bafyreidscrm4fydkkdkcm54viqqupjt2gx2taallo3p5mgoiwrtdnvsvdy',
		short: 'tr0:crvd-cn8y',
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
	'local-lift-l1': {
		cid: 'bafyreigof4gkffbtnqyipcgfn6q2kgwflqmt6db3cq2gsb4w4inefm3gdq',
		short: 'tr0:391b-6sgw',
	},
	// Repinned this ticket: the shared confirmLicence() gained its "no release on my give" expects
	// clause (docs/lift-rules.md § Appendix A7 L2a), so the bytes — and hence the name — of every
	// fixture that carries confirm (L2a/L2b and the whole partition-unwind family) changed on purpose.
	'local-lift-l2a': {
		cid: 'bafyreih32hksnm7qx57qtnvayqaryoceayv7qicwnftukkbmf3jjzpc6dm',
		short: 'tr0:taeb-rqgv',
	},
	'local-lift-l2b': {
		cid: 'bafyreieaxg6cjrmkidorxgvydzohavlolqiovrwyadwbndfq2sp5kbicxm',
		short: 'tr0:kzag-a0nv',
	},
	'partition-unwind': {
		cid: 'bafyreid3hwpntvapz7iiuxjezayhdjo3uptjewcgtdgxlbzlt5pn22npqa',
		short: 'tr0:bvep-kbw0',
	},
	'two-way-unwind': {
		cid: 'bafyreihrvh6gecgp27eav7w2xwdjyvh6hozj7sgc3dlenvwmucrarxa6oq',
		short: 'tr0:m84d-r7km',
	},
	'payer-release-request': {
		cid: 'bafyreid2mizg6o6oxbxvldyf2ulcfrfztv43iebonsw3bw67ccpmgzrr4u',
		short: 'tr0:kv1p-ccf5',
	},
	'two-signed-reversal': {
		cid: 'bafyreihpu2ugk3emkbzzp7gltgmp4xyaxwjoplftwa7oylxks5wjpbtfgu',
		short: 'tr0:djbr-cs9n',
	},
	silence: {
		cid: 'bafyreig5fktozr7rb52xw7gszvqsxnjmmvqugjgw3e3sf3vwkdtas5ck4q',
		short: 'tr0:wr4q-8jq4',
	},
	'recovery-equiv-any': {
		cid: 'bafyreigw2st7vw5qavbi4caayg6dvke7vvzbjz2vgqamjbjvfdemoml27y',
		short: 'tr0:s33k-2yqy',
	},
	'recovery-equiv-submajority': {
		cid: 'bafyreidzttmjex6rilnw4ilcjzjywd2trdukx5zwoogisl7734gfegmcdm',
		short: 'tr0:1h91-k0gv',
	},
	'recovery-void-set': {
		cid: 'bafyreifi5oxtelkeqdwmn5626pfbinoogqmhbd3cfuila6vcxkt2zexvwe',
		short: 'tr0:myp9-5xdh',
	},
	'payee-timekeeper-referee': {
		cid: 'bafyreicclpqn2cgmfmaju5sqxtqvhf6mnr6onhlprnlefwowlepmjfldye',
		short: 'tr0:3v29-ary1',
	},
	'seal-with-release': {
		cid: 'bafyreihney6oh6dbi7u7bjs3rjk6nuejgxqypwzzswpeexzvp3ivjrckem',
		short: 'tr0:t5ac-8jh3',
	},
	'escalation-ladder': {
		cid: 'bafyreicu47ivjl7tez64nzsi3jfzx3vt7ewbcwfxgtxpa2eblj3c5grd5y',
		short: 'tr0:erq9-m8ze',
	},
	'closed-step': {
		cid: 'bafyreibce4hzm6ajufnstxg7v4lvkdnmrhoe7vxskmov62x7zdcq52io7a',
		short: 'tr0:rm7e-j3qr',
	},
	'sequential-signing': {
		cid: 'bafyreiawnlkcszywvhal6uq54jfzc2hoh4wacjiw4uu7ytgyotoovdxvb4',
		short: 'tr0:vkn8-xx8f',
	},
	secession: {
		cid: 'bafyreiesx3efkhna235vdetxwbc54imu2es67ll5xk4z3njnpjnjdjzdou',
		short: 'tr0:ba8t-e8vn',
	},
	'human-stall': {
		cid: 'bafyreiaghlh6a6kavhsjhwp6rikkqbwa3x7ecf3ndorvhz7wnkq4ihvgzu',
		short: 'tr0:m721-x9pd',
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

	it('the reverse-licence proof strength alone separates the recovery trio', () => {
		const cids = [recoveryEquivAnyRuleSet, recoveryEquivSubmajorityRuleSet, recoveryVoidSetRuleSet].map(cidOf)
		expect(new Set(cids).size).toBe(3)
	})
})

// NOTE: this cross-check validates only the front-matter cid:/short-name: fields. Most entry files
// ALSO restate the short name + CID in their body prose (an "Expressible" line); nothing checks that
// copy, so a future repin can silently leave it naming the old rule set. On any repin, grep the
// renamed slugs' .md bodies for the old names too. (If this drifts often, make this test parse the
// body line and assert it matches the front matter — deferred: the body phrasing is free-form.)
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
