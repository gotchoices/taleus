/** devices: shapes and policy shared by every implementation of the model. */
import { type Result, daysSince } from './types.js'
import type { Device } from './party.js'
export type { Device } from './party.js'

/**
 * A device quiet for this long is worth noticing. The app says how long, and
 * never why: whether it is unplugged, out of signal or gone for good is not
 * something it can know, and guessing on the party's behalf would be worse than
 * silence (story 13 path B).
 */
export const quietAfterDays = 14

export function quietFor(device: Device, now: number = Date.now()): number {
	return daysSince(device.lastActive, now)
}

export function isQuiet(device: Device, now: number = Date.now()): boolean {
	return quietFor(device, now) >= quietAfterDays
}

/** Whether anything of this party's stays on — the whole of story 13 step 3. */
export function hasAlwaysOn(devices: Device[]): boolean {
	return devices.some(device => device.alwaysOn)
}

/**
 * One machine of the party's cadre, as the platform reports it: what the engine needs to list it as
 * a device. `reachable` is the platform's judgement of presence, never a guess about why.
 */
export interface CadreMachine {
	id: string
	thisDevice: boolean
	/** The party's own name for it, or null when they have not named it. */
	name: string | null
	/** It says it stays on; null until it has said. */
	alwaysOn: boolean | null
	/** When it was last heard from (epoch ms), or null when unknown. */
	lastSeenAt: number | null
	reachable: boolean
}

/**
 * The party's cadre, which the platform manages (on the phone, `@serfab/cadre-client`). The engine
 * lists and changes devices through it; without one it knows only this device.
 */
export interface CadrePort {
	machines(): Promise<Result<CadreMachine[]>>
	/** What removing a machine would change, without changing anything. */
	plan(id: string): Promise<Result<RetirePlan>>
	/** Name a machine other than this one. */
	rename(id: string, name: string): Promise<Result<void>>
	/** Take a machine out of the cadre completely. */
	remove(id: string): Promise<Result<void>>
}

/**
 * What retiring a device would change, told before the party confirms (story 13 step 8). `refusal`
 * says why it is not offered at all: the party's last device (path D), the device in hand, which is
 * retired from another (path F), or this device holding no owner key, so it cannot retire anything.
 */
export interface RetirePlan {
	refusal: 'last-device' | 'this-device' | 'not-an-owner' | null
	/** Invitations it could have used to come back, withdrawn with it. */
	invitations: number
	/**
	 * The tallies whose key it held, by when that key is replaced: `now`, by this retiring; `later`,
	 * by another device of the party's that keeps the tally; `partner`, once the tally's other party
	 * accepts the new key (path C 1.4) -- until then the retired device can still read it.
	 */
	tallies: { now: number; later: number; partner: number }
}

/** What a screen can read and do about devices. Both the mock and the engine implement it. */
export interface DevicesModel {
	listDevices(): Promise<Result<Device[]>>
	/** Story 13 path E: the list should be meaningful to the party, not to a machine. */
	renameDevice(id: string, name: string): Promise<Result<Device[]>>
	/**
	 * Retiring stops future acts and undoes nothing already done (path C). It does not need the
	 * device to answer. The party's last remaining device is refused outright (path D).
	 */
	retireDevice(id: string): Promise<Result<Device[]>>
	/** What retiring it would change, for the confirmation; changes nothing. */
	planRetire(id: string): Promise<Result<RetirePlan>>
	/**
	 * Adding one. *How* a party stands up something that stays on is a platform
	 * question still settling (story 13 § Open), so this records the decision and
	 * not the provisioning.
	 */
	addDevice(draft: {
		name: string
		kind: Device['kind']
		hostedBy?: string | null
	}): Promise<Result<Device[]>>
}
