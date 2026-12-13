/**
 * The expressible settlement rule sets of the lift-algorithm catalog, transcribed faithfully from
 * `docs/lift-rules.md` § Appendix (A1–A10) and § Examples, in the same style as `examples.ts`.
 *
 * Each fixture is one *rendering* of a design. A rule set's CID is the hash of exactly these bytes,
 * so the CID *is* the name of this rendering, not of some platonic "true" design — the appendix is
 * the normative source and these objects carry it, field for field, with every inheritance and
 * construction choice noted in a comment. `catalog.test.ts` pins each fixture's CID and short name;
 * a change there renames the rule set in the wild and must be a conscious act (see that file).
 *
 * **Transcription rules used throughout (so the choices are auditable, not hidden):**
 * - The appendix shows "only the parts that differ from earlier entries". The baseline for the
 *   vote-counting family (A1/A2) is the ChipNet example (`chipnetRuleSet`); the baseline for the
 *   single-decider family (A4/A7) is payee-decides (A4). Fields the appendix does not restate are
 *   inherited from that baseline and the inheritance is called out at the field.
 * - `requires` tags are *not* written in the appendix for A1–A10. We use a minimal, documented set
 *   per design rather than invent capability tags; the CID would change if the developer prefers a
 *   different set, which is a documented rename, not a silent one.
 * - "report, do not decide" (`formal/findings/summary.md`): where the source leaves a genuine design
 *   choice open (e.g. whether A2's order-free constraint survives once an `order` is added), we take
 *   the most literal reading of the appendix and flag the tension in a comment and the review
 *   handoff — we never resolve it by quietly adding or dropping a field the appendix shows.
 */

import { app, intLit, param, sym, type Expr } from './expr.js'
import type { RuleSet } from './model.js'
import { chipnetRuleSet, leadingCandidateRuleSet, placeholderCid } from './examples.js'

/* ── small expression helpers (mirroring the appendix's condition vocabulary) ─────────── */

/** `and(a, b)` / `or(a, b)`. */
function and(a: Expr, b: Expr): Expr {
	return app('and', a, b)
}
function or(a: Expr, b: Expr): Expr {
	return app('or', a, b)
}

/** `all(fact, role)` / `any(fact, role)` — both arguments are bare symbols (roles, fact kinds). */
function all(fact: string, role: string): Expr {
	return app('all', sym(fact), sym(role))
}
function any(fact: string, role: string): Expr {
	return app('any', sym(fact), sym(role))
}

/** `present(fact(e))`, e.g. `present(release(e))`. */
function present(fact: string): Expr {
	return app('present', app(fact, sym('e')))
}

/** `state(x) = value`. */
function stateIs(x: Expr, value: string): Expr {
	return app('=', app('state', x), sym(value))
}

/** The payee-decides outcome conditions, shared by A4 and the A7 local lifts (the single-decider base). */
function payeeDecidesConditions(): Record<string, Expr> {
	return {
		// commit: and(all(promise, participant), any(vote.commit, payee))
		commit: and(all('promise', 'participant'), any('vote.commit', 'payee')),
		// void: any(vote.void, payee)
		void: any('vote.void', 'payee'),
	}
}

/* ── A1/A2: the vote-counting family (baseline: chipnetRuleSet) ─────────────────────────── */

/** `countx(fact, voter) >= need` — distinct signers excluding double signers, vs an int parameter. */
function countxAtLeast(fact: string, need: string): Expr {
	return app('>=', app('countx', sym(fact), param('voter')), param(need))
}

/** `commitNeed + voidNeed` (left-associated). */
function needSum(): Expr {
	return app('+', param('commitNeed'), param('voidNeed'))
}

/**
 * A1. Corrected majority (`docs/lift-rules.md` § Appendix A1): a refusal is grounds to vote void;
 * settle on a `countx` count that excludes double signers. Order-free — A1 explicitly has no
 * `order`, and its two constraints guarantee no single view supports both outcomes, so none is
 * needed. ChipNet is the stated baseline, so `requires`/`facts`/`rank`/the `voter`+`expiry` params
 * are inherited from it; A1 adds the two `int` needs and the two constraints.
 */
export const correctedMajorityRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'corrected-majority',
	requires: ['vote.count', 'refusal.voids'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void'],
	deciders: {
		conditions: {
			commit: and(all('promise', 'participant'), countxAtLeast('vote.commit', 'commitNeed')),
			void: countxAtLeast('vote.void', 'voidNeed'),
		},
		// No `order`: A1 is the order-free form.
	},
	rank: [{ else: true, then: 'lift-outcome' }],
	params: {
		voter: { type: 'member-set', scope: 'lift', from: 'originator' },
		expiry: { type: 'duration', scope: 'lift', from: 'originator' },
		commitNeed: { type: 'int', scope: 'lift', from: 'originator' },
		voidNeed: { type: 'int', scope: 'lift', from: 'originator' },
	},
	constraints: [
		// commitNeed + voidNeed > |voter|        (no single view holds both outcomes)
		app('>', needSum(), app('card', param('voter'))),
		// commitNeed + voidNeed <= |voter| + 1   (a full honest turnout always decides)
		app('<=', needSum(), app('+', app('card', param('voter')), intLit(1))),
	],
	prose: placeholderCid('corrected-majority prose contract'),
}

