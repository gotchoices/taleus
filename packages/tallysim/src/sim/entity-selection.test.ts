/**
 * Entity-selection plumbing (tallysim-entity-selection-plumbing): the proof that naming a non-default entity —
 * `SimScenario.entity` on the sweep runners, the `World`'s constructor arg — actually routes the run to THAT
 * entity rather than silently falling back to the fast stand-in. The fast path's inertness is covered by the
 * byte-identity suites; this file covers the affirmative selection, independently of the node-only real entity.
 *
 * Method: register a synthetic **narrow** entity declaring only the two always-required capabilities
 * (`route-existence`, `capacity`) — so it CANNOT answer a consensus scenario. Naming it must make a consensus run
 * refuse. If selection were dropped, the run would resolve the fast entity (which CAN do consensus) and NOT refuse,
 * so the refusal is a clean discriminator that the name was honoured. The narrow entity's `instantiate()` throws,
 * proving the gate refuses before any build. Registration mutates the per-file entity registry (jest isolates the
 * module registry per test file), so a unique name keeps this out of `fast`/`real`'s way.
 */

import { FORMAT_VERSION, networkToSerialized, type Network, type Tally } from '../model.js'
import type { NetworkSource, SimScenario, SimSweepSpec } from '../scenario.js'
import { World } from '../world/world.js'
import { type EntityCapability, type SimEntity, registerEntity } from './entity.js'
import { runConsensusSweepToArray } from './consensus-runner.js'
import { parseTrace } from './trace-format.js'

const NARROW = 'select-narrow'

/** A synthetic entity that can only answer discovery — naming it must refuse any consensus scenario. */
const narrowEntity: SimEntity = {
	name: NARROW,
	capabilities: { message: new Set<EntityCapability>(['route-existence', 'capacity']) },
	instantiate() {
		throw new Error('narrow stub: instantiate() must never run (the capability gate refuses before any build)')
	},
}

registerEntity(narrowEntity)

/** A line `0 - 1 - … - (n-1)`, one tally per consecutive pair, with finite symmetric credit limits. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return { entityCount: n, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A consensus sweep over a materialised line, optionally naming an entity, across `cells` depth cells. */
function consensusSweep(entity: string | undefined, cells = 1): SimSweepSpec {
	const network: NetworkSource = { materialized: line(5) }
	const base: SimScenario = {
		network,
		workload: { kind: 'payment', queries: 4, amount: { dist: 'constant', params: { value: 5 } }, depth: 5, seed: 200 },
		consensus: {},
		...(entity !== undefined ? { entity } : {}),
	}
	// A multi-cell sweep clones the base per cell (`applyVary` → `cloneSimScenario`); the extra depth values prove
	// the entity is copied onto every cell's clone, not dropped on the way through.
	const values = Array.from({ length: cells }, (_, i) => 5 - i)
	return { base, vary: [{ path: 'workload.depth', values }], seeds: [1] }
}

describe('entity selection — the sweep runner resolves scenario.entity', () => {
	it('a consensus sweep naming the narrow entity refuses (it cannot answer consensus-commit)', async () => {
		await expect(runConsensusSweepToArray(consensusSweep(NARROW))).rejects.toThrow(/select-narrow.*consensus-commit/s)
	})

	it('the same sweep with NO entity resolves the fast default and runs (no refusal)', async () => {
		const records = await runConsensusSweepToArray(consensusSweep(undefined))
		expect(records).toHaveLength(1)
		expect(records[0].metrics.liftCount).toBeGreaterThanOrEqual(1)
	})

	it('a multi-cell sweep keeps the entity on every cell (cloneSimScenario copies it)', async () => {
		// If `cloneSimScenario` dropped `entity`, each cell would resolve fast and the sweep would run instead of
		// refusing. The refusal on the first cell proves the clone carries the name forward.
		await expect(runConsensusSweepToArray(consensusSweep(NARROW, 3))).rejects.toThrow(/select-narrow.*consensus-commit/s)
	})
})

describe('entity selection — the World resolves its constructor entity argument', () => {
	const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

	/** A line 0–1–2 so a 0→2 payment has a route; the World runs consensus on discover. */
	function line3(): Network {
		return { entityCount: 3, tallies: [
			{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
			{ stock: 1, foil: 2, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		], meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
	}

	it('a World built on the narrow entity refuses to discover (consensus needs more than it declares)', async () => {
		const world = new World(VERSIONS, NARROW)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(line3()) }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 2, amount: 10, depth: 4 }, 'agent')
		const result = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/select-narrow.*consensus-commit/s)
	})

	it('a World with no entity argument resolves the fast default and discovers', async () => {
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(line3()) }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 2, amount: 10, depth: 4 }, 'agent')
		const result = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(result.ok).toBe(true)
	})
})

describe('entity selection — the per-command entity field overrides the constructor default', () => {
	const VERSIONS = { tallysimVersion: '0.0.0-test', tallynetVersion: '0.0.0-test' }

	/** A line 0–1–2 so a 0→2 payment has a route; the World runs consensus on discover. */
	function line3(): Network {
		return { entityCount: 3, tallies: [
			{ stock: 0, foil: 1, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
			{ stock: 1, foil: 2, balance: 0, stockCreditLimit: 100, foilCreditLimit: 100 },
		], meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
	}

	it('a load carrying entity routes to the COMMAND entity, overriding the (fast) constructor default', async () => {
		// A default (fast) World, but the load names the narrow entity: discover must refuse, proving `setupEntity`
		// reads the command's `entity`, not the constructor default. (The constructor default alone — fast — would
		// discover cleanly, as the test above shows, so the refusal is the clean discriminator.)
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(line3()), entity: NARROW as 'real' | 'fast' }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 2, amount: 10, depth: 4 }, 'agent')
		const result = await world.dispatch({ cmd: 'discover' }, 'agent')
		expect(result.ok).toBe(false)
		expect(result.error).toMatch(/select-narrow.*consensus-commit/s)
	})

	it('the saved-trace header stamps the COMMAND entity, overriding a narrow constructor', async () => {
		// Build the World on the narrow (refusing) entity, but override to fast on the load: discover now succeeds and
		// the saved header stamps `fast` — the command's choice, not the constructor's narrow — so a replay / Run-it-live
		// rebuilds the same participant kind.
		const world = new World(VERSIONS, NARROW)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(line3()), entity: 'fast' }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 2, amount: 10, depth: 4 }, 'agent')
		expect((await world.dispatch({ cmd: 'discover' }, 'agent')).ok).toBe(true)
		const saved = await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')
		const parsed = parseTrace((saved.saved?.trace ?? '').split('\n'))
		expect(parsed.header.scenario.entity).toBe('fast')
	})

	it('an omitted command entity uses the constructor default and the header stamps it', async () => {
		// No `entity` on the load ⇒ `setupEntity` falls back to the constructor default (fast), and the header stamps it.
		const world = new World(VERSIONS)
		await world.dispatch({ cmd: 'load', network: networkToSerialized(line3()) }, 'cli')
		await world.dispatch({ cmd: 'startPayment', from: 0, to: 2, amount: 10, depth: 4 }, 'agent')
		expect((await world.dispatch({ cmd: 'discover' }, 'agent')).ok).toBe(true)
		const saved = await world.dispatch({ cmd: 'save', what: 'trace' }, 'cli')
		const parsed = parseTrace((saved.saved?.trace ?? '').split('\n'))
		expect(parsed.header.scenario.entity).toBe('fast')
	})
})
