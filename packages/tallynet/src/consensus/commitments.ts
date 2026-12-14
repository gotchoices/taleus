/**
 * The two set commitments a transaction record's signed digest binds, plus the canonical per-edge
 * settlement-terms string one route-link leaf commits to. Both roots are the storage stack's
 * salted-leaf SET COMMITMENT (`@optimystic/quereus-plugin-crypto`'s `setCommit`) — the same primitive
 * a Quereus `check` can recompute from table columns, which is the whole point of this chain: the tally
 * database can rebuild exactly what the lift's voters signed. See `digest.ts` for how the two roots
 * enter the record preimage.
 *
 * Platform-neutrality: this imports only the plugin's PURE `.` entry (noble + multiformats +
 * uint8arrays, NO Quereus), so TallyNet stays browser/Node/React-Native safe. The coupling to the
 * plugin is inherent — the signed bytes MUST be the plugin's framing to be schema-recomputable.
 *
 * Hashing: `setCommit` is called with the plugin's OWN default sha256 + base64url output (hasher and
 * encoder omitted), because the schema's `set_commit(...)` uses exactly that default. An injected
 * TallyNet `Hasher` must NOT be threaded here, or the off-database root and the on-database root would
 * diverge and every finalize would silently fail. (This is why the new `recordDigest` no longer takes a
 * hasher that influences the framing — the framing hash is the plugin's.)
 */

import { setCommit, type SaltedLeaf } from '@optimystic/quereus-plugin-crypto'
import { bytesToBase64url } from '../base64url.js'

// Re-export the plugin's salted-leaf disclosure primitives so the Taleus lift agent can build and verify
// `linksRoot`/`votersRoot` disclosures (e.g. `buildEvidenceRow`) through tallynet, without reaching into
// the crypto plugin directly. Pure `.` entry only — platform neutrality holds. `SaltedLeaf` is re-exported
// from the local import (it is already bound here) to avoid a duplicate module re-export.
export { setDisclose, setVerify, type SetDisclosure } from '@optimystic/quereus-plugin-crypto'
export type { SaltedLeaf }

/** One route-edge's settlement terms, as the `linksRoot` leaf commits to them. */
export interface EdgeLeafTerms {
	/** Pledging side on this edge. */
	issuer: 'S' | 'F'
	/** Edge amount, ALREADY a decimal string (never a bare bigint — the framing must never see an integer here). */
	units: string
	date: string
	expiry: string
}

/** One route link as it enters `linksRoot`: its per-session nonce (the leaf name) + terms + salt. */
export interface LinkLeaf {
	/** The edge's per-session nonce (`makeNonce(sessionCode, linkId)`) — the leaf name. */
	nonce: string
	terms: EdgeLeafTerms
	/** Per-link salt (≥128 bits, base64url), minted by the originator and carried on the record so the owning strand can disclose its leaf. */
	salt: string
}

/**
 * The canonical settlement-terms string one link leaf's VALUE commits to: `issuer|units|date|expiry`.
 * `units` is already a decimal string, so the framing never sees a bare integer that a number/bigint
 * collision could forge. The schema builds the identical string from its own columns.
 */
export function canonicalEdgeLeaf(terms: EdgeLeafTerms): string {
	// NOTE: pipe-join is delimiter-safe only while no field can contain '|' (issuer ∈ {S,F},
	// units decimal, date/expiry ISO). If any field ever admits a literal '|', two distinct term
	// sets could collide on one string — and the schema's set_commit must stay byte-identical, so
	// switch both sides to a length-prefixed framing together, never just one.
	return `${terms.issuer}|${terms.units}|${terms.date}|${terms.expiry}`
}

/**
 * `votersRoot` = `setCommit` over one leaf per voter key, with the salt set to the key itself (decision 2
 * from planning: the voter set is public — always fully disclosed — so the salt is for primitive
 * uniformity, not privacy; a key-as-salt rule the schema reproduces from its `VoterKeys` column with NO
 * stored salt). Keys are unique, so leaf names never collide. Order-independent (`setCommit` sorts).
 */
export function votersRoot(voterKeys: readonly string[]): string {
	const leaves: SaltedLeaf[] = voterKeys.map((key) => ({ name: key, value: key, salt: key }))
	return setCommit(leaves) as string
}

/**
 * `valuesRoot` = `setCommit` over one leaf per rule-set parameter value: `{ name: paramName, value:
 * JSON.stringify(value), salt: base64url(utf8(paramName)) }`. Bound opaquely into the record digest
 * beside `ruleSet` (see `digest.ts`), so a peer cannot alter the proposer's parameter values without
 * every signature failing. Like `votersRoot`, the values are public — always fully disclosed — so a
 * name-derived salt is for primitive uniformity, not privacy; the schema stores the root as a
 * disclosed `ValuesRoot` column (Approach A, like `linksRoot`) and never re-derives the map.
 *
 * The salt is the base64url ENCODING of the name's UTF-8 bytes, not the name itself: `setCommit`
 * base64url-DECODES a string salt to bytes, and an arbitrary parameter name (`expiry`) is not
 * canonical base64url — the raw-name salt `votersRoot` uses works only because member keys already
 * ARE base64url. The salt bytes committed are therefore exactly `utf8(paramName)`, reproducible by
 * anyone from the disclosed map with no stored salt.
 *
 * The leaf VALUE is `JSON.stringify` of the wire value, verbatim. A typed rendering (decimal /
 * `num/den` / sorted member list / enum symbol) is NOT injective without the rule set's declarations,
 * which this function deliberately does not take: ratio `[1,2]` would collide with string `"1/2"`,
 * member-set `["a","b"]` with string `"a,b"`. `JSON.stringify` over the DAG-CBOR-safe `ParamValue`
 * shapes (number | [num,den] | boolean | string | string[] | per-position arrays) is deterministic and
 * injective over the wire shape, and each signature binds the exact bytes sent (no re-sorting of
 * member-sets). An empty map commits to `setCommit([])` — a real root, no `''` sentinel.
 */
export function valuesRoot(values: Record<string, unknown>): string {
	const leaves: SaltedLeaf[] = Object.entries(values).map(([name, value]) => ({
		name,
		value: JSON.stringify(value),
		salt: bytesToBase64url(new TextEncoder().encode(name)),
	}))
	return setCommit(leaves) as string
}

/**
 * `linksRoot` = `setCommit` over one leaf per route link: `{ name: nonce, value:
 * canonicalEdgeLeaf(terms), salt }`. The per-link salt rides each `payload.edges[i]` so the owning strand
 * can later disclose its own leaf against this root. Order-independent (`setCommit` sorts).
 */
export function linksRoot(links: readonly LinkLeaf[]): string {
	const leaves: SaltedLeaf[] = links.map((link) => ({ name: link.nonce, value: canonicalEdgeLeaf(link.terms), salt: link.salt }))
	return setCommit(leaves) as string
}
