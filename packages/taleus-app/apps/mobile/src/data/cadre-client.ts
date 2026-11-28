/**
 * The party's cadre on this phone, through `@serfab/cadre-client`: its machines, their names and
 * presence, removing one. The client is created once over the kit's phone node; the model reaches it
 * only through `CadrePort`, so it never loads the Sereus stack.
 */
import { cadronPresence, type CadreMachine as Cadron, type CadreResult, type RemovalPlan } from '@serfab/cadre-client'
import { createCadreClient, edgeNodeHost, type CadreClient } from '@serfab/cadre-client/sereus'
import type { EdgeNode } from '@serfab/cadre-core/edge-node'
import type { DurableSlot, KeyStore } from '@serfab/cadre-core'
import type { CadreMachine, CadrePort, RetirePlan } from 'taleus-model/devices'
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

/** What the model asks of the cadre, answered by the client. */
export function cadrePort(client: CadreClient): CadrePort {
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
