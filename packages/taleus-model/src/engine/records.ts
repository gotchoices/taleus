/**
 * The party's records in the portfolio (`docs/architecture.md` § Portfolio), as the session's
 * `LocalState` holds them: which fields are the party's and kept there, which are this device's
 * own and kept in its slot, and how each party field is written as records.
 *
 * Party fields follow the person to every machine of theirs: what they are called and disclose,
 * their settings and rates, whom they trust, what they set aside, the invitations they made.
 * Device fields are this device's work and caches: formation steps its agent is carrying out, the
 * unit it means a forming tally to be in, its name, and the tallies as it last read them.
 */
import type { PartyRecord, RecordKind } from 'taleus-core'

import { priceKey } from 'taleus-core'
import { initialLocalState, type LocalState, type MadeInvitation, type StoredPrice } from './session.js'

type Settings = LocalState['settings']

/** The settings that follow the party (story 42); the others belong to the device in hand. */
const PARTY_SETTINGS = ['locale', 'displayUnit', 'unitStyle'] as const
const DEVICE_SETTINGS = ['appearance', 'explanations', 'explained'] as const
type PartySetting = (typeof PARTY_SETTINGS)[number]

/** The fields kept in the portfolio: `settings` is only the party's settings. */
export type PartyFields = Pick<
	LocalState,
	'displayName' | 'disclosed' | 'prices' | 'trustedPublishers' | 'trustedAgreements' | 'setAside' | 'madeInvitations'
> & { settings: Pick<Settings, PartySetting> }

const DEVICE_FIELDS = ['answeredInvitations', 'intended', 'pendingAccepts', 'units', 'deviceName', 'lastSummaries', 'claimedNodes'] as const

/** The fields this device keeps for itself: `settings` is only the device's settings. */
export type DeviceFields = Pick<LocalState, (typeof DEVICE_FIELDS)[number]> & {
	settings: Pick<Settings, (typeof DEVICE_SETTINGS)[number]>
}

/** This device's own part of the state, as its slot keeps it. */
export function deviceFieldsOf(local: LocalState): DeviceFields {
	return {
		...(Object.fromEntries(DEVICE_FIELDS.map(field => [field, local[field]])) as Omit<DeviceFields, 'settings'>),
		settings: pick(local.settings, DEVICE_SETTINGS),
	}
}

/** Only the device's part of a saved state: anything else in it is not this slot's to restore. */
export function restoredDeviceFields(saved: Partial<LocalState>, current: LocalState): Partial<LocalState> {
	const fields = Object.fromEntries(DEVICE_FIELDS.filter(field => field in saved).map(field => [field, saved[field]])) as Partial<LocalState>
	return { ...fields, settings: { ...current.settings, ...pick({ ...current.settings, ...saved.settings }, DEVICE_SETTINGS) } }
}

/** The party fields of a state, for telling whether a read of the records changed anything. */
export function partyFieldsIn(local: LocalState): PartyFields {
	const { displayName, disclosed, prices, trustedPublishers, trustedAgreements, setAside, madeInvitations } = local
	return { displayName, disclosed, settings: pick(local.settings, PARTY_SETTINGS), prices, trustedPublishers, trustedAgreements, setAside, madeInvitations }
}

/** A state with these party fields, its device's own settings kept. */
export function withPartyFields(local: LocalState, fields: PartyFields): Partial<LocalState> {
	return { ...fields, settings: { ...local.settings, ...fields.settings } }
}

function pick<T extends object, K extends keyof T>(from: T, keys: readonly K[]): Pick<T, K> {
	return Object.fromEntries(keys.map(key => [key, from[key]])) as Pick<T, K>
}

/** The party fields the records say, over a fresh party's defaults. */
export function partyFieldsOf(records: readonly PartyRecord[]): PartyFields {
	const initial = initialLocalState()
	const fields: PartyFields = {
		displayName: initial.displayName,
		disclosed: {},
		settings: pick(initial.settings, PARTY_SETTINGS),
		prices: [],
		trustedPublishers: [],
		trustedAgreements: [],
		setAside: {},
		madeInvitations: [],
	}
	for (const record of records) readInto(fields, record)
	fields.prices.sort((a, b) => priceKey(a.give.denom, a.receive.denom).localeCompare(priceKey(b.give.denom, b.receive.denom)))
	fields.trustedPublishers.sort((a, b) => a.since.localeCompare(b.since) || a.domain.localeCompare(b.domain))
	fields.madeInvitations.sort((a, b) => a.created.localeCompare(b.created))
	return fields
}

function readInto(fields: PartyFields, { kind, key, value }: PartyRecord): void {
	switch (kind) {
		case 'profile':
			if (key === 'name') fields.displayName = value
			else fields.disclosed[key] = value
			return
		case 'setting':
			if (isPartySetting(key)) Object.assign(fields.settings, { [key]: parsed(value) })
			return
		case 'rate':
			fields.prices.push(parsed(value) as StoredPrice)
			return
		case 'publisher':
			fields.trustedPublishers.push({ domain: key, since: value })
			return
		case 'agreement':
			fields.trustedAgreements.push(key)
			return
		case 'set-aside':
			fields.setAside[key] = value
			return
		case 'invitation':
			fields.madeInvitations.push(parsed(value) as MadeInvitation)
			return
		case 'invoice':
			// An invoice the party issued: read by its lift work (answering a payer), not a party field.
			return
	}
}

function isPartySetting(key: string): key is PartySetting {
	return (PARTY_SETTINGS as readonly string[]).includes(key)
}

function parsed(value: string): unknown {
	return JSON.parse(value)
}

/** One record to write: a party field's change, as the portfolio keeps it. */
export interface RecordWrite {
	kind: RecordKind
	key: string
	value: string | null
}

/** The records a change of settings writes: one per party setting changed. The device's own are not records. */
export function settingWrites(change: Partial<Settings>): RecordWrite[] {
	return PARTY_SETTINGS.filter(key => key in change).map(key => ({ kind: 'setting', key, value: JSON.stringify(change[key]) }))
}

/** Whether a change of settings touches the device's own, which its slot keeps. */
export function changesDeviceSettings(change: Partial<Settings>): boolean {
	return DEVICE_SETTINGS.some(key => key in change)
}

/** A price, kept under its direction (`rate` records hold prices); `undefined` removes it. */
export function priceWrite(give: string, receive: string, price: StoredPrice | undefined): RecordWrite {
	return { kind: 'rate', key: priceKey(give, receive), value: price ? JSON.stringify(price) : null }
}

/** An invitation, keyed by the tally it makes: one each, and short where the token is long. */
export function invitationWrite(made: MadeInvitation): RecordWrite {
	return { kind: 'invitation', key: made.tallyId, value: JSON.stringify(made) }
}
