import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { stringify as stringifyYaml } from 'yaml'

import {
	INDEX_END,
	INDEX_START,
	normalizeEol,
	parseEntries,
	parseEntry,
	renderIndexTable,
	spliceIndex,
	type CatalogEntryMeta,
} from './catalog-index.js'

const CATALOG_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../catalog')
const FINDINGS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../formal/findings')

/* ── the currency test: the live README must match what the live entries render ─────────── */

describe('catalog index is current', () => {
	it('the table in catalog/README.md matches the live entries (else: run `yarn catalog:index`)', () => {
		const findings = new Set(readdirSync(FINDINGS_DIR).filter((name) => name.endsWith('.md')))
		const files = readdirSync(CATALOG_DIR)
			.filter((name) => name.endsWith('.md') && name !== 'README.md')
			.sort()
			.map((filename) => ({ filename, markdown: readFileSync(join(CATALOG_DIR, filename), 'utf8') }))
		const entries = parseEntries(files, findings)
		// Normalize the on-disk README's line endings: a Windows checkout (git `autocrlf`) carries CRLF
		// while `spliceIndex` emits LF, and EOLs are not catalog content — compare modulo EOL so the
		// check fails only on a genuinely stale index, not on the checkout's line endings.
		const readme = normalizeEol(readFileSync(join(CATALOG_DIR, 'README.md'), 'utf8'))
		const regenerated = spliceIndex(readme, renderIndexTable(entries))
		if (regenerated !== readme) {
			throw new Error('catalog/README.md index is stale — run `yarn catalog:index` to regenerate it')
		}
		expect(regenerated).toBe(readme)
	})
})

/* ── parseEntry: strict validation, each failure named by its file ──────────────────────── */

const KNOWN = new Set(['payee-decides.md', 'summary.md'])

/** A minimally-valid front-matter object, as an entry file would carry it. */
function validFrontMatter(): Record<string, unknown> {
	return {
		name: 'Payee decides',
		slug: 'payee-decides',
		status: 'shortlist',
		'short-name': 'tr0:psad-kbea',
		cid: 'bafyreidm3mwbzkilu2zkcut34yqagenfoncddr2asvxspauj3g3fjwnnzi',
		evidence: 'bounded',
		profile: {
			'honest-short': 'No; a cheating payee forfeits its own payment',
			'stays-locked': 'everything, if the payee goes silent',
			'needs-person': 'no',
			'known-flaw': 'a silent payee stalls everyone',
		},
		'missing-terms': [],
		findings: [{ file: 'payee-decides.md', section: '13.489 payee decides' }],
	}
}

/** Build an entry's markdown from a front-matter object (valid base with `mutate` applied). */
function entryDoc(mutate: (fm: Record<string, unknown>) => void = () => {}): string {
	const fm = validFrontMatter()
	mutate(fm)
	return `---\n${stringifyYaml(fm)}---\n\n# body\n`
}

describe('parseEntry — the happy path', () => {
	it('parses a complete entry, mapping dashed keys to camelCase', () => {
		const entry = parseEntry(entryDoc(), 'payee-decides.md', KNOWN)
		expect(entry).toMatchObject({
			name: 'Payee decides',
			slug: 'payee-decides',
			status: 'shortlist',
			shortName: 'tr0:psad-kbea',
			evidence: 'bounded',
			missingTerms: [],
		})
		expect(entry.profile.honestShort).toBe('No; a cheating payee forfeits its own payment')
		expect(entry.findings[0]).toEqual({ file: 'payee-decides.md', section: '13.489 payee decides' })
	})

	it('accepts a not-yet-expressible entry with no cid/short-name and a missing-terms list', () => {
		const entry = parseEntry(
			entryDoc((fm) => {
				fm.name = 'Escalation ladder'
				fm.slug = 'escalation-ladder'
				delete fm['short-name']
				delete fm.cid
				fm['missing-terms'] = ['seat', 'anchor']
				fm.base = 'payee-decides'
			}),
			'escalation-ladder.md',
			KNOWN,
		)
		expect(entry.cid).toBeUndefined()
		expect(entry.shortName).toBeUndefined()
		expect(entry.missingTerms).toEqual(['seat', 'anchor'])
		expect(entry.base).toBe('payee-decides')
	})
})

