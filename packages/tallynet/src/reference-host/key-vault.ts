/**
 * The node's key custody: one vault per member host, holding the per-lift routine ed25519 keys that host
 * has minted. Every member position in a lift is a fresh key (integration guide § 3, "a different member
 * key in every lift"), so the vault mints one per host-chosen label and signs as whichever member a
 * fact's `signer` names. Routine seeds never leave this module.
 *
 * Each member position is also paired with a person's high key, minted by the person's keyring
 * (`./person-keyring.ts`) through the `mintHighKey` callback. The vault keeps only that key's public half
 * — the node's `promise` pledges it — and cannot sign with it.
 */
import type { Address, LiftRef, RandomSource } from 'tallynet'
import { newSeed, publicKeyOf, signEd25519, type VaultSignature } from './ed25519.js'

/** The public halves (base64url) of the two keys one member position holds. */
export interface MemberKeys {
	/** The member's address key in the lift topology — the key every `fact.signer` names. */
	readonly routine: string
	/** The public half of the person-held key a `key: high` step is signed with. */
	readonly high: string
}

/** Mints (idempotently) the person's high key for a member position; returns its public half. */
export type HighKeyMinter = (memberKey: string) => string

interface HeldKeys {
	readonly keys: MemberKeys
	readonly routineSeed: Uint8Array
}

export class LiftKeyVault {
	private readonly byLabel = new Map<string, HeldKeys>()
	private readonly byRoutineKey = new Map<string, HeldKeys>()

	constructor(
		private readonly random: RandomSource,
		private readonly mintHighKey: HighKeyMinter,
	) {}

	/**
	 * The keys held under `label`, minting them on first use. The label is the host's: the
	 * `sessionCode` when answering discovery, an invoice id for a payee's pre-shared target key.
	 * Idempotent per label, so a host asked twice for one seat never mints two keys for it — two keys
	 * for one position would read as two different signers (guide § 3, per-lift key custody).
	 */
	mint(label: string): MemberKeys {
		const existing = this.byLabel.get(label)
		if (existing) return existing.keys
		const held = this.mintPair()
		this.byLabel.set(label, held)
		this.byRoutineKey.set(held.keys.routine, held)
		return held.keys
	}

	holds(routineKey: string): boolean {
		return this.byRoutineKey.has(routineKey)
	}

	/** The high public key paired with the member key `routineKey`, or `undefined` if not ours. */
	highKeyOf(routineKey: string): string | undefined {
		return this.byRoutineKey.get(routineKey)?.keys.high
	}

	/** Sign `bytes` with member `routineKey`'s routine key; `undefined` when we hold no such member. */
	signAs(routineKey: string, bytes: Uint8Array): VaultSignature | undefined {
		const held = this.byRoutineKey.get(routineKey)
		if (!held) return undefined
		return { sig: signEd25519(bytes, held.routineSeed), signerKey: routineKey }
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

	private mintPair(): HeldKeys {
		const routineSeed = newSeed(this.random)
		const routine = publicKeyOf(routineSeed)
		return { keys: { routine, high: this.mintHighKey(routine) }, routineSeed }
	}
}

/** The `selfIn` port over a vault: which member is this host in the lift. */
export function vaultSelfIn(vault: LiftKeyVault): (liftRef: LiftRef) => Promise<Address | undefined> {
	return (liftRef) => Promise.resolve().then(() => vault.memberIn(liftRef))
}
