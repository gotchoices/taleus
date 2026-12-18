/**
 * The person's key custody: the long-lived person keys a person signs a `key: high` step with, kept apart
 * from the node's per-lift vault (guide § 3 signer and `personKeys`, § 6 actions). Minted once, at device
 * setup — one by default, more when the person registers several — and independent of any lift: a
 * person-signed fact is signed with one of these whatever member key the lift gave the person's node.
 * The node only ever learns their public halves. Each tally records the public halves its two partners
 * registered (`TallySpec.personKeys`), and a tally partner checks a person-signed fact against that record.
 */
import type { RandomSource } from 'tallynet'
import { newSeed, publicKeyOf, signEd25519, type KeySignature } from './ed25519.js'

export class PersonKeyring {
	private readonly seeds: readonly Uint8Array[]
	private readonly keys: readonly string[]

	/** Mint `count` person keys (default one) from `random` — the person's own device, never the node's. */
	constructor(random: RandomSource, count = 1) {
		if (!Number.isInteger(count) || count < 1) throw new Error(`a person holds at least one person key; got ${count}`)
		this.seeds = Array.from({ length: count }, () => newSeed(random))
		this.keys = this.seeds.map(publicKeyOf)
	}

	/** Every person public key this person holds, in minting order. */
	publicKeys(): readonly string[] {
		return this.keys
	}

	/** Sign `bytes` with the person's `index`th key (default the first); `undefined` when there is no such key. */
	signAs(bytes: Uint8Array, index = 0): KeySignature | undefined {
		const seed = this.seeds[index]
		if (!seed) return undefined
		return { sig: signEd25519(bytes, seed), signerKey: this.keys[index] }
	}
}
