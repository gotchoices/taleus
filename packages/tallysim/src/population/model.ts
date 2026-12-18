/**
 * The **population** data model: the editable file formats for simulated economic personalities
 * (**profiles**) and the **population** mixes drawn from them, plus the neutral per-entity defaults. Plain,
 * JSON-serialisable data — no disk access lives here (the host reads the files; see `docs/design.md`
 * § Package conventions, the `setup-file` / `paths` split on the server side), and no randomness
 * (`profile → concrete values` is the generator's job, part 2). This module is the stable **contract** the
 * downstream economy reads: the `EntityProperties` shape below is what a trading run consumes per entity.
 *
 * An entity in `model.ts` is still just an integer id; these properties are a *parallel*, index-aligned
 * array a later tier attaches to each entity id — nothing already shipped reads them, so adding this module
 * is purely additive. See `docs/design.md` § Population and `spec.md` § Population for the user's view, and
 * the root `docs/trading-variables.md` for the MyCHIPs-style {@link ClearingPolicy} fields.
 */

/**
 * One entity's **drawn** property values: concrete numbers (not ranges), index-aligned with the `Network`
 * entity ids. Every economic field has a **neutral default** (see {@link DEFAULT_PROPERTIES}) so a profile
 * that omits it still produces a runnable entity, and a field added here later leaves older setups valid —
 * the expandability rule from `spec.md` § Population. The generator (part 2) fills a drawn value where the
 * profile gives a range and the default everywhere else.
 */
export interface EntityProperties {
	/** The profile name this entity was drawn from (provenance). */
	profile: string
	/** 0..1 — 0 = partners strictly local (nearby ids), 1 = spread network-wide. */
	reach: number
	/** >=0 — credit limit this entity extends to each partner (how far it lets a partner owe it). */
	creditGiven: number
	/** >=0 — credit limit this entity is willing to accept from each partner (how far it will owe). */
	creditTaken: number
	/** >=0 — units earned per income event. */
	incomePerPeriod: number
	/** Steady (salary, pension) or lumpy (sales, contracts). */
	incomePattern: IncomePattern
	/** >=1 integer — periods between income events (1 = every period). */
	incomePeriod: number
	/** >=0 — units it wants to spend per period (targets come from partner prefs + `repeatShare`). */
	spendPerPeriod: number
	/** 0..1 — share of income held back. */
	savingShare: number
	/** 0..1 — share of spending to existing tally partners vs one-off (lift-found) payees. */
	repeatShare: number
	/** >=0 — typical size of one payment. */
	paymentSizeMean: number
	/** >=0 — spread of payment size. */
	paymentSizeSpread: number
	/** `credit` = spends before it earns; `debit` = earns before it spends. */
	timing: Timing
	/** This entity's own MyCHIPs-style lift policy — see root `docs/trading-variables.md`. */
	clearing: ClearingPolicy
	/** 0..1 — share of the time it is online. */
	availabilityShare: number
	/**
	 * Whether it votes its own lifts. Placeholder: graph-measured well-known-ness still drives voter
	 * nomination, and this field is not consumed until a later tier.
	 */
	voterRole: VoterRole
	/** Per-entity bad-actor setting (default `none`; wiring to fault injection is trading-run work). */
	hostility: Hostility
}

export type IncomePattern = 'steady' | 'lumpy'
export type Timing = 'credit' | 'debit'
export type VoterRole = 'self' | 'none'
export type Hostility = 'none' | 'refuser' | 'non-relayer' | 'deadbeat' | 'silent' | 'no-voter'

/**
 * One entity's own trading variables — the four MyCHIPs-style lift-policy numbers plus whether it relays
 * others' circular lifts. See the root `docs/trading-variables.md`; `reward`/`clutch` are parts-per-million
 * fee ratios and may be negative (a subsidy), so they are *not* required to be non-negative.
 */
export interface ClearingPolicy {
	/** Ideal balance to accumulate via lifts (>=0). */
	target: number
	/** Max balance it will accrue via lifts (>= `target`). */
	bound: number
	/** Fee ppm charged above `target` up to `bound`. */
	reward: number
	/** Fee ppm charged on drops. */
	clutch: number
	/** Whether it relays others' circular lifts for the margin. */
	joinsOthers: boolean
}

/** The allowed values of each enum property, used both as the type witnesses and by the validator. */
export const INCOME_PATTERNS: readonly IncomePattern[] = ['steady', 'lumpy']
export const TIMINGS: readonly Timing[] = ['credit', 'debit']
export const VOTER_ROLES: readonly VoterRole[] = ['self', 'none']
export const HOSTILITIES: readonly Hostility[] = ['none', 'refuser', 'non-relayer', 'deadbeat', 'silent', 'no-voter']
export const PARTNER_DIRECTIONS: readonly PartnerDirection[] = ['give', 'take', 'both']

