/**
 * The startup-file classifier ({@link setupCommandFromJson}): pure object→`Command` mapping with no disk. Covers
 * the three accepted shapes (serialised network ⇒ `load`; scenario-with-recipe ⇒ `generate`; bare recipe ⇒
 * `generate`) and the error paths (non-object, a materialised-network scenario, an unrecognised shape). The
 * `bin.ts` → `host.setupFromFile` boot path that reads a real file and dispatches the command is covered
 * end-to-end in `e2e-spawn.test.ts`.
 */

import type { SerializedNetwork } from 'tallysim'
import { setupCommandFromJson } from './setup-file.js'

/** A minimal well-formed serialised network (one square tally). */
function serializedNetwork(): SerializedNetwork {
	return {
		entityCount: 2,
		tallies: [{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 }],
		meta: { generator: 'test', params: {}, seed: 0, formatVersion: 1 },
	}
}

/** A bare generator recipe (the `generate` command's payload minus its `cmd`). */
function recipe(): Record<string, unknown> {
	return { generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 }
}

describe('setupCommandFromJson', () => {
	it('maps a serialised network to a load command', () => {
		const net = serializedNetwork()
		expect(setupCommandFromJson(net)).toEqual({ cmd: 'load', network: net })
	})

	it('maps a scenario whose network is a generator recipe to a generate command', () => {
		const command = setupCommandFromJson({ network: recipe(), workload: { kind: 'whatever' } })
		expect(command).toEqual({ cmd: 'generate', generator: 'uniform', params: { entityCount: 8, meanDegree: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 })
	})

	it('maps a bare generator recipe to a generate command', () => {
		const command = setupCommandFromJson(recipe())
		expect(command.cmd).toBe('generate')
	})

	it('rejects a non-object primitive (string, number, null)', () => {
		expect(() => setupCommandFromJson('nope')).toThrow(/must be a JSON object/)
		expect(() => setupCommandFromJson(42)).toThrow(/must be a JSON object/)
		expect(() => setupCommandFromJson(null)).toThrow(/must be a JSON object/)
	})

	it('rejects a JSON array (an object, but matching no accepted shape)', () => {
		// An array is `typeof 'object'`, so it passes the object guard and falls through to the shape check.
		expect(() => setupCommandFromJson([])).toThrow(/unrecognised setup file/)
	})

	it('rejects a materialised-network scenario with a clear message (JSON cannot carry Infinity limits)', () => {
		expect(() => setupCommandFromJson({ network: { materialized: {} }, workload: {} })).toThrow(/generator recipe/)
	})

	it('rejects an unrecognised shape (no network, no recipe marker)', () => {
		expect(() => setupCommandFromJson({ foo: 1 })).toThrow(/unrecognised setup file/)
	})
})
