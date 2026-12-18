import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
	type IncomePattern,
	type PartnerDirection,
	type PartnerPreference,
	type Population,
	type Profile,
} from './model.js'
import { validatePopulation, validateProfile } from './validate.js'

/** A fully-populated, valid profile; individual cases mutate one field to make it invalid. Fresh each call. */
function base(name = 'worker', partners: PartnerPreference[] = []): Profile {
	return {
		name,
		properties: {
			reach: { min: 0, max: 1 },
			creditGiven: { min: 0, max: 100 },
			creditTaken: { min: 0, max: 100 },
			incomePerPeriod: { min: 0, max: 100 },
			incomePattern: 'steady',
			incomePeriod: { min: 1, max: 1 },
			spendPerPeriod: { min: 0, max: 100 },
			savingShare: { min: 0, max: 1 },
			repeatShare: { min: 0, max: 1 },
			paymentSizeMean: { min: 0, max: 50 },
			paymentSizeSpread: { min: 0, max: 20 },
			timing: 'debit',
			clearing: {
				target: { min: 0, max: 0 },
				bound: { min: 0, max: 100 },
				reward: { min: 0, max: 1000 },
				clutch: { min: 0, max: 1000 },
				joinsOthers: false,
			},
			availabilityShare: { min: 0, max: 1 },
			voterRole: 'self',
			hostility: 'none',
		},
		partners,
	}
}

/** Build the name → profile map `validatePopulation` consumes. */
function mapOf(...profiles: Profile[]): Map<string, Profile> {
	return new Map(profiles.map((p) => [p.name, p]))
}

