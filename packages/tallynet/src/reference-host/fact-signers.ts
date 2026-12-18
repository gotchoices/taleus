/**
 * The two `FactSigner`s. The node's signer reads the node's vault only, so a `key: high` step can never be
 * machine-signed; the person's signer adds the person's keyring — the person keys the node never holds — and
 * is what the § 6 action flow (enumerate, build, sign) uses when a person confirms a `human: true` step.
 */
import { proofFactPreimage, type FactSigner, type KeyClass, type LiftRef, type Logger, type ProofFact, type SignedFact } from 'tallynet'
import type { KeySignature } from './ed25519.js'
import type { LiftKeyVault } from './key-vault.js'
import type { PersonKeyring } from './person-keyring.js'

type SignWith = (memberKey: string, keyClass: KeyClass, bytes: Uint8Array) => KeySignature | undefined

/** The signer handed to `SettlementNode`: routine facts only. */
export function nodeFactSigner(vault: LiftKeyVault, log: Logger): FactSigner {
	return factSigner(log, (member, keyClass, bytes) => (keyClass === 'high' ? undefined : vault.signAs(member, bytes)))
}

/**
 * The signer a person confirms with: routine facts from the vault, high ones with the person's `keyIndex`th
 * person key (default the first) — and only as a member this person's node holds. Which of the person's keys
 * is the person's choice; the partner accepts any one registered on their shared tally.
 */
export function personFactSigner(vault: LiftKeyVault, keyring: PersonKeyring, log: Logger, keyIndex = 0): FactSigner {
	return factSigner(log, (member, keyClass, bytes) => {
		if (keyClass === 'routine') return vault.signAs(member, bytes)
		return vault.holds(member) ? keyring.signAs(bytes, keyIndex) : undefined
	})
}

function factSigner(log: Logger, signWith: SignWith): FactSigner {
	return {
		sign: (liftRef, fact, keyClass) => guardedSign(signWith, log, liftRef, fact, keyClass),
	}
}

/** The port must never throw (guide § 3): a failure is logged and reads as "we hold no such key". */
function guardedSign(signWith: SignWith, log: Logger, liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass): Promise<ProofFact | undefined> {
	try {
		return Promise.resolve(signProofFact(signWith, liftRef, fact, keyClass))
	} catch (error) {
		log(`signing ${fact.kind} by ${fact.signer} (${keyClass}) failed`, error)
		return Promise.resolve(undefined)
	}
}

/**
 * Sign the one preimage TallyNet checks (`proofFactPreimage`). `signerKey` is omitted when it equals
 * `fact.signer` (the routine case) and carried otherwise — a high fact without it is dropped on ingest
 * as `high-key-unclaimed` (guide § 5, chit proof encoding).
 */
function signProofFact(signWith: SignWith, liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass): ProofFact | undefined {
	const signed = signWith(fact.signer, keyClass, proofFactPreimage(liftRef, fact))
	if (!signed) return undefined
	return signed.signerKey === fact.signer ? { fact, sig: signed.sig } : { fact, sig: signed.sig, signerKey: signed.signerKey }
}
