/**
 * Sign and verify a transaction-record signature. These are the two primitives the consensus state
 * machine (next ticket) and the Taleus voter both call; they are kept **pure** — no clock, no store,
 * no record mutation — so they can be reused anywhere.
 *
 * Both go through the one shared preimage {@link recordDigest}, so sign and verify can never disagree
 * on what bytes are covered (ChipNet's `:159,173` vs `:222,253` bug). `verifySignature` **always
 * awaits** the verifier (ChipNet's `verifyDigest` never did, so nothing was ever checked, review
 * § Transaction module defects) and never throws on a malformed key/signature — a bad input is a
 * failed check.
 *
 * TallyNet ships no signature curve: `Signer`/`Verifier` are injected ports (`../crypto.js`), ed25519
 * in production. Signature `address`/`value` are base64url (`../base64url.js`), matching the rest of
 * the wire surface.
 */

import { bytesToBase64url, base64urlToBytes } from '../base64url.js'
import type { Signer, Verifier } from '../crypto.js'
import { recordDigest } from './digest.js'
import type { Signature, SignatureType, TrxRecord } from './types.js'

/**
 * Produce a signature of `kind` over `record`, from `signer`'s key. Every face (`P`/`NP`/`C`/`NC`) binds
 * the same immutable core (see {@link recordDigest}) and no signature set, so a commit no longer depends
 * on the promise set — it verifies the instant it arrives. The opaque `attachment` is the caller's to add
 * afterward — it is never signed, so it is never set here. Takes no hasher: the framing hash is the
 * plugin's own, non-injectable, so nothing a caller passes could influence the signed bytes.
 */
export async function signRecord<TTerms, TPayload>(
	signer: Signer,
	kind: SignatureType,
	record: TrxRecord<TTerms, TPayload>,
): Promise<Signature> {
	const preimage = recordDigest(kind, record)
	const value = bytesToBase64url(await signer.sign(preimage))
	return { type: kind, address: bytesToBase64url(signer.publicKey), value }
}

/**
 * Check a base64url signature over an already-computed `preimage` against a base64url public key. The one
 * never-throwing verify primitive: it decodes the key and value from base64url and awaits the verifier,
 * returning `false` — never throwing — for a non-canonical base64url key/value or a verifier rejection
 * (`Verifier` already guarantees it never throws on malformed bytes).
 *
 * Kept separate from {@link verifySignature} so a caller that holds a raw key + raw signature and has
 * already determined the preimage — the chit-proof **authentic** read-out
 * (`../ruleset/chit-proof.ts`), which selects between {@link recordDigest} and `chitFactDigest` per
 * fact kind — reuses the identical decode-and-verify logic rather than reimplementing the base64url
 * dance and its failed-check semantics.
 */
export async function verifyPreimage(
	verifier: Verifier,
	keyBase64url: string,
	preimage: Uint8Array,
	sigBase64url: string,
): Promise<boolean> {
	let publicKey: Uint8Array
	let value: Uint8Array
	try {
		publicKey = base64urlToBytes(keyBase64url)
		value = base64urlToBytes(sigBase64url)
	} catch {
		// A key or value that is not canonical base64url cannot verify — a failed check, not an error
		// (matches the Verifier contract that a bad input is `false`, never a throw).
		return false
	}
	return await verifier.verify(publicKey, preimage, value)
}

/**
 * Check `signature` against `record`. Recomputes the preimage with the signature's **claimed** kind (so a
 * relabel fails); that preimage binds only the immutable core (never any signature set), so every face —
 * `C` included — verifies the same whether or not the promise set is complete. Delegates the base64url
 * decode and verify to {@link verifyPreimage}, so it returns `false` — never throws — for a non-canonical
 * base64url key/value or a verifier rejection. Takes no hasher: the framing hash is the plugin's own,
 * non-injectable (see {@link recordDigest}).
 */
export async function verifySignature<TTerms, TPayload>(
	verifier: Verifier,
	signature: Signature,
	record: TrxRecord<TTerms, TPayload>,
): Promise<boolean> {
	return verifyPreimage(verifier, signature.address, recordDigest(signature.type, record), signature.value)
}
