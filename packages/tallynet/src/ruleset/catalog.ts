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
import type { Licence, RuleSet } from './model.js'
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

/** `count(fact, voter) >= need` — distinct voters who signed `fact`, vs an int parameter. */
function countAtLeast(fact: string, need: string): Expr {
	return app('>=', app('count', sym(fact), param('voter')), param(need))
}

/** `commitNeed + voidNeed` (left-associated). */
function needSum(): Expr {
	return app('+', param('commitNeed'), param('voidNeed'))
}

/** `|voter| + equivocators` — the voters plus the declared tolerance of two-way voters. */
function votersPlusTolerance(): Expr {
	return app('+', app('card', param('voter')), param('equivocators'))
}

/**
 * A1. Corrected majority (`docs/lift-rules.md` § Appendix A1): a refusal is grounds to vote void;
 * settle on a plain `count` of voters, made quorum-safe for a declared number of two-way voters
 * (`equivocators`, the tolerance `f`). A two-way voter counts on both sides, so the counts only grow
 * as facts arrive; the needs' sum is pinned to exactly `|voter| + f + 1` — more than `|voter| + f`
 * (no two views hold opposite outcomes unless more than `f` voters signed both ways:
 * `formal/findings/voting-rules.md` § 13.41 bound 2) and no more, so `f` is the whole tolerance the
 * needs buy, and at `f = 0` a full honest turnout always decides (bound 3). Order-free — A1
 * explicitly has no `order`. ChipNet is the stated baseline, so `requires`/`facts`/`rank`/the
 * `voter`+`expiry` params are inherited from it; A1 adds the two `int` needs, `equivocators` and the
 * three constraints.
 */
export const correctedMajorityRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'corrected-majority',
	requires: ['vote.count', 'refusal.voids'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void'],
	deciders: {
		conditions: {
			commit: and(all('promise', 'participant'), countAtLeast('vote.commit', 'commitNeed')),
			void: countAtLeast('vote.void', 'voidNeed'),
		},
		// No `order`: A1 is the order-free form.
	},
	rank: [{ else: true, then: 'lift-outcome' }],
	params: {
		voter: { type: 'member-set', scope: 'lift', from: 'originator' },
		expiry: { type: 'duration', scope: 'lift', from: 'originator' },
		commitNeed: { type: 'int', scope: 'lift', from: 'originator' },
		voidNeed: { type: 'int', scope: 'lift', from: 'originator' },
		equivocators: { type: 'int', scope: 'lift', from: 'originator', default: 0 },
	},
	constraints: [
		// commitNeed + voidNeed > |voter| + equivocators       (quorum safety within the tolerance)
		app('>', needSum(), votersPlusTolerance()),
		// commitNeed + voidNeed <= |voter| + equivocators + 1  (no slack beyond f; at f = 0 a full honest turnout decides)
		app('<=', needSum(), app('+', votersPlusTolerance(), intLit(1))),
		// equivocators >= 0                                    (a negative tolerance would loosen the bound)
		app('>=', param('equivocators'), intLit(0)),
	],
	prose: placeholderCid('corrected-majority prose contract'),
}

/**
 * A2. Commit wins (`docs/lift-rules.md` § Appendix A2): A1's conditions with `order: [commit, void]`
 * — "commit outranks void". Transcribed literally as "A1 + order" (the appendix restates only
 * `deciders`), so A1's constraints are inherited unchanged.
 *
 * NOTE: with A1's `commitNeed + voidNeed > |voter| + equivocators` constraint in force, no single
 * view can support both outcomes at once while at most `equivocators` voters signed both ways, so
 * this `order` is inert in a single view within that tolerance — it breaks ties only past it. The
 * summary table's "a proven commit flips a provisional void" reading would instead want that first
 * constraint dropped. The appendix shows "as A1", so we keep it and report the tension rather than
 * deciding it (review handoff). Same for `voidWinsRuleSet`.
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
 * A4 + A3's unwind. Payee decides (`docs/lift-rules.md` § Appendix A4), **with the recovery layer
 * the shortlist's candidate A was actually measured with** (`formal/findings/payee-decides.md`, the
 * `PayeeEquiv` config; the unwind is A3's, specialised to the sole voter). Deciders only at the
 * vote — "no clock voids the lift" means no rule mentions `after(expiry)`, so there are no clock
 * parameters either (`params` is empty: A4 declares none) — plus the one tally-level recovery: a
 * giver holding proof the payee signed **both** votes may reverse its tally, and a reversed tally
 * takes `none`. `refuse` stays a fact: a participant may still decline to join (§ 13.489, the
 * `PayeeHonestRefuse` config). This is the base the other single-decider designs build on, so it
 * carries no `base` of its own.
 *
 * Construction choices: `requires` stays the inherited `['payee-decides']` — the appendix writes no
 * capability tag for A4's unwind, and adding one (e.g. `recovery.double-sign`) would be a documented
 * rename the developer may still choose. This fixture's CID intentionally differs from the earlier
 * bare-A4 pin (`tr0:psad-kbea`): adding the measured unwind is a conscious rename of a draft.
 */
