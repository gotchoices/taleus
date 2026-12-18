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
	// Repinned this ticket (13.93): A1 counts with plain `count` and declares the `equivocators` tolerance
	// with its quorum constraints, so its bytes changed on purpose — and with them every fixture that
	// spreads A1: commit-wins, void-wins, the recovery trio (via commit-wins) and closed-step.
	'corrected-majority': {
		cid: 'bafyreigen3v6alwlpbxkhjf3pekdfwio52wuprc2iwokbkv3ld2qiskeue',
		short: 'tr0:ym24-jh51',
	},
	'commit-wins': {
		cid: 'bafyreief2gvziva7firximsjilkfhe4nxcbuwyugluppeu5cloecuz24xi',
		short: 'tr0:h0n6-eq5t',
	},
	'void-wins': {
		cid: 'bafyreie3bzp6inzxcbvps5fearcszqc2c4xagub43gksljivezff2hg2ce',
		short: 'tr0:99eh-spgh',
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
	// Repinned this ticket (13.84): state(e) is the lift's decision only — every fixture whose bytes
	// held a `state(x) = released`/`reversed` comparison (directly or via a spread base) was rewritten
	// to `present(release(x))`/`present(reverse(x))`, so its bytes — and hence its name — changed on
	// purpose. The changers: local-lift-l0-seek-first, repairable-release (spreads the leading
	// candidate), partition-unwind + its family (two-way-unwind, payer-release-request,
	// two-signed-reversal), seal-with-release (spreads the leading candidate), and
	// payee-timekeeper-referee (which instead gained the declared (receipt, expired) conflicts pair).
	'local-lift-l0-seek-first': {
		cid: 'bafyreid6qfpxuasseg4bofzd3pntftubwecjf6myl5ju7quapzvo3ztzge',
		short: 'tr0:dbpy-cy9h',
	},
	'repairable-release': {
		cid: 'bafyreic3sb5fiumfirw24nx6ivmzucvfscjfdbfvuqfhqw4qgo4bbshela',
		short: 'tr0:q08c-hs2r',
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
		cid: 'bafyreia5y5753z56b7z5kkogmekzvpgvl4mqxao3qhbgngwzjmxsnb4soq',
		short: 'tr0:5wk8-f4km',
	},
	'two-way-unwind': {
		cid: 'bafyreigz5sbiercaqcynwslpyfrispojryv6wsrhpopnvrtep2l2mxoi4y',
		short: 'tr0:jyk5-vj76',
	},
	'payer-release-request': {
		cid: 'bafyreih37q2nziextc6jy3tnqavgumxsapnntfup2t5mprtkh2u2svipmq',
		short: 'tr0:n6mn-a3v4',
	},
	'two-signed-reversal': {
		cid: 'bafyreih433miu4ew6tvrtnjhhabxqpyznm66gwznbh56siiazxtrrjwdka',
		short: 'tr0:wwca-dgtg',
	},
	silence: {
		cid: 'bafyreig5fktozr7rb52xw7gszvqsxnjmmvqugjgw3e3sf3vwkdtas5ck4q',
		short: 'tr0:wr4q-8jq4',
	},
	'recovery-equiv-any': {
		cid: 'bafyreihkjszqxdjmj5xfqor3de35nl2lbcfkgbkpnk4zch3z5sjuhm6i6u',
		short: 'tr0:jd1v-7j7n',
	},
	'recovery-equiv-submajority': {
		cid: 'bafyreifi5eathvthq3uo4d3jf4r3h34e6u6a5cm2eb5xd4wjjladtrxzgq',
		short: 'tr0:r0ww-dy9m',
	},
	'recovery-void-set': {
		cid: 'bafyreibarht72hc5rsqqeptepaytwzpv6rxrxbpqzs254y4exillup6cua',
		short: 'tr0:2tx3-zgn0',
	},
	'payee-timekeeper-referee': {
		cid: 'bafyreidgrknmyek2h3ndw72l7zbeua7yt2sfawzanxbt4363uhqtwo56qi',
		short: 'tr0:w4xk-qfm2',
	},
	'seal-with-release': {
		cid: 'bafyreiab7fhw5bsm424phw672sw5c6x46hdxjedxks2urgct7iangx555m',
		short: 'tr0:039n-zffb',
	},
	'escalation-ladder': {
		cid: 'bafyreicu47ivjl7tez64nzsi3jfzx3vt7ewbcwfxgtxpa2eblj3c5grd5y',
		short: 'tr0:erq9-m8ze',
	},
	'closed-step': {
		cid: 'bafyreiao7qpyo4kw7ub3ti2euphvhlrw2qdyoh4kfnpz2szb2p32jopjry',
		short: 'tr0:yyjb-ktce',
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
