/**
 * End-to-end test for the Node-only farm CLI (`farm.ts`). `parseArgs` and `runFarmToOutputs` are imported
 * directly — safe, because `main()` is guarded to direct invocation (`import.meta.url`), so importing runs
 * nothing.
 *
 * The real-process tests spawn the ACTUAL built `dist/cli/sweep.js` as children (a tiny oracle sweep — the
 * cheapest job, millisecond BFS, no real-entity cost). They therefore need `dist/` built first; `yarn build`
 * runs before `yarn test` in the ticket's validation flow. The scheduling / determinism / retry logic is
 * proven on fakes in `farm/scheduler.test.ts`, and the spec validation in `farm/spec.test.ts`; here we only
 * confirm the local worker + wiring: that a 2-slot run is byte-identical to a 1-slot run (the determinism
 * anchor), and that a job-error fails the run and writes no combined artifact.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FarmSpec, SweepSpec } from '../index.js'
import { parseArgs, runFarmToOutputs } from './farm.js'

/** The built CLIs live at <package>/dist/cli; jest runs with cwd = the package root (see no-node-globals.test.ts). */
const CLI_DIR = join(process.cwd(), 'dist', 'cli')

/** A tiny, fast oracle sweep spec: one small uniform network, a handful of queries, one cell, one seed. */
function tinySweepSpec(meanDegree: number): SweepSpec {
	return {
		base: {
			network: { generator: 'uniform', params: { entityCount: 12, meanDegree }, capacity: { kind: 'unlimited' }, seed: 7 },
			workload: { kind: 'payment', queries: 5, amount: { dist: 'constant', params: { value: 1 } }, depth: 3, seed: 9 },
		},
		vary: [{ path: 'network.params.meanDegree', values: [meanDegree] }],
		seeds: [1],
	}
}

describe('parseArgs', () => {
	it('parses the spec path, --slots and --summary', () => {
		expect(parseArgs(['spec.json', '--slots', '4', '--summary', 's.json'])).toEqual({
			specPath: 'spec.json',
			slots: 4,
			summaryPath: 's.json',
		})
	})

	it('leaves slots/summary undefined so main() applies the defaults', () => {
		expect(parseArgs(['spec.json'])).toEqual({ specPath: 'spec.json', slots: undefined, summaryPath: undefined })
	})

	it('throws on a missing spec, an unknown flag, a value-less flag, and a bad --slots', () => {
		expect(() => parseArgs(['--slots', '2'])).toThrow(/missing <spec.json>/)
		expect(() => parseArgs(['spec.json', '--bogus'])).toThrow(/unknown flag/)
		expect(() => parseArgs(['spec.json', '--summary'])).toThrow(/needs a value/)
		expect(() => parseArgs(['spec.json', '--slots', '0'])).toThrow(/positive integer/)
		expect(() => parseArgs(['spec.json', '--slots', '1.5'])).toThrow(/positive integer/)
	})
})

