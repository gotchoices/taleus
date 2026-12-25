/**
 * The **issuer-pledge digest contract** for lift commit (see docs/architecture.md § Tally
 * settlement). The per-edge pledge digest the issuer signs here MUST be byte-identical to what
 * the schema's `digest()` recomputes in `PendingLift.SignatureValid` (schema/draft1.qsql), so the
 * pledge signature verifies under the schema's `verify(…, 'ed25519')`. A one-byte divergence
 * means every pledge is refused.
 *
 * There is ONE digest form here: the lift-terms (issuer pledge) digest —
 * `digest(Cid, LiftId, Issuer, Units, Date, Expiry)`, signed by the issuing party and checked by
 * `PendingLift.SignatureValid`. It binds the party to the amount/date/expiry it reserves on this
 * edge; it is NOT a settlement proof. Settlement is now the VOTER MAJORITY recomputed in
 * `Ledger.LiftFinalize` / `LiftVoid.VoidMajority` over a DIFFERENT (record) digest — tallynet's
 * `recordDigest`, which the lift agent (`verifyVoterMajority` / `buildEvidenceRow` in commit.ts)
 * builds and the schema recomputes from the finalize/void row's columns. No per-edge referee
 * signature settles anything any more, so the old DISTINCT void digest is gone.
 *
 * ── The encoding is the stack's, not ours ─────────────────────────────────────
 * The schema's `digest()` and `verify()` are `@optimystic/quereus-plugin-crypto`'s, which
 * Sereus composes into every strand database. Its `digest` is an injective, type-tagged,
 * length-framed encoding over an ordered tuple of fields, then sha256 -- the property this
 * file used to implement itself, back when no runner registered a `Digest()` at all. Keeping
 * a second implementation would now be worse than redundant: Quereus resolves function names
 * case-insensitively, so a Taleus `Digest` registered beside the plugin's `digest` replaces it
 * in every schema on the database, Sereus's own membership constraints included.
 *
 * So this file does not encode anything. It delegates to the plugin's `digest`, asks for raw
 * bytes, and signs those -- which is what the plugin's `verify` checks: it decodes the
 * digest text back to bytes before verifying.
 */
import { sign, verify } from '../crypto/index.js'
import { digest, fromText, toText } from '../crypto/digest.js'

// The legacy lift code still imports the general forms from here; it goes with that code.
export { bytesToHex, digest, fromText, hexToBytes, publicKeyText, toText, type DigestField } from '../crypto/digest.js'

/* ── the lift pledge digest ───────────────────────────────────────────────────── */

/**
 * The per-edge lift terms the issuer signs over at pledge time. Field NAMES and ORDER mirror the
 * schema's `digest(Cid, LiftId, Issuer, Units, Date, Expiry)` exactly (`PendingLift.SignatureValid`).
 * Distinct from `terms.ts`'s `LiftTerms` (the discovery `L`-intent terms) — this is the *pledge*
 * digest input, not the route-capacity advertisement. (`PendingLift.RefereeKey` is a frozen, inert
 * anchor column that NO digest binds, so it is NOT a field here.)
 */
export interface LiftEdgeTerms {
	/** The tally CID (`TallyCore.Cid`) — per-strand, so each edge's digest is distinct. */
	cid: string
	/** The per-edge pledge id (`PendingLift.LiftId`, the strand's PK for this pledge). */
	liftId: string
	/** Pledging side on this edge. */
	issuer: 'S' | 'F'
	/** Edge amount in THIS tally's denomination smallest units (`PendingLift.Units`). */
	units: bigint
	/** Pledge date (`PendingLift.Date`). */
	date: string
	/** Pledge expiry (`PendingLift.Expiry`). */
	expiry: string
}

/** `digest(Cid, LiftId, Issuer, Units, Date, Expiry)` — the issuer pledge digest. */
export function liftTermsDigest(t: LiftEdgeTerms): Uint8Array {
	return digest([t.cid, t.liftId, t.issuer, t.units, t.date, t.expiry])
}

/* ── sign / verify at the text boundary (mirrors the schema's verify form) ──────── */

/** Sign the lift-terms digest with a raw secret key; returns the signature in text form. */
export function signLiftTerms(secretKey: Uint8Array, t: LiftEdgeTerms): string {
	return toText(sign(secretKey, liftTermsDigest(t)))
}

/**
 * Verify a text-form signature over the lift-terms digest against a text-form public key —
 * the exact check `PendingLift.SignatureValid` (issuer key) performs. This is the "schema
 * constraint form" the byte-parity test asserts.
 */
export function verifyLiftTerms(publicKey: string, t: LiftEdgeTerms, signature: string): boolean {
	return verifyText(publicKey, liftTermsDigest(t), signature)
}

/** A malformed key or signature is a failed check, not a crash -- as the schema's `verify` treats it. */
function verifyText(publicKey: string, digestBytes: Uint8Array, signature: string): boolean {
	try {
		return verify(fromText(publicKey), digestBytes, fromText(signature))
	} catch {
		return false
	}
}
