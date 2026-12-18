/**
 * Resolving a lift rule set from its content hash (CID) — the step a node takes before it can read a
 * rule set it has only been named by (`docs/lift-rules.md` § How a node decides to take part).
 *
 * A {@link RuleSetResolver} is a pure port: given a CID, hand back the rule-set document that hashes
 * to it, or `undefined` when this node has no such document. No file IO, no clock, no `node:` imports
 * — the built-in {@link catalogResolver} works unchanged in Node, the browser and React Native. The
 * engine binding (a later ticket) supplies the node's own resolver; the catalog resolver is the
 * zero-config default over the rule sets this package ships.
 */

import type { RuleSet } from './model.js'
import { catalogFixtures } from './catalog.js'
import { canonicalize } from './canonicalize.js'
import { cidOf } from './encode.js'

/** A node's view of which rule-set documents it can name and read. Pure: no IO, no side effects. */
export interface RuleSetResolver {
	/** The rule-set document named by this CID, or `undefined` if this node cannot resolve it. */
	resolve(cid: string): RuleSet | undefined
}

/**
 * The bundled catalog, keyed by each fixture's own `cidOf(...)` and returned in **canonical** form
 * (so `resolve(cidOf(rs))` deep-equals `canonicalize(rs)`, and recomputing `cidOf` on the resolved
 * document reproduces the lookup key). Built once, lazily — the catalog is a constant.
 */
let catalogMap: Map<string, RuleSet> | undefined

function buildCatalogMap(): Map<string, RuleSet> {
	const map = new Map<string, RuleSet>()
	for (const rs of Object.values(catalogFixtures)) {
		// Key by the raw fixture's CID (cidOf canonicalises internally); store the canonical document
		// so the value a caller reads is the one that CID names, byte for byte.
		map.set(cidOf(rs), canonicalize(rs))
	}
	return map
}

/** A resolver over the bundled catalog fixtures ({@link catalogFixtures}), keyed by each fixture's CID. */
export function catalogResolver(): RuleSetResolver {
	return {
		resolve(cid: string): RuleSet | undefined {
			if (catalogMap === undefined) {
				catalogMap = buildCatalogMap()
			}
			return catalogMap.get(cid)
		},
	}
}