export const payeeDecidesRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'payee-decides',
	requires: ['payee-decides'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', 'reverse'],
	deciders: {
		conditions: payeeDecidesConditions(),
		// No `order`: A4 shows deciders only. A payee that equivocates is handled by the tally-level
		// reverse below, not by a tie-break.
	},
	licences: {
		'reverse(e)': {
			by: app('giver', sym('e')),
			// holds(giver(e), double(payee, vote)) — the same proof shape as the leading candidate's.
			requires: app('holds', app('giver', sym('e')), app('double', sym('payee'), sym('vote'))),
		},
	},
	rank: [
		{ if: present('reverse'), then: 'none' },
		{ else: true, then: 'lift-outcome' },
	],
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
			// and(after(expiry + grace), or(my give carries a release, my give committed))
			expects: and(
				app('after', flatReleaseDeadline()),
				or(app('present', app('release', app('give', sym('self')))), stateIs(app('give', sym('self')), 'committed')),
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

/* ── shared accessors for the fixtures below ───────────────────────────────────────────── */

/** `giver(e)` — the tally's giver. */
function giverE(): Expr {
	return app('giver', sym('e'))
}

/** `partners(e)` — both partners of the tally (the encoding `docs/rule-language.md` § Settled encodings fixes for A6's `either(e)`). */
function partnersE(): Expr {
	return app('partners', sym('e'))
}

/** `decided(outcome)` — the lift's deciders reached this outcome. */
function decided(outcome: string): Expr {
	return app('decided', sym(outcome))
}

/* ── A7: local lifts, L1/L2 (carried release and the payer confirmation) ─────────────────── */

/**
 * A7 L1. Local lift, carried release (`docs/lift-rules.md` § Appendix A7, the `L1` block): L0's
 * two-party release **plus** the giver-only carry — a giver whose own receive-tally is released may
 * release its give-tally alone. `release(e)` becomes a **two-licence list** (the "also:" shape the
 * model documents): L0's receiver licence is kept verbatim, and the carry licence is added. The
 * carry's requires uses `receive(member)` and the nested fact reference `release(<tally>)` from
 * `docs/rule-language.md` § Settled encodings: holds(giver(e), release(receive(giver(e)))).
 * Everything else (facts, deciders, rank, params, requires) is inherited from L0 unchanged.
 */
export const localLiftL1RuleSet: RuleSet = {
	...localLiftL0RuleSet,
	label: 'local-lift-l1',
	licences: {
		'release(e)': [
			{
				// L0's two-party release, unchanged.
				by: app('receiver', sym('e')),
				expects: app('after', flatReleaseDeadline()),
			},
			{
				// The carry: the giver alone, once the tally where it receives is itself released.
				by: giverE(),
				requires: app('holds', giverE(), app('release', app('receive', giverE()))),
			},
		],
	},
	prose: placeholderCid('local-lift-l1 prose contract'),
}

/** The payer's information-only confirmation licence, shared by L2a/L2b and the partition unwind. */
function confirmLicence(): RuleSet['licences'] {
	return {
		confirm: {
			by: sym('payer'),
			// state(give(payer)) = committed — the payer attests only its own give.
			requires: stateIs(app('give', sym('payer')), 'committed'),
			// "no release on my give" (`docs/lift-rules.md` § Appendix A7 L2a: confirm.expects). The
			// partition-unwind findings doc folds this same condition into `requires`
			// (and(state(give(payer)) = committed, no release on give(payer))), but it is placed in
			// `expects` here for both families: the language tests absence only in `expects`, never in
			// a validated `requires` slot.
			expects: app('not', app('present', app('release', app('give', sym('payer'))))),
		},
	}
}

/**
 * A7 L2a. Local lift, payer confirmation — confirmation wins (`docs/lift-rules.md` § Appendix A7,
 * the `L2a` block): L1 plus the payer's `confirm` and the receiver's confirmation-licensed
 * `reassert`. When a confirmation meets a release on the same tally the confirmation wins: rank is
 * confirmation › release › commit (`present(reassert(e)) -> value` **above** the release rule).
 * The reassert's requires chains three held facts — written as one 3-ary `and`, matching the
 * appendix's single conjunction rather than a nesting choice the appendix does not show.
 */
export const localLiftL2aRuleSet: RuleSet = {
	...localLiftL1RuleSet,
	label: 'local-lift-l2a',
	facts: [...localLiftL1RuleSet.facts, 'confirm', 'reassert'],
	licences: {
		...localLiftL1RuleSet.licences,
		...confirmLicence(),
		'reassert(e)': {
			by: app('receiver', sym('e')),
			// and(holds(receiver(e), confirm), state(e) = committed, present(release(e)))
			requires: app(
				'and',
				app('holds', app('receiver', sym('e')), sym('confirm')), // confirm is lift-scoped: a bare sym
				stateIs(sym('e'), 'committed'),
				present('release'),
			),
		},
	},
	rank: [
		{ if: present('reassert'), then: 'value' }, // the confirmation-backed reassert outranks …
		{ if: present('release'), then: 'none' }, // … the release, which still outranks …
		{ if: stateIs(sym('e'), 'committed'), then: 'value' }, // … a bare late commit.
		{ else: true, then: 'none' },
	],
	prose: placeholderCid('local-lift-l2a prose contract'),
}

/**
 * A7 L2b. Local lift, confirm as information (`docs/lift-rules.md` § Appendix A7, the `L2b` block):
 * L1 plus the same payer `confirm` licence as L2a, but **no** reassert and the L1 rank unchanged —
 * the release wins and the confirmation carries no weight in the outcome. L2a and L2b price the one
 * clash (a confirmation meeting a release) both ways; only the reassert machinery separates them.
 */
export const localLiftL2bRuleSet: RuleSet = {
	...localLiftL1RuleSet,
	label: 'local-lift-l2b',
	facts: [...localLiftL1RuleSet.facts, 'confirm'],
	licences: {
		...localLiftL1RuleSet.licences,
		...confirmLicence(),
	},
	// rank inherited from L1 (localLiftRank()): release › commit — the confirmation changes nothing.
	prose: placeholderCid('local-lift-l2b prose contract'),
}

/* ── the partition-unwind family (base: release as written = leadingCandidateRuleSet) ────── */

/** `or(present(release(<tally>)), present(reverse(<tally>)))` — the unwind trigger on a neighbour tally. */
function releasedOrReversed(tally: Expr): Expr {
	return or(app('present', app('release', tally)), app('present', app('reverse', tally)))
}

/**
 * Partition unwind (`formal/findings/partition-unwind.md` § 13.64; catalog `partition-unwind`):
 * release as written (the leading candidate) with the reverse re-licensed on the **neighbour's tally
 * state** — when the tally one step toward the payer (`prev(e)`) is released or already reversed,
 * this tally may be reversed too — plus the payer's information-only `confirm`. The rank is the
 * base's unchanged: its `present(reverse(e)) -> none` already sits above the commit rule, which is
 * exactly where the design wants the unwind.
 *
 * Construction choice: this reverse is neighbour-state-licensed, not double-signature-licensed, so
 * the base's `recovery.double-sign` requires-tag is replaced with `unwind.neighbour-state` (a
 * documented minimal tag, not an appendix term — renaming it is a documented rename).
 */
export const partitionUnwindRuleSet: RuleSet = {
	...leadingCandidateRuleSet,
	label: 'partition-unwind',
	requires: ['payee-decides', 'release.seek-then-sign', 'unwind.neighbour-state', 'chit.carries-proof'],
	facts: [...leadingCandidateRuleSet.facts, 'confirm'],
	licences: {
		...leadingCandidateRuleSet.licences,
		...confirmLicence(), // info-only: no rank rule reads it; the payee's app reads it (node policy)
		'reverse(e)': {
			by: giverE(),
			// or(present(release(prev(e))), present(reverse(prev(e)))) — the wave runs payee-ward only.
			requires: releasedOrReversed(app('prev', sym('e'))),
		},
	},
	prose: placeholderCid('partition-unwind prose contract'),
	checked: [placeholderCid('partition-unwind formal findings')],
}

/**
 * Two-way unwind (catalog `two-way-unwind`; unexplored — argued, never modelled, and this fixture
 * says so): the partition unwind with the payer-ward arm added. `reverse(e).requires` becomes a
 * 3-ary `or` whose first argument is the whole prev-arm expression —
 * or(<prev arm>, present(release(next(e))), present(reverse(next(e)))). (The design ticket wrote the
 * arms as state comparisons; `state(…)` is now the lift's decision only, so the tally facts are
 * tested with `present(…)` — same meaning.) Everything else is inherited from the partition unwind
 * unchanged.
 */
export const twoWayUnwindRuleSet: RuleSet = {
	...partitionUnwindRuleSet,
	label: 'two-way-unwind',
	licences: {
		...partitionUnwindRuleSet.licences,
		'reverse(e)': {
			by: giverE(),
			requires: app(
				'or',
				releasedOrReversed(app('prev', sym('e'))),
				app('present', app('release', app('next', sym('e')))),
				app('present', app('reverse', app('next', sym('e')))),
			),
		},
	},
	prose: placeholderCid('two-way-unwind prose contract'),
	checked: [placeholderCid('two-way-unwind formal findings')],
}

/**
 * Payer-signed release request (catalog `payer-release-request`; unexplored — argued, never
 * modelled): the partition unwind with every release gated on a lift-scoped `release-request` fact
 * only the payer may sign, so every unwind seeds at the payer's give. The (single) `release(e)`
 * licence keeps the base's position guard and gains the gate:
 * and(position(e) > 0, present(release-request)) — a lift-scoped fact is a bare sym inside
 * `present`. The base's signer-only `expects` is kept unchanged.
 */
export const payerReleaseRequestRuleSet: RuleSet = {
	...partitionUnwindRuleSet,
	label: 'payer-release-request',
	facts: [...partitionUnwindRuleSet.facts, 'release-request'],
	licences: {
		...partitionUnwindRuleSet.licences,
		'release-request': { by: sym('payer') },
		'release(e)': {
			by: app('receiver', sym('e')),
			requires: and(
				app('>', app('position', sym('e')), intLit(0)), // the base's guard, kept
				app('present', sym('release-request')), // the payer's gate
			),
			// The base's seek-then-sign expects, inherited verbatim (same object as the leading candidate's).
			expects: (leadingCandidateRuleSet.licences!['release(e)'] as Licence).expects,
		},
	},
	prose: placeholderCid('payer-release-request prose contract'),
	checked: [placeholderCid('payer-release-request formal findings')],
}

/**
 * Two-signed reversal (catalog `two-signed-reversal`; unexplored — argued, never modelled): the
 * partition unwind with the reversal co-signed by **both** endpoints — finality by agreement, the
 * secession supersession shape applied to the unwind. `reverse(e)` needs no `requires` (the
 * agreement is the licence), and the rank keys on the complete pair: all(reverse(e), partners(e)).
 * Not tagged `agreed`: the ticket reserves the tag for the escalation ladder and the closed step
 * (whether a co-signed reversal should carry it is the shared finality-tag question — reported, not
 * decided). The base's neighbour-state tag no longer describes the licence, so `requires` swaps it
 * for `unwind.two-signed` (documented minimal tag).
 */
export const twoSignedReversalRuleSet: RuleSet = {
	...partitionUnwindRuleSet,
	label: 'two-signed-reversal',
	requires: ['payee-decides', 'release.seek-then-sign', 'unwind.two-signed', 'chit.carries-proof'],
	licences: {
		...partitionUnwindRuleSet.licences,
		'reverse(e)': { by: partnersE() },
	},
	rank: [
		{ if: app('all', app('reverse', sym('e')), partnersE()), then: 'none' }, // both signed: final by agreement
		{ if: present('release'), then: 'none' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	prose: placeholderCid('two-signed-reversal prose contract'),
	checked: [placeholderCid('two-signed-reversal formal findings')],
}

/* ── A6: silence (timeout and reassert) ──────────────────────────────────────────────────── */

/**
 * A6. Silence (`docs/lift-rules.md` § Appendix A6; catalog `silence`): past its own deadline a giver
 * may attach a provisional `timeout`; a late real commit re-takes the value through `reassert`,
 * signed by **either** partner — encoded as `partners(e)` per `docs/rule-language.md` § Settled
 * encodings (A6's `either(e)` is that term). Deciders are the single-decider family's
 * (`payeeDecidesConditions()`: A6 shows only its deltas); the clock params take the same shapes as
 * the local lifts'. The per-party overlift cap (gap 3) is cross-tally state no lift rule set can
 * enforce, so it is **declared, not encoded**: `requires: [..., 'capacity.cap']`.
 */
export const silenceRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'silence',
	requires: ['payee-decides', 'capacity.cap'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', 'timeout', 'reassert'],
	deciders: { conditions: payeeDecidesConditions() },
	licences: {
		'timeout(e)': {
			by: giverE(),
			// Signer-only: and(after(expiry + grace), state(give(self)) = pending) — "my own give is
			// still pending" is the § 6 reading of the appendix's wording.
			expects: and(app('after', flatReleaseDeadline()), stateIs(app('give', sym('self')), 'pending')),
		},
		'reassert(e)': {
			by: partnersE(),
			// and(present(timeout(e)), holds(self, decided(commit))) — every reassert is backed by the
			// real commit decision, so a timeout is only ever provisional.
			requires: and(present('timeout'), app('holds', sym('self'), decided('commit'))),
		},
	},
	rank: [
		{ if: present('reassert'), then: 'value' }, // a late commit always un-does a premature timeout
		{ if: present('timeout'), then: 'none' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	params: localLiftParams, // expiry + grace, the same shapes as the local lifts
	prose: placeholderCid('silence prose contract'),
}

/* ── A3: recovery — three rule sets, not one knob ────────────────────────────────────────── */

/**
 * The shared core of the three recovery licences (`docs/lift-rules.md` § Appendix A3, using the
 * `seat`/`anchor`/`exists` encodings of `docs/rule-language.md` § Settled encodings):
 * exists x in voter: and(holds(giver(e), double(x, vote)), seat(giver(e)) > anchor(x)) — some voter
 * x provably double-signed, and this tally's giver sits on the payer side of the boundary x sets.
 * `body` lets the submajority variant add its third conjunct inside the quantifier.
 */
function recoveryExists(body: (core: Expr[]) => Expr): Expr {
	const core = [
		app('holds', giverE(), app('double', sym('x'), sym('vote'))),
		app('>', app('seat', giverE()), app('anchor', sym('x'))),
	]
	return app('exists', sym('x'), param('voter'), body(core))
}

/**
 * The parts all three recovery fixtures share: commit wins (A2) as the base, the `reverse` fact,
 * and A3's rank — a reversed tally takes none, a committed one value, every other none (replacing
 * the base's bare lift-outcome catch-all: A3 ranks per tally). A3's `proof` enum parameter from the
 * findings sweep is deliberately **not** encoded — the proof-strength options are different safety
 * classes, so each is its own rule set with its own hash (`docs/lift-rules.md` § Gaps, item 5;
 * `catalog/recovery.md`). The requires-tags follow the leading candidate's
 * (`recovery.double-sign` + `chit.carries-proof` — the independent audit's "a reversal chit must
 * carry its proof" precondition is the latter).
 */
function recoveryBase(label: string, reverseRequires: Expr): RuleSet {
	return {
		...commitWinsRuleSet,
		label,
		requires: [...commitWinsRuleSet.requires, 'recovery.double-sign', 'chit.carries-proof'],
		facts: [...commitWinsRuleSet.facts, 'reverse'],
		licences: {
			'reverse(e)': { by: giverE(), requires: reverseRequires },
		},
		rank: [
			{ if: present('reverse'), then: 'none' },
			{ if: stateIs(sym('e'), 'committed'), then: 'value' },
			{ else: true, then: 'none' },
		],
		prose: placeholderCid(`${label} prose contract`),
	}
}

/**
 * A3, `equiv-any` (catalog `recovery-equiv-any`): any one double vote licenses the reversal —
 * maximal repair, monotone, at the cost of the sound-undo (a late double vote can reverse a lift
 * whose quorum stood on honest votes alone).
 */
export const recoveryEquivAnyRuleSet: RuleSet = recoveryBase(
	'recovery-equiv-any',
	recoveryExists(([holdsDouble, payerSide]) => and(holdsDouble, payerSide)),
)

/**
 * A3, `equiv-submajority` (catalog `recovery-equiv-submajority`): the double vote licenses a
 * reversal only if it was **pivotal in the attacher's own view**. That predicate ("removing this
 * vote would undo my commit count") has no grounded encoding in today's vocabulary, so it is carried
 * as the opaque op `pivotal(x)` — documented here as the catalog's **least-grounded encoding**
 * (flagged in the review handoff; renaming the op is a documented rename). Written as one 3-ary
 * `and` inside the quantifier.
 */
export const recoveryEquivSubmajorityRuleSet: RuleSet = recoveryBase(
	'recovery-equiv-submajority',
	recoveryExists(([holdsDouble, payerSide]) => app('and', holdsDouble, payerSide, app('pivotal', sym('x')))),
)

/**
 * A3, `void-set` (catalog `recovery-void-set`): the positioned double voter (the boundary) **plus**
 * a deciding void count (the licence) — and(<the equiv-any exists>, decided(void)). Monotone,
 * blocks the sound-undo at exclusive counts, weakest repair.
 */
export const recoveryVoidSetRuleSet: RuleSet = recoveryBase(
	'recovery-void-set',
	and(
		recoveryExists(([holdsDouble, payerSide]) => and(holdsDouble, payerSide)),
		decided('void'),
	),
)

/* ── A5: payee + timekeeper referee (order-free form) ────────────────────────────────────── */

/**
 * A5. Payee + timekeeper referee (`docs/lift-rules.md` § Appendix A5; catalog
 * `payee-timekeeper-referee`): payee decides, plus a referee that can **end** a hanging lift but
 * never decide one. Encoded in the **order-free form** (`formal/findings/payee-decides.md` § 13.61)
 * — the reversal licence keys on `expired` alone, never testing a receipt's absence, which closes
 * the frozen-wave theft by construction. Built on the (unwind-carrying) payee-decides base; the
 * licences and rank are replaced wholesale and the one clock param is `expiry`.
 *
 * Fuzzy encodings, flagged for review:
 * - `receipt.requires`: holds(referee, by(vote.commit, payee)) — `by(fact, member)` reads "that
 *   member's signed fact", a settled accessor.
 * - `expired.expects`: "having signed no receipt" has no settled encoding; carried as
 *   and(after(expiry), not(present(receipt))) — absence and `not` are legal in `expects` only.
 * - rank rule 1 is the recovery **against the nominator** of a double-signing referee, encoded
 *   A3-shaped so `seat`/`anchor` ride it; the charge-back's *effect* on the nominator is unmodelled
 *   (a tripwire, noted in the entry file).
 */
export const payeeTimekeeperRefereeRuleSet: RuleSet = {
	...payeeDecidesRuleSet,
	label: 'payee-timekeeper-referee',
	// requires inherited (['payee-decides']): the appendix writes no tag for the referee machinery;
	// adding one would be a documented rename (report, do not decide).
	facts: [...payeeDecidesRuleSet.facts, 'receipt', 'expired'],
	licences: {
		receipt: {
			by: sym('referee'),
			requires: app('holds', sym('referee'), app('by', sym('vote.commit'), sym('payee'))),
			expects: app('before', param('expiry')),
		},
		expired: {
			by: sym('referee'),
			expects: and(app('after', param('expiry')), app('not', app('present', sym('receipt')))),
		},
		'reverse(e)': {
			by: giverE(),
			// Order-free: expired alone licenses the unwind — a late receipt cannot freeze it.
			requires: app('holds', giverE(), sym('expired')),
		},
	},
	rank: [
		{
			// A double-signing referee (receipt AND expired): recovery against its nominator, bounded by
			// the seat/anchor rule (anchor(x) is seat(nominator(x)) for a referee).
			if: app(
				'exists',
				sym('x'),
				sym('referee'),
				and(
					app('holds', giverE(), app('double', sym('x'), sym('timekeeping'))),
					app('>', app('seat', giverE()), app('anchor', sym('x'))),
				),
			),
			then: 'none',
		},
		{ if: app('present', sym('expired')), then: 'none' }, // the unwind: lift-scoped facts are bare syms
		{ if: app('present', sym('receipt')), then: 'value' }, // a receipted commit stands permanently
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	// receipt/expired is the timekeeping pair: a referee signing both is a double signer (the rank's
	// recovery rule reads it via double(x, timekeeping); declaring the pair makes alarms() name it).
	conflicts: [['receipt', 'expired']],
	params: { expiry: { type: 'duration', scope: 'lift', from: 'originator' } },
	prose: placeholderCid('payee-timekeeper-referee prose contract'),
}

/* ── the seal and the escalation ladder ──────────────────────────────────────────────────── */

/**
 * Seal with release (base ii — `formal/findings/seal-phase.md` § Base (ii); catalog
 * `seal-with-release`): release as written plus a third signed phase. Each participant signs `seal`
 * once the lift is decided committed; the complete seal is the **ship signal** (`ship:
 * all(seal, participant)`), not a value rule — the rank is the base's, unchanged, with the release
 * still active below the seal (that coexistence is exactly what ruled base ii out; the fixture
 * carries the design as measured). `requires` gains the `seal` building block.
 */
export const sealWithReleaseRuleSet: RuleSet = {
	...leadingCandidateRuleSet,
	label: 'seal-with-release',
	requires: [...leadingCandidateRuleSet.requires, 'seal'],
	facts: [...leadingCandidateRuleSet.facts, 'seal'],
	licences: {
		...leadingCandidateRuleSet.licences,
		seal: { by: sym('participant'), requires: decided('commit') },
	},
	ship: all('seal', 'participant'),
	prose: placeholderCid('seal-with-release prose contract'),
	checked: [placeholderCid('seal-with-release formal findings')],
}

/**
 * Shortlist B. The escalation ladder (`docs/lift-rules.md` § Examples, "Payee decides, sealed, with
 * the escalation ladder"; catalog `escalation-ladder`): the sealed lift with human rungs above it.
 * Transcribed **verbatim** from that YAML block — this is the one fixture whose source is a complete
 * document, so nothing here is inherited or constructed. `limits: {}` is written as the doc shows
 * it; canonicalisation drops an empty map, so the CID equals the absent form.
 */
export const escalationLadderRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'seal-ladder',
	requires: ['payee-decides', 'seal', 'ladder'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', 'seal', 'convene', 'abandon', 'abandon(e)'],
	deciders: {
		conditions: payeeDecidesConditions(),
		order: ['commit', 'void'],
	},
	licences: {
		seal: { by: sym('participant'), requires: decided('commit') },
		convene: {
			by: sym('participant'),
			key: 'high',
			human: true,
			requires: all('promise', 'participant'),
			// Signer-only: the seal has not completed (absence is legal in expects).
			// NOTE: accepted tradeoff — convene is offered (and every participant flagged `human-step`) on a
			//   healthy lift from the last promise to the last seal; a stall deadline here was declined to
			//   keep the ladder clock-free (apps debounce, integration.md § 6); revisit if the ladder gains a clock.
			expects: app('not', app('all', sym('seal'), sym('participant'))),
		},
		abandon: {
			by: sym('participant'),
			key: 'high',
			human: true,
			requires: app('present', sym('convene')),
		},
		'abandon(e)': {
			by: partnersE(),
			key: 'high',
			human: true,
			requires: app('present', sym('convene')),
		},
	},
	conflicts: [
		['seal', 'abandon'],
		['seal', 'abandon(e)'],
	],
	rank: [
		// Rung 1: the complete seal over a committed tally — agreed finality.
		{ if: and(all('seal', 'participant'), stateIs(sym('e'), 'committed')), then: 'value', agreed: true },
		// Rung 2: a strict majority abandons the whole lift — the null outcome, agreed.
		{
			if: app('>=', app('count', sym('abandon'), sym('participant')), param('abandonNeed')),
			then: 'none',
			agreed: true,
		},
		// Rung 3: both partners abandon this one tally — agreed.
		{ if: app('all', app('abandon', sym('e')), partnersE()), then: 'none', agreed: true },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	params: {
		abandonNeed: { type: 'int', scope: 'lift', from: 'originator' },
	},
	constraints: [
		// 2 × abandonNeed > size(participant)  (a strict majority: two disjoint majorities cannot form)
		app('>', app('×', intLit(2), param('abandonNeed')), app('size', sym('participant'))),
		// abandonNeed <= size(participant)     (the rung is reachable)
		app('<=', param('abandonNeed'), app('size', sym('participant'))),
	],
	limits: {},
	ship: all('seal', 'participant'),
	prose: placeholderCid('seal-ladder prose contract'),
}

/* ── A10: the untested-ideas models (closed step, sequential signing, secession) ─────────── */

/**
 * A10 Model C. Closed step (catalog `closed-step`): commit wins plus an optional closure — after a
 * decided void each participant may sign `closed`, and a **full** closed set makes the void final
 * (agreed), even under commit wins. The agreed rule sits first; the base's lift-outcome catch-all
 * stays below it. Rule 18 holds: no double-signature rank rule stands above the agreed rule (there
 * is none at all — the closure-vs-fraud-proof ranking question is exactly the open one this entry
 * reports, and this literal form encodes closure-wins by its position).
 */
export const closedStepRuleSet: RuleSet = {
	...commitWinsRuleSet,
	label: 'closed-step',
	facts: [...commitWinsRuleSet.facts, 'closed'],
	licences: {
		closed: { by: sym('participant'), requires: decided('void') },
	},
	rank: [
		{ if: all('closed', 'participant'), then: 'void', agreed: true },
		{ else: true, then: 'lift-outcome' },
	],
	prose: placeholderCid('closed-step prose contract'),
}

/**
 * A10 Model B. Sequential signing (catalog `sequential-signing`): each participant's vote is one
 * slot in a hash chain — `link(i)` extends `link(i-1)` (the map-form fact carries the chaining) —
 * and the lift commits exactly when the chain is complete. The appendix shows **no void decider**:
 * pure sequential signing has no void path (silence hangs the lift; a timeout is a deliberate
 * non-addition). A double link at any slot takes the tally to none ("recovery against that signer"
 * read as `none` — the most literal transcription; flagged in the handoff).
 *
 * Encoding notes: `i - 1` uses the ASCII `-` op (the first encoded subtraction — it closes
 * `docs/rule-language.md` § 6 item 4's "untested spelling"). The signer-only "I extend only one
 * chain" has no settled encoding and is carried as the opaque op `one-chain(self)`, documented like
 * `pivotal`.
 */
export const sequentialSigningRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'sequential-signing',
	requires: ['chain.extends'],
	facts: ['promise', 'refuse', { 'link(i)': { extends: 'link(i-1)' } }],
	deciders: {
		conditions: {
			commit: app('complete', app('chain', sym('link'))),
		},
	},
	licences: {
		'link(i)': {
			by: app('slot', sym('i')),
			requires: app('present', app('link', app('-', sym('i'), intLit(1)))),
			expects: app('one-chain', sym('self')),
		},
	},
	rank: [
		{ if: app('double', app('slot', sym('i')), sym('link')), then: 'none' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	params: {},
	prose: placeholderCid('sequential-signing prose contract'),
}

/**
 * A10 Model D. Secession, void branch (catalog `secession`): a contiguous arc of innocent parties
 * unanimously signs `secede`, and the arc's **internal** tallies (both endpoints inside the arc)
 * take none. Standalone on the bare single-decider deciders (the entry declares no `base:` — it is
 * an add-on any single-decider design can carry), so it does **not** spread the unwind-carrying
 * `payeeDecidesRuleSet`. The secede fact's map form carries `names: member` — the attributable
 * names-stuck-party reference, information-only (rule 15: no condition reads it). The appendix's
 * `expects: "the lift is stuck past my limit"` is signer-judgement prose with no encoding; it is
 * deliberately omitted (each signer's own clock — exactly the whim-secession flaw the entry
 * records). The healing-lift alternative needs a cross-lift **record** reference, which is no
 * rule-set field — it stays `cross-lift-heal`'s concern and is absent here. `arc.secede` is a
 * documented minimal requires-tag for the arc machinery (contiguity, route order) a validator must
 * pin.
 */
export const secessionRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'secession',
	requires: ['payee-decides', 'arc.secede'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', { 'secede(arc)': { names: 'member' } }],
	deciders: { conditions: payeeDecidesConditions() },
	licences: {
		'secede(arc)': { by: app('arc', sym('a'), sym('b')) },
	},
	rank: [
		// and(all(secede(arc), arc), internal(e, arc)) — the whole arc signed, and this tally is internal.
		{ if: and(app('all', app('secede', sym('arc')), sym('arc')), app('internal', sym('e'), sym('arc'))), then: 'none' },
		{ else: true, then: 'lift-outcome' },
	],
	params: {},
	prose: placeholderCid('secession prose contract'),
}

/* ── the human stall (joint override) ────────────────────────────────────────────────────── */

/**
 * Human stall, joint-override variant (`formal/findings/human-stall.md` § 13.652; catalog
 * `human-stall`): release as written, but at the deadline the two partners sign a two-signed
 * `stall` instead of a release — **no release exists in this mode** (the base's release fact,
 * licence and rank rule are dropped; `release.seek-then-sign` leaves `requires`, `stall.two-signed`
 * documents the two-signed machinery). A late commit heals a stall by itself (the stall rule sits
 * **below** the commit rule), and a person ends a still-stuck tally with the **joint** override —
 * both ends of the lift, high key, human (the any-one variant is ruled out:
 * `catalog/half-stall-override.md` context, `human-stall.md` § Variant axes). The base's recovery
 * `reverse` rule stays on top — proof-wins, the literal base order; whether an override should
 * outrank a fraud proof (`OverrideBeatsProof`) is reported, not decided.
 *
 * Fuzzy encodings, flagged for review:
 * - `set(payer, payee)` is the § Settled encodings spelling for the fixed two-member signer set.
 * - The measured model's override is **per-outcome** (commit-face and void-face signer sets); a
 *   single `override(e)` fact cannot carry the face, so this literal transcription ranks a complete
 *   joint override as `value` and states the limitation here. The faithful two-fact form
 *   (`override.commit`/`override.void`, a conflicts pair) is a documented alternative rename.
 * - The deadline params (`expiry`/`step`/`deliveryBound`/`grace`) and their constraint are kept:
 *   "at the deadline the partners stall" is the signers' own timing, carried un-encoded (the ticket
 *   writes `stall(e)` with no expects). The base's `answer(e)` limit is dropped with the release it
 *   referred to.
 */
export const humanStallRuleSet: RuleSet = {
	...leadingCandidateRuleSet,
	label: 'human-stall',
	requires: ['payee-decides', 'recovery.double-sign', 'chit.carries-proof', 'stall.two-signed'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', 'reverse', 'stall', 'override'],
	licences: {
		// The base's reverse (double-signature recovery), kept; release dropped.
		'reverse(e)': (leadingCandidateRuleSet.licences!['reverse(e)'] as Licence),
		'stall(e)': { by: partnersE() },
		'override(e)': { by: app('set', sym('payer'), sym('payee')), key: 'high', human: true },
	},
	rank: [
		{ if: present('reverse'), then: 'none' }, // proof-wins: the literal base order
		{ if: app('all', app('override', sym('e')), app('set', sym('payer'), sym('payee'))), then: 'value' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' }, // a late commit heals a stall by itself …
		{ if: app('all', app('stall', sym('e')), partnersE()), then: 'none' }, // … so the freeze sits below it
		{ else: true, then: 'none' },
	],
	limits: undefined,
	prose: placeholderCid('human-stall prose contract'),
	checked: [placeholderCid('human-stall formal findings')],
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
	'local-lift-l1': localLiftL1RuleSet,
	'local-lift-l2a': localLiftL2aRuleSet,
	'local-lift-l2b': localLiftL2bRuleSet,
	'partition-unwind': partitionUnwindRuleSet,
	'two-way-unwind': twoWayUnwindRuleSet,
	'payer-release-request': payerReleaseRequestRuleSet,
	'two-signed-reversal': twoSignedReversalRuleSet,
	silence: silenceRuleSet,
	'recovery-equiv-any': recoveryEquivAnyRuleSet,
	'recovery-equiv-submajority': recoveryEquivSubmajorityRuleSet,
	'recovery-void-set': recoveryVoidSetRuleSet,
	'payee-timekeeper-referee': payeeTimekeeperRefereeRuleSet,
	'seal-with-release': sealWithReleaseRuleSet,
	'escalation-ladder': escalationLadderRuleSet,
	'closed-step': closedStepRuleSet,
	'sequential-signing': sequentialSigningRuleSet,
	secession: secessionRuleSet,
	'human-stall': humanStallRuleSet,
}