/**
 * A2. Commit wins (`docs/lift-rules.md` § Appendix A2): A1's conditions with `order: [commit, void]`
 * — "commit outranks void". Transcribed literally as "A1 + order" (the appendix restates only
 * `deciders`), so A1's constraints are inherited unchanged.
 *
 * NOTE: with A1's `commitNeed + voidNeed > |voter|` constraint in force, no single consistent view
 * can support both outcomes at once, so this `order` is inert in a single view — it breaks ties only
 * across views that hold different facts. The summary table's "a proven commit flips a provisional
 * void" reading would instead want that first constraint dropped. The appendix shows "as A1", so we
 * keep it and report the tension rather than deciding it (review handoff). Same for `voidWinsRuleSet`.
 */
export const commitWinsRuleSet: RuleSet = {
	...correctedMajorityRuleSet,
	label: 'commit-wins',
	deciders: {
		conditions: correctedMajorityRuleSet.deciders.conditions,
		order: ['commit', 'void'],
	},
	prose: placeholderCid('commit-wins prose contract'),
}

/**
 * A2 mirror. Void wins (`docs/lift-rules.md` § Appendix A2): `order: [void, commit]`. A duality
 * check, never proposed as a candidate; the fixture is a trivial order flip of commit-wins and is
 * cheap to pin. Same inherited-constraint tension as commit-wins (above).
 */
export const voidWinsRuleSet: RuleSet = {
	...correctedMajorityRuleSet,
	label: 'void-wins',
	deciders: {
		conditions: correctedMajorityRuleSet.deciders.conditions,
		order: ['void', 'commit'],
	},
	prose: placeholderCid('void-wins prose contract'),
}

/* ── A4: payee decides (the single-decider base) ────────────────────────────────────────── */

/**
 * A4. Payee decides (`docs/lift-rules.md` § Appendix A4): the payee is the only voter. Deciders
 * only — no licences, and "no clock voids the lift" means no rule mentions `after(expiry)`, so there
 * are no clock parameters either (`params` is empty: A4 declares none). Every tally takes the lift
 * outcome (`rank: [lift-outcome]`, inherited from the ChipNet rank form). `refuse` stays a fact: a
 * participant may still decline to join (`formal/findings/payee-decides.md` § 13.489, the
 * `PayeeHonestRefuse` config). This is the base the other single-decider designs build on, so it
 * carries no `base` of its own.
 */
export const payeeDecidesRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'payee-decides',
	requires: ['payee-decides'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void'],
	deciders: {
		conditions: payeeDecidesConditions(),
		// No `order`: A4 shows deciders only. A payee that equivocates is the recovery layer's
		// concern (the leading candidate), not bare A4's.
	},
	rank: [{ else: true, then: 'lift-outcome' }],
	params: {},
	prose: placeholderCid('payee-decides prose contract'),
}

/* ── A7: local lifts (payee decides + a release licence) ────────────────────────────────── */

/** `expiry + grace` — L0's flat release deadline (no per-position step, unlike the leading candidate). */
function flatReleaseDeadline(): Expr {
	return app('+', param('expiry'), param('grace'))
}

