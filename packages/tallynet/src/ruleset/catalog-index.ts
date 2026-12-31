/**
 * The catalog index generator — pure logic only, so it runs unchanged in Node, the browser and React
 * Native (the platform-neutrality guard in `no-node-globals.test.ts` forbids `node:` imports in
 * `src/`). Reading the `catalog/` directory off disk is the caller's job: the runnable writer script
 * (`scripts/generate-catalog-index.ts`) and the currency test both read the files and hand the text
 * in here, so there is exactly one implementation of parse / render / splice.
 *
 * (The ticket sketched a `readEntries(catalogDir)` here; that would need `node:fs`, which this file
 * may not import. It is split into `parseEntries(files)` — pure, below — plus the caller's directory
 * read. The set of valid findings filenames is likewise passed in, not read here.)
 *
 * Front matter is parsed with a real YAML parser (the `yaml` package), never a hand-rolled one
 * (AGENTS.md). The front matter is the single source of truth for the index table; CIDs and short
 * names in it are cross-checked against the typed fixtures by `catalog.test.ts`, so they cannot drift
 * from the rule set they name.
 */

import { parse as parseYaml } from 'yaml'

/** A catalog entry's standing. Ordered for display: shortlist first, then explored, then unexplored. */
export type CatalogStatus = 'shortlist' | 'explored' | 'unexplored'

/** How strong the entry's strongest measured claim is (as the findings state it). */
export type EvidenceStrength = 'complete' | 'bounded' | 'simulation' | 'argued'

/** The one-line profile, as four faithful fragments copied from the findings. */
export interface CatalogProfile {
	honestShort: string
	staysLocked: string
	needsPerson: string
	knownFlaw: string
}

/** A citation: a file in `formal/findings/` and the section anchor within it. */
export interface CatalogFinding {
	file: string
	section: string
}

/** One catalog entry's front matter, validated. */
export interface CatalogEntryMeta {
	name: string
	slug: string
	status: CatalogStatus
	/** Present iff the entry has a fixture; always paired with {@link cid}. */
	shortName?: string
	/** Present iff the entry has a fixture; always paired with {@link shortName}. */
	cid?: string
	/** Slug of the base design this builds on; absent on a base itself. */
	base?: string
	evidence: EvidenceStrength
	profile: CatalogProfile
	/** The missing language terms this design needs; `[]` for an expressible entry. */
	missingTerms: string[]
	/** At least one; each cites a real file in `formal/findings/`. */
	findings: CatalogFinding[]
}

/** The markers the generator owns; everything between them is generated, the rest is hand-written. */
export const INDEX_START = '<!-- catalog-index:start -->'
export const INDEX_END = '<!-- catalog-index:end -->'

/**
 * Collapse CRLF to LF so the "byte-identical output" guarantee holds across platforms. A README read
 * off a Windows checkout (git `autocrlf`) carries CRLF, while everything this module renders is LF;
 * line endings are not catalog content, so a currency check must compare modulo EOL — callers run the
 * on-disk README through this before comparing it to generated output. (Spliced output is already LF;
 * see {@link spliceIndex}.)
 */
export function normalizeEol(text: string): string {
	return text.replace(/\r\n/g, '\n')
}

const STATUS_ORDER: readonly CatalogStatus[] = ['shortlist', 'explored', 'unexplored']
const EVIDENCE_VALUES: readonly EvidenceStrength[] = ['complete', 'bounded', 'simulation', 'argued']

const ENTRY_KEYS = ['name', 'slug', 'status', 'short-name', 'cid', 'base', 'evidence', 'profile', 'missing-terms', 'findings']
const PROFILE_KEYS = ['honest-short', 'stays-locked', 'needs-person', 'known-flaw']
const FINDING_KEYS = ['file', 'section']

/* ── parsing + validation ─────────────────────────────────────────────────────────────── */

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Fail with the offending file always named, so a bad entry points the developer straight at it. */
function fail(filename: string, message: string): never {
	throw new Error(`catalog entry '${filename}': ${message}`)
}

/** The YAML front-matter block (between a leading `---` and the next `---`), or throw. */
function extractFrontMatter(markdown: string, filename: string): string {
	const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(markdown)
	if (!match) {
		fail(filename, 'has no YAML front matter (expected a leading --- … --- block)')
	}
	return match[1]
}

function requireString(data: Record<string, unknown>, key: string, filename: string): string {
	const value = data[key]
	if (typeof value !== 'string' || value === '') {
		fail(filename, `field '${key}' is required and must be a non-empty string`)
	}
	return value
}

function optionalString(data: Record<string, unknown>, key: string, filename: string): string | undefined {
	if (!(key in data) || data[key] === undefined || data[key] === null) {
		return undefined
	}
	const value = data[key]
	if (typeof value !== 'string' || value === '') {
		fail(filename, `field '${key}', when present, must be a non-empty string`)
	}
	return value
}

