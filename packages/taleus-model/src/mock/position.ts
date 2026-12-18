import { fixture } from '../fixtures.js'
import { getVariant } from '../variant.js'
import { estimatePosition, type Holding, type PerUnitPosition, type PositionHistory, type PositionSummary } from '../position.js'
import type { Result, TallySummary } from '../types.js'
import { readRates } from './rates.js'
import { readSettings } from './settings.js'
import { listTallies } from './tallies.js'

/** A unit's figures as the fixture holds them: who owes it and what is undelivered come from the tallies. */
type FixtureUnit = Omit<PerUnitPosition, 'owedToMeBy' | 'undelivered'>

/**
 * The party's position: per unit, an estimate, and spending power (story 40). The estimate is made
 * as the engine makes it, from the mock's prices, so pricing a unit folds it in; who owes what and
 * what is undelivered are read off the mock's tallies, so they agree with the tally list.
 */
export async function readPosition(): Promise<Result<PositionSummary>> {
	const [rates, settings, tallies] = await Promise.all([readRates(), readSettings(), listTallies()])
	if (!rates.ok) return rates
	if (!settings.ok) return settings
	const { perUnit, spendingPower } = positionFixture(getVariant())
	const held = tallies.ok ? tallies.value : []
	const units = perUnit.map(row => ({ ...row, owedToMeBy: holdingsOf(row, held), undelivered: undeliveredOf(row, held) }))
	const displayUnit = settings.value.displayUnit
	return { ok: true, value: { displayUnit, perUnit: units, estimate: estimatePosition(units, rates.value.prices, displayUnit), spendingPower } }
}

/** Story 40 step 7. */
export async function readHistory(): Promise<Result<PositionHistory>> {
	switch (getVariant()) {
		case 'empty':
			return { ok: true, value: { perUnit: [], unread: 0 } }
		default:
			return { ok: true, value: fixture('position-history.happy') as PositionHistory }
	}
}

function holdingsOf(unit: FixtureUnit, tallies: readonly TallySummary[]): Holding[] {
	return tallies
		.filter(t => t.unit.denom === unit.denom && t.balance.perspective === 'owed-to-me' && t.balance.units > 0)
		.sort((a, b) => b.balance.units - a.balance.units)
		.map(t => ({ counterparty: t.counterparty.name, owed: { units: t.balance.units } }))
}

function undeliveredOf(unit: FixtureUnit, tallies: readonly TallySummary[]): { units: number } {
	return { units: tallies.filter(t => t.unit.denom === unit.denom).reduce((sum, t) => sum + (t.undelivered?.units ?? 0), 0) }
}

function positionFixture(variant: string): { perUnit: FixtureUnit[]; spendingPower: PositionSummary['spendingPower'] } {
	switch (variant) {
		case 'empty':
			return fixture('position.empty') as { perUnit: FixtureUnit[]; spendingPower: PositionSummary['spendingPower'] }
		default:
			return fixture('position.happy') as { perUnit: FixtureUnit[]; spendingPower: PositionSummary['spendingPower'] }
	}
}
