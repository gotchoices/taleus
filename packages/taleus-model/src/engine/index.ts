/**
 * The engine model: every namespace answered by taleus-core.
 *
 * `createEngineModel` gives one party's model over any core store. `createLocalWorld` is the
 * one-device arrangement: this party plus a simulated counterparty, both on one in-memory fabric
 * -- real schema, real signatures, real refusals, and no network.
 */
import { MemoryFabric } from 'taleus-core'
import tallySchema from 'taleus-core/schema-text/draft1'

import type { TaleusModel } from '../model.js'
import type { DocumentCache, Fetch } from '../contracts/index.js'
import { invitationsModel, partyModel } from './formation.js'
import { attentionModel } from './derived.js'
import { positionModel } from './position.js'
import { entriesModel, requestsModel } from './ledger.js'
import { localAreas } from './local.js'
import { publishersModel } from './publishers.js'
import { Session, type PartyIdentity, type SessionOptions } from './session.js'
import { offersModel, talliesModel, tallyModel } from './tallies.js'
import { guarded } from './unavailable.js'

export type { DurableText, PartyIdentity, SessionOptions, SessionStorage } from './session.js'

export interface EngineModel {
	model: TaleusModel
	/** Resolves when this party's agent has nothing left in hand. Tests and simulations wait on it. */
	settled(): Promise<void>
	stop(): Promise<void>
	/** Agent runs so far. */
	runs(): number
}

export async function createEngineModel(options: SessionOptions): Promise<EngineModel> {
	const session = new Session(options)
	// What this device kept: its local choices, then its identity. An identity passed in wins.
	await session.restoreState()
	const identity = options.identity ?? (await session.restoredIdentity())
	if (identity) await session.start(identity)
	const local = localAreas(session)
	const model: TaleusModel = {
		// The namespaces that read the tallies' stores: an unreachable store is a retryable failure.
		party: guarded(partyModel(session)),
		invitations: guarded(invitationsModel(session)),
		offers: guarded(offersModel(session)),
		tallies: guarded(talliesModel(session)),
		tally: guarded(tallyModel(session)),
		entries: guarded(entriesModel(session)),
		requests: guarded(requestsModel(session)),
		attention: guarded(attentionModel(session)),
		position: guarded(positionModel(session, () => local.displayUnit(), () => local.prices())),
		settings: local.settings,
		notifications: local.notifications,
		rates: local.rates,
		records: {
			saving: () => session.recordsSaving(),
			onSaving: listener => session.onRecordsSaving(listener),
			refresh: () => session.refreshRecords(),
		},
		devices: local.devices,
		recovery: local.recovery,
		profile: local.profile,
		publishers: guarded(publishersModel(session)),
		standing: local.standing,
	}
	return {
		model,
		settled: () => session.settled(),
		stop: async () => {
			await session.saved()
			await session.stop()
		},
		runs: () => session.runs,
	}
}

export interface LocalWorldOptions {
	/** The tally schema's text. Defaults to the core's `draft1`. */
	schema?: string
	now?: () => Date
	/** Each party's copies of contract documents (one cache per party); memory if absent. */
	documents?: () => DocumentCache
	/** Where documents are fetched from; the platform's `fetch` by default. */
	fetch?: Fetch
	/** This party's identity, if it already has one. */
	identity?: PartyIdentity
	counterpartyName?: string
	/**
	 * The counterparty takes up every invitation this party makes, as soon as it is made,
	 * extending the same credit it was offered. For an app on one device, where nobody else
	 * could; a test that takes them up itself leaves it off.
	 */
	takeUpInvitations?: boolean
}

export interface LocalWorld {
	/** This party: what the screens see. */
	me: EngineModel
	/** Someone to trade with: a second, scripted party on the same fabric. Never a screen's. */
	counterparty: EngineModel
	/** Wait until both parties' agents have gone quiet -- an act by one wakes the other. */
	settled(): Promise<void>
}

export async function createLocalWorld(options: LocalWorldOptions): Promise<LocalWorld> {
	const fabric = new MemoryFabric(options.schema ?? tallySchema)
	const common = { now: options.now, fetch: options.fetch }
	const me = await createEngineModel({ ...common, store: fabric.provider('me'), identity: options.identity, documents: options.documents?.() })
	const counterparty = await createEngineModel({ ...common, store: fabric.provider('counterparty'), acceptOffers: true, documents: options.documents?.() })
	await counterparty.model.party.createIdentity()
	await counterparty.model.party.setDisplayName(options.counterpartyName ?? 'Sam (simulated)')
	const takingUp = new Set<Promise<void>>()
	if (options.takeUpInvitations) takeUpInvitations(me.model, counterparty.model, takingUp)

	async function settled(): Promise<void> {
		// Each party's act can wake the other, so wait until a full round passes with no new runs.
		for (let round = 0; round < 50; round++) {
			await Promise.all([...takingUp])
			const before = me.runs() + counterparty.runs()
			await me.settled()
			await counterparty.settled()
			if (me.runs() + counterparty.runs() === before && takingUp.size === 0) return
		}
		throw new Error('the two parties never went quiet')
	}

	return { me, counterparty, settled }
}

/** Have `them` take up every invitation `me` makes, on the terms it offers; `pending` holds each take-up until done. */
function takeUpInvitations(me: TaleusModel, them: TaleusModel, pending: Set<Promise<void>>): void {
	const invitations = me.invitations
	const createInvitation = invitations.createInvitation.bind(invitations)
	invitations.createInvitation = async draft => {
		const made = await createInvitation(draft)
		if (made.ok) {
			const response = { disclose: {}, creditLimit: draft.creditLimit, noticeDays: draft.noticeDays }
			const takingUp = them.invitations.respondToInvitation(made.value.token, 'accept', response).then(taken => {
				if (!taken.ok) console.warn('simulated counterparty could not take up an invitation:', taken.error.message)
			})
			pending.add(takingUp)
			void takingUp.finally(() => pending.delete(takingUp))
		}
		return made
	}
}
