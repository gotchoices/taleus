/**
 * The person's key custody: the high keys a person signs a `key: high` step with, kept apart from the
 * node's per-lift vault (guide § 3 signer, § 6 actions). One high key per member position the person's
 * node holds, keyed by that member's routine key. The node only ever learns a high key's public half —
 * it needs it for the `high-key` pledge its `promise` carries — and has no way to sign with it.
 */
import type { RandomSource } from 'tallynet'
import { newSeed, publicKeyOf, signEd25519, type VaultSignature } from './ed25519.js'

export class PersonKeyring {
	private readonly seeds = new Map<string, Uint8Array>()

	constructor(private readonly random: RandomSource) {}

	/** The high public key for member `memberKey`, minting it on first use (idempotent per member). */
	mintFor(memberKey: string): string {
		let seed = this.seeds.get(memberKey)
		if (!seed) {
			seed = newSeed(this.random)
			this.seeds.set(memberKey, seed)
		}
		return publicKeyOf(seed)
	}

	/** Sign `bytes` with member `memberKey`'s high key; `undefined` when this person holds none for it. */
	signAs(memberKey: string, bytes: Uint8Array): VaultSignature | undefined {
		const seed = this.seeds.get(memberKey)
		if (!seed) return undefined
		return { sig: signEd25519(bytes, seed), signerKey: publicKeyOf(seed) }
	}
}
