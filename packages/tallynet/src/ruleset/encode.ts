/**
 * Canonical bytes and content identifier (CID) of a lift rule set. Same document → same bytes →
 * same CID, on every platform: the CID is the rule set's only name (`docs/lift-rules.md`).
 *
 * The bytes are produced by the **same canonical DAG-CBOR encoder the signed records use**
 * (`../digest.ts` `canonicalEncode`); there is deliberately no second CBOR path. The CID is CIDv1,
 * codec `dag-cbor` (0x71), multihash `sha2-256` (0x12), rendered base32 lowercase.
 */

import { code as dagCborCode, decode as dagCborDecode } from '@ipld/dag-cbor'
import { CID } from 'multiformats/cid'
import { create as createMultihashDigest } from 'multiformats/hashes/digest'
import { canonicalEncode, type DigestValue } from '../digest.js'
import { nobleHasher } from '../crypto.js'
import { canonicalize, isPlainObject, validateStructure } from './canonicalize.js'
import type { Expr } from './expr.js'
import type { RuleSet } from './model.js'

/** The sha2-256 multihash code. */
const SHA2_256_CODE = 0x12

/**
 * The canonical DAG-CBOR bytes of `rs`. Validates and canonicalises first (`canonicalize`), so any
 * two structurally-equal rule sets — whatever their map-key insertion order, set-list order or
 * ratio form — yield identical bytes.
 */
export function encodeRuleSet(rs: RuleSet): Uint8Array {
	return canonicalEncode(toWire(canonicalize(rs)))
}

/**
 * The rule set's name: the CID (CIDv1, `dag-cbor`, `sha2-256`, base32 lowercase) of its canonical
 * bytes. Encodes once and hashes those bytes once.
 */
export function cidOf(rs: RuleSet): string {
	const bytes = encodeRuleSet(rs)
	const hash = nobleHasher.sha256(bytes)
	return CID.create(1, dagCborCode, createMultihashDigest(SHA2_256_CODE, hash)).toString()
}

/**
 * Decode canonical rule-set bytes back to the typed model, validating the result. For canonical
 * input this round-trips byte-identically: `encodeRuleSet(decodeRuleSet(b))` equals `b`.
 */
export function decodeRuleSet(bytes: Uint8Array): RuleSet {
	const rs = fromWire(dagCborDecode(bytes))
	validateStructure(rs)
	return rs
}

/* ── the wire shape ───────────────────────────────────────────────────────────────── */

/**
 * The typed model and the wire differ in exactly one place: on the wire, `deciders` is the flat
 * outcome→condition map the doc shows, plus the optional `order` key spliced in
 * (`{ ...conditions, ...(order ? { order } : {}) }`). Everything else is carried as-is.
 *
 * NOTE: `prose`, `checked` and `supersedes` are CID **strings** (CBOR text), not DAG-CBOR CID-link
 * values (tag 42): the shared `canonicalEncode` rejects non-plain objects such as a `CID`
 * instance, and `taleus-model` already stores contract CIDs as strings
 * (`packages/taleus-model/src/contracts/library.ts`). If rule sets ever need to be traversed as an
 * IPLD graph, switch these three fields to CID links — that changes the bytes and therefore
 * **every** rule-set CID.
 */
function toWire(rs: RuleSet): DigestValue {
	const { deciders, ...rest } = rs
	const wireDeciders: Record<string, Expr | string[]> = { ...deciders.conditions }
	if (deciders.order !== undefined) {
		wireDeciders.order = deciders.order
	}
	// A canonical RuleSet is JSON-like (validated above), but its interfaces carry no index
	// signature, so the structural DigestValue check needs this one assertion.
	return { ...rest, deciders: wireDeciders } as unknown as DigestValue
}

/** Split `deciders.order` back out of the flat wire map; deep validation is `validateStructure`'s. */
function fromWire(wire: unknown): RuleSet {
	if (!isPlainObject(wire)) {
		throw new Error('rule set: decoded bytes are not a map')
	}
	const { deciders, ...rest } = wire
	if (!isPlainObject(deciders)) {
		throw new Error("rule set: decoded 'deciders' is not a map")
	}
	const conditions: Record<string, unknown> = {}
	let order: unknown
	for (const [key, value] of Object.entries(deciders)) {
		if (key === 'order') {
			order = value
		} else {
			conditions[key] = value
		}
	}
	return {
		...rest,
		deciders: { conditions, ...(order !== undefined ? { order } : {}) },
	} as RuleSet
}