function rejectUnknownKeys(data: Record<string, unknown>, allowed: string[], filename: string, where: string): void {
	for (const key of Object.keys(data)) {
		if (!allowed.includes(key)) {
			fail(filename, `unknown key '${key}' in ${where} (allowed: ${allowed.join(', ')})`)
		}
	}
}

function parseProfile(value: unknown, filename: string): CatalogProfile {
	if (!isPlainObject(value)) {
		fail(filename, "field 'profile' is required and must be a map of the four fragments")
	}
	rejectUnknownKeys(value, PROFILE_KEYS, filename, "'profile'")
	return {
		honestShort: requireString(value, 'honest-short', filename),
		staysLocked: requireString(value, 'stays-locked', filename),
		needsPerson: requireString(value, 'needs-person', filename),
		knownFlaw: requireString(value, 'known-flaw', filename),
	}
}

function parseMissingTerms(value: unknown, filename: string): string[] {
	if (!Array.isArray(value)) {
		fail(filename, "field 'missing-terms' is required (use [] for an expressible entry)")
	}
	return value.map((term, i) => {
		if (typeof term !== 'string' || term === '') {
			fail(filename, `missing-terms[${i}] must be a non-empty string`)
		}
		return term
	})
}

function parseFindings(value: unknown, filename: string, knownFindings: ReadonlySet<string>): CatalogFinding[] {
	if (!Array.isArray(value) || value.length === 0) {
		fail(filename, "field 'findings' is required and must list at least one { file, section }")
	}
	return value.map((entry, i) => {
		if (!isPlainObject(entry)) {
			fail(filename, `findings[${i}] must be a map with 'file' and 'section'`)
		}
		rejectUnknownKeys(entry, FINDING_KEYS, filename, `findings[${i}]`)
		const file = requireString(entry, 'file', filename)
		const section = requireString(entry, 'section', filename)
		if (!knownFindings.has(file)) {
			fail(filename, `findings[${i}].file '${file}' does not exist in formal/findings/`)
		}
		// NOTE: 'section' is a human-readable anchor copied from a finding's `##` header; it is only
		// checked for presence, NOT matched against the file's real headers (they carry em-dashes and
		// prose, so a strict match would be brittle). A findings-file restructure can leave a stale
		// anchor here uncaught — re-verify entry section anchors by hand when findings headers change.
		return { file, section }
	})
}

/**
 * Parse and strictly validate one entry's front matter. `filename` is the entry's basename (e.g.
 * `payee-decides.md`), used both for error messages and for the `slug` === filename-stem check.
 * `knownFindings` is the set of filenames present in `formal/findings/` (supplied by the caller),
 * so a `findings[].file` that names no real file is rejected here, not silently accepted.
 *
 * Throws (never best-effort) on: no front matter, a non-map document, an unknown top-level key, a
 * missing required field, an unknown `status`/`evidence`, a `slug` that is not the filename stem, and
 * a `cid`/`short-name` present without its partner.
 */
export function parseEntry(markdown: string, filename: string, knownFindings: ReadonlySet<string>): CatalogEntryMeta {
	const frontMatter = extractFrontMatter(markdown, filename)
	let data: unknown
	try {
		data = parseYaml(frontMatter)
	} catch (error) {
		fail(filename, `front matter is not valid YAML (${error instanceof Error ? error.message : String(error)})`)
	}
	if (!isPlainObject(data)) {
		fail(filename, 'front matter must be a YAML map')
	}
	rejectUnknownKeys(data, ENTRY_KEYS, filename, 'the front matter')

	const name = requireString(data, 'name', filename)
	const slug = requireString(data, 'slug', filename)
	const stem = filename.replace(/\.md$/, '')
	if (slug !== stem) {
		fail(filename, `slug '${slug}' must equal the filename stem '${stem}'`)
	}

	const status = requireString(data, 'status', filename)
	if (!STATUS_ORDER.includes(status as CatalogStatus)) {
		fail(filename, `unknown status '${status}' (one of: ${STATUS_ORDER.join(', ')})`)
	}
	const evidence = requireString(data, 'evidence', filename)
	if (!EVIDENCE_VALUES.includes(evidence as EvidenceStrength)) {
		fail(filename, `unknown evidence '${evidence}' (one of: ${EVIDENCE_VALUES.join(', ')})`)
	}

	const shortName = optionalString(data, 'short-name', filename)
	const cid = optionalString(data, 'cid', filename)
	if ((cid === undefined) !== (shortName === undefined)) {
		fail(filename, "'cid' and 'short-name' must be given together (omit both if the entry has no fixture)")
	}
	const base = optionalString(data, 'base', filename)

	return {
		name,
		slug,
		status: status as CatalogStatus,
		...(shortName !== undefined ? { shortName } : {}),
		...(cid !== undefined ? { cid } : {}),
		...(base !== undefined ? { base } : {}),
		evidence: evidence as EvidenceStrength,
		profile: parseProfile(data.profile, filename),
		missingTerms: parseMissingTerms(data['missing-terms'], filename),
		findings: parseFindings(data.findings, filename, knownFindings),
	}
}

