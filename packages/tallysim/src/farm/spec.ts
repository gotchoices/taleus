/**
 * The farm spec: a plain, JSON-serialisable description of a batch of independent CLI jobs, plus
 * {@link expandJobs}, the pure expander that turns it into the explicit, ordered job list every scheduling
 * decision keys off. This file lives under `src/` (not `src/cli/`) and is platform-neutral — it touches no
 * filesystem and no Node globals — so the `no-node-globals` guard covers it and, in principle, a browser could
 * drive a farm. The one Node-only piece (spawning child processes, reading/writing files) is `src/cli/farm.ts`.
 *
 * A **job** is one invocation of an existing tallysim CLI (`trade` / `simulate` / `sweep` / `consensus`)
 * against a spec file, producing that CLI's normal `--jsonl` / `--csv` output. The farm never looks inside a
 * job's output — it only places the per-job files (`<outDir>/<id>.<ext>`) and, optionally, concatenates them
 * in **job order** into a combined artifact. Job order is the list order (or the `seeds` order) and is the
 * single source of truth for every ordering decision in the scheduler.
 */

/** Which `dist/cli/<cli>.js` every job in a spec runs. */
export type FarmCli = 'trade' | 'simulate' | 'sweep' | 'consensus'

/** The output file kinds a job writes; each maps to the CLI flag the farm injects (`--jsonl` / `--csv`). */
export type FarmOutput = 'jsonl' | 'csv'

export interface FarmJob {
	/** Deterministic job key: defines the output filenames (`<outDir>/<id>.<ext>`) AND the merge order. */
	id: string
	/** The full argument vector to the CLI, MINUS the `--jsonl` / `--csv` the farm injects per job. */
	argv: string[]
}

/**
 * Convenience expander: one spec swept over seeds → `trade`-style jobs. (`trade` is the only CLI that takes
 * `--seed`; the sweep/simulate/consensus specs carry their own seed lists, so for those use an explicit
 * {@link FarmJob} list.) One job per seed; job `id` is `seed-<n>`, argv is `[spec, '--seed', String(n)]`.
 */
export interface FarmExpand {
	/** Repo-relative path to the one scenario/spec file every job runs. */
	spec: string
	/** One job per seed, in this order. */
	seeds: number[]
}

export interface FarmSpec {
	/** Which CLI every job runs. */
	cli: FarmCli
	/** Which output files each job writes (at least one). */
	outputs: FarmOutput[]
	/** Local directory the per-job output files land in. */
	outDir: string
	/** Exactly one of `jobs` / `expand` must be set. An explicit, fully general job list. */
	jobs?: FarmJob[]
	/** Exactly one of `jobs` / `expand` must be set. The common seed-sweep convenience. */
	expand?: FarmExpand
	/** Optional combined artifacts, each concatenated from the per-job files in JOB ORDER. */
	combine?: { jsonl?: string; csv?: string }
}

/**
 * The per-job output path for `id` / `ext` under `outDir` — a neutral `/`-join (a trailing slash on `outDir`
 * is trimmed so the result never doubles the separator). This is the one spelling the CLI's spawn step, the
 * overlap guard below and the combine step all share, so they cannot disagree about where a part file lives.
 */
export function partPath(outDir: string, id: string, ext: FarmOutput): string {
	return `${outDir.replace(/\/+$/, '')}/${id}.${ext}`
}

// NOTE: this is a string-equality overlap guard. It normalises a leading `./`, collapsed `//` and a trailing
// `/`, but not `..` segments or symlinks, so it catches the direct "combine == a part file" footgun, not every
// possible alias. If a spec ever dodges it with a fancier spelling, promote this to a real path resolve in
// `src/cli/farm.ts` (where `node:path` is available) — the pure spec layer deliberately has no path library.
function normalizePath(path: string): string {
	return path.replace(/^\.\//, '').replace(/\/{2,}/g, '/').replace(/\/+$/, '')
}

/**
 * Turn a {@link FarmSpec} into its explicit, ordered {@link FarmJob} list — pure, no I/O. `expand` becomes the
 * seed-swept list; an explicit `jobs` list is returned verbatim. Rejects (throwing a plain-language `Error`)
 * the spec mistakes that would break the determinism contract or produce a nonsensical run:
 *
 * - `outputs` empty or holding an unknown kind;
 * - neither or both of `jobs` / `expand` set;
 * - a duplicate job `id` (two jobs would write the same `<outDir>/<id>.<ext>` and corrupt the merge);
 * - a `combine` target for an output not in `outputs` (there would be no parts to concatenate);
 * - a `combine` target that IS one of the per-job part files (it would clobber a job's own output).
 */
export function expandJobs(spec: FarmSpec): FarmJob[] {
	if (spec.outputs.length === 0) {
		throw new Error('farm spec: `outputs` must list at least one of "jsonl" / "csv"')
	}
	for (const ext of spec.outputs) {
		if (ext !== 'jsonl' && ext !== 'csv') {
			throw new Error(`farm spec: unknown output "${String(ext)}" (expected "jsonl" or "csv")`)
		}
	}

	const hasJobs = spec.jobs !== undefined
	const hasExpand = spec.expand !== undefined
	if (hasJobs === hasExpand) {
		throw new Error('farm spec: set exactly one of `jobs` or `expand`')
	}
	const jobs: FarmJob[] =
		spec.expand !== undefined
			? spec.expand.seeds.map((n) => ({ id: `seed-${n}`, argv: [spec.expand!.spec, '--seed', String(n)] }))
			: (spec.jobs as FarmJob[])

	const seen = new Set<string>()
	for (const job of jobs) {
		if (seen.has(job.id)) {
			throw new Error(`farm spec: duplicate job id "${job.id}" (ids must be unique — they name the output files)`)
		}
		seen.add(job.id)
	}

	if (spec.combine !== undefined) {
		validateCombine(spec, jobs)
	}
	return jobs
}

/** The `combine`-target checks of {@link expandJobs}, split out to keep the expander readable. */
function validateCombine(spec: FarmSpec, jobs: FarmJob[]): void {
	const combine = spec.combine as { jsonl?: string; csv?: string }
	const parts = new Set<string>()
	for (const job of jobs) {
		for (const ext of spec.outputs) {
			parts.add(normalizePath(partPath(spec.outDir, job.id, ext)))
		}
	}
	for (const ext of ['jsonl', 'csv'] as const) {
		const target = combine[ext]
		if (target === undefined) {
			continue
		}
		if (!spec.outputs.includes(ext)) {
			throw new Error(
				`farm spec: combine.${ext} is set but "${ext}" is not in \`outputs\`, so no ${ext} parts exist to concatenate`,
			)
		}
		if (parts.has(normalizePath(target))) {
			throw new Error(
				`farm spec: combine.${ext} "${target}" collides with a per-job output file; ` +
					`pick a path outside the <outDir>/<id>.${ext} set`,
			)
		}
	}
}
