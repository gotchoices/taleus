/**
 * The startup-file classifier ({@link setupCommandFromJson}): pure object→`Command` mapping with no disk. Covers
 * the three accepted shapes (serialised network ⇒ `load`; scenario-with-recipe ⇒ `generate`; bare recipe ⇒
 * `generate`) and the error paths (non-object, a materialised-network scenario, an unrecognised shape). The
 * `bin.ts` → `host.setupFromFile` boot path that reads a real file and dispatches the command is covered
 * end-to-end in `e2e-spawn.test.ts`.
 */

import type { Population, Profile, SerializedNetwork } from 'tallysim'
import { type PopulationResolve, setupCommandFromJson } from './setup-file.js'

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

describe('setupCommandFromJson — population recipe', () => {
	const ROOT = '/root'

	/** A minimal valid profile: fixed credit limits and one `both` partner preference. */
	function profile(name: string, withProfile: string): Profile {
		return {
			name,
			properties: { creditGiven: { min: 100, max: 100 }, creditTaken: { min: 100, max: 100 } },
			partners: [{ withProfile, count: { min: 1, max: 1 }, direction: 'both' }],
		}
	}

	/** A two-profile closed mix summing to 1. */
	function population(): Population {
		return { size: 6, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
	}

	/** A fixture resolver reading from a map keyed by the absolute paths `resolveWithinRoot('/root', …)` produces. */
	function resolver(files: Record<string, unknown>): PopulationResolve {
		return {
			root: ROOT,
			readJson: (abs) => {
				if (!(abs in files)) {
					throw new Error(`ENOENT: ${abs}`)
				}
				return files[abs]
			},
		}
	}

	/** The on-disk layout the host reads profiles (and, optionally, the population) from. */
	function profileFiles(): Record<string, unknown> {
		return { '/root/profiles/a.json': profile('a', 'b'), '/root/profiles/b.json': profile('b', 'a') }
	}

	it('maps a bare inline population recipe to a self-contained population generate command', () => {
		const command = setupCommandFromJson({ population: population(), seed: 3 }, resolver(profileFiles()))
		expect(command.cmd).toBe('generate')
		expect(command).toMatchObject({ cmd: 'generate', seed: 3 })
		expect('population' in command && command.population.size).toBe(6)
		// The resolved profiles are attached inline (as a Record), so the core needs no further disk access.
		expect('profiles' in command && Object.keys(command.profiles as object).sort()).toEqual(['a', 'b'])
	})

	it('resolves a population given as a filename from the populations/ directory', () => {
		const files = { ...profileFiles(), '/root/populations/main.json': population() }
		const command = setupCommandFromJson({ population: 'main.json', seed: 1 }, resolver(files))
		expect('population' in command && command.population.size).toBe(6)
	})

	it('maps a scenario whose network is a population recipe to a population generate command', () => {
		const command = setupCommandFromJson({ network: { population: population(), seed: 2 }, workload: {} }, resolver(profileFiles()))
		expect('population' in command && command.seed).toBe(2)
	})

	it('refuses a population referencing a missing profile file, naming the resolved path', () => {
		// Only profile `a` exists on disk; the mix also names `b`.
		const files = { '/root/profiles/a.json': profile('a', 'b') }
		expect(() => setupCommandFromJson({ population: population(), seed: 0 }, resolver(files))).toThrow(/profile "b".*\/root\/profiles\/b\.json/s)
	})

	it('refuses an invalid population (shares do not sum to ~1) with the validator sentence', () => {
		const bad: Population = { size: 6, mix: [{ profile: 'a', share: 0.3 }, { profile: 'b', share: 0.3 }] }
		expect(() => setupCommandFromJson({ population: bad, seed: 0 }, resolver(profileFiles()))).toThrow(/shares sum to/)
	})

	it('refuses a profile name that escapes the root (path traversal)', () => {
		const escaping: Population = { size: 4, mix: [{ profile: '../../etc/passwd', share: 1 }] }
		expect(() => setupCommandFromJson({ population: escaping, seed: 0 }, resolver({}))).toThrow(/escapes the configured root/)
	})

	it('needs a numeric seed', () => {
		expect(() => setupCommandFromJson({ population: population() }, resolver(profileFiles()))).toThrow(/numeric `seed`/)
	})
})
