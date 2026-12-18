/**
 * Pure validators for the population file formats ({@link Profile}, {@link Population}). They explain a bad
 * file in **plain language**: each problem is one human-readable sentence naming the file / profile and the
 * offending value — never symbol-only text — so a hand-editor can fix it without reading code.
 *
 * Determinism: these are pure functions over plain data, with **no randomness** and **no unordered-key
 * iteration**. Every list is walked in a fixed order (profile property fields in their declared order, a
 * population's `mix` in file order, each profile's `partners` in array order), so the returned message array
 * is byte-stable for a given input.
 *
 * **Scope.** These check *file validity* — shapes, ranges, enum membership, that referenced profiles exist
 * and that every wanted counterpart profile is present in the mix. They do **not** check whether partner
 * preferences can be met numerically, or whether economic flows close into a circle. Those need the
 * generator's wiring pass and belong to part 2's `GenerationReport` (shortfall + flow-closure) — do not
 * duplicate them here.
 */

import {
	HOSTILITIES,
	INCOME_PATTERNS,
	MIX_SUM_TOLERANCE,
	PARTNER_DIRECTIONS,
	TIMINGS,
	VOTER_ROLES,
	type Enum,
	type Population,
	type Profile,
	type ProfileClearingRanges,
	type ProfileProperties,
	type Range,
} from './model.js'

/**
 * Validate one profile on its own. Returns an empty array when valid, otherwise one plain-language sentence
 * per problem. This is *file-level* validity only — it cannot know which population a profile is used in, so
 * the "a wanted counterpart profile is present" check lives in {@link validatePopulation}, not here.
 */
export function validateProfile(profile: Profile): string[] {
	const problems: string[] = []
	const where = `profile "${profile.name}"`
	const props = profile.properties

	for (const field of NON_NEGATIVE_RANGE_FIELDS) {
		checkRange(problems, where, field, props[field], true, FRACTION_RANGE_FIELDS.includes(field))
	}
	checkClearing(problems, where, props.clearing)
	checkEnum(problems, where, 'incomePattern', props.incomePattern, INCOME_PATTERNS)
	checkEnum(problems, where, 'timing', props.timing, TIMINGS)
	checkEnum(problems, where, 'voterRole', props.voterRole, VOTER_ROLES)
	checkEnum(problems, where, 'hostility', props.hostility, HOSTILITIES)
	checkPartners(problems, where, profile)
	return problems
}

/**
 * Validate a population against the profiles it draws from. `profiles` maps profile name → its definition
 * (the host loads these from disk; this function is pure). Returns an empty array when valid, otherwise one
 * plain-language sentence per problem. Each referenced profile is also run through {@link validateProfile},
 * so a population report surfaces its profiles' own problems too.
 */
export function validatePopulation(population: Population, profiles: Map<string, Profile>): string[] {
	const problems: string[] = []

	if (!Number.isInteger(population.size) || population.size <= 0) {
		problems.push(`population size ${fmt(population.size)} must be a positive integer`)
	}

	if (population.mix.length === 0) {
		problems.push('population mix is empty; it must name at least one profile')
		return problems // nothing else can be checked without a mix
	}

	// Per-entry: a positive share, and a profile that actually exists. Walked in file order.
	for (const entry of population.mix) {
		if (!(entry.share > 0)) {
			problems.push(
				`population mix share for profile "${entry.profile}" is ${fmt(entry.share)}, which must be greater than 0`,
			)
		}
		if (!profiles.has(entry.profile)) {
			problems.push(`population mix names profile "${entry.profile}", which has no profile definition`)
		}
	}

	const sum = population.mix.reduce((acc, entry) => acc + entry.share, 0)
	if (Math.abs(sum - 1) > MIX_SUM_TOLERANCE) {
		problems.push(`population mix shares sum to ${fmt(sum)}, expected ~1`)
	}

	// The set of profile names the population contains, for the counterpart-present check below.
	const present = new Set(population.mix.map((entry) => entry.profile))

	// Per referenced profile (in mix order): its own file validity, then that every partner it wants names a
	// profile the population actually contains.
	for (const entry of population.mix) {
		const profile = profiles.get(entry.profile)
		if (!profile) continue // already reported as missing above
		problems.push(...validateProfile(profile))
		for (const partner of profile.partners) {
			if (!present.has(partner.withProfile)) {
				problems.push(
					`profile "${profile.name}" wants partners of profile "${partner.withProfile}", ` +
						`but the population mix does not contain that profile`,
				)
			}
		}
	}

	return problems
}

/** The numeric range fields whose `min` must be `>= 0`, in their declared (deterministic) order. */
const NON_NEGATIVE_RANGE_FIELDS: readonly (keyof ProfileProperties & RangeFieldName)[] = [
	'reach',
	'creditGiven',
	'creditTaken',
	'incomePerPeriod',
	'incomePeriod',
	'spendPerPeriod',
	'savingShare',
	'repeatShare',
	'paymentSizeMean',
	'paymentSizeSpread',
	'availabilityShare',
]

