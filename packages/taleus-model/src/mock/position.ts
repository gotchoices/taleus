import { fixture } from '../fixtures.js'
import { getVariant } from '../variant.js'
import { estimatePosition, type PositionSummary } from '../position.js'
import type { Result } from '../types.js'
import { readRates } from './rates.js'
import { readSettings } from './settings.js'

/**
 * The party's position: per unit, an estimate, and spending power (story 40). The estimate is made
 * as the engine makes it, from the mock's prices, so pricing a unit folds it in.
 */
export async function readPosition(): Promise<Result<PositionSummary>> {
	const [rates, settings] = await Promise.all([readRates(), readSettings()])
	if (!rates.ok) return rates
	if (!settings.ok) return settings
	const { perUnit, spendingPower } = fixtureFor(getVariant())
	const displayUnit = settings.value.displayUnit
	return { ok: true, value: { displayUnit, perUnit, estimate: estimatePosition(perUnit, rates.value.prices, displayUnit), spendingPower } }
}

function fixtureFor(variant: string): Omit<PositionSummary, 'displayUnit' | 'estimate'> {
	switch (variant) {
		case 'empty':
			return fixture('position.empty') as PositionSummary
		default:
			return fixture('position.happy') as PositionSummary
	}
}
