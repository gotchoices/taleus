import { act, fireEvent, waitFor } from '@testing-library/react-native'

import { readPosition } from '../src/data/position'
import { clearPrice, readRates, resetRates, setPrice } from '../src/data/rates'
import { resetSettings } from '../src/data/settings'
import { setVariant } from '../src/mock/variant'
import { ExchangeRates } from '../src/screens/ExchangeRates'
import { renderScreen } from '../testUtils'

const USD = { denom: 'iso4217:USD', divisor: 100 }
const DVH = { denom: 'cid:bafy-dave-hours', divisor: 60, code: 'DVH', label: 'Dave-hours' }

beforeEach(() => {
	resetRates()
	resetSettings()
	setVariant('happy')
})

test('a price is the party’s own, never presented as a market figure', async () => {
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText(/Taleus has no opinion/)).toBeTruthy())
	// Path C, and § Roles: private, and nobody else's applied to their holdings.
	expect(view.getByText(/no partner sees it/)).toBeTruthy()
	expect(view.queryByText(/market value/i)).toBeNull()
})

test('a unit no price names is shown sitting outside everything, with the way to price it', async () => {
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText('Not priced')).toBeTruthy())
	expect(view.getByText('Dave-hours')).toBeTruthy()
	expect(view.getByText('Set a price')).toBeTruthy()
})

test('each price says what is given up for what, and whether it converts now', async () => {
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText('Your prices')).toBeTruthy())
	// Both directions of CHIP against dollars, each its own price.
	expect(view.getAllByText('Give up').length).toBe(2)
	expect(view.getAllByText('Converts').length).toBe(2)
})

test('an expired price converts nothing but still counts; an unsigned one converts nothing', async () => {
	setVariant('error')
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText('Expired')).toBeTruthy())
	expect(view.getByText(/still counts in your estimates, as last set/)).toBeTruthy()
	expect(view.getByText('Not signed')).toBeTruthy()
})

test('setting a price brings a unit in; stopping it puts the unit back outside', async () => {
	const before = await readRates()
	expect(before.ok && before.value.unpriced.map(unit => unit.denom)).toContain(DVH.denom)
	const set = await setPrice({ give: DVH, receive: USD, giveUnits: 60, receiveUnits: 2200, expires: '2026-12-31T00:00:00Z' })
	expect(set.ok && set.value.unpriced.map(unit => unit.denom)).not.toContain(DVH.denom)
	const cleared = await clearPrice(DVH.denom, USD.denom)
	expect(cleared.ok && cleared.value.unpriced.map(unit => unit.denom)).toContain(DVH.denom)
})

test('a price names two different units, and both sides are something', async () => {
	expect((await setPrice({ give: USD, receive: USD, giveUnits: 100, receiveUnits: 100, expires: '2026-12-31T00:00:00Z' })).ok).toBe(false)
	expect((await setPrice({ give: DVH, receive: USD, giveUnits: 60, receiveUnits: 0, expires: '2026-12-31T00:00:00Z' })).ok).toBe(false)
})

test('setting a price says it runs one way, and what it makes of the party, but not for figures only', async () => {
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText('Set a price')).toBeTruthy())
	await act(async () => fireEvent.press(view.getByText('Set a price')))
	expect(view.getByText(/A price runs one way/)).toBeTruthy()
	expect(view.getByText('This can make you an exchange')).toBeTruthy()
	await act(async () => fireEvent.press(view.getByText('Already expired: for my figures only')))
	expect(view.queryByText('This can make you an exchange')).toBeNull()
})

test('what has converted says which way, and when', async () => {
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText('What has converted')).toBeTruthy())
	expect(view.queryByText('Nothing has converted yet.')).toBeNull()
})

test('giving up the unit that was wanted moves what is wanted to another, so the price can be signed', async () => {
	const started = new Date().toISOString()
	const view = await renderScreen(<ExchangeRates />)
	await waitFor(() => expect(view.getByText('Set a price')).toBeTruthy())
	await act(async () => fireEvent.press(view.getByText('Set a price')))
	// Dave-hours for dollars, then dollars chosen to give up instead.
	const dollars = () => view.getAllByText('US Dollar')
	await act(async () => fireEvent.press(dollars()[dollars().length - 1]))
	await act(async () => fireEvent.press(dollars()[0]))
	await act(async () => fireEvent.changeText(view.getByLabelText('For'), '3'))
	await act(async () => fireEvent.press(view.getByText('Sign it')))
	const page = await readRates()
	const set = page.ok ? page.value.prices.find(p => p.setAt >= started) : undefined
	expect(set?.give.denom).toBe(USD.denom)
	expect(set?.receive.denom).not.toBe(USD.denom)
})

test('pricing a unit left out of the estimate folds it in (story 40 path B)', async () => {
	const before = await readPosition()
	expect(before.ok && before.value.estimate?.excluded.map(unit => unit.denom)).toEqual([DVH.denom])
	// An hour for $22, set already expired: for the party's figures only.
	await setPrice({ give: DVH, receive: USD, giveUnits: 60, receiveUnits: 2200, expires: '1970-01-01T00:00:00.000Z' })
	const after = await readPosition()
	expect(after.ok && after.value.estimate?.excluded).toEqual([])
	expect(after.ok && after.value.estimate?.covers).toContain(DVH.denom)
})
