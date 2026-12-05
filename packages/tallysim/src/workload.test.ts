/**
 * The shared workload materialiser tests, focused on the **population** {@link NetworkSource} variant (part 3 of
 * the profiles/populations work): `materializeNetwork` returns a plain {@link Network} and never leaks the
 * property table into the oracle path, `materializeProfiledNetwork` returns the full {@link ProfiledNetwork}
 * (network + properties + report) and throws for the other two variants, and both apply the `source.seed +
 * runSeed` offset so a sweep over run seeds reproduces byte-for-byte. The generator-recipe and materialised
 * branches are covered by the runner's determinism tests.
 */

import type { Network } from './model.js'
import { PROFILED_ID } from './population/generate.js'
import type { Population, Profile } from './population/model.js'
import type { NetworkSource } from './scenario.js'
import { materializeNetwork, materializeProfiledNetwork } from './workload.js'

/** A tiny two-profile closed economy: `a` gives to `b`, `b` gives to `a`, fixed credit limits, every id tallied. */
function populationSource(seed = 3): Extract<NetworkSource, { population: Population }> {
	const population: Population = { size: 6, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
	const profile = (name: string, withProfile: string): Profile => ({
		name,
		properties: { creditGiven: { min: 100, max: 100 }, creditTaken: { min: 100, max: 100 }, incomePerPeriod: { min: 10, max: 10 }, spendPerPeriod: { min: 10, max: 10 } },
		partners: [{ withProfile, count: { min: 1, max: 1 }, direction: 'both' }],
	})
	return { population, profiles: { a: profile('a', 'b'), b: profile('b', 'a') }, seed }
}

/** JSON view of a network for byte-comparison (limits here are finite, so there is no `Infinity` to lose). */
function bytes(network: Network): string {
	return JSON.stringify(network)
}

describe('materializeNetwork / materializeProfiledNetwork — population variant', () => {
	it('materializeProfiledNetwork returns a full ProfiledNetwork: network, index-aligned properties, report', () => {
		const profiled = materializeProfiledNetwork(populationSource(), 0)
		expect(profiled.network.meta.generator).toBe(PROFILED_ID)
		expect(profiled.network.entityCount).toBe(6)
		expect(profiled.properties).toHaveLength(6) // one entry per entity id
		expect(profiled.properties.every((p) => p.profile === 'a' || p.profile === 'b')).toBe(true)
		expect(profiled.report).toHaveProperty('unmetPreferences')
		expect(profiled.report).toHaveProperty('flowClosure')
	})

	it('materializeNetwork returns exactly the profiled .network and never the property table', () => {
		const source = populationSource()
		const network = materializeNetwork(source, 0)
		const profiled = materializeProfiledNetwork(source, 0)
		expect(bytes(network)).toBe(bytes(profiled.network)) // same plain network
		// A plain Network carries no `properties` — the oracle path must not see the economy.
		expect(network).not.toHaveProperty('properties')
	})

	it('applies the source.seed + runSeed offset so run seeds reproduce byte-for-byte', () => {
		const source = populationSource(3)
		// runSeed is folded into the generator seed: run 0 is byte-identical to itself, and a different run seed
		// draws a (possibly) different network — proving the offset reaches the generator rather than being ignored.
		expect(bytes(materializeNetwork(source, 0))).toBe(bytes(materializeNetwork(source, 0)))
		// seed 3 + runSeed 7 == seed 10 + runSeed 0: the offset is a plain sum, so these must coincide.
		expect(bytes(materializeNetwork(source, 7))).toBe(bytes(materializeNetwork(populationSource(10), 0)))
	})

	it('materializeProfiledNetwork throws for a generator-recipe or materialised source (they carry no profiles)', () => {
		const generator: NetworkSource = { generator: 'uniform', params: { entityCount: 4, meanDegree: 2 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 }
		const materialized: NetworkSource = { materialized: materializeNetwork(populationSource(), 0) }
		expect(() => materializeProfiledNetwork(generator, 0)).toThrow(/not a population recipe/)
		expect(() => materializeProfiledNetwork(materialized, 0)).toThrow(/not a population recipe/)
	})
})
