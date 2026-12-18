/**
 * Layer 1 of the experiment drift guard: a fast, in-suite manifest consistency check.
 *
 * `experiments/` checks in the *results* of several experiments next to the *specs* that produce them. Each
 * covered experiment folder carries a `manifest.json` — the single source of truth for its spec list, shared
 * with the folder's `regenerate.sh`. This test reads those manifests (no shell, no simulator engine — pure
 * `fs` + `JSON.parse`, fully cross-platform) and catches the *structural* staleness cases that a human would
 * otherwise only notice by eyeballing `git diff` after a regenerate:
 *
 *   - a spec file added or removed without updating the manifest's spec list,
 *   - a committed `out/` result missing (or empty) for a listed spec,
 *   - the combined `<experiment>.jsonl` no longer equal to the in-order concatenation of its per-spec parts.
 *
 * It does NOT catch "the engine's output changed but `out/` was not regenerated" — that needs a full re-run
 * and is Layer 2 (sibling ticket `tallysim-experiment-regenerate-verify`, which consumes these manifests).
 *
 * This file lives under `src/` so it matches `jest.config.ts`'s `testMatch: ['<rootDir>/src/**\/*.test.ts']`,
 * and so its `node:*` imports are exempt from the core's `no-node-globals` guard (which scans `src/` minus the
 * Node-only corners). The experiments dir is resolved relative to this file via `import.meta.url` — `__dirname`
 * is not defined under ts-jest's ESM transform (verified), so the ESM-correct `fileURLToPath` idiom is used.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * A covered experiment's manifest. The spec list and its fixed order live here (not hardcoded in
 * `regenerate.sh`), so the script and this guard can never diverge.
 */
interface ExperimentManifest {
	/** The `dist/cli/<cli>.js` driver that runs the specs. Carried for Layer 2; not exercised here. */
	cli: string
	/** In-band specs, in the fixed order the combined artifact concatenates them. Each must have committed out/. */
	specs: string[]
	/** Specs present on disk but run out-of-band (no committed out/ expected), e.g. trading-year's showcase. */
	outOfBand?: string[]
	/** Combined artifact path relative to the experiment dir; `null` when there is no combined artifact. */
	combined?: string | null
	/** Extra CLI args appended to the invocation. Carried for Layer 2; not exercised here. */
	extraArgs?: string[]
	/** When `false`, skip the byte-equality assertions (still check spec-set consistency). Default: true. */
	byteStable?: boolean
}

const experimentsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../experiments')

