/**
 * The typed model of a lift rule set — the small machine-readable document, defined in
 * `docs/lift-rules.md` § The rule set document, whose content hash (CID) is its only name. This
 * module only **carries** the document faithfully; what the fields mean is the doc's job, and
 * checking parameter *values* against it is the next ticket's (`tallynet-rule-set-value-validation`).
 *
 * Conventions this model fixes (the encoder relies on them):
 * - All numbers are plain integers (`number`, never `bigint`, never a float — fractions go through
 *   ratios). Durations are integer milliseconds.
 * - Fields typed `string` that name another document (`prose`, `supersedes`, entries of `checked`)
 *   hold CID strings, normalised by `canonicalize` to their canonical text form.
 * - Which lists are **sets** (sorted + de-duped at canonicalisation) vs **ordered** (semantic
 *   order, never touched) is marked per field below.
 */

import type { Expr } from './expr.js'

/** The scalar parameter types of the draft language (`docs/lift-rules.md` § Parameters). */
export type ScalarType = 'int' | 'ratio' | 'duration' | 'member-set' | 'bool'

/** A parameter's type: a scalar, or an enumeration listing its allowed symbols (a set). */
export type ParamType = ScalarType | { enum: string[] }

/** One inclusive range bound: `int`/`duration` → integer; `ratio` → `[num, den]`. */
export type RangeBound = number | [number, number]

/** A parameter's default value; `member-set` → `string[]`, enum → one of its symbols. */
export type ParamValue = number | [number, number] | boolean | string | string[]

/** One declared parameter. Values come from outside the hash; only the declaration is here. */
export interface ParamDecl {
	type: ParamType
	/** `lift`: one value per lift; `hop`: one per tally; `node`: each member's own, unsigned. */
	scope: 'lift' | 'hop' | 'node'
	/** Who supplies the value: the originator proposes, or each member supplies its own. */
	from: 'originator' | 'each'
	/** Inclusive bounds on what a proposer may choose. */
	range?: [RangeBound, RangeBound]
	default?: ParamValue
}

/**
 * Who decides the lift outcome, and by what counts. On the wire this is a flat map of
 * outcome → condition plus an optional `order` key, so **`order` is a reserved outcome name** —
 * a rule set that declares an outcome called `order` is rejected.
 */
export interface Deciders {
	/** Outcome name → the condition under which that outcome holds, e.g. `{ void: …, commit: … }`. */
	conditions: Record<string, Expr>
	/** Tie-break order among outcome names when several conditions hold. ORDERED — semantic. */
	order?: string[]
}

/** Who may sign one tally-level fact, and when (`docs/lift-rules.md` § Vocabulary). */
export interface Licence {
	/** Who may sign, e.g. `receiver(e)`. */
	by: Expr
	/** Which key class signs: the node's everyday key, or a key the person keeps apart. Default `'routine'` (omitted when canonical). */
	key?: 'routine' | 'high'
	/** `true` if the step is a person's choice: the engine never signs it on its own. Default `false` (omitted when canonical). */
	human?: boolean
	/** Validator-checked: signed facts that must be present in the set. */
	requires?: Expr
	/** Signer-only conditions (own clock, own risk). Carried in the hash but NEVER evaluated by a validator. */
	expects?: Expr
}

/**
 * The optional extras a map-form `facts` entry adds to one fact kind (`docs/lift-rules.md` § Facts):
 * `extends` chains the fact to its predecessor (e.g. `link(i)` extends `link(i-1)`), `names` marks
 * an information-only member name that no condition may read.
 */
export interface FactExtras {
	/** The fact this one extends (carries its hash), e.g. `"link(i-1)"`. */
	extends?: string
	/** The fact names a member; shown to people, never read by any condition. */
	names?: 'member'
}

/** The map form of a `facts` entry: exactly one key — the fact name — mapping to its extras. */
export type FactMap = Record<string, FactExtras>

/**
 * One `facts` entry: the bare fact-name string, or the single-key map form when the fact carries
 * `extends`/`names` (e.g. `{ "link(i)": { extends: "link(i-1)" } }`). A map entry with no extras
 * canonicalises back to the bare string, so the wire form of a plain fact never changes.
 */
export type FactEntry = string | FactMap

/**
 * One "if condition, then value" rule of the `rank` list; the first match wins, so the list is
 * ORDERED and never reordered. `then` is a value symbol: `value`, `none`, `void`, `lift-outcome`, …
 * The catch-all is `{ else: true, then }` (the doc's bare `rank: [lift-outcome]` is modelled as a
 * single catch-all `{ else: true, then: 'lift-outcome' }`).
 *
 * `agreed: true` tags an outcome the parties signed to together (`docs/lift-rules.md` § Conflicts
 * and alarms): a later double-signature proof raises an alarm instead of changing the value. Only
 * an `if` rule carries it (an agreed outcome always has a condition); absent/false are the same
 * (omitted when canonical).
 */
export type RankRule =
	| { if: Expr; then: string; agreed?: boolean }
	| { else: true; then: string }

/** A lift rule set (`docs/lift-rules.md` § The rule set document). Its CID is its name. */
export interface RuleSet {
	/** The rule-set language version, e.g. `"tallynet.rules/0"`. */
	language: string
	/** Building blocks a node must implement to take part. SET. */
	requires: string[]
	/** Building blocks a node may ignore if unknown. SET. */
	optional?: string[]
	/** The kinds of signed fact the lift uses; keyed by fact name. SET (sorted/de-duped by fact key). */
	facts: FactEntry[]
	deciders: Deciders
	/**
	 * Fact name → who may sign it and when. A list means **any one** of its licences authorises the
	 * fact (the "also:" shape of `docs/lift-rules.md` A7 L1). The list is a SET (sorted by canonical
	 * bytes, de-duped); a one-element list canonicalises to the bare licence.
	 */
	licences?: Record<string, Licence | Licence[]>
	/**
	 * Unordered pairs of fact names no one may sign both of (`docs/lift-rules.md` § Conflicts and
	 * alarms). SET of SETs: each pair sorted within itself, the list sorted by canonical bytes and
	 * de-duped. The vote pair (`vote.commit`, `vote.void`) is always implicitly a pair.
	 */
	conflicts?: [string, string][]
	/** Ordered "if condition, then value" rules; first match wins. ORDERED — never reordered. */
	rank: RankRule[]
	params: Record<string, ParamDecl>
	/** Conditions the parameter values must satisfy together. SET (sorted by canonical bytes). */
	constraints?: Expr[]
	/** Declared maximum times (parameterized), e.g. `{ 'answer(e)': expiry + grace + … }`. */
	limits?: Record<string, Expr>
	/**
	 * The condition a node waits for before acting on the outside world (shipping goods, freeing
	 * held credit). Advice to engines and apps — no validator ever evaluates it.
	 */
	ship?: Expr
	/** CID string of the Stroc lift contract. Normalised. */
	prose: string
	/** CID strings of formal specs/findings this rule set was checked against. SET. */
	checked?: string[]
	/** CID string of the rule set this one revises (lineage, not authority). */
	supersedes?: string
	/** A human hint; not a name, carries no authority. */
	label?: string
}
