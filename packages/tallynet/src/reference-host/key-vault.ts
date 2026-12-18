/**
 * The node's key custody: one vault per member host, holding the per-lift routine ed25519 keys that host
 * has minted. Every member position in a lift is a fresh key (integration guide § 3, "a different member
 * key in every lift"), so the vault mints one per host-chosen label and signs as whichever member a
 * fact's `signer` names. Routine seeds never leave this module. The person's own keys — the ones a
 * `key: high` step is signed with — are not per lift and not here (`./person-keyring.ts`).
 */
import type { Address, LiftRef, RandomSource } from 'tallynet'
import { newSeed, publicKeyOf, signEd25519, type KeySignature } from './ed25519.js'

interface HeldKey {
	/** The member's address key in the lift topology — the key every `fact.signer` names. */
	readonly routine: string
	readonly seed: Uint8Array
}

export class LiftKeyVault {
	private readonly byLabel = new Map<string, HeldKey>()
	private readonly byRoutineKey = new Map<string, HeldKey>()

	constructor(private readonly random: RandomSource) {}

	/**
	 * The member key held under `label` (its public half), minting it on first use. The label is the
	 * host's: the `sessionCode` when answering discovery, an invoice id for a payee's pre-shared target key.
	 * Idempotent per label, so a host asked twice for one seat never mints two keys for it — two keys
	 * for one position would read as two different signers (guide § 3, per-lift key custody).
	 */
	mint(label: string): string {
		const existing = this.byLabel.get(label)
		if (existing) return existing.routine
		const seed = newSeed(this.random)
		const held = { routine: publicKeyOf(seed), seed }
		this.byLabel.set(label, held)
		this.byRoutineKey.set(held.routine, held)
		return held.routine
	}

	/** Every member key held, by label, in minting order — public halves only. */
	held(): [label: string, key: string][] {
		return [...this.byLabel].map(([label, { routine }]) => [label, routine])
	}

	holds(routineKey: string): boolean {
		return this.byRoutineKey.has(routineKey)
	}

	/** Sign `bytes` with member `routineKey`'s routine key; `undefined` when we hold no such member. */
	signAs(routineKey: string, bytes: Uint8Array): KeySignature | undefined {
		const held = this.byRoutineKey.get(routineKey)
		if (!held) return undefined
		return { sig: signEd25519(bytes, held.seed), signerKey: routineKey }
	}

	/**
	 * Our member address in `liftRef`, or `undefined` when we hold none of its members' keys (relay-only).
	 * Holding two is a broken host invariant — one vault is one person, one seat per lift — so it throws.
	 */
	memberIn(liftRef: LiftRef): Address | undefined {
		const ours = liftRef.topology.members.filter((member) => this.holds(member.address.key))
		const distinctKeys = new Set(ours.map((member) => member.address.key))
		if (distinctKeys.size > 1) {
			throw new Error(`key vault holds ${distinctKeys.size} member keys in lift ${liftRef.transactionCode}; expected at most one`)
		}
		return ours[0]?.address
	}
}
