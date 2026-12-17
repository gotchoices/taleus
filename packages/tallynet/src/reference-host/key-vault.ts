/**
 * The reference host's key custody: one vault per member host, holding the per-lift ed25519 keys that
 * host has minted. Every member position in a lift is a fresh key (integration guide § 3, "a different
 * member key in every lift"), so the vault mints a `{ routine, high }` pair per host-chosen label and
 * signs with whichever pair a fact's `signer` names. Private seeds never leave this module.
 *
 * Seeds come from an injected `RandomSource`, so a test on `SeededRandom` gets the same keys every run.
 */
import { getPublicKey, sign } from '@optimystic/quereus-plugin-crypto'
import type { Address, KeyClass, LiftRef, RandomSource } from 'tallynet'

/** The public halves (base64url) of the two keys one member position holds. */
export interface MemberKeys {
	/** The member's address key in the lift topology — the key every `fact.signer` names. */
	readonly routine: string
	/** The person-held key a `key: high` step is signed with. */
	readonly high: string
}

/** A signature from the vault, with the public key that produced it. */
export interface VaultSignature {
	readonly sig: string
	readonly signerKey: string
}

interface HeldKeys {
	readonly keys: MemberKeys
	readonly routineSeed: Uint8Array
	readonly highSeed: Uint8Array
}

const ED25519_SEED_BYTES = 32

export class LiftKeyVault {
	private readonly byLabel = new Map<string, HeldKeys>()
	private readonly byRoutineKey = new Map<string, HeldKeys>()

	constructor(private readonly random: RandomSource) {}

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

	/** Sign `bytes` as member `routineKey` under `keyClass`; `undefined` when we hold no such member. */
	signAs(routineKey: string, keyClass: KeyClass, bytes: Uint8Array): VaultSignature | undefined {
		const held = this.byRoutineKey.get(routineKey)
		if (!held) return undefined
		const seed = keyClass === 'high' ? held.highSeed : held.routineSeed
		const signerKey = keyClass === 'high' ? held.keys.high : held.keys.routine
		return { sig: signEd25519(bytes, seed), signerKey }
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
		const routineSeed = this.random.randomBytes(ED25519_SEED_BYTES)
		const highSeed = this.random.randomBytes(ED25519_SEED_BYTES)
		return {
			keys: { routine: publicKeyOf(routineSeed), high: publicKeyOf(highSeed) },
			routineSeed,
			highSeed,
		}
	}
}

/** The `selfIn` port over a vault: which member is this host in the lift. */
export function vaultSelfIn(vault: LiftKeyVault): (liftRef: LiftRef) => Promise<Address | undefined> {
	return (liftRef) => Promise.resolve().then(() => vault.memberIn(liftRef))
}

function publicKeyOf(seed: Uint8Array): string {
	return expectText(getPublicKey(seed, 'ed25519', 'bytes', 'base64url'), 'getPublicKey')
}

function signEd25519(bytes: Uint8Array, seed: Uint8Array): string {
	return expectText(sign(bytes, seed, 'ed25519', 'bytes', 'bytes', 'base64url'), 'sign')
}

/** The plugin returns `string | Uint8Array` by requested encoding; we always ask for base64url text. */
function expectText(value: string | Uint8Array, call: string): string {
	if (typeof value !== 'string') throw new Error(`crypto plugin ${call} returned bytes for a base64url request`)
	return value
}
