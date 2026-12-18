/**
 * The areas that live on this device and never on a tally: settings, notifications, rates and
 * devices -- plus the profile, which is device state that reaches counterparties only as the
 * certificate this party publishes, and the standing invitation, which needs Sereus support first.
 *
 * All of it starts empty and neutral. Engine mode must never borrow the mock's fixtures here:
 * they hold sample people.
 */
import type { CadreMachine, CadrePort, Device, DevicesModel, RetirePlan } from '../devices.js'
import type { Result } from '../types.js'
import type { NotificationsModel } from '../notifications.js'
import type { Delivery, Field, Profile, ProfileModel } from '../profile.js'
import { priceRefusal, type Price, type RatesModel, type RatesPage } from '../rates.js'
import type { Recovery, RecoveryModel } from '../recovery.js'
import type { HeldUnit, SettingsModel } from '../settings.js'
import type { StandingModel } from '../standing.js'
import { PRICE_ACTION, priceFields } from 'taleus-core'
import type { Session, StoredPrice } from './session.js'
import { failed, nameOf, ok, stateOf, unsupported } from './translate.js'
import { standingUnsupported } from './formation.js'
import { changesDeviceSettings, priceWrite, settingWrites } from './records.js'

export interface LocalAreas {
	settings: SettingsModel
	notifications: NotificationsModel
	rates: RatesModel
	devices: DevicesModel
	recovery: RecoveryModel
	profile: ProfileModel
	standing: StandingModel
	displayUnit(): string
	/** The party's prices, each with whether its owner signature holds. */
	prices(): Promise<Price[]>
}

