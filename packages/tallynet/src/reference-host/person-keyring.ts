/**
 * The person's key custody: the high keys a person signs a `key: high` step with, kept apart from the
 * node's per-lift vault (guide § 3 signer, § 6 actions). One high key per member position the person's
 * node holds, keyed by that member's routine key. The node only ever learns a high key's public half and
 * has no way to sign with it. The person's tally partners check a high fact against {@link publicKeys} —
 * the reference host's stand-in for the person keys registered on each tally.
 */
import type { RandomSource } from 'tallynet'
import { newSeed, publicKeyOf, signEd25519, type KeySignature } from './ed25519.js'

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

	/** Every high public key this person holds, across all member positions. */
	publicKeys(): ReadonlySet<string> {
		return new Set([...this.seeds.values()].map(publicKeyOf))
	}

	/** Sign `bytes` with member `memberKey`'s high key; `undefined` when this person holds none for it. */
	signAs(memberKey: string, bytes: Uint8Array): KeySignature | undefined {
		const seed = this.seeds.get(memberKey)
		if (!seed) return undefined
		return { sig: signEd25519(bytes, seed), signerKey: publicKeyOf(seed) }
	}
}
