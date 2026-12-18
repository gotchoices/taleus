/**
 * The two worked examples from `docs/lift-rules.md` § Examples, built in the typed model. They are
 * fixtures for the encoding tests and living examples of how the AST carries the doc's YAML.
 *
 * The `prose` and `checked` CIDs are **placeholders**: real, parseable, stable CIDs (computed from
 * small marker documents through the same dag-cbor/sha2-256 machinery the rule set itself uses),
 * standing in for the Stroc lift contract and the formal-findings documents that do not exist yet.
 */

import { code as dagCborCode } from '@ipld/dag-cbor'
import { CID } from 'multiformats/cid'
import { create as createMultihashDigest } from 'multiformats/hashes/digest'
import { canonicalEncode } from '../digest.js'
import { nobleHasher } from '../crypto.js'
import { app, intLit, param, sym, type Expr } from './expr.js'
import type { RuleSet } from './model.js'

/**
 * A valid, stable placeholder CID: the CID of the small marker document `{ placeholder: marker }`.
 * Shared with `catalog.ts`, whose fixtures stand in the same place (no real Stroc contract yet).
 */
export function placeholderCid(marker: string): string {
	const hash = nobleHasher.sha256(canonicalEncode({ placeholder: marker }))
	return CID.create(1, dagCborCode, createMultihashDigest(0x12, hash)).toString()
}

/** `ceil(|voter| / 2)` — the vote threshold both ChipNet deciders share. */
function ceilHalfVoters(): Expr {
	return app('ceil', app('/', app('card', param('voter')), intLit(2)))
}

/**
 * ChipNet's order-free rule (`docs/lift-rules.md` § Examples, `label: chipnet-settlement`): any
 * refusal voids, outcomes are counted over the facts held, and `void` outranks `commit` when both
 * are supported. The doc's bare `rank: [lift-outcome]` is the single catch-all rule.
 *
 * NOTE: deliberately NOT well-formed under rule 21 (quorum-safe counts, `validateWellFormed`): its
 * two `ceil(|voter| / 2)` thresholds carry no tolerance constraint — ChipNet's known even-voter
 * split. Kept as the faithful transcription (its CID is pinned); a node's acceptance policy refuses it.
 */
export const chipnetRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'chipnet-settlement',
	requires: ['vote.count', 'refusal.voids'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void'],
	deciders: {
		conditions: {
			// void: or(any(refuse, participant), count(vote.void, voter) >= ceil(|voter| / 2))
			void: app(
				'or',
				app('any', sym('refuse'), sym('participant')),
				app('>=', app('count', sym('vote.void'), param('voter')), ceilHalfVoters()),
			),
			// commit: and(all(promise, participant), count(vote.commit, voter) >= ceil(|voter| / 2))
			commit: app(
				'and',
				app('all', sym('promise'), sym('participant')),
				app('>=', app('count', sym('vote.commit'), param('voter')), ceilHalfVoters()),
			),
		},
		order: ['void', 'commit'],
	},
	rank: [{ else: true, then: 'lift-outcome' }],
	params: {
		voter: { type: 'member-set', scope: 'lift', from: 'originator' },
		expiry: { type: 'duration', scope: 'lift', from: 'originator' },
	},
	prose: placeholderCid('chipnet-settlement prose contract'),
}

/** `state(x) = <value>` */
function stateIs(x: Expr, value: string): Expr {
	return app('=', app('state', x), sym(value))
}

/**
 * `expiry + grace + step × position(e)` — the per-position release deadline (left-associated `+`).
 * Exported as the single source of this shape: the concrete `repairable-release` driver's timer
 * folds the same expression (`../settlement/drivers/repairable-release.ts`) so its deadline and this
 * licence's `after(...)` gate stay identical by construction, not by convention.
 */
export function releaseDeadline(): Expr {
	return app(
		'+',
		app('+', param('expiry'), param('grace')),
		app('×', param('step'), app('position', sym('e'))),
	)
}

/**
 * The leading candidate (`docs/lift-rules.md` § Examples, `label: local-release`): the payee
 * decides, release as written, recovery on a double signature. Includes the `licences` (with their
 * signer-only `expects`), the guarded `rank` (first match wins), the `step > deliveryBound`
 * constraint and the declared `answer(e)` limit.
 */
export const leadingCandidateRuleSet: RuleSet = {
	language: 'tallynet.rules/0',
	label: 'local-release',
	requires: ['payee-decides', 'release.seek-then-sign', 'recovery.double-sign', 'chit.carries-proof'],
	facts: ['promise', 'refuse', 'vote.commit', 'vote.void', 'release', 'reverse'],
	deciders: {
		conditions: {
			commit: app(
				'and',
				app('all', sym('promise'), sym('participant')),
				app('any', sym('vote.commit'), sym('payee')),
			),
			void: app('any', sym('vote.void'), sym('payee')),
		},
	},
	licences: {
		'release(e)': {
			by: app('receiver', sym('e')),
			// The payee's own tally settles only by its vote.
			requires: app('>', app('position', sym('e')), intLit(0)),
			// Signer-only: and(not my give committed, or(my give carries a release or is void, after(deadline)))
			expects: app(
				'and',
				app('not', stateIs(app('give', sym('self')), 'committed')),
				app(
					'or',
					app('or', app('present', app('release', app('give', sym('self')))), stateIs(app('give', sym('self')), 'void')),
					app('after', releaseDeadline()),
				),
			),
		},
		'reverse(e)': {
			by: app('giver', sym('e')),
			requires: app('holds', app('giver', sym('e')), app('double', sym('payee'), sym('vote'))),
		},
	},
	// First matching rule decides the tally's value; release outranks a late commit (fixed order).
	rank: [
		{ if: app('present', app('reverse', sym('e'))), then: 'none' },
		{ if: app('present', app('release', sym('e'))), then: 'none' },
		{ if: stateIs(sym('e'), 'committed'), then: 'value' },
		{ else: true, then: 'none' },
	],
	params: {
		expiry: { type: 'duration', scope: 'lift', from: 'originator' },
		step: { type: 'duration', scope: 'lift', from: 'originator' },
		deliveryBound: { type: 'duration', scope: 'lift', from: 'originator' },
		grace: { type: 'duration', scope: 'node', from: 'each', default: 5000 },
	},
	constraints: [app('>', param('step'), param('deliveryBound'))],
	limits: {
		// By then a receiver answers a release request.
		'answer(e)': releaseDeadline(),
	},
	prose: placeholderCid('local-release prose contract'),
	checked: [placeholderCid('local-release formal findings')],
}
