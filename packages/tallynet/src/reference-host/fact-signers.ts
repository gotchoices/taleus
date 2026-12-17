/**
 * The two `FactSigner`s over one `LiftKeyVault`. The node's signer signs with routine keys only, so a
 * `key: high` step can never be machine-signed; the person's signer signs with both and is what the § 6
 * action flow (enumerate, build, sign) uses when a person confirms a `human: true` step. (Both read one
 * vault here for brevity; a real host keeps the high seeds off the always-on node.)
 */
import { proofFactPreimage, type FactSigner, type KeyClass, type LiftRef, type Logger, type ProofFact, type SignedFact } from 'tallynet'
import type { LiftKeyVault } from './key-vault.js'

/** The signer handed to `SettlementNode`: routine facts only; publishes the high key's public half. */
export function nodeFactSigner(vault: LiftKeyVault, log: Logger): FactSigner {
	return {
		sign: (liftRef, fact, keyClass) =>
			keyClass === 'high' ? Promise.resolve(undefined) : guardedSign(vault, log, liftRef, fact, keyClass),
		highPublicKey: (_liftRef, member) => Promise.resolve(vault.highKeyOf(member)),
	}
}

/** The signer a person confirms with: both key classes. */
export function personFactSigner(vault: LiftKeyVault, log: Logger): FactSigner {
	return {
		sign: (liftRef, fact, keyClass) => guardedSign(vault, log, liftRef, fact, keyClass),
		highPublicKey: (_liftRef, member) => Promise.resolve(vault.highKeyOf(member)),
	}
}

/** The port must never throw (guide § 3): a failure is logged and reads as "we hold no such key". */
function guardedSign(vault: LiftKeyVault, log: Logger, liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass): Promise<ProofFact | undefined> {
	try {
		return Promise.resolve(signProofFact(vault, liftRef, fact, keyClass))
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
function signProofFact(vault: LiftKeyVault, liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass): ProofFact | undefined {
	const signed = vault.signAs(fact.signer, keyClass, proofFactPreimage(liftRef, fact))
	if (!signed) return undefined
	return signed.signerKey === fact.signer ? { fact, sig: signed.sig } : { fact, sig: signed.sig, signerKey: signed.signerKey }
}
