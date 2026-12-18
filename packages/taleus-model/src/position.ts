/** position: shapes and policy shared by every implementation of the model. */
import { estimate, pricesJoining, type Price } from './rates.js'
import type { Amount, Result, Unit, UnitAmount } from './types.js'

export interface PerUnitPosition {
	denom: string
	divisor: number
	code?: string
	mark?: string
	label?: string
	owedToMe: Amount
	owedByMe: Amount
}

export interface Estimate {
	unit: string
	divisor: number
	owedToMe: Amount
	owedByMe: Amount
	net: Amount
	/** Units the estimate accounts for. */
	covers: string[]
	/** Units left out for want of a price, named rather than silently dropped. */
	excluded: { denom: string; label?: string; reason: string }[]
	/** How each unit other than the estimate's own was valued (story 40 step 6). */
	converted: Conversion[]
}

/** One unit's holdings valued in the estimate's unit, and the prices that did it. */
export interface Conversion {
	unit: Unit
	/** One direction, or both and averaged; an expired or unsigned price as last set. */
	prices: Price[]
	/** In the estimate's unit. */
	owedToMe: Amount
	owedByMe: Amount
}

/** Both figures carry their own unit; the screen must never guess one. */
export interface SpendingPower {
	heldByOthers: UnitAmount
	creditExtendedToMe: UnitAmount
}

export interface PositionSummary {
	displayUnit: string
	perUnit: PerUnitPosition[]
	estimate: Estimate | null
	spendingPower: SpendingPower | null
}

/** What a screen can read and do about position. Both the mock and the engine implement it. */
export interface PositionModel {
	/** The party's position: per unit, an estimate, and spending power (story 40). */
	readPosition(): Promise<Result<PositionSummary>>
}

/** Why a unit is left out of an estimate. */
export const UNPRICED = 'no price'

/**
 * The overall estimate in `display` (story 40 steps 4-6, `rules.md` § Amounts): each unit's owed and
 * owing valued at the party's prices, every unit no price joins left out and named. None where
 * there is nothing to estimate: everything already in `display` (Path A), or nothing valued in it.
 */
export function estimatePosition(perUnit: readonly PerUnitPosition[], prices: readonly Price[], display: string): Estimate | null {
	if (perUnit.every(row => row.denom === display)) return null
	const unit = displayUnitOf(perUnit, prices, display)
	if (!unit) return null
	const own = perUnit.filter(row => row.denom === display)
	const converted = perUnit.flatMap(row => (row.denom === display ? [] : conversionOf(row, prices, unit)))
	if (own.length === 0 && converted.length === 0) return null
	const sum = (pick: (figures: { owedToMe: Amount; owedByMe: Amount }) => Amount) =>
		[...own, ...converted].reduce((total, figures) => total + pick(figures).units, 0)
	const owedToMe = sum(figures => figures.owedToMe)
	const owedByMe = sum(figures => figures.owedByMe)
	const valued = new Set(converted.map(conversion => conversion.unit.denom))
	return {
		unit: unit.denom,
		divisor: unit.divisor,
		owedToMe: { units: owedToMe },
		owedByMe: { units: owedByMe },
		net: { units: owedToMe - owedByMe },
		covers: [...own.map(row => row.denom), ...valued],
		excluded: perUnit
			.filter(row => row.denom !== display && !valued.has(row.denom))
			.map(row => ({ denom: row.denom, ...(row.label ? { label: row.label } : {}), reason: UNPRICED })),
		converted,
	}
}

/** The display unit in full, from a holding or a price that names it; none where nothing does. */
function displayUnitOf(perUnit: readonly PerUnitPosition[], prices: readonly Price[], display: string): Unit | undefined {
	const held = perUnit.find(row => row.denom === display)
	if (held) return { denom: held.denom, divisor: held.divisor }
	const priced = prices.flatMap(p => [p.give, p.receive]).find(u => u.denom === display)
	return priced ? { denom: priced.denom, divisor: priced.divisor } : undefined
}

function conversionOf(row: PerUnitPosition, prices: readonly Price[], display: Unit): Conversion[] {
	const { owedToMe: _owedToMe, owedByMe: _owedByMe, ...unit } = row
	const joining = pricesJoining(prices, unit, display)
	if (joining.length === 0) return []
	const valued = (units: number) => ({ units: estimate(joining, units, unit, display) ?? 0 })
	return [{ unit, prices: joining, owedToMe: valued(row.owedToMe.units), owedByMe: valued(row.owedByMe.units) }]
}
