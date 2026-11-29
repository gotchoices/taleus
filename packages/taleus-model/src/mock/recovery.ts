import { fixture } from '../fixtures.js'
import { getVariant } from '../variant.js'
import type { Recovery, RecoveryKey } from '../recovery.js'
import type { Result } from '../types.js'
import { listDevices } from './devices.js'

let minted: RecoveryKey[] = []
let withdrawn: string[] = []

/** Sample export and key texts: the shapes Sereus writes, holding nothing. */
const SAMPLE_EXPORT = 'sereus-owner-key-locked:1.c2FtcGxlLW9ubHk'
const SAMPLE_KEY = 'sereus-owner-grant:1.c2FtcGxlLW9ubHk'

export async function readRecovery(): Promise<Result<Recovery>> {
	const data = fixture(`recovery.${getVariant() === 'empty' ? 'empty' : 'happy'}`) as { recovery: Omit<Recovery, 'cadrons' | 'alwaysOnElsewhere'> }
	const devices = await listDevices()
	if (!devices.ok) {
		return devices
	}
	const keys = [...data.recovery.keys, ...minted].map(key => (withdrawn.includes(key.id) ? { ...key, live: false } : key))
	return {
		ok: true,
		value: {
			ownerHere: data.recovery.ownerHere,
			cadrons: devices.value.length,
			alwaysOnElsewhere: devices.value.some(device => device.alwaysOn && !device.thisDevice),
			keys,
		},
	}
}

export async function exportOwnerKey(passphrase: string): Promise<Result<string>> {
	return passphrase
		? { ok: true, value: SAMPLE_EXPORT }
		: { ok: false, error: { kind: 'passphrase-required', message: 'A passphrase is needed.', retryable: false } }
}

export async function createRecoveryKey(label: string): Promise<Result<{ text: string; recovery: Recovery }>> {
	minted = [...minted, { id: `grant:${minted.length + 1}`, label: label.trim() || null, live: true }]
	const recovery = await readRecovery()
	return recovery.ok ? { ok: true, value: { text: SAMPLE_KEY, recovery: recovery.value } } : recovery
}

export async function withdrawRecoveryKey(id: string): Promise<Result<Recovery>> {
	withdrawn = [...withdrawn, id]
	return readRecovery()
}

export function resetRecovery(): void {
	minted = []
	withdrawn = []
}
