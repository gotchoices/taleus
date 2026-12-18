/**
 * Golden fixtures pinning the two authentic-layer preimages (`docs/lift-rules.md` § Validity): the
 * exact base64url digest each sampled fact is signed over. These vectors are the **source of truth** a
 * consumer's database-parity test rebuilds (see `docs/integration.md` § Chit proof encoding) — the same
 * role `recordDigest`'s 12-field preimage already plays in `taleus-core`'s `lift/digest-parity.test.ts`.
 *
 * ── Why the `expectedDigest`s are hardcoded literals, not computed here ──────────────────────────────
 * Each `expectedDigest` is a **frozen golden literal**, NOT a value computed by `chitFactDigest` /
 * `recordDigest` at module load. Computing it would make the self-parity test (`chit-digest.test.ts`)
 * tautological — it would compare the function against itself and pass even if the preimage silently
 * drifted. A literal instead catches any drift: if a future edit changes the field order, the framing,
 * or a sentinel, the stored byte no longer matches and the test fails loudly. Regenerate a literal ONLY
 * when the preimage is intentionally changed (and then the drift *is* the change).
 *
 * ── Two families, two arrays ────────────────────────────────────────────────────────────────────────
 * The two preimage families are kept in two arrays on purpose:
 *   - {@link chitDigestFixtures} — chit / lift facts that have NO consensus face, signed over
 *     {@link chitFactDigest} (`release`, `abandon`, `convene`, `link`, `secede`, `reassert`, …).
 *   - {@link consensusFaceFixtures} — the four facts WITH a consensus face
 *     (`promise`/`refuse`/`vote.commit`/`vote.void`), which reuse `recordDigest(face, record)` — the
 *     vote's own signature. Running one of these through `chitFactDigest` would be a meaningless
 *     preimage; the separate array proves the OTHER family (`recordDigest`) so a consumer's DB-parity
 *     test sees both routes.
 */

import { bytesToBase64url } from '../base64url.js'
import { DEFAULT_CONSENSUS_METHOD, MemberTypes } from '../discovery/types.js'
import type { SignatureType, TrxRecord } from './types.js'
import type { SignedFact } from '../ruleset/facts.js'

/** The immutable lift core a chit/lift fact binds — the 4-field pick `chitFactDigest` reads. */
type ChitLiftRef = Pick<TrxRecord<unknown, unknown>, 'transactionCode' | 'sessionCode' | 'ruleSet' | 'ruleSetValues'>

/** The digest-covered fields of a chit/lift fact — the pick `chitFactDigest` reads. */
type ChitFact = Pick<SignedFact, 'kind' | 'key' | 'tally' | 'slot' | 'extends' | 'arc' | 'confirms'>

/** The full 7-field record core a consensus-face fact binds — the pick `recordDigest` reads. */
type FaceRecord = Pick<
	TrxRecord<unknown, unknown>,
	'transactionCode' | 'sessionCode' | 'topology' | 'method' | 'ruleSet' | 'ruleSetValues' | 'linksRoot'
>

/** One chit/lift-fact golden vector: the inputs to `chitFactDigest`, plus its frozen base64url output. */
export interface ChitDigestFixture {
	label: string
	liftRef: ChitLiftRef
	fact: ChitFact
	expectedDigest: string
}

/** One consensus-face golden vector: the kind, its face, the record `recordDigest` reads, and the output. */
export interface ConsensusFaceFixture {
	label: string
	kind: string
	face: SignatureType
	record: FaceRecord
	expectedDigest: string
}

/** The shared lift core the chit/lift fixtures bind (empty value map). */
const baseRef: ChitLiftRef = { transactionCode: 'tx-A', sessionCode: 'sc-A', ruleSet: 'bafyRS1', ruleSetValues: {} }

/** The same lift core with a non-empty value map (one scalar, one ratio) — proves `valuesRoot` is bound. */
const valuesRef: ChitLiftRef = { transactionCode: 'tx-A', sessionCode: 'sc-A', ruleSet: 'bafyRS1', ruleSetValues: { expiry: 60_000, feeRatio: [1, 2] } }

/** The person-signed statement an F8 `confirm` fact confirms: member M's `abandon(e)` on tally e1. */
const CONFIRMED: SignedFact = { kind: 'abandon', signer: 'M', key: 'high', tally: 'e1' }

/**
 * The chit / lift facts (no consensus face) and the exact base64url `chitFactDigest` each is signed
 * over. Covers: a tally-bound routine chit (F1), a tally-bound high chit (F2), a lift-scoped fact with
 * no tally (F3), the same chit under a non-empty value map (F4), a slot+extends-bound `link(i)` (F5),
 * an arc-bound `secede(arc)` (F6), another routine tally chit (F7), and a partner's `confirm` fact over a
 * person-signed statement (F8 — the only fixture that binds the trailing `confirmsRoot` field).
 */