describe('runFarmToOutputs (real child processes against dist/cli/sweep.js)', () => {
	let root: string
	beforeAll(() => {
		if (!existsSync(join(CLI_DIR, 'sweep.js'))) {
			throw new Error(`built CLI missing at ${CLI_DIR}/sweep.js — run \`yarn workspace tallysim build\` before this suite`)
		}
		root = mkdtempSync(join(tmpdir(), 'tallysim-farm-'))
	})
	afterAll(() => {
		rmSync(root, { recursive: true, force: true })
	})

	/** A farm spec: two sweep jobs (`a`, `b`) → jsonl parts, concatenated into one combined jsonl, under `dir`. */
	function farmSpec(dir: string, specA: string, specB: string): FarmSpec {
		return {
			cli: 'sweep',
			outputs: ['jsonl'],
			outDir: join(dir, 'out'),
			jobs: [
				{ id: 'a', argv: [specA] },
				{ id: 'b', argv: [specB] },
			],
			combine: { jsonl: join(dir, 'combined.jsonl') },
		}
	}

	it('a 2-slot run is byte-identical to a 1-slot run (the determinism anchor)', async () => {
		const specA = join(root, 'spec-a.json')
		const specB = join(root, 'spec-b.json')
		writeFileSync(specA, JSON.stringify(tinySweepSpec(1)))
		writeFileSync(specB, JSON.stringify(tinySweepSpec(3)))

		const oneDir = join(root, 'slots-1')
		const twoDir = join(root, 'slots-2')

		const oneSummary = await runFarmToOutputs(farmSpec(oneDir, specA, specB), {
			slots: 1,
			summaryPath: join(oneDir, 'summary.json'),
			cliDir: CLI_DIR,
		})
		const twoSummary = await runFarmToOutputs(farmSpec(twoDir, specA, specB), {
			slots: 2,
			summaryPath: join(twoDir, 'summary.json'),
			cliDir: CLI_DIR,
		})

		const combinedOne = readFileSync(join(oneDir, 'combined.jsonl'), 'utf8')
		const combinedTwo = readFileSync(join(twoDir, 'combined.jsonl'), 'utf8')

		expect(combinedOne.length).toBeGreaterThan(0)
		expect(combinedTwo).toBe(combinedOne) // identical bytes regardless of slot count
		// The combined file is exactly its two parts, in job order a-then-b.
		const partA = readFileSync(join(twoDir, 'out', 'a.jsonl'), 'utf8')
		const partB = readFileSync(join(twoDir, 'out', 'b.jsonl'), 'utf8')
		expect(combinedTwo).toBe(partA + partB)

		expect(oneSummary.jobCount).toBe(2)
		expect(oneSummary.slots).toBe(1)
		expect(twoSummary.slots).toBe(2)
		expect(twoSummary.jobs.map((row) => row.id)).toEqual(['a', 'b'])
		// Summary is written as a side file, never into the combined artifact.
		expect(existsSync(join(twoDir, 'summary.json'))).toBe(true)
	})

	it('creates the combine target directory up front when it does not yet exist', async () => {
		const specA = join(root, 'nested-a.json')
		writeFileSync(specA, JSON.stringify(tinySweepSpec(2)))
		const dir = join(root, 'nested')
		const spec: FarmSpec = {
			cli: 'sweep',
			outputs: ['jsonl'],
			outDir: join(dir, 'out'),
			jobs: [{ id: 'a', argv: [specA] }],
			// A combine target whose parent dir (dir/merged) does not exist yet — must be created, not fail late.
			combine: { jsonl: join(dir, 'merged', 'combined.jsonl') },
		}
		const summary = await runFarmToOutputs(spec, {
			slots: 1,
			summaryPath: join(dir, 'summary.json'),
			cliDir: CLI_DIR,
		})
		expect(summary.jobCount).toBe(1)
		expect(readFileSync(join(dir, 'merged', 'combined.jsonl'), 'utf8').length).toBeGreaterThan(0)
	})

	it('a job-error (bad spec) fails the run and writes no combined artifact', async () => {
		const dir = join(root, 'bad')
		mkdirSync(dir, { recursive: true })
		const badSpecPath = join(dir, 'bad-spec.json')
		writeFileSync(badSpecPath, 'this is not valid json {') // sweep JSON.parse throws → child exits non-zero

		const spec: FarmSpec = {
			cli: 'sweep',
			outputs: ['jsonl'],
			outDir: join(dir, 'out'),
			jobs: [{ id: 'oops', argv: [badSpecPath] }],
			combine: { jsonl: join(dir, 'combined.jsonl') },
		}

		await expect(
			runFarmToOutputs(spec, { slots: 1, summaryPath: join(dir, 'summary.json'), cliDir: CLI_DIR }),
		).rejects.toMatchObject({ name: 'FarmError', jobId: 'oops' })

		expect(existsSync(join(dir, 'combined.jsonl'))).toBe(false) // no combined artifact on failure
		// The summary side-file records the failure for the operator.
		const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8')) as { failed?: { jobId: string } }
		expect(summary.failed?.jobId).toBe('oops')
	})
})
