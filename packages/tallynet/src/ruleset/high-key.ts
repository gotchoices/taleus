/**
 * Does a rule set require a person-held **high key** for any of its steps? (`docs/lift-rules.md`
 * § Licences.) A licence marked `key: 'high'` must be signed with a key the person keeps apart from
 * the always-on node; when a rule set has any such licence, each participant must publish its high
 * public key (via the `high-key` carrier fact — `../consensus/digest.js` `chitFactDigest`) so other
 * nodes can check its high-signed steps. This predicate is the reader a settlement node consults to
 * decide whether it must emit and resolve that carrier.
 */

import type { Licence, RuleSet } from './model.js'

/**
 * `true` iff any licence in `rs` is `key: 'high'`. A `licences` entry may be a single {@link Licence}
 * or a `Licence[]` (the "also:" shape — any one of its licences authorises the fact, `model.ts`); a
 * list counts as high when ANY entry is high. A rule set with no `licences`, or whose every licence
 * is routine (the default), is `false`.
 */
export function ruleSetUsesHighKey(rs: RuleSet): boolean {
	if (!rs.licences) {
		return false
	}
	for (const entry of Object.values(rs.licences)) {
		const licences: readonly Licence[] = Array.isArray(entry) ? entry : [entry]
		if (licences.some((licence) => licence.key === 'high')) {
			return true
		}
	}
	return false
}