export const chitDigestFixtures: readonly ChitDigestFixture[] = [
	{ label: 'F1 release(e) routine, empty values', liftRef: baseRef, fact: { kind: 'release', key: 'routine', tally: 'e0' }, expectedDigest: '-dkI3LrQo9u-AASlidwMZW37UI5LkMx0TSNfEpN1EJY' },
	{ label: 'F2 abandon(e) high', liftRef: baseRef, fact: { kind: 'abandon', key: 'high', tally: 'e1' }, expectedDigest: 'g6KpvXGg5CKSZZ6XY7lQKNVnFwh5sIpI6gnmHEWmmb8' },
	{ label: 'F3 convene high, lift-scoped (no tally)', liftRef: baseRef, fact: { kind: 'convene', key: 'high' }, expectedDigest: 'Ls44po7ePn1zYM--dF_irJBcC9xxmSXqYVJYm8c7RaA' },
	{ label: 'F4 release(e) routine, non-empty values', liftRef: valuesRef, fact: { kind: 'release', key: 'routine', tally: 'e0' }, expectedDigest: 'PkHPWuJ9qVfMcPPWzQJCJQMUroGVffZkhVMkxevimy8' },
	{ label: 'F5 link(i) routine, slot+extends set', liftRef: baseRef, fact: { kind: 'link', key: 'routine', tally: 'e0', slot: 2, extends: 'fid-prev' }, expectedDigest: 'cWJUSfuQpqssNHCZAFIXbouiIELXl0BW2aUcWC3uvE4' },
	{ label: 'F6 secede(arc) high, arc set', liftRef: baseRef, fact: { kind: 'secede', key: 'high', arc: ['m0', 'm1', 'm2'] }, expectedDigest: 'R5dtiItCwolcvZlFeEP45Jv-3bez4jOl3G2W3o8QEzU' },
	{ label: 'F7 reassert(e) routine', liftRef: baseRef, fact: { kind: 'reassert', key: 'routine', tally: 'e0' }, expectedDigest: 'vuHHYMr6dNFL4TsV76W4XlmWEdbbMrUohtmfiuhIno4' },
	{ label: 'F8 confirm, routine key, over a high abandon(e) statement', liftRef: baseRef, fact: { kind: 'confirm', key: 'routine', tally: 'e0', confirms: CONFIRMED }, expectedDigest: 'Fec5Z1cBNmoil4RCMLC5oVGl0ANFs1ysD_j_0OfYip8' },
]

/**
 * The arc-order counter-vector: F6's `secede(arc)` with the arc members REVERSED. It differs from F6's
 * digest, proving `arcRoot` is order-preserving (not a sorting set commitment). Kept apart from the
 * fixture list so the self-parity test can assert the inequality directly.
 */
export const arcReversedFixture: ChitDigestFixture = {
	label: 'F6-rev secede(arc) high, arc reversed',
	liftRef: baseRef,
	fact: { kind: 'secede', key: 'high', arc: ['m2', 'm1', 'm0'] },
	expectedDigest: '29PQAT5Pnkb3MYYR7Bb8wiKNW7S5oN2WvQJGjBLwcMs',
}

/** Two genuine 43-char base64url member keys (the shape a 32-byte ed25519 public key takes). */
const ALICE = bytesToBase64url(new Uint8Array(32).fill(1))
const BOB = bytesToBase64url(new Uint8Array(32).fill(2))

/** The shared record core the consensus-face fixtures bind: ALICE a `P`, BOB a `P`+`V` voter. */
const faceRecord: FaceRecord = {
	transactionCode: 'tx-A',
	sessionCode: 'sc-A',
	ruleSet: 'bafyRS1',
	ruleSetValues: {},
	linksRoot: '',
	method: DEFAULT_CONSENSUS_METHOD,
	topology: {
		members: [
			{ types: [MemberTypes.participant], address: { key: ALICE } },
			{ types: [MemberTypes.participant, MemberTypes.voter], address: { key: BOB } },
		],
		links: {},
	},
}

/**
 * The four consensus-face facts and the exact base64url `recordDigest(face, record)` each is signed
 * over — the vote's own signature, reused verbatim. The `consensusFace(kind) === face` mapping is what
 * selects this route; the self-parity test asserts both the mapping and the digest.
 */
export const consensusFaceFixtures: readonly ConsensusFaceFixture[] = [
	{ label: 'promise → P', kind: 'promise', face: 'P', record: faceRecord, expectedDigest: 'L-LXHl-EcnPWZGF67-eD8-LVMViyYJmiH5Esv_8rOPA' },
	{ label: 'refuse → NP', kind: 'refuse', face: 'NP', record: faceRecord, expectedDigest: 'kmSLm1nAfzcpzKJhlcmvrbHDXwxbgOKazcOaxSXdW6M' },
	{ label: 'vote.commit → C', kind: 'vote.commit', face: 'C', record: faceRecord, expectedDigest: 'zfU_J9Rcx3QkUN8x-WD5wD5VUTEF-IeD4-QNBZg28M8' },
	{ label: 'vote.void → NC', kind: 'vote.void', face: 'NC', record: faceRecord, expectedDigest: 'cI1peqpNEduXZ9oF_myVlBO2JxYownMMhg8jpKSQq_g' },
]
