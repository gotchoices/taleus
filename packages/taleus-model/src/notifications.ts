/** notifications: shapes shared by every implementation of the model (story 43). */
import type { Result } from './types.js'

/**
 * What this app can do about notifications.
 *
 * A sleeping phone can be woken only through Apple's or Google's push service, which Sereus does
 * not yet offer apps (story 43 § What Sereus can do). What the app can do without it is a check-in
 * reminder and a notice while it is running; both need a local-notification library this build
 * does not have yet, so `canNotify` is false and the screen promises nothing.
 */
export interface NotificationSettings {
	/** Whether this build can raise a notice at all. */
	canNotify: boolean
	/** Whether a cadron of the party's stays on, which keeps tallies working while the phone sleeps. */
	hasAlwaysOnDevice: boolean
}

/** What a screen can read about notifications. Both the mock and the engine implement it. */
export interface NotificationsModel {
	readNotifications(): Promise<Result<NotificationSettings>>
}
