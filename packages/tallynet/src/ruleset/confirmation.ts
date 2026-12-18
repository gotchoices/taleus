/**
 * Partner confirmation of person-signed facts (`docs/lift-rules.md` § Licences). A fact a person signs
 * with a key kept apart from the always-on node (`key: 'high'`) never counts by itself: no node can
 * tell a person key from any other key. The one party that can is the signer's **tally partner** on
 * the route, which holds the person keys the signer registered on their shared tally. That partner
 * checks the high fact and, when the key is one of them, signs a routine `vouch` fact naming the
 * statement it vouches for. The `vouch` fact diffuses like any routine fact; every node counts the
 * confirmed statement as the signer's high fact. `vouch` is outside the rule-set vocabulary and
 * reserved (`docs/rule-language.md` § 4): the payer's own `confirm` is a different, ordinary fact.
 *
 * What travels is the statement, never the key: a confirmation carrying the key (or its hash) would be
 * a stable identifier linking a person's lifts. The partner keeps the raw high fact as its evidence.
 */

import type { TallyRef } from './evaluator.js'
import { mergeFacts, type FactSet, type SignedFact } from './facts.js'

/** The kind of a partner's confirmation fact — reserved: no rule set may list it in `facts`. */
export const VOUCH_KIND = 'vouch'

/**
 * The confirmation `partner` signs for `fact`, checked against their shared tally `tally` (the link
 * nonce). The confirmed statement keeps `fact`'s kind, signer, `key: 'high'` and bindings; its `names`
 * is stripped (information-only, and a confirmation must not split on it).
 */
export function confirmationOf(partner: string, tally: string, fact: SignedFact): SignedFact {
	const { names: _names, ...statement } = fact
	return { kind: VOUCH_KIND, signer: partner, key: 'routine', tally, confirms: statement }
}

/**
 * The facts a lift's conditions count: **the one admission rule** for person-signed facts. Pure in
 * `facts` and `tallies`, so every node holding the same set counts the same facts.
 *
 * - every raw `key: 'high'` fact is dropped — a person key is checked only by the signer's partner;
 * - every `vouch` fact is dropped — a confirmation is evidence, not a step of the lift;
 * - for each **well-placed** confirmation its `confirms` statement is added: the confirmation is
 *   routine-signed, its statement is a `key: 'high'` non-`vouch` fact (with no nested `confirms`)
 *   signed by someone else, and
 *   the tally it names joins exactly the confirming partner and the statement's signer. An ill-placed
 *   confirmation (wrong tally, a non-neighbour, a self-confirmation, a non-high statement) is inert —
 *   stored and relayed, never counted.
 *
 * **Monotone admission:** the output only grows as facts arrive. Nothing excludes anything else, so
 * no later fact can un-count an earlier one — the property that makes a lock released on a counted
 * person step independent of the order facts arrived in.
 *
 * NOTE: referees hold no tally on the route, so a referee's high fact can never be confirmed. No
 * catalog licence grants `key: high` to a referee (convene/abandon: participant; abandon(e):
 * partnersE; override(e): payer/payee); one that did would never count.
 */
export function countedFacts(facts: FactSet, tallies: readonly TallyRef[]): FactSet {
	const counted: SignedFact[] = []
	for (const fact of facts) {
		if (fact.kind === VOUCH_KIND) {
			const statement = wellPlacedStatement(fact, tallies)
			if (statement) counted.push(stripNames(statement))
		} else if (fact.key !== 'high') {
			counted.push(fact)
		}
	}
	return mergeFacts(counted, [])
}

/** The statement `confirmation` counts for, or `undefined` when it is ill-placed (see {@link countedFacts}). */
export function wellPlacedStatement(confirmation: SignedFact, tallies: readonly TallyRef[]): SignedFact | undefined {
	const statement = confirmation.confirms
	// A statement carrying `confirms` is malformed: `confirmsRoot` does not sign a nested statement.
	if (confirmation.key !== 'routine' || !statement || statement.key !== 'high' || statement.kind === VOUCH_KIND || statement.confirms !== undefined) {
		return undefined
	}
	if (statement.signer === confirmation.signer) return undefined
	const tally = tallies.find((t) => t.id === confirmation.tally)
	return tally !== undefined && joins(tally, confirmation.signer, statement.signer) ? statement : undefined
}

// `names` is unsigned inside a confirmation, so the counted statement never carries a relay's choice of it.
function stripNames(statement: SignedFact): SignedFact {
	const { names: _names, ...rest } = statement
	return rest
}

function joins(tally: TallyRef, a: string, b: string): boolean {
	return (tally.giver === a && tally.receiver === b) || (tally.giver === b && tally.receiver === a)
}