/** Parse every supplied `{ filename, markdown }` (the caller reads them off disk). */
export function parseEntries(
	files: { filename: string; markdown: string }[],
	knownFindings: ReadonlySet<string>,
): CatalogEntryMeta[] {
	return files.map((file) => parseEntry(file.markdown, file.filename, knownFindings))
}

/* ── rendering ────────────────────────────────────────────────────────────────────────── */

/** Escape the one Markdown-table metacharacter so a `|` in prose cannot break a cell. */
function cell(text: string): string {
	// NOTE: only `|` is escaped. Profile fragments are one-liners by design; if an entry ever carries
	// a literal newline (a YAML block scalar), it would break the table row — escape `\n` here then.
	return text.replace(/\|/g, '\\|')
}

/** The joined one-line profile cell. */
function profileCell(profile: CatalogProfile): string {
	return cell(
		`short? ${profile.honestShort} · locks ${profile.staysLocked} · person ${profile.needsPerson} · flaw ${profile.knownFlaw}`,
	)
}

/**
 * Compare by UTF-16 code point — NOT `localeCompare`, whose collation depends on the host's ICU
 * locale data, so two machines could order the same names differently and the "byte-identical"
 * guarantee below would not hold (the currency test would then fail in CI but not on the dev box).
 */
function byCodePoint(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0
}

/** Deterministic order: by status (shortlist, explored, unexplored), then name, then slug (stable). */
function compareEntries(a: CatalogEntryMeta, b: CatalogEntryMeta): number {
	const byStatus = STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
	if (byStatus !== 0) {
		return byStatus
	}
	const byName = byCodePoint(a.name, b.name)
	return byName !== 0 ? byName : byCodePoint(a.slug, b.slug)
}

/**
 * The full marker-to-marker index block: the two markers with a generated 4-column table between
 * them (Short name · Name, linked · Status · Profile). Deterministic — same entries, byte-identical
 * output — so the currency test can compare it to what the README holds.
 *
 * Rejects two entries that share the same status **and** display name (a duplicate display identity
 * the table could not disambiguate).
 */
export function renderIndexTable(entries: CatalogEntryMeta[]): string {
	const sorted = [...entries].sort(compareEntries)
	for (let i = 1; i < sorted.length; i++) {
		if (sorted[i].status === sorted[i - 1].status && sorted[i].name === sorted[i - 1].name) {
			throw new Error(
				`catalog index: two entries share status '${sorted[i].status}' and name '${sorted[i].name}' (${sorted[i - 1].slug}, ${sorted[i].slug})`,
			)
		}
	}
	const header = '| Short name | Name | Status | Profile |'
	const divider = '| --- | --- | --- | --- |'
	const rows = sorted.map((entry) => {
		const shortName = entry.shortName ?? '—'
		const nameLink = `[${cell(entry.name)}](${entry.slug}.md)`
		return `| ${cell(shortName)} | ${nameLink} | ${entry.status} | ${profileCell(entry.profile)} |`
	})
	const table = [header, divider, ...rows].join('\n')
	return `${INDEX_START}\n\n${table}\n\n${INDEX_END}`
}

/**
 * Replace the region from {@link INDEX_START} to {@link INDEX_END} (inclusive) with `tableBlock`.
 * When the markers are absent (a first run on a README that has none), append the block at the end.
 * Idempotent once the markers exist: splicing the same block again yields byte-identical text.
 *
 * The result is always LF-normalized, so the output EOLs are canonical rather than inherited from
 * whatever line endings `readmeText` carried on this platform (a CRLF checkout would otherwise splice
 * an LF table into CRLF prose, producing a mixed file that the currency check reads as stale). The
 * on-disk README the caller compares against must be run through {@link normalizeEol} to match.
 */
export function spliceIndex(readmeText: string, tableBlock: string): string {
	const start = readmeText.indexOf(INDEX_START)
	const end = readmeText.indexOf(INDEX_END)
	if (start !== -1 && end !== -1 && end > start) {
		const before = readmeText.slice(0, start)
		const after = readmeText.slice(end + INDEX_END.length)
		return normalizeEol(`${before}${tableBlock}${after}`)
	}
	if (start !== -1 || end !== -1) {
		throw new Error('catalog index: README has only one of the two index markers; cannot splice safely')
	}
	const base = readmeText.endsWith('\n') ? readmeText : `${readmeText}\n`
	return normalizeEol(`${base}\n${tableBlock}\n`)
}
