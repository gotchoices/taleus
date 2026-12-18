/**
 * Regenerate the index table in `catalog/README.md` from the catalog entries' front matter.
 *
 * Run with `yarn catalog:index` (wired in package.json). It is run with **tsx** — the repo has no
 * script runner yet, and tsx is the standard ESM-native, zero-config choice for executing a single
 * TypeScript file that imports the package's own ESM source. (Fallback if tsx is ever undesirable:
 * add `scripts/` to a tsconfig, compile, and run the built JS with `node`. tsx keeps it to one line.)
 *
 * This is deliberately a *thin* runnable shell: all parse / render / splice logic lives in the
 * platform-neutral `src/ruleset/catalog-index.ts`, which the currency test
 * (`src/ruleset/catalog-index.test.ts`) uses too — so the script and the test share one
 * implementation and can never disagree about what the table should contain. The only thing here is
 * the Node filesystem glue that `catalog-index.ts` may not contain (it must stay import-free of
 * `node:*` to pass the platform-neutrality guard).
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { normalizeEol, parseEntries, renderIndexTable, spliceIndex } from '../src/ruleset/catalog-index.js'

const PACKAGE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..')
const CATALOG_DIR = join(PACKAGE_DIR, 'catalog')
const FINDINGS_DIR = join(PACKAGE_DIR, 'formal', 'findings')
const README = join(CATALOG_DIR, 'README.md')

function entryFiles(): string[] {
	return readdirSync(CATALOG_DIR)
		.filter((name) => name.endsWith('.md') && name !== 'README.md')
		.sort()
}

function knownFindings(): ReadonlySet<string> {
	return new Set(readdirSync(FINDINGS_DIR).filter((name) => name.endsWith('.md')))
}

function main(): void {
	const files = entryFiles().map((filename) => ({
		filename,
		markdown: readFileSync(join(CATALOG_DIR, filename), 'utf8'),
	}))
	const entries = parseEntries(files, knownFindings())
	const table = renderIndexTable(entries)

	// Compare modulo EOL: `spliceIndex` returns LF, but a Windows checkout (git `autocrlf`) hands us a
	// CRLF `current`, which would otherwise look stale every run and rewrite the file to mixed endings.
	const current = normalizeEol(readFileSync(README, 'utf8'))
	const next = spliceIndex(current, table)
	if (next === current) {
		console.log(`catalog index already current (${entries.length} entries).`)
		return
	}
	writeFileSync(README, next)
	console.log(`catalog index regenerated (${entries.length} entries) → ${README}`)
}

main()
