import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { deserialize, serialize, type Network } from '../model.js'
import { generateProfiledNetwork, PROFILED_ID } from './generate.js'
import {
	DEFAULT_PROPERTIES,
	type Hostility,
	type PartnerPreference,
	type Population,
	type Profile,
	type ProfileProperties,
} from './model.js'
import { validatePopulation } from './validate.js'

/** A minimal profile: neutral defaults everywhere except what the test sets. */
function profile(name: string, properties: ProfileProperties = {}, partners: PartnerPreference[] = []): Profile {
	return { name, properties, partners }
}

/** Build the name → profile map the generator consumes. */
function mapOf(...profiles: Profile[]): Map<string, Profile> {
	return new Map(profiles.map((p) => [p.name, p]))
}

/** A fixed-value range. */
function fixed(v: number): { min: number; max: number } {
	return { min: v, max: v }
}

/** Degree (tally count) per entity id. */
function degrees(network: Network): number[] {
	const d = new Array<number>(network.entityCount).fill(0)
	for (const t of network.tallies) {
		d[t.stock]++
		d[t.foil]++
	}
	return d
}

describe('apportionment and placement', () => {
	it('apportions by largest remainder, summing exactly to size, ties to mix order', () => {
		// Quotas 5.5 / 4.5: floors 5 and 4, one leftover unit; equal remainders tie to the first mix entry.
		const pop: Population = { size: 10, mix: [{ profile: 'a', share: 0.55 }, { profile: 'b', share: 0.45 }] }
		const { properties } = generateProfiledNetwork(pop, mapOf(profile('a'), profile('b')), 1)
		expect(properties.filter((p) => p.profile === 'a')).toHaveLength(6)
		expect(properties.filter((p) => p.profile === 'b')).toHaveLength(4)
	})

	it('normalises shares by their sum when they do not sum to 1 (trusts a pre-validated input)', () => {
		const pop: Population = { size: 8, mix: [{ profile: 'a', share: 3 }, { profile: 'b', share: 1 }] }
		const { properties } = generateProfiledNetwork(pop, mapOf(profile('a'), profile('b')), 1)
		expect(properties.filter((p) => p.profile === 'a')).toHaveLength(6)
		expect(properties.filter((p) => p.profile === 'b')).toHaveLength(2)
	})

	it('interleaves placement so profiles alternate rather than sit in blocks', () => {
		const pop: Population = { size: 10, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
		const { properties } = generateProfiledNetwork(pop, mapOf(profile('a'), profile('b')), 1)
		expect(properties.map((p) => p.profile)).toEqual(['a', 'b', 'a', 'b', 'a', 'b', 'a', 'b', 'a', 'b'])
	})

	it('gives a profile whose share rounds to zero no entities, without error', () => {
		const pop: Population = { size: 3, mix: [{ profile: 'a', share: 0.95 }, { profile: 'b', share: 0.05 }] }
		const { properties } = generateProfiledNetwork(pop, mapOf(profile('a'), profile('b')), 1)
		expect(properties.filter((p) => p.profile === 'b')).toHaveLength(0)
		expect(properties).toHaveLength(3)
	})
})

describe('property draw', () => {
	it('is index-aligned: one entry per entity, carrying its profile', () => {
		const pop: Population = { size: 7, mix: [{ profile: 'a', share: 1 }] }
		const { network, properties } = generateProfiledNetwork(pop, mapOf(profile('a')), 5)
		expect(properties).toHaveLength(network.entityCount)
		expect(properties.every((p) => p.profile === 'a')).toBe(true)
	})

	it('draws within the given ranges and takes the neutral default for omitted fields', () => {
		const pop: Population = { size: 20, mix: [{ profile: 'a', share: 1 }] }
		const a = profile('a', { creditGiven: { min: 10, max: 20 }, timing: 'credit' })
		const { properties } = generateProfiledNetwork(pop, mapOf(a), 9)
		for (const p of properties) {
			expect(p.creditGiven).toBeGreaterThanOrEqual(10)
			expect(p.creditGiven).toBeLessThanOrEqual(20)
			expect(p.timing).toBe('credit')
			// Omitted fields: the neutral defaults.
			expect(p.reach).toBe(DEFAULT_PROPERTIES.reach)
			expect(p.spendPerPeriod).toBe(DEFAULT_PROPERTIES.spendPerPeriod)
			expect(p.clearing).toEqual(DEFAULT_PROPERTIES.clearing)
		}
	})

	it('draws a fixed range (min === max) to exactly that value', () => {
		const pop: Population = { size: 3, mix: [{ profile: 'a', share: 1 }] }
		const { properties } = generateProfiledNetwork(pop, mapOf(profile('a', { incomePerPeriod: fixed(42) })), 2)
		expect(properties.every((p) => p.incomePerPeriod === 42)).toBe(true)
	})

	it('rounds incomePeriod to an integer of at least 1', () => {
		const pop: Population = { size: 30, mix: [{ profile: 'a', share: 1 }] }
		const { properties } = generateProfiledNetwork(pop, mapOf(profile('a', { incomePeriod: { min: 0, max: 3 } })), 3)
		for (const p of properties) {
			expect(Number.isInteger(p.incomePeriod)).toBe(true)
			expect(p.incomePeriod).toBeGreaterThanOrEqual(1)
		}
	})

	it('draws weighted enums only from the listed values', () => {
		const pop: Population = { size: 50, mix: [{ profile: 'a', share: 1 }] }
		const a = profile('a', {
			incomePattern: { weighted: [{ value: 'steady', weight: 1 }, { value: 'lumpy', weight: 3 }] },
		})
		const { properties } = generateProfiledNetwork(pop, mapOf(a), 7)
		const lumpy = properties.filter((p) => p.incomePattern === 'lumpy').length
		expect(lumpy + properties.filter((p) => p.incomePattern === 'steady').length).toBe(50)
		expect(lumpy).toBeGreaterThan(0) // the heavier value appears
	})
})

describe('determinism', () => {
	const pop: Population = { size: 40, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
	const build = (hostility?: ProfileProperties['hostility']): Map<string, Profile> =>
		mapOf(
			profile(
				'a',
				{ reach: fixed(0.5), creditGiven: { min: 5, max: 50 }, creditTaken: { min: 5, max: 50 }, hostility },
				[{ withProfile: 'b', count: { min: 1, max: 3 }, direction: 'give' }],
			),
			profile('b', { creditGiven: { min: 5, max: 50 }, creditTaken: { min: 5, max: 50 } }, [
				{ withProfile: 'a', count: { min: 1, max: 3 }, direction: 'take' },
			]),
		)

	it('same (population, profiles, seed) ⇒ byte-identical network, properties and report', () => {
		const first = generateProfiledNetwork(pop, build(), 1234)
		const second = generateProfiledNetwork(pop, build(), 1234)
		expect(serialize(second.network)).toBe(serialize(first.network))
		expect(JSON.stringify(second.properties)).toBe(JSON.stringify(first.properties))
		expect(second.report).toEqual(first.report)
	})

	it('different seeds ⇒ a different network', () => {
		const first = generateProfiledNetwork(pop, build(), 1234)
		const second = generateProfiledNetwork(pop, build(), 1235)
		expect(serialize(second.network)).not.toBe(serialize(first.network))
	})

	it('the network survives a serialize round-trip', () => {
		const { network } = generateProfiledNetwork(pop, build(), 99)
		expect(network.meta.generator).toBe(PROFILED_ID)
		expect(deserialize(serialize(network))).toEqual(network)
	})

	it('stream-separation guard: with fixed reach, an extra property draw leaves the topology unchanged', () => {
		// `hostility` is the LAST field in the fixed property draw order; giving it a weighted set adds one
		// property-stream draw per `a` entity at the tail. The wiring stream is seeded separately.
		//
		// IMPORTANT: topology stability here holds ONLY because `reach` is a FIXED range (0.5) for every
		// entity. Partner selection reads the stock entity's drawn `reach` (a property-stream value), and the
		// single shared property stream means an extra draw shifts later entities' `reach` draws — so with a
		// VARYING reach range this extra draw WOULD move the topology. Restoring strict invariance under
		// schema growth is tracked in debt-tallysim-generator-property-stream-isolation.
		// (Credit limits are DERIVED from the drawn properties, and later entities' property draws shift
		// when an earlier entity consumes an extra draw, so the full serialized network is not compared.)
		const plain = generateProfiledNetwork(pop, build(), 777)
		const extra = generateProfiledNetwork(
			pop,
			build({ weighted: [{ value: 'none', weight: 1 }, { value: 'refuser', weight: 1 }] as { value: Hostility; weight: number }[] }),
			777,
		)
		const topology = (n: Network): { stock: number; foil: number }[] =>
			n.tallies.map(({ stock, foil }) => ({ stock, foil }))
		expect(topology(extra.network)).toEqual(topology(plain.network))
		expect(extra.network.entityCount).toBe(plain.network.entityCount)
		expect(extra.network.meta).toEqual(plain.network.meta)
		// Entity 0 is an `a`: its pre-hostility fields drew from the same positions, so they are unchanged.
		const { hostility: _h0, ...first } = extra.properties[0]
		const { hostility: _h1, ...firstPlain } = plain.properties[0]
		expect(first).toEqual(firstPlain)
	})
})

describe('wiring', () => {
	it('wires a reciprocal give/take pair fully, with credit limits from the entities via min()', () => {
		const pop: Population = { size: 4, mix: [{ profile: 'seller', share: 0.5 }, { profile: 'buyer', share: 0.5 }] }
		const seller = profile('seller', { creditGiven: fixed(100), creditTaken: fixed(10) }, [
			{ withProfile: 'buyer', count: fixed(1), direction: 'give' },
		])
		const buyer = profile('buyer', { creditGiven: fixed(30), creditTaken: fixed(70) }, [
			{ withProfile: 'seller', count: fixed(1), direction: 'take' },
		])
		const { network, properties, report } = generateProfiledNetwork(pop, mapOf(seller, buyer), 11)
		expect(network.tallies).toHaveLength(2)
		for (const t of network.tallies) {
			expect(properties[t.stock].profile).toBe('seller')
			expect(properties[t.foil].profile).toBe('buyer')
			expect(t.balance).toBe(0)
			// stock limit = min(seller.creditGiven 100, buyer.creditTaken 70); foil = min(buyer 30, seller 10).
			expect(t.stockCreditLimit).toBe(70)
			expect(t.foilCreditLimit).toBe(10)
		}
		expect(report.unmetPreferences).toEqual([])
	})

	it('reports the shortfall when foil slots exhaust (1 boss, 50 crew each wanting 1), inventing nothing', () => {
		const pop: Population = { size: 51, mix: [{ profile: 'boss', share: 1 / 51 }, { profile: 'crew', share: 50 / 51 }] }
		const boss = profile('boss', {}, [{ withProfile: 'crew', count: fixed(5), direction: 'give' }])
		const crew = profile('crew', {}, [{ withProfile: 'boss', count: fixed(1), direction: 'take' }])
		const { network, report } = generateProfiledNetwork(pop, mapOf(boss, crew), 21)
		expect(network.tallies).toHaveLength(5)
		expect(report.unmetPreferences).toEqual([
			{ profile: 'crew', withProfile: 'boss', direction: 'take', requested: 50, wired: 5 },
		])
	})

	it('a one-sided preference (no matching want on the other side) wires nothing and is reported', () => {
		const pop: Population = { size: 6, mix: [{ profile: 'hub', share: 0.5 }, { profile: 'leaf', share: 0.5 }] }
		const hub = profile('hub', {}, [{ withProfile: 'leaf', count: fixed(4), direction: 'both' }])
		const { network, report } = generateProfiledNetwork(pop, mapOf(hub, profile('leaf')), 31)
		expect(network.tallies).toHaveLength(0)
		expect(report.unmetPreferences).toEqual([
			{ profile: 'hub', withProfile: 'leaf', direction: 'both', requested: 12, wired: 0 },
		])
	})

	it('never creates two tallies between the same pair, even from generous mutual both preferences', () => {
		const pop: Population = { size: 6, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
		const a = profile('a', {}, [{ withProfile: 'b', count: fixed(10), direction: 'both' }])
		const b = profile('b', {}, [{ withProfile: 'a', count: fixed(10), direction: 'both' }])
		const { network } = generateProfiledNetwork(pop, mapOf(a, b), 41)
		const pairs = network.tallies.map((t) => (t.stock < t.foil ? `${t.stock}:${t.foil}` : `${t.foil}:${t.stock}`))
		expect(new Set(pairs).size).toBe(pairs.length)
		expect(network.tallies.every((t) => t.stock !== t.foil)).toBe(true)
		expect(network.tallies.length).toBeLessThanOrEqual(9) // at most one per cross-profile pair (3 × 3)
	})

	it('a size-1 population yields no tallies but one properties entry, wants reported unmet', () => {
		const pop: Population = { size: 1, mix: [{ profile: 'a', share: 1 }] }
		const a = profile('a', {}, [{ withProfile: 'a', count: fixed(2), direction: 'both' }])
		const { network, properties, report } = generateProfiledNetwork(pop, mapOf(a), 51)
		expect(network.tallies).toHaveLength(0)
		expect(properties).toHaveLength(1)
		expect(report.unmetPreferences).toEqual([
			{ profile: 'a', withProfile: 'a', direction: 'both', requested: 2, wired: 0 },
		])
	})

	it('an isolated profile still gets drawn properties and leaves the rest of the network intact', () => {
		const pop: Population = {
			size: 9,
			mix: [{ profile: 'a', share: 0.34 }, { profile: 'b', share: 0.33 }, { profile: 'hermit', share: 0.33 }],
		}
		const a = profile('a', {}, [{ withProfile: 'b', count: fixed(1), direction: 'give' }])
		const b = profile('b', {}, [{ withProfile: 'a', count: fixed(1), direction: 'take' }])
		const hermit = profile('hermit', { incomePerPeriod: fixed(7) })
		const { network, properties } = generateProfiledNetwork(pop, mapOf(a, b, hermit), 61)
		const hermitIds = properties.flatMap((p, id) => (p.profile === 'hermit' ? [id] : []))
		expect(hermitIds.length).toBeGreaterThan(0)
		const d = degrees(network)
		expect(hermitIds.every((id) => d[id] === 0)).toBe(true)
		expect(properties[hermitIds[0]].incomePerPeriod).toBe(7)
		expect(network.tallies.length).toBeGreaterThan(0)
	})

	it('a counterpart absent from the mix contributes zero demand and surfaces as unmet (no throw)', () => {
		const pop: Population = { size: 4, mix: [{ profile: 'a', share: 1 }] }
		const a = profile('a', {}, [{ withProfile: 'ghost', count: fixed(1), direction: 'give' }])
		const { network, report } = generateProfiledNetwork(pop, mapOf(a, profile('ghost')), 71)
		expect(network.tallies).toHaveLength(0)
		expect(report.unmetPreferences).toEqual([
			{ profile: 'a', withProfile: 'ghost', direction: 'give', requested: 4, wired: 0 },
		])
	})
})

describe('reach', () => {
	/** Mean |stock − foil| id distance of the wired tallies for sellers of the given reach. */
	function meanDistance(reach: number): number {
		const pop: Population = { size: 200, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
		const a = profile('a', { reach: fixed(reach) }, [{ withProfile: 'b', count: fixed(1), direction: 'give' }])
		const b = profile('b', {}, [{ withProfile: 'a', count: fixed(3), direction: 'take' }])
		const { network } = generateProfiledNetwork(pop, mapOf(a, b), 1001)
		expect(network.tallies.length).toBe(100)
		const total = network.tallies.reduce((acc, t) => acc + Math.abs(t.stock - t.foil), 0)
		return total / network.tallies.length
	}

	it('low reach wires much nearer partners (by id distance) than high reach', () => {
		const near = meanDistance(0.02)
		const far = meanDistance(1)
		expect(near).toBeLessThan(far / 3)
		expect(near).toBeLessThan(5) // essentially nearest-neighbour
	})
})

describe('flow closure', () => {
	it('closes when money can circulate between two profiles', () => {
		const pop: Population = { size: 10, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
		const a = profile('a', {}, [{ withProfile: 'b', count: fixed(1), direction: 'give' }])
		const b = profile('b', {}, [{ withProfile: 'a', count: fixed(1), direction: 'give' }])
		const { report } = generateProfiledNetwork(pop, mapOf(a, b), 3)
		expect(report.flowClosure).toEqual({ closes: true, drainingProfiles: [] })
	})

	it('a give-only chain with no return path names both ends draining', () => {
		const pop: Population = { size: 10, mix: [{ profile: 'a', share: 0.5 }, { profile: 'b', share: 0.5 }] }
		const a = profile('a', {}, [{ withProfile: 'b', count: fixed(1), direction: 'give' }])
		const { report } = generateProfiledNetwork(pop, mapOf(a, profile('b')), 3)
		expect(report.flowClosure).toEqual({ closes: false, drainingProfiles: ['a', 'b'] })
	})

	it('a single profile trading with itself closes via the self-loop', () => {
		const pop: Population = { size: 10, mix: [{ profile: 'a', share: 1 }] }
		const a = profile('a', {}, [{ withProfile: 'a', count: { min: 1, max: 2 }, direction: 'both' }])
		const { report } = generateProfiledNetwork(pop, mapOf(a), 3)
		expect(report.flowClosure).toEqual({ closes: true, drainingProfiles: [] })
	})

	it('a profile with income but no flows is participating and draining; an all-zero profile is not', () => {
		const pop: Population = {
			size: 10,
			mix: [{ profile: 'pensioner', share: 0.5 }, { profile: 'ghost', share: 0.5 }],
		}
		const pensioner = profile('pensioner', { incomePerPeriod: fixed(5) })
		const ghost = profile('ghost') // all-zero income/spend, no edges — a non-participant
		const { report } = generateProfiledNetwork(pop, mapOf(pensioner, ghost), 3)
		expect(report.flowClosure).toEqual({ closes: false, drainingProfiles: ['pensioner'] })
	})
})

describe('contract breaches', () => {
	const aGivesB = profile('a', {}, [{ withProfile: 'b', count: fixed(1), direction: 'give' }])

	it('throws when a mix profile is not in the profiles map', () => {
		const pop: Population = { size: 4, mix: [{ profile: 'missing', share: 1 }] }
		expect(() => generateProfiledNetwork(pop, mapOf(aGivesB), 1)).toThrow(/mix names profile "missing"/)
	})

	it('throws when a withProfile is not in the profiles map', () => {
		const pop: Population = { size: 4, mix: [{ profile: 'a', share: 1 }] }
		expect(() => generateProfiledNetwork(pop, mapOf(aGivesB), 1)).toThrow(/"b", which is not in the profiles map/)
	})

	it('throws on a non-positive or non-integer size and on an empty mix', () => {
		expect(() => generateProfiledNetwork({ size: 0, mix: [{ profile: 'a', share: 1 }] }, mapOf(profile('a')), 1)).toThrow(/positive integer/)
		expect(() => generateProfiledNetwork({ size: 2.5, mix: [{ profile: 'a', share: 1 }] }, mapOf(profile('a')), 1)).toThrow(/positive integer/)
		expect(() => generateProfiledNetwork({ size: 4, mix: [] }, mapOf(), 1)).toThrow(/mix is empty/)
	})
})

describe('committed starting population', () => {
	const pkgRoot = process.cwd()

	function loadCommitted(): { population: Population; profiles: Map<string, Profile> } {
		const dir = join(pkgRoot, 'profiles')
		const profiles = new Map<string, Profile>(
			readdirSync(dir)
				.filter((name) => name.endsWith('.json'))
				.sort()
				.map((file) => {
					const p = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Profile
					return [p.name, p]
				}),
		)
		const population = JSON.parse(readFileSync(join(pkgRoot, 'populations', 'default.json'), 'utf8')) as Population
		return { population, profiles }
	}

	it('generates the default population without throwing, and the result is coherent', () => {
		const { population, profiles } = loadCommitted()
		expect(validatePopulation(population, profiles)).toEqual([]) // precondition: the committed files are valid
		const { network, properties, report } = generateProfiledNetwork(population, profiles, 42)

		expect(network.entityCount).toBe(1000)
		expect(properties).toHaveLength(1000)
		expect(network.tallies.length).toBeGreaterThan(500)
		expect(network.meta).toEqual({ generator: PROFILED_ID, params: { size: 1000 }, seed: 42, formatVersion: 1 })
		expect(deserialize(serialize(network))).toEqual(network)

		// No self-loops, no duplicate pairs, limits non-negative, balances square.
		const pairs = new Set<string>()
		for (const t of network.tallies) {
			expect(t.stock).not.toBe(t.foil)
			const key = t.stock < t.foil ? `${t.stock}:${t.foil}` : `${t.foil}:${t.stock}`
			expect(pairs.has(key)).toBe(false)
			pairs.add(key)
			expect(t.balance).toBe(0)
			expect(t.stockCreditLimit).toBeGreaterThanOrEqual(0)
			expect(t.foilCreditLimit).toBeGreaterThanOrEqual(0)
		}

		// The report is sane: every shortfall partial, nothing invented.
		for (const unmet of report.unmetPreferences) {
			expect(unmet.wired).toBeGreaterThanOrEqual(0)
			expect(unmet.wired).toBeLessThan(unmet.requested)
		}
	})

	it('the connector profile is a hub: every connector entity wires tallies, well above the mean degree', () => {
		const { population, profiles } = loadCommitted()
		const { network, properties } = generateProfiledNetwork(population, profiles, 42)
		const d = degrees(network)
		const connectorIds = properties.flatMap((p, id) => (p.profile === 'connector' ? [id] : []))
		expect(connectorIds).toHaveLength(5) // 0.5% of 1000
		const meanAll = d.reduce((a, b) => a + b, 0) / d.length
		for (const id of connectorIds) {
			expect(d[id]).toBeGreaterThan(meanAll * 3)
		}
	})

	it('flow closure flags the profiles nobody pays (executive, student) and no others', () => {
		// The committed calibration gives executive and student exogenous income only — no profile pays
		// them over a tally — so they drain, by design of the data as committed. Closing their loops is
		// tracked in tickets/backlog/feat-tallysim-population-income-closure.md; when that data changes,
		// update this expectation.
		const { population, profiles } = loadCommitted()
		const { report } = generateProfiledNetwork(population, profiles, 42)
		expect(report.flowClosure.closes).toBe(false)
		expect(report.flowClosure.drainingProfiles).toEqual(['executive', 'student'])
	})
})