export function localAreas(session: Session): LocalAreas {
	const { local } = session
	const thisDevice = (): Device => ({
		id: 'this-device',
		name: local.deviceName,
		kind: 'phone',
		lastActive: session.now().toISOString(),
		thisDevice: true,
		contributes: ['durability', 'availability'],
	})

	/**
	 * The units this party holds: whatever its tallies are in, a tally not readable just now
	 * counted in its unit as last read (as the tally list shows it).
	 */
	async function unitsHeld(): Promise<HeldUnit[]> {
		const units = [
			...(await session.views()).map(({ view }) => session.unitOf(view)),
			...Object.values(session.local.lastSummaries).map(summary => summary.unit),
		]
		const seen = new Map<string, HeldUnit>()
		for (const unit of units) {
			if (seen.has(unit.denom)) continue
			seen.set(unit.denom, { ...unit, priced: local.prices.some(p => p.give.denom === unit.denom || p.receive.denom === unit.denom) })
		}
		return [...seen.values()]
	}

	/** A machine of the cadre as a device. This device keeps the name and contribution it always had. */
	function deviceOf(machine: CadreMachine): Device {
		if (machine.thisDevice) return { ...thisDevice(), id: machine.id }
		// A node says itself whether it stays on, some while after it joins; one this device claimed
		// by its code is a node meanwhile. Anything else not yet said is not called a phone.
		const said = machine.alwaysOn ?? (local.claimedNodes.includes(machine.id) ? true : null)
		const alwaysOn = said === true
		const heard = machine.reachable || machine.lastSeenAt === null ? session.now().getTime() : machine.lastSeenAt
		return {
			id: machine.id,
			name: machine.name ?? '',
			kind: said === null ? 'unknown' : alwaysOn ? 'node' : 'phone',
			lastActive: new Date(heard).toISOString(),
			alwaysOn,
			contributes: alwaysOn ? ['durability', 'availability'] : ['durability'],
			hostedBy: null,
			reachable: machine.reachable,
		}
	}

	/**
	 * Devices over the party's cadre. Retiring takes the machine out of the cadre completely, and
	 * needs no answer from it: a lost phone is retired from its record. The last device is refused.
	 */
	function cadreDevices(cadre: CadrePort): DevicesModel {
		const listDevices = async (): Promise<Result<Device[]>> => {
			const machines = await cadre.machines()
			return machines.ok ? ok(machines.value.map(deviceOf)) : machines
		}
		const thenList = async (done: Result<void>): Promise<Result<Device[]>> => (done.ok ? listDevices() : done)
		return {
			listDevices,
			async renameDevice(id, name) {
				const current = await listDevices()
				if (!current.ok) return current
				const device = current.value.find(d => d.id === id)
				if (!device) return failed<Device[]>('not-found', `no device ${id}`)
				if (!device.thisDevice) return thenList(await cadre.rename(id, name))
				local.deviceName = name
				session.changed()
				return listDevices()
			},
			async retireDevice(id) {
				const current = await listDevices()
				if (!current.ok) return current
				if (current.value.length <= 1) return failed<Device[]>('last-device', 'Nothing else of yours could act as you.')
				return thenList(await cadre.remove(id))
			},
			async planRetire(id) {
				const current = await listDevices()
				if (!current.ok) return current
				if (current.value.length <= 1) return ok(refusedPlan('last-device'))
				return cadre.plan(id)
			},
			inspectNode: code => cadre.inspect(code),
			async claimNode(code) {
				const preview = await cadre.inspect(code)
				const claimed = await cadre.claim(code)
				if (claimed.ok && preview.ok && !local.claimedNodes.includes(preview.value.id)) {
					local.claimedNodes.push(preview.value.id)
					session.changed()
				}
				return thenList(claimed)
			},
		}
	}

	/** Recovery over the party's cadre (story 12): the owner key, and the recovery keys it issued. */
	function cadreRecovery(cadre: CadrePort): RecoveryModel {
		async function readRecovery(): Promise<Result<Recovery>> {
			const [owner, machines, keys] = await Promise.all([cadre.ownerHere(), cadre.machines(), cadre.recoveryKeys()])
			if (!owner.ok) return owner
			if (!machines.ok) return machines
			if (!keys.ok) return keys
			return ok({
				ownerHere: owner.value,
				cadrons: machines.value.length,
				alwaysOnElsewhere: machines.value.some(m => !m.thisDevice && m.alwaysOn === true),
				keys: keys.value,
			})
		}
		return {
			readRecovery,
			exportOwnerKey: passphrase => cadre.exportOwnerKey(passphrase),
			async createRecoveryKey(label) {
				const text = await cadre.createRecoveryKey(label)
				if (!text.ok) return text
				const recovery = await readRecovery()
				return recovery.ok ? ok({ text: text.value, recovery: recovery.value }) : recovery
			},
			async withdrawRecoveryKey(id) {
				const withdrawn = await cadre.withdrawRecoveryKey(id)
				return withdrawn.ok ? readRecovery() : withdrawn
			},
		}
	}

	// The party's settings travel when the session keeps its records in the party's portfolio.
	const readSettings = async () => ok({ ...local.settings, unitsHeld: await unitsHeld(), travels: session.recordsTravel() })
	/** The party's prices, each signature checked against the party's owner keys as read. */
	/** The party's prices, each with whether its owner signature holds. */
	const prices = async (): Promise<Price[]> =>
		await Promise.all(local.prices.map(async ({ approval, ...price }) => ({
			...price,
			signed: approval !== undefined && (await session.verifyRecord(PRICE_ACTION, priceFields(price), approval)),
		})))

	const readRates = async () => {
		const held = await unitsHeld()
		return ok({ prices: await prices(), held, unpriced: held.filter(u => !u.priced), conversions: [] })
	}

	async function readProfile() {
		const held: Field[] = Object.entries(session.certificate()).map(([key, value]) => ({ key, value }))
		const disclosures: Profile['disclosures'] = []
		for (const { view } of await session.views()) {
			if (view.counterparty.sid === '') continue
			const fields = (certificate: unknown): Field[] =>
				Object.entries((certificate ?? {}) as Record<string, unknown>)
					.filter(([, v]) => typeof v === 'string')
					.map(([key, value]) => ({ key, value: value as string }))
			disclosures.push({
				tallyId: view.ref.id,
				counterparty: { sid: view.counterparty.sid, name: nameOf(view.counterparty.sid, view.counterparty.certificate) },
				state: stateOf(view.state),
				reachable: true,
				sent: fields(view.me.certificate),
				received: fields(view.counterparty.certificate),
				requests: [],
			})
		}
		return ok({ held, disclosures })
	}

	/** Publish this party's whole certificate on one tally -- the core's unit of disclosure. */
	async function publishTo(tallyId: string): Promise<boolean> {
		const tally = await session.tally(tallyId)
		if (!tally) return false
		return (await tally.publishCertificate(session.certificate())).ok
	}

	return {
		displayUnit: () => local.settings.displayUnit,
		prices,

		settings: {
			readSettings,
			async writeSettings(change) {
				const { unitsHeld: _held, travels: _travels, ...rest } = change
				Object.assign(local.settings, rest)
				session.keep(...settingWrites(rest))
				if (changesDeviceSettings(rest)) session.changed()
				return readSettings()
			},
		},

		notifications: {
			async readNotifications() {
				const devices = session.options.cadre ? await session.options.cadre.machines() : ok([])
				if (!devices.ok) return devices
				return ok({ canNotify: false, hasAlwaysOnDevice: devices.value.some(m => !m.thisDevice && m.alwaysOn === true) })
			},
		},

		rates: {
			readRates,
			async setPrice(draft) {
				const refusal = priceRefusal(draft)
				if (refusal) return failed<RatesPage>('invalid', refusal)
				const unsigned = { ...draft, setAt: session.now().toISOString() }
				// Signed by an owner key here; where there is none it is kept, and converts nothing.
				const approval = await session.signRecord(PRICE_ACTION, priceFields(unsigned))
				const price: StoredPrice = { ...unsigned, ...(approval ? { approval } : {}) }
				local.prices = [...local.prices.filter(p => !sameDirection(p, draft.give.denom, draft.receive.denom)), price]
				session.keep(priceWrite(draft.give.denom, draft.receive.denom, price))
				return readRates()
			},
			async clearPrice(give, receive) {
				local.prices = local.prices.filter(p => !sameDirection(p, give, receive))
				session.keep(priceWrite(give, receive, undefined))
				return readRates()
			},
		},

		devices: session.options.cadre ? cadreDevices(session.options.cadre) : {
			async listDevices() {
				return ok([thisDevice()])
			},
			async renameDevice(id, name) {
				if (id !== thisDevice().id) return failed<Device[]>('not-found', `no device ${id}`)
				local.deviceName = name
				session.changed()
				return ok([thisDevice()])
			},
			async retireDevice() {
				return unsupported('Retiring a device')
			},
			// Without a cadre the engine knows only this device, which is the last one.
			planRetire: () => Promise.resolve(ok(refusedPlan('last-device'))),
			inspectNode: async () => cadreUnsupported('Adding a node'),
			claimNode: async () => cadreUnsupported('Adding a node'),
		},

		recovery: session.options.cadre ? cadreRecovery(session.options.cadre) : {
			async readRecovery() {
				return ok({ ownerHere: false, cadrons: 1, alwaysOnElsewhere: false, keys: [] })
			},
			exportOwnerKey: async () => cadreUnsupported('Exporting the owner key'),
			createRecoveryKey: async () => cadreUnsupported('Making a recovery key'),
			withdrawRecoveryKey: async () => cadreUnsupported('Withdrawing a recovery key'),
		},

		profile: {
			readProfile,
			async setField(key, value) {
				// Held on this device. It reaches a counterparty only when the party authorizes it.
				if (key === 'name') local.displayName = value
				else local.disclosed[key] = value
				session.keep({ kind: 'profile', key, value })
				return readProfile()
			},
			async authorizeCorrection(_key, tallyIds) {
				const deliveries: Delivery[] = []
				for (const tallyId of tallyIds) {
					const tally = await session.tally(tallyId)
					const view = tally ? await tally.read() : undefined
					deliveries.push({
						tallyId,
						name: view ? nameOf(view.counterparty.sid, view.counterparty.certificate) : tallyId,
						delivered: await publishTo(tallyId),
					})
				}
				return ok(deliveries)
			},
			async discloseMore(tallyId) {
				// The core publishes a certificate whole, so "more" means the full current set.
				// Choosing which fields each counterparty sees is not built yet (story 11).
				if (!(await publishTo(tallyId))) return failed<Profile>('not-found', `could not publish to ${tallyId}`)
				return readProfile()
			},
			async askFor() {
				return unsupported('Asking a counterparty for details')
			},
			async answerRequest() {
				return unsupported('Answering a request for details')
			},
		},

		standing: {
			async readStanding() {
				return ok(null)
			},
			publishStanding: async () => standingUnsupported(),
			withdrawStanding: async () => standingUnsupported(),
		},
	}
}

/** What needs the party's cadre, in an engine running without one (a local store). */
function cadreUnsupported<T>(what: string): Result<T> {
	return unsupported(`${what} without a cadre`)
}

/** A plan that is a refusal: nothing would change. */
function refusedPlan(refusal: NonNullable<RetirePlan['refusal']>): RetirePlan {
	return { refusal, invitations: 0, tallies: { now: 0, later: 0, partner: 0 } }
}

/** Whether a price is the one for giving up `give` for `receive`. */
function sameDirection(price: StoredPrice, give: string, receive: string): boolean {
	return price.give.denom === give && price.receive.denom === receive
}
