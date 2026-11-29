/** recovery: answered by the active Taleus model -- see `config.ts`. Screens import from here, unchanged. */
import type { RecoveryModel } from 'taleus-model/recovery'
import { getModel, mockControls } from './config'

export * from 'taleus-model/recovery'

export const readRecovery = (...args: Parameters<RecoveryModel['readRecovery']>): ReturnType<RecoveryModel['readRecovery']> =>
	getModel().recovery.readRecovery(...args)
export const exportOwnerKey = (...args: Parameters<RecoveryModel['exportOwnerKey']>): ReturnType<RecoveryModel['exportOwnerKey']> =>
	getModel().recovery.exportOwnerKey(...args)
export const createRecoveryKey = (
	...args: Parameters<RecoveryModel['createRecoveryKey']>
): ReturnType<RecoveryModel['createRecoveryKey']> => getModel().recovery.createRecoveryKey(...args)
export const withdrawRecoveryKey = (
	...args: Parameters<RecoveryModel['withdrawRecoveryKey']>
): ReturnType<RecoveryModel['withdrawRecoveryKey']> => getModel().recovery.withdrawRecoveryKey(...args)

/** Forget this namespace's mock writes. Tests and scenario capture only. */
export function resetRecovery(): void {
	mockControls().reset('recovery')
}
