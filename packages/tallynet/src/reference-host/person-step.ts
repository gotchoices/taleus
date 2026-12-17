/**
 * The § 6 confirm flow a person's button runs — enumerate, build, sign, ingest — as the engine would copy
 * it: read this member's `liftStatus`, take the action the person picked, build the fact with
 * `toSignedFact`, sign it through the person's `FactSigner` (the high keys the node never holds), and hand
 * it to the node through the host's per-code queue, which merges and pushes it on.
 */
import { liftStatus, toSignedFact, type FactSigner, type LiftAction, type LiftRef } from 'tallynet'
import type { MemberHost } from './member-host.js'

/**
 * - `signed` — the fact was signed and ingested.
 * - `not-offered` — no action the person could pick matches: the step is not (or no longer) licensed.
 * - `no-key` — the signer holds no key of the action's class for this member; nothing signed or ingested.
 * - `not-member` — this host holds no member key in the lift (relay-only).
 * - `unseen` — this host has not seen the lift.
 */
export type ConfirmResult = 'signed' | 'not-offered' | 'no-key' | 'not-member' | 'unseen'

export async function confirmStep(
	host: MemberHost,
	liftRef: LiftRef,
	pick: (action: LiftAction) => boolean,
	signer: FactSigner = host.personSigner,
): Promise<ConfirmResult> {
	const self = await host.selfIn(liftRef)
	if (!self) return 'not-member'
	const ctx = await host.node.liftContext(liftRef.transactionCode)
	if (!ctx) return 'unseen'
	const action = liftStatus(ctx, self.key).actions.find(pick)
	if (!action) return 'not-offered'
	const signed = await signer.sign(liftRef, toSignedFact(action, self.key), action.key)
	if (!signed) return 'no-key'
	await host.ingest({ liftRef, facts: [signed] })
	return 'signed'
}
