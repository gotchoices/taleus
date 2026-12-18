import { FORMAT_VERSION, makeNetworkSnapshot, serializeTraceLine, TRACE_FORMAT_VERSION, type Network } from 'tallysim'
import { SAMPLE_SWEEP } from '../sweeps/source.js'
import { classifyFileKind } from './file-kind.js'

// A hand-built header line — mirrors `trace-index.test.ts`'s own helper: `classifyFileKind` only looks at
// `kind`, so the `scenario` need not be a well-formed `SimScenario`.
function traceHeaderLine(): string {
	return JSON.stringify({
		kind: 'header',
		traceFormatVersion: TRACE_FORMAT_VERSION,
		tallysimVersion: '0.0.0-test',
		tallynetVersion: '0.0.0-test',
		scenario: {},
		runSeed: 1,
		queries: [],
	})
}

const network: Network = {
	entityCount: 2,
	tallies: [{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }],
	meta: { generator: 'test', params: {}, seed: 1, formatVersion: FORMAT_VERSION },
}

describe('classifyFileKind', () => {
	it('classifies a trace header line as trace', () => {
		expect(classifyFileKind('run.ndjson', traceHeaderLine())).toBe('trace')
	})

	it('classifies a trace header line as trace even named .csv (content wins over extension)', () => {
		expect(classifyFileKind('run.csv', traceHeaderLine())).toBe('trace')
	})

	it('classifies a bare network snapshot line as network', () => {
		const line = serializeTraceLine(makeNetworkSnapshot(network))
		expect(classifyFileKind('network.ndjson', line)).toBe('network')
	})

	it('classifies the state marker as state', () => {
		expect(classifyFileKind('state.ndjson', '{"kind":"state"}')).toBe('state')
	})

	it('classifies a sweep JSON-lines record (reused from SAMPLE_SWEEP) as sweep-jsonl', () => {
		const firstLine = SAMPLE_SWEEP.split('\n')[0]
		expect(classifyFileKind('whatever.txt', firstLine)).toBe('sweep-jsonl')
	})

	it('classifies a sweep CSV header line as sweep-csv', () => {
		const head = 'generator,capacity,network.params.edgesPerNode,seed,pRouteExists\nuniform,lognormal,1,1,0'
		expect(classifyFileKind('sweep.txt', head)).toBe('sweep-csv')
	})

	it('classifies a setup object (SimScenario shape) as setup', () => {
		const head = JSON.stringify({ network: { generator: 'uniform', params: {} }, workload: { kind: 'payment', queries: [] } }, null, 2)
		expect(classifyFileKind('setup.json', head)).toBe('setup')
	})

	it('classifies a sweep spec (base/vary/seeds shape) as setup', () => {
		const head = JSON.stringify({ base: { network: {}, workload: {} }, vary: [], seeds: [1] }, null, 2)
		expect(classifyFileKind('sweep-setup.json', head)).toBe('setup')
	})

	it('classifies a compact one-line sweep spec (base/vary/seeds) as setup, not sweep-csv', () => {
		const head = JSON.stringify({ base: { network: { generator: 'uniform' }, workload: {} }, vary: [], seeds: [1] })
		expect(classifyFileKind('spec.json', head)).toBe('setup')
	})

	it('classifies a compact one-line SimScenario (network/workload) as setup', () => {
		const head = JSON.stringify({ network: { generator: 'uniform', params: {} }, workload: { kind: 'payment', queries: [] } })
		expect(classifyFileKind('setup.json', head)).toBe('setup')
	})

	it('does not sniff a parsed JSON object as sweep-csv just because its text has `generator` and a comma', () => {
		expect(classifyFileKind('mystery.json', '{"generator":"foo","other":1}')).toBe('unknown')
	})

	it('classifies a setup object whose head is truncated mid-object by substring sniff', () => {
		const whole = JSON.stringify({ network: { generator: 'uniform' }, workload: { kind: 'payment' } }, null, 2)
		const truncated = whole.slice(0, whole.indexOf('workload') + 'workload'.length + 3)
		expect(classifyFileKind('setup.json', truncated)).toBe('setup')
	})

	it('classifies an empty file as unknown', () => {
		expect(classifyFileKind('empty.ndjson', '')).toBe('unknown')
	})

	it('classifies a whitespace-only file as unknown', () => {
		expect(classifyFileKind('blank.ndjson', '   \n  \n')).toBe('unknown')
	})

	it('classifies a JSON object of unrecognised shape as unknown', () => {
		expect(classifyFileKind('data.json', '{"foo":"bar"}')).toBe('unknown')
	})

	it('falls back to the .csv extension tiebreak only when content is inconclusive', () => {
		expect(classifyFileKind('mystery.csv', 'not json, not a recognised header')).toBe('sweep-csv')
		expect(classifyFileKind('mystery.txt', 'not json, not a recognised header')).toBe('unknown')
	})
})