describe('validateProfile', () => {
	it('accepts a fully-populated valid profile', () => {
		expect(validateProfile(base())).toEqual([])
	})

	it('accepts a profile with no partners (an isolated / auto-trading profile)', () => {
		expect(validateProfile(base('hermit', []))).toEqual([])
	})

	it('accepts a fixed-value range where min === max', () => {
		const p = base()
		p.properties.creditGiven = { min: 42, max: 42 }
		expect(validateProfile(p)).toEqual([])
	})

	it('rejects a range whose min exceeds its max', () => {
		const p = base()
		p.properties.creditGiven = { min: 100, max: 5 }
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/creditGiven/)
		expect(problems[0]).toMatch(/min 100 greater than max 5/)
	})

	it('rejects a negative min on a property that requires non-negative', () => {
		const p = base()
		p.properties.reach = { min: -0.1, max: 0.5 }
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/reach range min -0.1 must be at least 0/)
	})

	it('rejects a 0..1 share field whose max exceeds 1', () => {
		const p = base()
		p.properties.savingShare = { min: 0, max: 5 }
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/savingShare range max 5 must be at most 1/)
	})

	it('allows an unbounded max on a field that is not a 0..1 share', () => {
		const p = base()
		p.properties.creditGiven = { min: 0, max: 1_000_000 }
		expect(validateProfile(p)).toEqual([])
	})

	it('allows a negative reward/clutch (a ppm subsidy is legal)', () => {
		const p = base()
		p.properties.clearing = {
			target: { min: 0, max: 0 },
			bound: { min: 0, max: 100 },
			reward: { min: -2000, max: 0 },
			clutch: { min: -500, max: 500 },
			joinsOthers: true,
		}
		expect(validateProfile(p)).toEqual([])
	})

	it('rejects a clearing bound whose floor is below the target floor', () => {
		const p = base()
		p.properties.clearing = {
			target: { min: 100, max: 200 },
			bound: { min: 50, max: 150 },
			reward: { min: 0, max: 0 },
			clutch: { min: 0, max: 0 },
			joinsOthers: false,
		}
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/clearing\.bound range min 50 is below clearing\.target range min 100/)
	})

	it('rejects an enum literal outside the allowed set', () => {
		const p = base()
		p.properties.incomePattern = 'sometimes' as unknown as IncomePattern
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/incomePattern value "sometimes" is not one of steady, lumpy/)
	})

	it('accepts a weighted enum, even a single-entry one', () => {
		const p = base()
		p.properties.incomePattern = { weighted: [{ value: 'lumpy', weight: 1 }] }
		expect(validateProfile(p)).toEqual([])
	})

	it('rejects an empty weighted set', () => {
		const p = base()
		p.properties.incomePattern = { weighted: [] }
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/incomePattern weighted set is empty/)
	})

	it('rejects a weighted entry with a non-positive weight', () => {
		const p = base()
		p.properties.incomePattern = { weighted: [{ value: 'steady', weight: 0 }] }
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/weight 0, which must be greater than 0/)
	})

	it('rejects a weighted value outside the allowed set', () => {
		const p = base()
		p.properties.incomePattern = { weighted: [{ value: 'bogus' as unknown as IncomePattern, weight: 1 }] }
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/weighted value "bogus" is not one of steady, lumpy/)
	})

	it('rejects a partner count with a negative min', () => {
		const p = base('worker', [{ withProfile: 'employer', count: { min: -1, max: 2 }, direction: 'take' }])
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/partner preference 1 \(with "employer"\) count range min -1 must be at least 0/)
	})

	it('rejects a partner count whose min exceeds its max', () => {
		const p = base('worker', [{ withProfile: 'employer', count: { min: 5, max: 1 }, direction: 'take' }])
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/count range has min 5 greater than max 1/)
	})

	it('rejects an unknown partner direction', () => {
		const p = base('worker', [
			{ withProfile: 'employer', count: { min: 1, max: 1 }, direction: 'sideways' as unknown as PartnerDirection },
		])
		const problems = validateProfile(p)
		expect(problems).toHaveLength(1)
		expect(problems[0]).toMatch(/direction "sideways" is not one of give, take, both/)
	})

	it('is deterministic — two independent calls on equal inputs give byte-equal output', () => {
		const a = base()
		a.properties.creditGiven = { min: 100, max: 5 }
		a.properties.reach = { min: -1, max: 0.5 }
		const b = base()
		b.properties.creditGiven = { min: 100, max: 5 }
		b.properties.reach = { min: -1, max: 0.5 }
		expect(validateProfile(a)).toEqual(validateProfile(b))
		// And re-running the very same object yields an identical array.
		expect(validateProfile(a)).toEqual(validateProfile(a))
	})
})

