/**
 * The ed25519 primitives the reference host's two key holders share — the node's per-lift vault and the
 * person's keyring — over the crypto plugin TallyNet already depends on. Seeds come from an injected
 * `RandomSource`, so a test on `SeededRandom` gets the same keys every run.
 */
import { getPublicKey, sign } from '@optimystic/quereus-plugin-crypto'
import type { RandomSource } from 'tallynet'

/** A signature with the public key (base64url) that produced it. */
export interface VaultSignature {
	readonly sig: string
	readonly signerKey: string
}

const ED25519_SEED_BYTES = 32

export function newSeed(random: RandomSource): Uint8Array {
	return random.randomBytes(ED25519_SEED_BYTES)
}

export function publicKeyOf(seed: Uint8Array): string {
	return expectText(getPublicKey(seed, 'ed25519', 'bytes', 'base64url'), 'getPublicKey')
}

export function signEd25519(bytes: Uint8Array, seed: Uint8Array): string {
	return expectText(sign(bytes, seed, 'ed25519', 'bytes', 'bytes', 'base64url'), 'sign')
}

/** The plugin returns `string | Uint8Array` by requested encoding; we always ask for base64url text. */
function expectText(value: string | Uint8Array, call: string): string {
	if (typeof value !== 'string') throw new Error(`crypto plugin ${call} returned bytes for a base64url request`)
	return value
}