/** The `release(e)` / `committed` / else rank shared by both L0 fixtures: release outranks a late commit. */
function localLiftRank(): RuleSet['rank'] {
	return [
		{ if: present('release'), then: 'none' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	]
}

const localLiftParams: RuleSet['params'] = {
	expiry: { type: 'duration', scope: 'lift', from: 'originator' },
	grace: { type: 'duration', scope: 'node', from: 'each', default: 5000 },
}

/**
 * A7 L0. Local lift, two-party release (`docs/lift-rules.md` § Appendix A7, the `L0` block):
 * `release(e)` by `receiver(e)`, signer-only `expects: after(expiry + grace)` (the receiver agrees
 * time is up); release outranks a late commit. Built on payee-decides (A4) — deciders inherited —
 * with the `release` fact and licence added, and `grace` added to the clock. Unlike the leading
 * candidate (A8), A7 L0 as written puts **no** `position(e) > 0` guard on the release.
 */
export const localLiftL0RuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'local-lift-l0',
	requires: ['payee-decides'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', 'release'],
	deciders: { conditions: payeeDecidesConditions() },
	licences: {
		'release(e)': {
			by: app('receiver', sym('e')),
			// Signer-only: the receiver agrees the lift's time is up before releasing.
			expects: app('after', flatReleaseDeadline()),
		},
	},
	rank: localLiftRank(),
	params: localLiftParams,
	prose: placeholderCid('local-lift-l0 prose contract'),
}

/**
 * A7 L0 + SeekFirst (`docs/lift-rules.md` § Appendix A7): L0 plus the extra `expects` clause "my own
 * give is released or committed" — the receiver seeks a resolution toward the payee before releasing.
 * Only the `release(e).expects` differs from `localLiftL0RuleSet`; `give`/`self`/`state` are the
 * accessor terms the shipped `leadingCandidateRuleSet` already relies on (so, in today's draft language here).
 */
export const localLiftL0SeekFirstRuleSet: RuleSet = {
	...localLiftL0RuleSet,
	label: 'local-lift-l0-seek-first',
	licences: {
		'release(e)': {
			by: app('receiver', sym('e')),
			// and(after(expiry + grace), or(my give released, my give committed))
			expects: and(
				app('after', flatReleaseDeadline()),
				or(stateIs(app('give', sym('self')), 'released'), stateIs(app('give', sym('self')), 'committed')),
			),
		},
	},
	prose: placeholderCid('local-lift-l0-seek-first prose contract'),
}

/* ── Candidate C: repairable release (the leading mix under the repair ranking) ─────────── */

/**
 * Repairable release (`formal/findings/leading-mix.md` § The leading mix under the repair ranking
 * (13.606)): the leading candidate (A8 / `leadingCandidateRuleSet`), but a late commit proof
 * outranks an earlier release — the receiver of a released tally that later holds the deciding commit
 * proof signs a `reassert` chit, reviving the original lift chit.
 *
 * **Why this fixture exists (vocab-0 decision, per the ticket).** The only (new) term the appendix's
 * `reassert` licence needs is `commit-proof` (gap §6, "shorthand for the lift's commit condition held
 * in full"). We expand it inline as the deciders' own commit condition
 * (`and(all(promise, participant), any(vote.commit, payee))`), exactly as the ticket authorises — so
 * the design *is* expressible in today's draft language and gets a fixture. The licence shape follows A6's
 * `reassert(e): { by: …, requires: and(present(<released>), holds(self, commit-proof)) }`, with A6's
 * `either(e)` replaced by A7/A8's `receiver(e)` and `timeout(e)` by `release(e)`.
 *
 * **Construction choices (developer owns the final-vs-repair design; `docs/lift-rules.md` § Open):**
 * - Built as the minimal delta on the final-ranking leading candidate: add the `reassert` fact and
 *   licence, and insert `present(reassert(e)) -> value` into `rank` **above** the release rule and
 *   **below** the recovery `reverse` rule (a reverse outranks a reassert —
 *   `leading-mix.md` § 13.606, "the reverse outranks, BalA gives none").
 * - The leading candidate's `release(e).requires: position(e) > 0` (the payee may not release its own
 *   tally) is **kept**. This is the "barred" repairable variant; `leading-mix.md` § 13.6335 notes
 *   barring the payee's self-release closes the timely self-reassert window. Whether the bar stays
 *   under repair is a developer choice; dropping it would change the CID (documented rename).
 */
export const repairableReleaseRuleSet: RuleSet = {
	...leadingCandidateRuleSet,
	label: 'repairable-release',
	facts: [...leadingCandidateRuleSet.facts, 'reassert'],
	licences: {
		...leadingCandidateRuleSet.licences,
		'reassert(e)': {
			by: app('receiver', sym('e')),
			// and(present(release(e)), holds(self, <commit-proof expanded inline>))
			requires: and(
				present('release'),
				app('holds', sym('self'), and(all('promise', 'participant'), any('vote.commit', 'payee'))),
			),
		},
	},
	rank: [
		{ if: present('reverse'), then: 'none' },
		{ if: present('reassert'), then: 'value' }, // a late commit proof revives the released tally
		{ if: present('release'), then: 'none' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	prose: placeholderCid('repairable-release prose contract'),
	checked: [placeholderCid('repairable-release formal findings')],
}

/* ── the registry ───────────────────────────────────────────────────────────────────────── */

/**
 * Every fixture-backed catalog entry slug → its `RuleSet`. The two worked examples are re-exported
 * from `examples.ts` (never redefined — their CIDs are pinned in `encode.test.ts`/`short-name.test.ts`
 * and must not diverge). This is the one place the whole fixture set is reachable from.
 */
export const catalogFixtures: Record<string, RuleSet> = {
	'chipnet-today': chipnetRuleSet, // ChipNet order-free (A9 / § Examples) — the rule that ships today
	'leading-mix-final': leadingCandidateRuleSet, // leading mix, final ranking (A8 / § Examples)
	'corrected-majority': correctedMajorityRuleSet,
	'commit-wins': commitWinsRuleSet,
	'void-wins': voidWinsRuleSet,
	'payee-decides': payeeDecidesRuleSet,
	'local-lift-l0': localLiftL0RuleSet,
	'local-lift-l0-seek-first': localLiftL0SeekFirstRuleSet,
	'repairable-release': repairableReleaseRuleSet,
}