describe('parseEntry — strict validation (throws, naming the file)', () => {
	it('rejects a file with no front matter', () => {
		expect(() => parseEntry('# just a heading, no front matter\n', 'x.md', KNOWN)).toThrow(/x\.md.*no YAML front matter/)
	})

	it('rejects front matter that is not a map', () => {
		expect(() => parseEntry('---\n- a\n- b\n---\n', 'x.md', KNOWN)).toThrow(/front matter must be a YAML map/)
	})

	it('rejects an unknown top-level key', () => {
		expect(() => parseEntry(entryDoc((fm) => (fm.shortname = 'typo')), 'payee-decides.md', KNOWN)).toThrow(
			/unknown key 'shortname'/,
		)
	})

	it('rejects an unknown status', () => {
		expect(() => parseEntry(entryDoc((fm) => (fm.status = 'maybe')), 'payee-decides.md', KNOWN)).toThrow(
			/unknown status 'maybe'/,
		)
	})

	it('rejects an unknown evidence strength', () => {
		expect(() => parseEntry(entryDoc((fm) => (fm.evidence = 'vibes')), 'payee-decides.md', KNOWN)).toThrow(
			/unknown evidence 'vibes'/,
		)
	})

	it('rejects a slug that is not the filename stem', () => {
		expect(() => parseEntry(entryDoc(), 'something-else.md', KNOWN)).toThrow(/slug 'payee-decides' must equal the filename stem 'something-else'/)
	})

	it('rejects a missing required field', () => {
		expect(() => parseEntry(entryDoc((fm) => delete fm.name), 'payee-decides.md', KNOWN)).toThrow(
			/field 'name' is required/,
		)
	})

	it('rejects a cid without a short-name (and vice versa)', () => {
		expect(() => parseEntry(entryDoc((fm) => delete fm['short-name']), 'payee-decides.md', KNOWN)).toThrow(
			/must be given together/,
		)
		expect(() => parseEntry(entryDoc((fm) => delete fm.cid), 'payee-decides.md', KNOWN)).toThrow(/must be given together/)
	})

	it('rejects a findings file that does not exist in formal/findings/', () => {
		expect(() =>
			parseEntry(entryDoc((fm) => (fm.findings = [{ file: 'nope.md', section: 's' }])), 'payee-decides.md', KNOWN),
		).toThrow(/findings\[0\]\.file 'nope\.md' does not exist in formal\/findings\//)
	})

	it('rejects empty or missing findings', () => {
		expect(() => parseEntry(entryDoc((fm) => (fm.findings = [])), 'payee-decides.md', KNOWN)).toThrow(/'findings' is required/)
		expect(() => parseEntry(entryDoc((fm) => delete fm.findings), 'payee-decides.md', KNOWN)).toThrow(/'findings' is required/)
	})

	it('rejects a missing missing-terms list', () => {
		expect(() => parseEntry(entryDoc((fm) => delete fm['missing-terms']), 'payee-decides.md', KNOWN)).toThrow(
			/'missing-terms' is required/,
		)
	})

	it('rejects a profile missing one of its four fragments', () => {
		expect(() =>
			parseEntry(
				entryDoc((fm) => delete (fm.profile as Record<string, unknown>)['known-flaw']),
				'payee-decides.md',
				KNOWN,
			),
		).toThrow(/field 'known-flaw' is required/)
	})
})

/* ── renderIndexTable: deterministic order, duplicate rejection ─────────────────────────── */

function meta(partial: Partial<CatalogEntryMeta> & Pick<CatalogEntryMeta, 'name' | 'slug' | 'status'>): CatalogEntryMeta {
	return {
		evidence: 'bounded',
		missingTerms: [],
		findings: [{ file: 'summary.md', section: 's' }],
		profile: { honestShort: 'h', staysLocked: 'l', needsPerson: 'n', knownFlaw: 'f' },
		...partial,
	}
}

describe('renderIndexTable — deterministic order', () => {
	it('orders by status (shortlist, explored, unexplored) then by name', () => {
		const table = renderIndexTable([
			meta({ name: 'Zeta', slug: 'zeta', status: 'unexplored' }),
			meta({ name: 'Beta', slug: 'beta', status: 'shortlist' }),
			meta({ name: 'Alpha', slug: 'alpha', status: 'explored' }),
			meta({ name: 'Acme', slug: 'acme', status: 'shortlist' }),
		])
		const names = [...table.matchAll(/\[([^\]]+)\]\(/g)].map((m) => m[1])
		expect(names).toEqual(['Acme', 'Beta', 'Alpha', 'Zeta'])
	})

	it('shows an em-dash for an entry with no short name, and links the name to its file', () => {
		const table = renderIndexTable([meta({ name: 'Escalation ladder', slug: 'escalation-ladder', status: 'explored' })])
		expect(table).toContain('| — | [Escalation ladder](escalation-ladder.md) | explored |')
	})

	it('escapes a pipe in a profile fragment so it cannot break the table', () => {
		const table = renderIndexTable([
			meta({ name: 'X', slug: 'x', status: 'shortlist', profile: { honestShort: 'a|b', staysLocked: 'l', needsPerson: 'n', knownFlaw: 'f' } }),
		])
		expect(table).toContain('short? a\\|b ')
	})

	it('wraps the table in the two markers', () => {
		const table = renderIndexTable([meta({ name: 'X', slug: 'x', status: 'shortlist' })])
		expect(table.startsWith(INDEX_START)).toBe(true)
		expect(table.endsWith(INDEX_END)).toBe(true)
	})

	it('rejects two entries that share a status and display name', () => {
		expect(() =>
			renderIndexTable([
				meta({ name: 'Payee decides', slug: 'payee-decides', status: 'shortlist' }),
				meta({ name: 'Payee decides', slug: 'payee-decides-2', status: 'shortlist' }),
			]),
		).toThrow(/share status 'shortlist' and name 'Payee decides'/)
	})

	it('allows the same name under different statuses (no duplicate identity)', () => {
		expect(() =>
			renderIndexTable([
				meta({ name: 'Same', slug: 'a', status: 'shortlist' }),
				meta({ name: 'Same', slug: 'b', status: 'explored' }),
			]),
		).not.toThrow()
	})
})

/* ── spliceIndex: marker idempotence and the no-marker first run ─────────────────────────── */

describe('spliceIndex — markers', () => {
	const block = `${INDEX_START}\n\nTABLE\n\n${INDEX_END}`

	it('replaces the region between the markers and is idempotent', () => {
		const readme = `# Title\n\nprose\n\n${INDEX_START}\n\nold\n\n${INDEX_END}\n\nmore prose\n`
		const once = spliceIndex(readme, block)
		const twice = spliceIndex(once, block)
		expect(once).toBe(twice)
		expect(once).toContain('# Title')
		expect(once).toContain('more prose')
		expect(once).toContain('TABLE')
		expect(once).not.toContain('old')
	})

	it('inserts the block once on a README with no markers yet, then replaces in place', () => {
		const readme = '# Title\n\nprose only\n'
		const first = spliceIndex(readme, block)
		expect((first.match(new RegExp(INDEX_START, 'g')) ?? []).length).toBe(1)
		// A second run (markers now present) must not duplicate them.
		const newBlock = `${INDEX_START}\n\nNEW TABLE\n\n${INDEX_END}`
		const second = spliceIndex(first, newBlock)
		expect((second.match(new RegExp(INDEX_START, 'g')) ?? []).length).toBe(1)
		expect((second.match(new RegExp(INDEX_END, 'g')) ?? []).length).toBe(1)
		expect(second).toContain('NEW TABLE')
	})

	it('throws when only one of the two markers is present', () => {
		expect(() => spliceIndex(`# Title\n\n${INDEX_START}\n\nno end\n`, block)).toThrow(/only one of the two index markers/)
	})
})