/**
 * The `0..1` share fields, whose `max` must also be `<= 1`. The generator draws uniformly within
 * `[min, max]` without clamping, so an out-of-range max here would produce an out-of-range drawn value —
 * the upper bound is enforced at validation instead (see the note on {@link checkRange}).
 */
const FRACTION_RANGE_FIELDS: readonly (keyof ProfileProperties & RangeFieldName)[] = [
	'reach',
	'savingShare',
	'repeatShare',
	'availabilityShare',
]

/** Keys of {@link ProfileProperties} whose value is a plain {@link Range} (not an enum or the clearing object). */
type RangeFieldName =
	| 'reach'
	| 'creditGiven'
	| 'creditTaken'
	| 'incomePerPeriod'
	| 'incomePeriod'
	| 'spendPerPeriod'
	| 'savingShare'
	| 'repeatShare'
	| 'paymentSizeMean'
	| 'paymentSizeSpread'
	| 'availabilityShare'

/**
 * Check one optional {@link Range}: present ⇒ `min <= max`, (when required) `min >= 0`, and (for the
 * `0..1` share fields, {@link FRACTION_RANGE_FIELDS}) `max <= 1`. The generator draws uniformly within
 * `[min, max]` without clamping, so the share fields' upper bound is enforced here, not there.
 */
function checkRange(
	problems: string[],
	where: string,
	field: string,
	range: Range | undefined,
	requireNonNegative: boolean,
	requireMaxOne = false,
): void {
	if (!range) return
	if (range.min > range.max) {
		problems.push(`${where}: ${field} range has min ${fmt(range.min)} greater than max ${fmt(range.max)}`)
	}
	if (requireNonNegative && range.min < 0) {
		problems.push(`${where}: ${field} range min ${fmt(range.min)} must be at least 0`)
	}
	if (requireMaxOne && range.max > 1) {
		problems.push(`${where}: ${field} range max ${fmt(range.max)} must be at most 1 (it is a 0..1 share)`)
	}
}

/**
 * Check the `clearing` object's ranges and `joinsOthers` enum, then that `bound >= target` (comparing the
 * range mins, which are the floor each would draw). `reward` and `clutch` are ppm fees that may be negative,
 * so they are not required to be non-negative.
 */
function checkClearing(problems: string[], where: string, clearing: ProfileClearingRanges | undefined): void {
	if (!clearing) return
	checkRange(problems, where, 'clearing.target', clearing.target, true)
	checkRange(problems, where, 'clearing.bound', clearing.bound, true)
	checkRange(problems, where, 'clearing.reward', clearing.reward, false)
	checkRange(problems, where, 'clearing.clutch', clearing.clutch, false)
	checkEnum(problems, where, 'clearing.joinsOthers', clearing.joinsOthers, [true, false])
	if (clearing.target && clearing.bound && clearing.bound.min < clearing.target.min) {
		problems.push(
			`${where}: clearing.bound range min ${fmt(clearing.bound.min)} is below clearing.target range min ${fmt(clearing.target.min)}`,
		)
	}
}

/**
 * Check one optional enum property value: either a single literal that must be in `allowed`, or a weighted
 * set that must be non-empty with every weight `> 0` and every value in `allowed`.
 */
function checkEnum<T>(
	problems: string[],
	where: string,
	field: string,
	value: Enum<T> | undefined,
	allowed: readonly T[],
): void {
	if (value === undefined) return
	if (isWeighted(value)) {
		if (value.weighted.length === 0) {
			problems.push(`${where}: ${field} weighted set is empty; it must list at least one value`)
			return
		}
		for (const choice of value.weighted) {
			if (!(choice.weight > 0)) {
				problems.push(
					`${where}: ${field} weighted value "${fmt(choice.value)}" has weight ${fmt(choice.weight)}, which must be greater than 0`,
				)
			}
			if (!allowed.includes(choice.value)) {
				problems.push(`${where}: ${field} weighted value "${fmt(choice.value)}" is not one of ${allowed.join(', ')}`)
			}
		}
		return
	}
	if (!allowed.includes(value)) {
		problems.push(`${where}: ${field} value "${fmt(value)}" is not one of ${allowed.join(', ')}`)
	}
}

/** Check each partner preference (in array order): its `count` range and that `direction` is a known value. */
function checkPartners(problems: string[], where: string, profile: Profile): void {
	profile.partners.forEach((partner, i) => {
		const label = `partner preference ${i + 1} (with "${partner.withProfile}")`
		checkRange(problems, where, `${label} count`, partner.count, true)
		if (!PARTNER_DIRECTIONS.includes(partner.direction)) {
			problems.push(`${where}: ${label} direction "${fmt(partner.direction)}" is not one of ${PARTNER_DIRECTIONS.join(', ')}`)
		}
	})
}

/** True when an {@link Enum} value is the weighted-set form rather than a bare literal. */
function isWeighted<T>(value: Enum<T>): value is { weighted: { value: T; weight: number }[] } {
	return typeof value === 'object' && value !== null && 'weighted' in value
}

/** Format a value for a message: trims float error on numbers (`0.9999999999` → `1`), stringifies the rest. */
function fmt(value: unknown): string {
	if (typeof value === 'number') return String(Math.round(value * 1e6) / 1e6)
	return String(value)
}
