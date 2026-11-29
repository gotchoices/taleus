/** notifications: answered by the active Taleus model -- see `config.ts`. Screens import from here, unchanged. */
import type { NotificationsModel } from 'taleus-model/notifications'
import { getModel, mockControls } from './config'

export * from 'taleus-model/notifications'

export const readNotifications = (...args: Parameters<NotificationsModel['readNotifications']>): ReturnType<NotificationsModel['readNotifications']> =>
	getModel().notifications.readNotifications(...args)

/** Forget this namespace's mock writes. Tests and scenario capture only. */
export function resetNotifications(): void {
	mockControls().reset('notifications')
}
