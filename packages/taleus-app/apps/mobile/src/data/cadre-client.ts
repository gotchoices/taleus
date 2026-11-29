/**
 * The party's cadre on this phone, through `@serfab/cadre-client`: its machines, their names and
 * presence, claiming and removing one. The owner key's export and recovery keys (Sereus backup
 * grants) come from the phone node itself, which cadre-client does not wrap. The client is created
 * once over the kit's phone node; the model reaches it only through `CadrePort`, so it never loads
 * the Sereus stack.
 */
import { cadronPresence, type CadreMachine as Cadron, type CadreResult, type RemovalPlan } from '@serfab/cadre-client'
import { createCadreClient, edgeNodeHost, type CadreClient } from '@serfab/cadre-client/sereus'
import type { EdgeNode } from '@serfab/cadre-core/edge-node'
import type { DurableSlot, KeyStore } from '@serfab/cadre-core'
import type { CadreMachine, CadrePort, RecoveryKey, RetirePlan } from 'taleus-model/devices'
import type { Result } from 'taleus-model'

export interface PhoneCadreOptions {
	/** The kit's key store over this phone's secure store: where the owner key is, for its backup. */
	ownerKeyStore: KeyStore
	/** Where this phone keeps its cadron preferences (names, which to name first in invitations). */
	preferences: DurableSlot
}

/** The cadre client over the phone node. Create once, for the app's lifetime. */
export function phoneCadreClient(phone: EdgeNode, options: PhoneCadreOptions): CadreClient {
	return createCadreClient(edgeNodeHost(phone, { ownerKeyStore: options.ownerKeyStore, preferences: options.preferences }))
}

/** What the model asks of the cadre, answered by the client and the phone node. */
export function cadrePort(client: CadreClient, phone: EdgeNode): CadrePort {
	return {
		async machines() {
			const status = await client.cadre.status()
			return status.ok ? { ok: true, value: status.value.machines.map(machineOf) } : failureOf(status)
		},
		async plan(id) {
			const plan = await client.cadre.planRemoval(id)
			return plan.ok ? { ok: true, value: retirePlanOf(plan.value) } : failureOf(plan)
		},
		async rename(id, name) {
			const { names } = await client.invitations.preferences()
			const kept = await client.invitations.setPreferences({ names: { ...names, [id]: name } })
			return kept.ok ? { ok: true, value: undefined } : failureOf(kept)
		},
		async remove(id) {
			const removed = await client.cadre.removeMachine(id)
			return removed.ok ? { ok: true, value: undefined } : failureOf(removed)
		},
		async inspect(code) {
			const preview = await client.cadre.inspectNodeCode(code)
			return preview.ok
				? { ok: true, value: { id: preview.value.peerId, reach: preview.value.reach, ownerFingerprint: preview.value.ownerFingerprint } }
				: failureOf(preview)
		},
		async claim(code) {
			const claimed = await client.cadre.claimNode(code)
			return claimed.ok ? { ok: true, value: undefined } : failureOf(claimed)
		},
		async ownerHere() {
			const status = await client.cadre.status()
			return status.ok ? { ok: true, value: status.value.ownerEnrolled } : failureOf(status)
		},
		exportOwnerKey: passphrase =>
			attempt('export-failed', async () => (await phone.exportOwnerKey({ passphrase, label: 'Taleus export' })).exportText),
		recoveryKeys: () => attempt('recovery-unreadable', async () => (await phone.listOwnerGrants()).filter(isRecoveryKey).map(recoveryKeyOf)),
		createRecoveryKey: label =>
			attempt('recovery-failed', async () => (await phone.createOwnerGrant({ label, expiresInMs: null, uses: 1 })).encoded),
		withdrawRecoveryKey: id =>
			attempt('recovery-failed', async () => {
				await phone.withdrawOwnerGrant(id)
			}),
	}
}

type GrantStatus = Awaited<ReturnType<EdgeNode['listOwnerGrants']>>[number]

/** A recovery key is a grant with no expiry; short-lived grants are for handing to a device in hand. */
function isRecoveryKey(status: GrantStatus): boolean {
	return status.grant.expiresAt === null
}

function recoveryKeyOf(status: GrantStatus): RecoveryKey {
	return { id: status.grant.key, label: status.grant.label, live: status.live }
}

/** A phone-node call as a result: what it threw becomes a failure the screen can word. */
async function attempt<T>(kind: string, run: () => Promise<T>): Promise<Result<T>> {
	try {
		return { ok: true, value: await run() }
	} catch (error) {
		const code = (error as { code?: unknown }).code
		const message = error instanceof Error ? error.message : String(error)
		return { ok: false, error: { kind: typeof code === 'string' ? code : kind, message, retryable: false } }
	}
}

function machineOf(cadron: Cadron): CadreMachine {
	const presence = cadronPresence(cadron)
	return {
		id: cadron.peerId,
		thisDevice: cadron.thisDevice,
		name: cadron.name ?? null,
		alwaysOn: cadron.alwaysOn,
		lastSeenAt: cadron.lastSeenAt,
		reachable: cadron.thisDevice || presence === 'connected' || presence === 'recent',
	}
}

/** Each tally is a closed strand, so the strands whose key is replaced are the tallies. */
function retirePlanOf(plan: RemovalPlan): RetirePlan {
	const count = (replaced: RemovalPlan['closedStrands'][number]['replaced']) =>
		plan.closedStrands.filter(strand => strand.replaced === replaced).length
	return {
		refusal: plan.refusal === 'self' ? 'this-device' : plan.refusal,
		invitations: plan.invitations,
		tallies: { now: count('here'), later: count('later'), partner: count('another-party') },
	}
}

/** The client's failure as the model's: its kind, words and retry advice carry over. */
function failureOf<T>(result: Extract<CadreResult<unknown>, { ok: false }>): Result<T> {
	const { kind, message, retryable } = result.error
	return { ok: false, error: { kind, message, retryable } }
}
