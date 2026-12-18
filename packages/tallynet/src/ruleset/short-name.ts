/**
 * Short, human-quotable names for lift rule sets — the display-only counterpart to a rule set's
 * CID, exactly like a git short hash.
 *
 * A short name is **display only**. The tail is 40 bits of the CID's digest, so accidental
 * collisions are negligible across a catalog of thousands, but with enough compute an attacker
 * can craft a *different* rule set whose short name matches. A short name is therefore meaningful
 * only inside a catalog the user already trusts. Everything the protocol trusts — the lift
 * record, the acceptance policy, the tally schema — uses the full CID, never the short name, and
 * a short name is resolved only against a known set of CIDs, never against "any rule set".
 *
 * Shape: `<prefix>:<tail>`, e.g. `tr0:k3x9-p2mf`.
 * - `<prefix>` comes from `language` (display hint only, never checked when resolving).
 * - `<tail>` is the last 40 bits of the CID's sha2-256 digest, Crockford base32, grouped `4-4`.
 */

import { CID } from 'multiformats/cid'
import { cidOf } from './encode.js'
import type { RuleSet } from './model.js'

/** Crockford base32 alphabet, lowercase — drops `i l o u` to avoid visual confusion. */
const CROCKFORD_ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'

/** The sha2-256 multihash code (`encode.ts` uses the same constant under its own name). */
const SHA2_256_CODE = 0x12

/** Tail length: 40 bits = 8 Crockford symbols. */
const TAIL_BYTES = 5
const TAIL_SYMBOLS = 8

/** Reader substitutions for Crockford-confusable letters typed in place of a digit. */
const READER_SUBSTITUTIONS: Record<string, string> = { o: '0', i: '1', l: '1' }

/**
 * 40 bits → 8 Crockford base32 symbols, most-significant symbol first. 40 bits fits a JS safe
 * integer (< 2^53), so plain `Number` arithmetic suffices — no `BigInt` needed.
 *
 * 8 symbols is the floor this format commits to: it gives ~1.1×10^12 values, so for a catalog of
 * N rule sets the birthday collision probability (≈ N²/2^41) stays negligible — ~4.5×10⁻⁵ at
 * N = 10,000, ~4.5×10⁻³ at N = 100,000 — against the stated target of "a catalog of thousands".
 */
function encodeCrockford40(bytes: Uint8Array): string {
	if (bytes.length !== TAIL_BYTES) {
		throw new Error(`short name: expected ${TAIL_BYTES} tail bytes, got ${bytes.length}`)
	}
	let value = 0
	for (const b of bytes) {
		value = value * 256 + b
	}
	let out = ''
	for (let i = TAIL_SYMBOLS - 1; i >= 0; i--) {
		const symbolValue = Math.floor(value / 2 ** (i * 5)) % 32
		out += CROCKFORD_ALPHABET[symbolValue]
	}
	return out
}

/**
 * The ungrouped 8-symbol tail of a rule-set CID: the last 5 bytes (40 bits) of its sha2-256
 * digest, Crockford base32. Internal — never exported; resolution (`matchShortName`) compares
 * tails computed by this same function, never a typed string's bytes.
 */
function digestTail(cid: string): string {
	const parsed = CID.parse(cid)
	if (parsed.multihash.code !== SHA2_256_CODE) {
		throw new Error(`short name: CID multihash is not sha2-256 (code ${parsed.multihash.code}): ${cid}`)
	}
	const digest = parsed.multihash.digest
	if (digest.length < TAIL_BYTES) {
		throw new Error(`short name: digest too short (${digest.length} bytes, need at least ${TAIL_BYTES}): ${cid}`)
	}
	return encodeCrockford40(digest.slice(-TAIL_BYTES))
}

/**
 * The display prefix derived from a rule set's `language` field, e.g. `"tallynet.rules/0"` →
 * `tr0`: the first character of each `.`-separated segment of the name, lowercased, followed by
 * the version verbatim.
 */
function shortNamePrefix(language: string): string {
	const sep = language.lastIndexOf('/')
	if (sep < 0) {
		throw new Error(`short name: language has no version separator: ${JSON.stringify(language)}`)
	}
	const name = language.slice(0, sep)
	const version = language.slice(sep + 1)
	if (name === '' || version === '') {
		throw new Error(`short name: malformed language (empty name or version): ${JSON.stringify(language)}`)
	}
	const initials = name.split('.').map((segment) => {
		if (segment === '') {
			throw new Error(`short name: malformed language (empty name segment): ${JSON.stringify(language)}`)
		}
		return segment[0].toLowerCase()
	})
	return initials.join('') + version
}

/** Core: the short name of a CID built under a given `language`. `<prefix>:<tail4>-<tail4>`. */
export function shortNameOf(cid: string, language: string): string {
	const tail = digestTail(cid)
	const prefix = shortNamePrefix(language)
	return `${prefix}:${tail.slice(0, 4)}-${tail.slice(4)}`
}

/** The display-only short name of a rule set: `<prefix>:<tail>`, e.g. `tr0:k3x9-p2mf`. */
export function shortName(rs: RuleSet): string {
	return shortNameOf(cidOf(rs), rs.language)
}

export type ShortNameMatch =
	| { kind: 'match'; cid: string }
	| { kind: 'none' }
	| { kind: 'ambiguous'; cids: string[] }

/**
 * Normalise a typed short name down to a candidate tail, or `undefined` if it cannot be one.
 * Drops any `prefix:` (unverifiable against a bare CID — the prefix is a display hint only),
 * strips the grouping dash, lowercases, and applies the Crockford reader substitutions
 * (`o`→`0`, `i`→`1`, `l`→`1`). Malformed input (wrong length, a non-Crockford character) yields
 * `undefined` rather than throwing — this is user-entered text, not a programmer error.
 */
function normalizeTypedTail(short: string): string | undefined {
	const trimmed = short.trim()
	const afterPrefix = trimmed.includes(':') ? trimmed.slice(trimmed.indexOf(':') + 1) : trimmed
	const candidate = afterPrefix
		.replace(/-/g, '')
		.toLowerCase()
		.replace(/[oil]/g, (c) => READER_SUBSTITUTIONS[c])
	if (candidate.length !== TAIL_SYMBOLS) {
		return undefined
	}
	for (const c of candidate) {
		if (!CROCKFORD_ALPHABET.includes(c)) {
			return undefined
		}
	}
	return candidate
}

/**
 * Resolve a typed short name against a known catalog of CIDs. Compares on the tail only — the
 * prefix is a display hint and cannot be checked against a bare CID — so a wrong prefix with a
 * right tail still matches. Never resolves against "any rule set": only the supplied `cids`.
 */
export function matchShortName(short: string, cids: Iterable<string>): ShortNameMatch {
	const tail = normalizeTypedTail(short)
	if (tail === undefined) {
		return { kind: 'none' }
	}
	const matches = new Set<string>()
	// NOTE: digestTail throws on a malformed catalog CID (not sha2-256, or < 5-byte digest) rather
	// than skipping it — fine while every catalog is a trusted, well-formed set of rule-set CIDs.
	// If a caller ever resolves against an untrusted or mixed CID list, validate the list first, or
	// change this loop to skip entries that throw.
	for (const cid of cids) {
		if (digestTail(cid) === tail) {
			matches.add(cid)
		}
	}
	if (matches.size === 0) {
		return { kind: 'none' }
	}
	if (matches.size === 1) {
		return { kind: 'match', cid: [...matches][0] }
	}
	return { kind: 'ambiguous', cids: [...matches].sort() }
}
