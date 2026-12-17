/** records: answered by the active Taleus model -- see `config.ts`. Screens import from here, unchanged. */
import type { RecordsModel } from 'taleus-model/records'
import { getModel } from './config'

export * from 'taleus-model/records'

export const recordsSaving = (): ReturnType<RecordsModel['saving']> => getModel().records.saving()
export const onRecordsSaving = (...args: Parameters<RecordsModel['onSaving']>): ReturnType<RecordsModel['onSaving']> =>
	getModel().records.onSaving(...args)