describe('validatePopulation', () => {
	it('accepts a valid population whose mix sums to 1 and whose profiles exist', () => {
		const pop: Population = {
			size: 100,
			mix: [
				{ profile: 'worker', share: 0.5 },
				{ profile: 'employer', share: 0.5 },
			],
		}
		expect(validatePopulation(pop, mapOf(base('worker'), base('employer')))).toEqual([])
	})

	it.each([
		['zero', 0],
		['negative', -3],
		['non-integer', 2.5],
	])('rejects a %s size', (_label, size) => {
		const pop: Population = { size, mix: [{ profile: 'worker', share: 1 }] }
		const problems = validatePopulation(pop, mapOf(base('worker')))
		expect(problems.some((m) => /must be a positive integer/.test(m))).toBe(true)
	})

	it('accepts a size of exactly 1', () => {
		const pop: Population = { size: 1, mix: [{ profile: 'worker', share: 1 }] }
		expect(validatePopulation(pop, mapOf(base('worker')))).toEqual([])
	})

	it('rejects an empty mix', () => {
		const pop: Population = { size: 10, mix: [] }
		expect(validatePopulation(pop, mapOf(base('worker')))).toEqual([
			'population mix is empty; it must name at least one profile',
		])
	})

	it('rejects a non-positive share', () => {
		const pop: Population = {
			size: 10,
			mix: [
				{ profile: 'worker', share: 0 },
				{ profile: 'employer', share: 1 },
			],
		}
		const problems = validatePopulation(pop, mapOf(base('worker'), base('employer')))
		expect(problems.some((m) => /share for profile "worker" is 0, which must be greater than 0/.test(m))).toBe(true)
	})

	it('rejects a mix whose shares sum outside tolerance, naming the actual sum', () => {
		const pop: Population = {
			size: 10,
			mix: [
				{ profile: 'worker', share: 0.5 },
				{ profile: 'employer', share: 0.4 },
			],
		}
		const problems = validatePopulation(pop, mapOf(base('worker'), base('employer')))
		expect(problems).toContain('population mix shares sum to 0.9, expected ~1')
	})

	it('accepts a mix within tolerance on either side of 1', () => {
		const low: Population = { size: 10, mix: [{ profile: 'worker', share: 0.9995 }] }
		const high: Population = { size: 10, mix: [{ profile: 'worker', share: 1.0005 }] }
		expect(validatePopulation(low, mapOf(base('worker')))).toEqual([])
		expect(validatePopulation(high, mapOf(base('worker')))).toEqual([])
	})

	it('reports a mix entry whose profile has no definition', () => {
		const pop: Population = { size: 10, mix: [{ profile: 'ghost', share: 1 }] }
		expect(validatePopulation(pop, mapOf(base('worker')))).toEqual([
			'population mix names profile "ghost", which has no profile definition',
		])
	})

	it('reports a wanted counterpart profile that the mix does not contain', () => {
		const worker = base('worker', [{ withProfile: 'employer', count: { min: 1, max: 1 }, direction: 'take' }])
		const pop: Population = { size: 10, mix: [{ profile: 'worker', share: 1 }] }
		const problems = validatePopulation(pop, mapOf(worker))
		expect(problems).toEqual([
			'profile "worker" wants partners of profile "employer", but the population mix does not contain that profile',
		])
		// The same profile is valid as a FILE on its own — the counterpart check is population-scoped.
		expect(validateProfile(worker)).toEqual([])
	})

	it('surfaces a referenced profile\'s own problems through the population report', () => {
		const worker = base('worker')
		worker.properties.creditGiven = { min: 100, max: 5 }
		const pop: Population = { size: 10, mix: [{ profile: 'worker', share: 1 }] }
		const problems = validatePopulation(pop, mapOf(worker))
		expect(problems.some((m) => /profile "worker": creditGiven/.test(m))).toBe(true)
	})
})

describe('committed starting files', () => {
	const pkgRoot = process.cwd()

	function loadProfiles(): { byFile: { file: string; profile: Profile }[]; map: Map<string, Profile> } {
		const dir = join(pkgRoot, 'profiles')
		const files = readdirSync(dir)
			.filter((name) => name.endsWith('.json'))
			.sort()
		const byFile = files.map((file) => ({
			file,
			profile: JSON.parse(readFileSync(join(dir, file), 'utf8')) as Profile,
		}))
		return { byFile, map: new Map(byFile.map(({ profile }) => [profile.name, profile])) }
	}

	it('ships the nine starting profiles, each named after its file', () => {
		const { byFile, map } = loadProfiles()
		expect(map.size).toBe(9)
		expect([...map.keys()].sort()).toEqual([
			'connector',
			'employer',
			'executive',
			'professional',
			'retailer',
			'retiree',
			'student',
			'supplier',
			'worker',
		])
		for (const { file, profile } of byFile) {
			expect(file).toBe(`${profile.name}.json`)
		}
	})

	it('every committed profile validates clean on its own', () => {
		const { byFile } = loadProfiles()
		for (const { file, profile } of byFile) {
			expect({ file, problems: validateProfile(profile) }).toEqual({ file, problems: [] })
		}
	})

	it('the default population validates clean against the committed profiles', () => {
		const { map } = loadProfiles()
		const pop = JSON.parse(
			readFileSync(join(pkgRoot, 'populations', 'default.json'), 'utf8'),
		) as Population
		expect(validatePopulation(pop, map)).toEqual([])
	})
})
