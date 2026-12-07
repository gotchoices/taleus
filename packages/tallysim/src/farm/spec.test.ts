/**
 * Pure tests for the farm spec expander — no filesystem, no child processes. They pin the validation that
 * protects the determinism contract (unique ids, a combine target that is not itself a part file) and the
 * two ways a spec names its jobs (explicit `jobs`, or the `expand` seed-sweep convenience).
 */

import { expandJobs, partPath, type FarmSpec } from './spec.js'

/** A minimal valid spec with an explicit `jobs` list, mutated per test. */
function base(overrides: Partial<FarmSpec> = {}): FarmSpec {
	return {
		cli: 'sweep',
		outputs: ['jsonl'],
		outDir: 'out',
		jobs: [
			{ id: 'a', argv: ['a.json'] },
			{ id: 'b', argv: ['b.json'] },
		],
		...overrides,
	}
}

describe('partPath', () => {
	it('joins outDir/id.ext and trims a trailing slash on outDir', () => {
		expect(partPath('out', 'a', 'jsonl')).toBe('out/a.jsonl')
		expect(partPath('out/', 'a', 'csv')).toBe('out/a.csv')
		expect(partPath('nested/dir///', 'seed-3', 'jsonl')).toBe('nested/dir/seed-3.jsonl')
	})
})

describe('expandJobs — explicit jobs', () => {
	it('returns the explicit job list verbatim, preserving order', () => {
		expect(expandJobs(base()).map((j) => j.id)).toEqual(['a', 'b'])
	})

	it('rejects a duplicate id, naming the collision', () => {
		const spec = base({ jobs: [{ id: 'dup', argv: ['x'] }, { id: 'dup', argv: ['y'] }] })
		expect(() => expandJobs(spec)).toThrow(/duplicate job id "dup"/)
	})
})

describe('expandJobs — expand (seed sweep)', () => {
	it('turns seeds into trade-shaped jobs: id seed-<n>, argv [spec, --seed, <n>]', () => {
		const spec: FarmSpec = { cli: 'trade', outputs: ['jsonl'], outDir: 'out', expand: { spec: 's.json', seeds: [1, 2] } }
		expect(expandJobs(spec)).toEqual([
			{ id: 'seed-1', argv: ['s.json', '--seed', '1'] },
			{ id: 'seed-2', argv: ['s.json', '--seed', '2'] },
		])
	})

	it('an empty seed list is a valid zero-job no-op', () => {
		const spec: FarmSpec = { cli: 'trade', outputs: ['jsonl'], outDir: 'out', expand: { spec: 's.json', seeds: [] } }
		expect(expandJobs(spec)).toEqual([])
	})

	it('a duplicate seed collides on the seed-<n> id', () => {
		const spec: FarmSpec = { cli: 'trade', outputs: ['jsonl'], outDir: 'out', expand: { spec: 's.json', seeds: [1, 1] } }
		expect(() => expandJobs(spec)).toThrow(/duplicate job id "seed-1"/)
	})
})

describe('expandJobs — spec errors', () => {
	it('rejects empty outputs', () => {
		expect(() => expandJobs(base({ outputs: [] }))).toThrow(/at least one of/)
	})

	it('rejects an unknown output kind', () => {
		expect(() => expandJobs(base({ outputs: ['txt' as 'jsonl'] }))).toThrow(/unknown output "txt"/)
	})

	it('rejects setting neither jobs nor expand', () => {
		expect(() => expandJobs({ cli: 'sweep', outputs: ['jsonl'], outDir: 'out' })).toThrow(/exactly one of/)
	})

	it('rejects setting both jobs and expand', () => {
		const spec = base({ expand: { spec: 's.json', seeds: [1] } })
		expect(() => expandJobs(spec)).toThrow(/exactly one of/)
	})
})

describe('expandJobs — combine validation', () => {
	it('accepts a combine target outside the per-job part set', () => {
		expect(() => expandJobs(base({ combine: { jsonl: 'combined.jsonl' } }))).not.toThrow()
	})

	it('rejects a combine target for an output not produced', () => {
		expect(() => expandJobs(base({ outputs: ['jsonl'], combine: { csv: 'combined.csv' } }))).toThrow(
			/combine.csv is set but "csv" is not in `outputs`/,
		)
	})

	it('rejects a combine target that collides with a per-job part file', () => {
		// a's jsonl part is out/a.jsonl — naming the combined file that would clobber it.
		expect(() => expandJobs(base({ combine: { jsonl: 'out/a.jsonl' } }))).toThrow(/collides with a per-job output file/)
	})

	it('catches the collision through a ./ and // spelling of the same path', () => {
		expect(() => expandJobs(base({ combine: { jsonl: './out//a.jsonl' } }))).toThrow(/collides with a per-job output file/)
	})
})
