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
import { join, resolve } from 'node:path'
import type { FarmJob, FarmSpec, JobOutcome, SweepSpec } from '../index.js'
import { parseArgs, parseHostFile, resolveHosts, runFarmToOutputs } from './farm.js'
import { RemoteWorker, parseCoreCount, parseNodeMajor, type RemoteCommand, type RemoteResult, type RemoteRunner, type RemoteWorkerConfig } from './farm-remote.js'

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

	it('parses --hosts <file> (the LAN transport)', () => {
		expect(parseArgs(['spec.json', '--hosts', 'hosts.json'])).toMatchObject({ specPath: 'spec.json', hostsPath: 'hosts.json' })
		expect(() => parseArgs(['spec.json', '--hosts'])).toThrow(/needs a value/)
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

// ── The LAN transport (--hosts): host-file parsing + RemoteWorker, all on an injected runner, no real network.

describe('parseHostFile', () => {
	it('parses a host file with mixed entries and an optional remoteRoot', () => {
		const hostFile = parseHostFile(
			JSON.stringify({
				workers: [{ host: 'box-a', user: 'kyle', slots: 8 }, { host: 'box-b', slots: 4 }, { host: 'localhost', slots: 2 }],
				remoteRoot: '~/.tallysim-farm',
			}),
		)
		expect(hostFile.remoteRoot).toBe('~/.tallysim-farm')
		expect(hostFile.workers).toEqual([
			{ host: 'box-a', user: 'kyle', slots: 8 },
			{ host: 'box-b', user: undefined, slots: 4 },
			{ host: 'localhost', user: undefined, slots: 2 },
		])
	})

	it('rejects bad shapes with plain-language errors', () => {
		expect(() => parseHostFile('not json {')).toThrow(/not valid JSON/)
		expect(() => parseHostFile(JSON.stringify({}))).toThrow(/`workers` array/)
		expect(() => parseHostFile(JSON.stringify({ workers: [] }))).toThrow(/empty/)
		expect(() => parseHostFile(JSON.stringify({ workers: [{ user: 'kyle' }] }))).toThrow(/non-empty "host"/)
		expect(() => parseHostFile(JSON.stringify({ workers: [{ host: 'a', slots: 0 }] }))).toThrow(/positive integer/)
		expect(() => parseHostFile(JSON.stringify({ workers: [{ host: 'a' }], remoteRoot: 7 }))).toThrow(/remoteRoot/)
	})
})

describe('resolveHosts', () => {
	it('defaults user to the local user, maps localhost to a local worker, and keeps explicit slots', () => {
		const hostFile = parseHostFile(
			JSON.stringify({ workers: [{ host: 'box-a', slots: 8 }, { host: 'localhost', slots: 2 }, { host: 'box-b', user: 'bob' }] }),
		)
		expect(resolveHosts(hostFile, { defaultUser: 'kyle' })).toEqual([
			{ kind: 'remote', host: 'box-a', user: 'kyle', slots: 8 },
			{ kind: 'local', host: 'localhost', user: 'kyle', slots: 2 },
			{ kind: 'remote', host: 'box-b', user: 'bob', slots: undefined },
		])
	})
})

describe('version / core probe parsing', () => {
	it('reads the node major version and the core count from the probe output', () => {
		expect(parseNodeMajor('v20.11.0\n8\n')).toBe(20)
		expect(parseNodeMajor('garbage')).toBeUndefined()
		expect(parseCoreCount('v20.11.0\n8\n')).toBe(8)
		expect(parseCoreCount('v20.11.0\n')).toBeUndefined()
	})
})

describe('RemoteWorker', () => {
	/** A trade farm spec over two outputs — only `cli` and `outputs` are read by the worker. */
	const spec: FarmSpec = { cli: 'trade', outputs: ['jsonl', 'csv'], outDir: 'out', jobs: [] }

	/** Build a RemoteWorker on an injected runner that records every command and answers via `script`. */
	function mkWorker(
		script: (command: RemoteCommand) => RemoteResult,
		overrides: Partial<RemoteWorkerConfig> = {},
	): { worker: RemoteWorker; calls: RemoteCommand[] } {
		const calls: RemoteCommand[] = []
		const run: RemoteRunner = (command) => {
			calls.push(command)
			return Promise.resolve(script(command))
		}
		const worker = new RemoteWorker({
			host: 'box-a',
			user: 'kyle',
			requestedSlots: 4, // explicit ⇒ run() needs no probe
			spec,
			localRoot: '/repo',
			localCwd: '/repo/packages/tallysim',
			localOutDir: 'out',
			remoteRoot: '~/.tallysim-farm',
			runId: 'run-test',
			rsyncExcludes: ['.git'],
			run,
			...overrides,
		})
		return { worker, calls }
	}

	const ok = (): RemoteResult => ({ code: 0, stdout: '', stderrTail: '' })
	const job: FarmJob = { id: 'seed-2', argv: ['experiments/farm-demo/scenario.json', '--seed', '2'] }
	const sshCall = (calls: RemoteCommand[]): RemoteCommand | undefined => calls.find((c) => c.tool === 'ssh')
	const run = (worker: RemoteWorker, j: FarmJob = job): Promise<JobOutcome> => worker.run(j, () => {})

	it('builds the exact ssh command for a repo-tree job: cd scratch, run the CLI with rewritten paths, test -s', async () => {
		const { worker, calls } = mkWorker(ok)
		const outcome = await run(worker)
		expect(outcome.kind).toBe('ok')
		const ssh = sshCall(calls)
		expect(ssh?.argv.slice(0, -1)).toEqual(['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'kyle@box-a'])
		expect(ssh?.argv.at(-1)).toBe(
			"cd ~/.tallysim-farm/run-test && node 'packages/tallysim/dist/cli/trade.js' " +
				"'packages/tallysim/experiments/farm-demo/scenario.json' '--seed' '2' " +
				"'--jsonl' 'out/seed-2.jsonl' '--csv' 'out/seed-2.csv' && test -s 'out/seed-2.jsonl' && test -s 'out/seed-2.csv'",
		)
	})

	it('copies each output back to the local outDir after a 0-exit job', async () => {
		const { worker, calls } = mkWorker(ok)
		await run(worker)
		const backs = calls.filter((c) => c.tool === 'rsync')
		expect(backs.map((c) => c.argv)).toEqual([
			['-a', 'kyle@box-a:~/.tallysim-farm/run-test/out/seed-2.jsonl', 'out/seed-2.jsonl'],
			['-a', 'kyle@box-a:~/.tallysim-farm/run-test/out/seed-2.csv', 'out/seed-2.csv'],
		])
	})

	it('maps an ssh connection failure (exit 255) to host-lost so the scheduler retries elsewhere', async () => {
		const { worker } = mkWorker((c) => (c.tool === 'ssh' ? { code: 255, stdout: '', stderrTail: 'Connection refused' } : ok()))
		expect(await run(worker)).toMatchObject({ kind: 'host-lost' })
	})

	it('maps a killed ssh (signal, exit null) to host-lost', async () => {
		const { worker } = mkWorker((c) => (c.tool === 'ssh' ? { code: null, stdout: '', stderrTail: 'killed' } : ok()))
		expect(await run(worker)).toMatchObject({ kind: 'host-lost' })
	})

	it('maps a non-zero CLI exit (or a missing output) to job-error — a deterministic failure, never retried', async () => {
		const { worker } = mkWorker((c) => (c.tool === 'ssh' ? { code: 1, stdout: '', stderrTail: 'bad spec' } : ok()))
		expect(await run(worker)).toMatchObject({ kind: 'job-error' })
	})

	it('maps a failed copy-back to host-lost (the output never arrived locally)', async () => {
		const { worker } = mkWorker((c) => (c.tool === 'rsync' ? { code: 23, stdout: '', stderrTail: 'rsync: link vanished' } : ok()))
		expect(await run(worker)).toMatchObject({ kind: 'host-lost' })
	})

	it('pushes an out-of-tree spec into the scratch dir and rewrites its argv path', async () => {
		const { worker, calls } = mkWorker(ok)
		// An absolute spec path OUTSIDE the repo tree, resolved to the host OS's native absolute form
		// (POSIX `/elsewhere/adhoc.json`, win32 `C:\elsewhere\adhoc.json`) so the local rsync SOURCE is a
		// valid local path on either platform — the farm driver runs wherever the dev sits, not only on POSIX.
		const adhocSpec = resolve('/elsewhere/adhoc.json')
		const adhoc: FarmJob = { id: 'seed-9', argv: [adhocSpec, '--seed', '9'] }
		const outcome = await run(worker, adhoc)
		expect(outcome.kind).toBe('ok')
		// The first command is the per-job push of the one out-of-tree spec file into <scratch>/specs/.
		// The already-absolute spec path passes through verbatim as the rsync source; only the remote dest
		// (and the rewritten argv below) is normalised to the scratch-relative POSIX path.
		expect(calls[0]).toEqual({ tool: 'rsync', argv: ['-a', adhocSpec, 'kyle@box-a:~/.tallysim-farm/run-test/specs/seed-9.json'] })
		// …and the ssh command runs the CLI against that pushed path, not the local one.
		expect(sshCall(calls)?.argv.at(-1)).toContain("'specs/seed-9.json' '--seed' '9'")
	})

	it('preflight probes node + cores, syncs, smoke-tests, and resolves slots from the probed core count', async () => {
		const { worker, calls } = mkWorker(
			(c) => (c.tool === 'ssh' && c.argv.at(-1)?.startsWith('node --version') ? { code: 0, stdout: 'v20.11.0\n6\n', stderrTail: '' } : ok()),
			{ requestedSlots: undefined, fallbackSlots: 2 },
		)
		const result = await worker.preflight(() => {})
		expect(result.ok).toBe(true)
		expect(worker.slots).toBe(6) // probed core count wins over the --slots fallback
		const tools = calls.map((c) => c.tool)
		expect(tools).toEqual(['ssh', 'ssh', 'rsync', 'ssh']) // probe, mkdir, sync-tree, smoke
		expect(calls[2].argv).toEqual(['-a', '--exclude', '.git', '/repo/', 'kyle@box-a:~/.tallysim-farm/run-test/'])
		expect(calls[3].argv.at(-1)).toContain('require.resolve("taleus-core")')
	})

	it('preflight drops an unreachable host (ssh exit 255) with a reason, and a too-old node', async () => {
		const unreachable = await mkWorker(() => ({ code: 255, stdout: '', stderrTail: 'timed out' }), { requestedSlots: undefined }).worker.preflight(
			() => {},
		)
		expect(unreachable).toMatchObject({ ok: false })
		expect(unreachable.reason).toMatch(/unreachable/)

		const oldNode = await mkWorker((c) => (c.argv.at(-1)?.startsWith('node --version') ? { code: 0, stdout: 'v16.0.0\n', stderrTail: '' } : ok()), {
			requestedSlots: undefined,
		}).worker.preflight(() => {})
		expect(oldNode).toMatchObject({ ok: false })
		expect(oldNode.reason).toMatch(/too old/)
	})
})
