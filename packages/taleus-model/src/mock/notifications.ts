import { listDevices } from './devices.js'
import type { NotificationSettings } from '../notifications.js'
import type { Result } from '../types.js'

export async function readNotifications(): Promise<Result<NotificationSettings>> {
	const devices = await listDevices()
	if (!devices.ok) {
		return devices
	}
	return {
		ok: true,
		value: { canNotify: false, hasAlwaysOnDevice: devices.value.some(device => device.alwaysOn && !device.thisDevice) },
	}
}

export function resetNotifications(): void {}
