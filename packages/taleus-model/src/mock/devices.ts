import type { NodePreview, RetirePlan } from '../devices.js'
import type { Device } from '../party.js'
import { readParty } from './party.js'
import type { Result } from '../types.js'

let written: Device[] | undefined
let retired: string[] = []

export async function listDevices(): Promise<Result<Device[]>> {
	if (written) {
		return { ok: true, value: written }
	}
	const party = await readParty()
	if (!party.ok) {
		return party
	}
	const devices = (party.value?.devices ?? []).filter(device => !retired.includes(device.id))
	return { ok: true, value: devices }
}

/** Story 13 path E: the list should be meaningful to the party, not to a machine. */
export async function renameDevice(id: string, name: string): Promise<Result<Device[]>> {
	const current = await listDevices()
	if (!current.ok) {
		return current
	}
	written = current.value.map(device => (device.id === id ? { ...device, name } : device))
	return { ok: true, value: written }
}

/**
 * Retiring stops future acts and undoes nothing already done (path C). It does not need the device
 * to answer, so a quiet one is retired like any other. The party's last remaining device is refused
 * outright (path D).
 */
export async function retireDevice(id: string): Promise<Result<Device[]>> {
	const current = await listDevices()
	if (!current.ok) {
		return current
	}
	if (current.value.length <= 1) {
		return {
			ok: false,
			error: {
				kind: 'last-device',
				message: 'Nothing else of yours could act as you.',
				retryable: false,
			},
		}
	}
	written = current.value.filter(device => device.id !== id)
	retired = [...retired, id]
	return { ok: true, value: written }
}

/**
 * What retiring would change (story 13 step 8). The sample party's invitations and tallies are
 * fixed: one invitation withdrawn, two tallies re-keyed now, and one whose other party must accept
 * the new key (path C 1.4), so every part of the confirmation shows.
 */
export async function planRetire(id: string): Promise<Result<RetirePlan>> {
	const current = await listDevices()
	if (!current.ok) {
		return current
	}
	const refused = (refusal: NonNullable<RetirePlan['refusal']>): Result<RetirePlan> => ({
		ok: true,
		value: { refusal, invitations: 0, tallies: { now: 0, later: 0, partner: 0 } },
	})
	if (current.value.length <= 1) {
		return refused('last-device')
	}
	if (current.value.find(device => device.id === id)?.thisDevice) {
		return refused('this-device')
	}
	return { ok: true, value: { refusal: null, invitations: 1, tallies: { now: 2, later: 0, partner: 1 } } }
}

/** A node code is Sereus's `sereus-join:` text; the mock reads any such text as the sample node. */
const SAMPLE_NODE: NodePreview = { id: 'dev:home-node', reach: 'anywhere', ownerFingerprint: 'k7Qm2x' }

function readCode(code: string): Result<NodePreview> {
	return code.trim().startsWith('sereus-join:')
		? { ok: true, value: SAMPLE_NODE }
		: { ok: false, error: { kind: 'invalid-node-code', message: 'That is not a node code.', retryable: false } }
}

export async function inspectNode(code: string): Promise<Result<NodePreview>> {
	return readCode(code)
}

/** Story 14 step 5: the node joins and shows up as a cadron that stays on. */
export async function claimNode(code: string): Promise<Result<Device[]>> {
	const preview = readCode(code)
	if (!preview.ok) {
		return preview
	}
	const current = await listDevices()
	if (!current.ok) {
		return current
	}
	const now = new Date().toISOString()
	written = [
		...current.value.filter(device => device.id !== preview.value.id),
		{
			id: preview.value.id,
			name: '',
			kind: 'node',
			lastActive: now,
			alwaysOn: true,
			contributes: ['durability', 'availability'],
			hostedBy: null,
			reachable: true,
		},
	]
	return { ok: true, value: written }
}

export function resetDevices(): void {
	written = undefined
	retired = []
}