/** The immediate subdirectories of `experiments/`, sorted — the full self-maintaining enumeration. */
function listExperimentDirs(): string[] {
	return readdirSync(experimentsDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
}

/** True when the experiment dir contains a `specs/` subfolder (i.e. it is spec-driven). */
function hasSpecsFolder(dir: string): boolean {
	const specsPath = join(experimentsDir, dir, 'specs')
	return existsSync(specsPath) && statSync(specsPath).isDirectory()
}

/** True when the experiment dir contains a `manifest.json`. */
function hasManifest(dir: string): boolean {
	return existsSync(join(experimentsDir, dir, 'manifest.json'))
}

/** The `.json` basenames (extension stripped) committed under the experiment's `specs/`, sorted. */
function specFilesOnDisk(dir: string): string[] {
	const specsPath = join(experimentsDir, dir, 'specs')
	if (!existsSync(specsPath)) return []
	return readdirSync(specsPath)
		.filter((name) => name.endsWith('.json'))
		.map((name) => name.slice(0, -'.json'.length))
		.sort()
}

/** Parse the experiment's manifest, returning either the parsed manifest or a parse-error message. */
function loadManifest(dir: string): { manifest?: ExperimentManifest; error?: string } {
	try {
		const raw = readFileSync(join(experimentsDir, dir, 'manifest.json'), 'utf8')
		return { manifest: JSON.parse(raw) as ExperimentManifest }
	} catch (parseError) {
		return { error: (parseError as Error).message }
	}
}

/**
 * Assert two buffers are byte-identical, with a message pinning the sizes and the first differing offset so a
 * drift failure is actionable ("run regenerate.sh and commit the result"). `Buffer.equals` alone yields a
 * bare `false` with no diff — useless on a multi-megabyte artifact.
 */
function assertBuffersEqual(actual: Buffer, expected: Buffer, label: string): void {
	if (actual.equals(expected)) return
	const minLength = Math.min(actual.length, expected.length)
	let offset = 0
	while (offset < minLength && actual[offset] === expected[offset]) offset++
	throw new Error(
		`${label}: byte mismatch — combined artifact is ${actual.length} bytes, ` +
			`concat(parts) is ${expected.length} bytes, first differ at offset ${offset}. ` +
			`The combined file is stale: run this experiment's regenerate.sh and commit the result.`,
	)
}

const allDirs = listExperimentDirs()

describe('experiment manifest consistency (Layer 1 drift guard)', () => {
	// Self-maintaining hook: any experiment dir with a specs/ folder MUST declare a manifest.json. This is the
	// invariant that auto-covers a *future* spec-driven experiment — add specs, and you are forced to declare a
	// manifest, which is then checked below. Dirs without specs/ (the timing harnesses, entity-cross-check) are
	// not spec-driven and are skipped.
	describe('every spec-driven experiment declares a manifest.json', () => {
		const specDriven = allDirs.filter(hasSpecsFolder)
		// Guard the guard: if this ever empties (a refactor moved the specs), the invariant would pass vacuously.
		it('finds at least one spec-driven experiment to check', () => {
			expect(specDriven.length).toBeGreaterThan(0)
		})
		for (const dir of specDriven) {
			it(`experiments/${dir}/ has a manifest.json`, () => {
				if (!hasManifest(dir)) {
					throw new Error(
						`experiments/${dir}/ has a specs/ folder but no manifest.json. Add one declaring ` +
							`{ cli, specs, combined, byteStable } (see experiments/route-existence/manifest.json), ` +
							`and point its regenerate.sh at the manifest's spec list.`,
					)
				}
			})
		}
	})

	for (const dir of allDirs) {
		if (!hasManifest(dir)) continue

		describe(`experiments/${dir}`, () => {
			const { manifest, error } = loadManifest(dir)

			if (error !== undefined || manifest === undefined) {
				it('has a parseable manifest.json', () => {
					throw new Error(`experiments/${dir}/manifest.json is not valid JSON: ${error}`)
				})
				return
			}

			const outOfBand = manifest.outOfBand ?? []
			// `byteStable` defaults to true: omitting it keeps the strict guard, so a careless new manifest is held
			// to the byte-equality checks rather than silently escaping them.
			const byteStable = manifest.byteStable !== false

			it('spec files on disk match manifest.specs ∪ manifest.outOfBand', () => {
				expect(Array.isArray(manifest.specs)).toBe(true)
				const declared = [...manifest.specs, ...outOfBand].sort()
				const onDisk = specFilesOnDisk(dir)
				// A mismatch means a spec file was added/removed without updating the manifest (or vice versa).
				expect(onDisk).toEqual(declared)
			})

			if (byteStable) {
				it('every in-band spec has a non-empty out/<name>.{jsonl,csv}', () => {
					const problems: string[] = []
					for (const spec of manifest.specs) {
						// NOTE: assumes every byteStable experiment emits BOTH out/<spec>.jsonl and .csv. True for all
						// of them today. A future spec-driven experiment that emits only one format would have to set
						// byteStable:false (which also drops the concat check) — if that happens, give the manifest an
						// `outputs: ["jsonl"]` field and read extensions from it instead of hardcoding both here.
						for (const ext of ['jsonl', 'csv'] as const) {
							const rel = `out/${spec}.${ext}`
							const outPath = join(experimentsDir, dir, rel)
							if (!existsSync(outPath)) problems.push(`${rel} missing`)
							else if (statSync(outPath).size === 0) problems.push(`${rel} empty`)
						}
					}
					expect(problems).toEqual([])
				})

				// When there is no combined artifact (trading-year), this assertion does not apply and is not
				// registered. The out/ presence check above still runs.
				if (manifest.combined != null) {
					const combinedPath = manifest.combined
					it(`${combinedPath} equals the in-order concat of its per-spec out/*.jsonl`, () => {
						const absoluteCombined = join(experimentsDir, dir, combinedPath)
						expect(existsSync(absoluteCombined)).toBe(true)
						// Mirror regenerate.sh's `cat out/<spec>.jsonl >> combined` exactly: raw bytes, in SPECS order,
						// NO added separator. Compare as Buffers so newline translation cannot fool (or spuriously
						// trip) the guard.
						const parts = manifest.specs.map((spec) =>
							readFileSync(join(experimentsDir, dir, 'out', `${spec}.jsonl`)),
						)
						assertBuffersEqual(readFileSync(absoluteCombined), Buffer.concat(parts), combinedPath)
					})
				}
			}
		})
	}
})
