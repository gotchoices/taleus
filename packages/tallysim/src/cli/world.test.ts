/**
 * Tests for the Node-only `world` CLI (`world.ts`): the single-`World` scriptable client on the command set.
 * `main()` is guarded to direct invocation (`import.meta.url`), so importing the module runs nothing; the tests
 * exercise the exported `parseArgs` / `parseScript` / `runScript` directly with an in-memory {@link ScriptIo},
 * so the whole drive-and-save path runs without touching the filesystem. This file lives under `src/cli/`, so
 * its reliance on the CLI module is exempt from the `no-node-globals` guard (which scans the core only).
 */

import { type Command, type SerializedNetwork, World } from '../index.js'
import { parseTrace } from '../index.js'
import { registerRealEntity } from '../sim/register-real.js'
import type { PaymentAnswer, TallyAnswer } from '../world/state-query.js'
import { parseArgs, parseScript, runScript, type ScriptCommand, type ScriptIo, type ScriptStep } from './world.js'

const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

/** A square tally with equal credit limits in both directions. */
function tally(stock: number, foil: number, limit = 100): SerializedNetwork['tallies'][number] {
	return { stock, foil, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit }
}

/** The diamond: A(0)→D(3) routes two disjoint ways; plan 0 is A→B→D (interior entity 1), plan 1 A→C→D (entity 2). */
function diamond(): SerializedNetwork {
	return {
		entityCount: 4,
		tallies: [tally(0, 1), tally(1, 3), tally(0, 2), tally(2, 3)],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
}

/** An in-memory {@link ScriptIo}: `readNetwork` serves from a fixed map; `writeArtifact` collects bytes by name. */
function inMemoryIo(networks: Record<string, SerializedNetwork> = {}): { io: ScriptIo; artifacts: Map<string, string> } {
	const artifacts = new Map<string, string>()
	const io: ScriptIo = {
		readNetwork: (path) => {
			const net = networks[path]
			if (net === undefined) {
				throw new Error(`no such network file: ${path}`)
			}
			return net
		},
		writeArtifact: (name, content) => {
			artifacts.set(name, content)
			return `/out/${name}`
		},
	}
	return { io, artifacts }
}

/** The save step's inline trace bytes (the one `save` in a script), or fail loudly. */
function savedTrace(steps: ScriptStep[]): string {
	const save = steps.find((step) => step.result.cmd === 'save')
	const trace = save?.result.saved?.trace
	if (trace === undefined) {
		throw new Error('expected a save step with inline trace bytes')
	}
	return trace
}

/** The `query payment` step's answer (the one `query { what: 'payment' }` in a script). */
function paymentAnswer(steps: ScriptStep[]): PaymentAnswer {
	const query = steps.find((step) => step.result.cmd === 'query')
	return query?.result.answer as PaymentAnswer
}

describe('parseArgs', () => {
	it('parses the script path and --out', () => {
		expect(parseArgs(['run.json', '--out', '/tmp/out'])).toEqual({ scriptPath: 'run.json', outDir: '/tmp/out' })
	})

	it('defaults --out to the process cwd', () => {
		expect(parseArgs(['run.json'])).toEqual({ scriptPath: 'run.json', outDir: process.cwd() })
	})

	it('throws on a missing script path, an unknown flag, a flag missing its value, and a second positional', () => {
		expect(() => parseArgs(['--out', '/tmp'])).toThrow(/missing <script/)
		expect(() => parseArgs(['run.json', '--bogus'])).toThrow(/unknown flag/)
		expect(() => parseArgs(['run.json', '--out'])).toThrow(/--out needs a directory/)
		expect(() => parseArgs(['a.json', 'b.json'])).toThrow(/unexpected argument/)
	})
})

describe('parseScript', () => {
	const commands: ScriptCommand[] = [
		{ cmd: 'load', path: 'net.json' },
		{ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 },
		{ cmd: 'discover' },
	]

	it('parses a JSON array and equivalent NDJSON to the same command list', () => {
		const asArray = parseScript(JSON.stringify(commands))
		const asNdjson = parseScript(commands.map((c) => JSON.stringify(c)).join('\n'))
		expect(asArray).toEqual(commands)
		expect(asNdjson).toEqual(commands)
	})

	it('skips blank lines in NDJSON and treats an empty script as an empty list', () => {
		expect(parseScript('\n\n')).toEqual([])
		expect(parseScript(`${JSON.stringify(commands[1])}\n\n${JSON.stringify(commands[2])}\n`)).toEqual([commands[1], commands[2]])
	})

	it('throws a clear, line-tagged message on a malformed NDJSON line', () => {
		expect(() => parseScript('{ not json }')).toThrow(/malformed JSON on line 1/)
		expect(() => parseScript(`${JSON.stringify(commands[1])}\n{ nope`)).toThrow(/line 2/)
	})

	it('reads a single NDJSON object, and throws on a malformed top-level array', () => {
		expect(parseScript('{"cmd":"discover"}')).toEqual([{ cmd: 'discover' }]) // one bare object is valid NDJSON
		expect(() => parseScript('[{"cmd":"discover"},')).toThrow() // a truncated array surfaces the JSON syntax error
	})
})

describe('runScript', () => {
	/** The lifecycle over a diamond, ending in a trace save; `extra` inserts commands before `proceed`. */
	function script(extra: ScriptCommand[] = []): ScriptCommand[] {
		return [
			{ cmd: 'load', network: diamond() },
			{ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 },
			{ cmd: 'discover' },
			...extra,
			{ cmd: 'proceed', planIndex: 0 },
			{ cmd: 'query', what: 'payment' },
			{ cmd: 'save', what: 'trace' },
		]
	}

	it('drives load → startPayment → discover → proceed → query → save to a commit whose trace parseTrace accepts', async () => {
		const { io, artifacts } = inMemoryIo()
		const steps = await runScript(new World(VERSIONS), script(), io)

		expect(steps.every((step) => step.result.ok)).toBe(true)
		expect(paymentAnswer(steps).outcome).toBe('commit')

		// The save wrote one artifact under the host's naming (seq 5: load,startPayment,discover,proceed,query,save).
		const save = steps.find((step) => step.result.cmd === 'save')
		expect(save?.written?.trace).toBe('/out/trace-seq5.ndjson')
		expect(artifacts.has('trace-seq5.ndjson')).toBe(true)

		// The saved NDJSON is a valid trace: parseTrace reads header + network and every event joins to the header.
		const parsed = parseTrace(savedTrace(steps).split('\n'))
		expect(parsed.header.queries).toHaveLength(1)
		const codes = new Set(parsed.header.queries.map((q) => q.sessionCode))
		for (const event of parsed.events()) {
			expect(codes.has(event.sessionCode)).toBe(true)
		}
	})

	it('resolves a `load { path }` convenience through the injected readNetwork', async () => {
		const { io } = inMemoryIo({ 'net.json': diamond() })
		const steps = await runScript(new World(VERSIONS), [{ cmd: 'load', path: 'net.json' }], io)
		expect(steps).toHaveLength(1)
		expect(steps[0].result.ok).toBe(true)
		expect(steps[0].result.setup).toEqual({ entityCount: 4, tallyCount: 4 })
	})

	it('fails fast: a `load { path }` with no such file stops the run at an ok:false step (seq -1, never dispatched)', async () => {
		const { io } = inMemoryIo()
		const steps = await runScript(new World(VERSIONS), [{ cmd: 'load', path: 'missing.json' }, { cmd: 'discover' }], io)
		expect(steps).toHaveLength(1) // stopped before `discover`
		expect(steps[0].result).toMatchObject({ ok: false, seq: -1, cmd: 'load' })
		expect(steps[0].result.error).toMatch(/no such network file/)
	})

	it('fails fast: a doomed command (proceed before discover) stops the run and the rest never dispatch', async () => {
		const { io } = inMemoryIo()
		const steps = await runScript(new World(VERSIONS), [
			{ cmd: 'load', network: diamond() },
			{ cmd: 'proceed' },
			{ cmd: 'save', what: 'trace' },
		], io)
		expect(steps).toHaveLength(2) // load, proceed(fail) — save never ran
		expect(steps[1].result.ok).toBe(false)
		expect(steps[1].result.cmd).toBe('proceed')
	})

	it('fails fast on a mistyped command: the unvalidated CLI path gets an ok:false, not a silent ok:true no-op', async () => {
		const { io } = inMemoryIo()
		// The CLI does no schema validation (unlike the MCP server), so a typo'd `cmd` reaches `dispatch` raw.
		const steps = await runScript(new World(VERSIONS), [
			{ cmd: 'load', network: diamond() },
			{ cmd: 'discovr' } as unknown as ScriptCommand, // typo for `discover`
			{ cmd: 'save', what: 'trace' },
		], io)
		expect(steps).toHaveLength(2) // load, discovr(fail) — save never ran
		expect(steps[1].result.ok).toBe(false)
		expect(steps[1].result.error).toMatch(/unknown command: discovr/)
	})

	it('refuses an injected refuse fault up front through the CLI (ok:false naming fast + bad-actors), stopping the run', async () => {
		// `refuse` needs `bad-actors`, which the fast entity no longer declares, so `injectFault` refuses at inject
		// time. Through the CLI that surfaces as an ok:false step and runScript fails fast — proceed/query/save never
		// run. The end-to-end `refused-promise` void this used to assert moves to the real entity (feat-tallysim-taleus-tier).
		const faulted = script([{ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }])
		const steps = await runScript(new World(VERSIONS), faulted, inMemoryIo().io)

		const inject = steps.find((step) => step.result.cmd === 'injectFault')
		expect(inject?.result.ok).toBe(false)
		expect(inject?.result.error).toMatch(/fast/)
		expect(inject?.result.error).toMatch(/bad-actors/)
		expect(inject?.result.error).toMatch(/refuse fault/)
		// Fails fast at the refusal: load, startPayment, discover, injectFault(fail) — nothing after it dispatched.
		expect(steps.some((step) => step.result.cmd === 'proceed')).toBe(false)
		expect(steps.some((step) => step.result.cmd === 'save')).toBe(false)
	})

	it('an injected cut-link on the taken final hop flips the outcome to void, deterministically byte-identical across runs', async () => {
		// A line 0–1–2–3 (tallies 0,1,2); 0→3 routes only through 1 and 2. cut-link on tally 2 (the final hop to
		// payee 3) keeps the route FOUND — discovery resolves it as a peer-match terminus — but the commit push then
		// crosses the dark link and is lost, so the lift deadline-voids (voted-no-commit). A kept network-conditions
		// fault the fast entity runs; the old `refuse` variant moves to the real entity (feat-tallysim-taleus-tier).
		const line = (): SerializedNetwork => ({
			entityCount: 4,
			tallies: [tally(0, 1), tally(1, 2), tally(2, 3)],
			meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
		})
		const faulted: ScriptCommand[] = [
			{ cmd: 'load', network: line() },
			{ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 6 },
			{ cmd: 'discover' },
			{ cmd: 'injectFault', target: { tally: 2 }, kind: 'cut-link', fromTime: 0 },
			{ cmd: 'proceed', planIndex: 0 },
			{ cmd: 'query', what: 'payment' },
			{ cmd: 'save', what: 'trace' },
		]

		const first = await runScript(new World(VERSIONS), faulted, inMemoryIo().io)
		expect(first.every((step) => step.result.ok)).toBe(true)
		const answer = paymentAnswer(first)
		expect(answer.outcome).toBe('void')
		expect(answer.reason).toBe('voted-no-commit')

		// Re-run the whole script in a fresh World: the deterministic simulator reproduces identical saved bytes.
		const second = await runScript(new World(VERSIONS), faulted, inMemoryIo().io)
		expect(savedTrace(second)).toBe(savedTrace(first))
	})

	it('issuer is the only difference between a cli-driven run and an agent-driven one: identical trace bytes + outcome', async () => {
		// The CLI path: runScript tags every command `issuer: 'cli'`.
		const cli = await runScript(new World(VERSIONS), script(), inMemoryIo().io)
		expect(cli.every((step) => step.result.issuer === 'cli')).toBe(true)

		// The agent path: the same commands dispatched one by one with `issuer: 'agent'` on a bare World.
		const agentWorld = new World(VERSIONS)
		const agentCommands: Command[] = [
			{ cmd: 'load', network: diamond() },
			{ cmd: 'startPayment', from: 0, to: 3, amount: 10, depth: 4 },
			{ cmd: 'discover' },
			{ cmd: 'proceed', planIndex: 0 },
			{ cmd: 'query', what: 'payment' },
			{ cmd: 'save', what: 'trace' },
		]
		let agentTrace: string | undefined
		let agentOutcome: PaymentAnswer['outcome']
		for (const command of agentCommands) {
			const result = await agentWorld.dispatch(command, 'agent')
			if (result.cmd === 'save') {
				agentTrace = result.saved?.trace
			}
			if (result.cmd === 'query') {
				agentOutcome = (result.answer as PaymentAnswer).outcome
			}
		}

		// The saved trace bytes carry protocol node events, not the command-issuer tag — identical across issuers.
		expect(agentTrace).toBe(savedTrace(cli))
		expect(agentOutcome).toBe(paymentAnswer(cli).outcome)
		expect(agentOutcome).toBe('commit')
	})

	describe('real entity — the CLI client drives a bad-actor fault the fast entity refuses', () => {
		// The same command surface as 'refuses an injected refuse fault up front' above, but on
		// `new World(VERSIONS, 'real')`: the real entity DECLARES bad-actors, so `injectFault` is ok:true and the run
		// continues through proceed/query/save — proving the CLI client drives the real entity end-to-end (only the
		// logged issuer tag differs from an agent-driven run). `registerRealEntity()` is idempotent, so a nested
		// `beforeAll` is safe even alongside the other suites that register it.
		beforeAll(registerRealEntity)

		it('an injected refuse on the taken route voids with refused-promise; no tally moves (principle 5 containment)', async () => {
			// diamond plan 0 is A→B→D (interior entity 1); a refuse on entity 1 signs NP ⇒ the lift voids. Per-tally
			// reads appended after `save` assert containment: a void books nothing, so every balance stays 0.
			const faulted = script([{ cmd: 'injectFault', target: { entity: 1 }, kind: 'refuse', fromTime: 0 }])
			const withTallyReads: ScriptCommand[] = [...faulted, ...[0, 1, 2, 3].map((id): ScriptCommand => ({ cmd: 'query', what: 'tally', id }))]
			const steps = await runScript(new World(VERSIONS, 'real'), withTallyReads, inMemoryIo().io)

			expect(steps.every((step) => step.result.ok)).toBe(true)
			const answer = paymentAnswer(steps) // the first `query` step is `query payment` (before the appended tally reads)
			expect(answer.outcome).toBe('void')
			expect(answer.reason).toBe('refused-promise')
			// Principle 5 containment: no party loses value on a void — every tally balance stays 0 (nothing booked).
			const tallyBalances = steps
				.filter((step) => step.result.cmd === 'query' && step.result.answer?.what === 'tally')
				.map((step) => (step.result.answer as TallyAnswer).balance)
			expect(tallyBalances).toEqual([0, 0, 0, 0])
		})
	})
})
