import { fixture } from '../fixtures.js'
import { getVariant } from '../variant.js'
import { readSettings } from './settings.js'
import type { Result } from '../types.js'
import { priceRefusal, type Conversion, type Price, type PriceDraft, type RatesPage } from '../rates.js'

/** Mock writes, by direction (`give>receive`): a price set, or `null` for one cleared. */
let written: Record<string, Price | null> = {}

const directionOf = (give: string, receive: string) => `${give}>${receive}`

export async function readRates(): Promise<Result<RatesPage>> {
	const settings = await readSettings()
	if (!settings.ok) {
		return settings
	}
	const fromFixture = fixtureFor(getVariant()).prices.filter(p => !(directionOf(p.give.denom, p.receive.denom) in written))
	const prices = [...fromFixture, ...Object.values(written).filter((p): p is Price => p !== null)]
	const named = new Set(prices.flatMap(p => [p.give.denom, p.receive.denom]))
	// Everything held, priced or not, comes from one list: a unit the party holds and cannot price
	// is a coherent state, not a missing record.
	const held = settings.value.unitsHeld.map(unit => ({ ...unit, priced: named.has(unit.denom) }))
	return {
		ok: true,
		value: { prices, held, unpriced: held.filter(unit => !unit.priced), conversions: fixtureFor(getVariant()).conversions },
	}
}

/** Step 7: the mock signs every price it is given, as an owner's phone does. */
export async function setPrice(draft: PriceDraft): Promise<Result<RatesPage>> {
	const refusal = priceRefusal(draft)
	if (refusal) {
		return { ok: false, error: { kind: 'invalid', message: refusal, retryable: false } }
	}
	written = { ...written, [directionOf(draft.give.denom, draft.receive.denom)]: { ...draft, setAt: new Date().toISOString(), signed: true } }
	return readRates()
}

/** Path G step 4: not pricing a direction one does not want to trade in. */
export async function clearPrice(give: string, receive: string): Promise<Result<RatesPage>> {
	written = { ...written, [directionOf(give, receive)]: null }
	return readRates()
}

export function resetRates(): void {
	written = {}
}

interface RatesFixture {
	prices: Price[]
	conversions: Conversion[]
}

function fixtureFor(variant: string): RatesFixture {
	switch (variant) {
		case 'error':
			return fixture('rates.error') as RatesFixture
		default:
			return fixture('rates.happy') as RatesFixture
	}
}
