/**
 * Shim containment: the settlement module must never depend on the legacy voter-majority settlement
 * path kept in `../consensus/participant.ts` (see its module TSDoc — the classifier and its act path
 * are retained only for taleus-core's consensus adapter and tallysim, and are slated for removal).
 * These tests read the settlement sources and pin the boundary, so the legacy path can be deleted
 * without touching anything under `src/settlement/`:
 *   - no settlement source references the legacy classifier (`getRecordState`) or constructs a
 *     `TrxParticipant`;
 *   - no settlement source imports the `ConsensusNode` bundle (`../consensus/engine.js`);
 *   - the only values imported from `../consensus/participant.js` are the shared timing constants and
 *     the `Logger` type — plumbing that survives the legacy path's removal.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const settlementDir = dirname(fileURLToPath(import.meta.url))

/** Every non-test TypeScript source under src/settlement (including drivers/). */
function settlementSources(): { path: string; text: string }[] {
	const files: { path: string; text: string }[] = []
	// NOTE: scan is hard-coded to src/settlement and src/settlement/drivers. If settlement ever grows
	// another source subdirectory, add it here (or make this recursive) — otherwise its sources escape
	// the containment guard silently.
	for (const dir of [settlementDir, join(settlementDir, 'drivers')]) {
		for (const name of readdirSync(dir)) {
			if (!name.endsWith('.ts') || name.endsWith('.test.ts')) {
				continue
			}
			const path = join(dir, name)
			files.push({ path, text: readFileSync(path, 'utf8') })
		}
	}
	return files
}

/** The participant exports settlement may keep using: shared timing defaults and the logger type. */
const ALLOWED_PARTICIPANT_IMPORTS = new Set([
	'MIN_PROMISE_MARGIN_MS',
	'RECOVERY_BASE_MS',
	'RECOVERY_GIVEUP_MS',
	'RECOVERY_MAX_MS',
	'SKEW_GRACE_MS',
	'Logger',
])

describe('settlement module containment (legacy consensus settlement path)', () => {
	const sources = settlementSources()

	test('finds the settlement sources', () => {
		expect(sources.length).toBeGreaterThan(0)
	})

	// NOTE: these scans read whole-file text, comments included — a source whose COMMENT merely names
	// `getRecordState` or `new TrxParticipant` trips the guard even with no real dependency. Describe
	// the forbidden shapes without writing the literal tokens (see test-harness.ts's TSDoc).
	test('no settlement source uses the legacy classifier or constructs a TrxParticipant', () => {
		for (const { path, text } of sources) {
			expect({ path, uses: /\bgetRecordState\b/.test(text) }).toEqual({ path, uses: false })
			expect({ path, uses: /new\s+TrxParticipant\b/.test(text) }).toEqual({ path, uses: false })
		}
	})

	test('no settlement source imports the ConsensusNode bundle (consensus/engine.js)', () => {
		for (const { path, text } of sources) {
			expect({ path, imports: /from\s+'[^']*consensus\/engine\.js'/.test(text) }).toEqual({ path, imports: false })
		}
	})

	test('imports from consensus/participant.js are limited to timing constants and the Logger type', () => {
		for (const { path, text } of sources) {
			const importRe = /import\s+(?:type\s+)?\{([^}]*)\}\s*from\s+'[^']*consensus\/participant\.js'/g
			for (const match of text.matchAll(importRe)) {
				const names = match[1]
					.split(',')
					.map((n) => n.replace(/\btype\b/, '').trim())
					.filter((n) => n.length > 0)
				for (const name of names) {
					expect({ path, name, allowed: ALLOWED_PARTICIPANT_IMPORTS.has(name) }).toEqual({ path, name, allowed: true })
				}
			}
		}
	})
})