/**
 * The neutral, no-op defaults for every economic field (a complete `EntityProperties` minus `profile`). A
 * profile that omits a field yields an entity with the default here, so the field contributes nothing to the
 * economy until a profile sets it. Adding a future property is therefore a one-line edit here plus one field
 * on {@link EntityProperties}; older files keep running unchanged.
 */
export const DEFAULT_PROPERTIES: Omit<EntityProperties, 'profile'> = {
	reach: 0.5,
	creditGiven: 0,
	creditTaken: 0,
	incomePerPeriod: 0,
	incomePattern: 'steady',
	incomePeriod: 1,
	spendPerPeriod: 0,
	savingShare: 0,
	repeatShare: 0,
	paymentSizeMean: 0,
	paymentSizeSpread: 0,
	timing: 'debit',
	clearing: { target: 0, bound: 0, reward: 0, clutch: 0, joinsOthers: false },
	availabilityShare: 1,
	voterRole: 'self',
	hostility: 'none',
}

/** An inclusive numeric range the generator draws uniformly from. A fixed value is `{ min: v, max: v }`. */
export interface Range {
	min: number
	max: number
}

/**
 * An enum property value in a profile: either one literal, or a weighted set drawn deterministically by the
 * generator (weights need not sum to 1 — each is a relative weight). An empty `weighted` list is invalid.
 */
export type Enum<T> = T | { weighted: WeightedChoice<T>[] }

/** One entry of a weighted enum: a value and its relative weight (must be `> 0`). */
export interface WeightedChoice<T> {
	value: T
	weight: number
}

/** `give` = value flows from this entity to the partner; `take` = from the partner; `both` = either way. */
export type PartnerDirection = 'give' | 'take' | 'both'

/**
 * A profile's preference for tallies with one other profile: how many, and which way value usually flows.
 * `connectedness` is **not** a stored property — a profile expresses "how many tallies" through these
 * counts, so the resulting degree is emergent.
 */
export interface PartnerPreference {
	/** The counterpart profile name. */
	withProfile: string
	/** How many tallies with that profile (drawn per entity, rounded to an integer). `min >= 0`. */
	count: Range
	/** Which way value flows — sets the stock/foil orientation of the generated tally in part 2. */
	direction: PartnerDirection
}

/** The per-property clearing ranges a profile may give (each optional; omitted ⇒ the neutral default). */
export interface ProfileClearingRanges {
	target?: Range
	bound?: Range
	reward?: Range
	clutch?: Range
	joinsOthers?: Enum<boolean>
}

/**
 * A profile's per-property ranges. Each numeric property is a {@link Range} drawn uniformly; each enum
 * property is one literal or a weighted set. A field omitted here takes its neutral default
 * ({@link DEFAULT_PROPERTIES}).
 */
export interface ProfileProperties {
	reach?: Range
	creditGiven?: Range
	creditTaken?: Range
	incomePerPeriod?: Range
	incomePattern?: Enum<IncomePattern>
	/** Drawn then rounded to an integer `>= 1` by the generator. */
	incomePeriod?: Range
	spendPerPeriod?: Range
	savingShare?: Range
	repeatShare?: Range
	paymentSizeMean?: Range
	paymentSizeSpread?: Range
	timing?: Enum<Timing>
	clearing?: ProfileClearingRanges
	availabilityShare?: Range
	voterRole?: Enum<VoterRole>
	hostility?: Enum<Hostility>
}

/** A profile file: a named kind of entity — per-property ranges plus its partner preferences. */
export interface Profile {
	name: string
	properties: ProfileProperties
	/** May be empty — an isolated / auto-trading profile that contributes no tallies. */
	partners: PartnerPreference[]
}

/** One line of a population mix: a profile name and its share of the population (`> 0`). */
export interface PopulationMixEntry {
	profile: string
	share: number
}

/** A population file: how many entities, and the mix of profiles they are drawn from. */
export interface Population {
	/** Positive integer. */
	size: number
	/** Non-empty; each `share > 0`; shares should sum to ~1 (within {@link MIX_SUM_TOLERANCE}). */
	mix: PopulationMixEntry[]
}

/**
 * How far a population mix's shares may stray from 1 and still be accepted (`abs(sum - 1) <= this`). A small
 * slack so hand-edited files with rounded shares (e.g. `0.999`) pass; a genuinely unbalanced mix (`0.9`)
 * fails with the actual sum reported.
 */
export const MIX_SUM_TOLERANCE = 0.001
