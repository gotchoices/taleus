/** rates: the party's prices, answered by the active Taleus model -- see `config.ts`. Screens import from here, unchanged. */
import type { RatesModel } from 'taleus-model/rates'
import { getModel, mockControls } from './config'

export * from 'taleus-model/rates'

export const readRates = (...args: Parameters<RatesModel['readRates']>): ReturnType<RatesModel['readRates']> =>
	getModel().rates.readRates(...args)
export const setPrice = (...args: Parameters<RatesModel['setPrice']>): ReturnType<RatesModel['setPrice']> =>
	getModel().rates.setPrice(...args)
export const clearPrice = (...args: Parameters<RatesModel['clearPrice']>): ReturnType<RatesModel['clearPrice']> =>
	getModel().rates.clearPrice(...args)

/** Forget this namespace's mock writes. Tests and scenario capture only. */
export function resetRates(): void {
	mockControls().reset('rates')
}
