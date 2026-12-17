import { fireEvent, waitFor } from '@testing-library/react-native'

import { Amount } from '../src/components'
import { followsParty, readSettings, resetSettings, writeSettings } from '../src/data/settings'
import { setVariant } from '../src/mock/variant'
import { Settings } from '../src/screens/Settings'
import { getUnitStyle, setUnitStyle } from '../src/util/amount'
import { renderScreen, screenProps } from '../testUtils'

const props = (navigate = jest.fn()) => screenProps('Settings', undefined, navigate)

beforeEach(() => {
	resetSettings()
	setUnitStyle('mark')
	setVariant('happy')
})

test('the choices are grouped by whether they follow the party or the device', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByText('Follows you')).toBeTruthy())
	expect(view.getByText('This device')).toBeTruthy()
	// Story 42 step 6: which is which is explained, the first time.
	expect(view.getByText(/follow you to every cadron/)).toBeTruthy()
	expect(followsParty).toContain('locale')
	expect(followsParty).not.toContain('appearance')
})

test('where preferences cannot travel (no cadre), the screen says they are this device’s own', async () => {
	await writeSettings({ travels: false })
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByText(/this device's own: without a cadre/)).toBeTruthy())
	expect(view.queryByText('Follows you')).toBeNull()
})

test('the other settings are rows with their real names', async () => {
	const navigate = jest.fn()
	const view = await renderScreen(<Settings {...props(navigate)} />)
	await waitFor(() => expect(view.getByText('Cadre')).toBeTruthy())
	expect(view.getByText('Keys and recovery')).toBeTruthy()
	expect(view.getByText('Standing invitation')).toBeTruthy()
	fireEvent.press(view.getByLabelText('Keys and recovery'))
	expect(navigate).toHaveBeenCalledWith('RecoverySetup')
})

test('language says what it does not reach', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByText('English')).toBeTruthy())
	// Path A, and steps 2 and 3 behind the card's explanation.
	expect(view.getByText(/The only language so far/)).toBeTruthy()
	expect(view.getByText(/stays in their words, shown as a quote/)).toBeTruthy()
	expect(view.getByText(/stays in the language it was signed in/)).toBeTruthy()
})

test('a display unit with no rate behind it is explained, with the way forward', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByText('Dave-hours')).toBeTruthy())
	expect(view.queryByText(/cannot be estimated in it/)).toBeNull()
	fireEvent.press(view.getByLabelText('Dave-hours'))
	await waitFor(() => expect(view.getByText(/cannot be estimated in it/)).toBeTruthy())
	expect(view.getByText('Set your rates')).toBeTruthy()
})

test('per-tally units are not offered as changeable here', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByText(/Each tally keeps counting in its own unit/)).toBeTruthy())
})

test('explanations can be kept open, and the choice is stored', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByText('Keep open')).toBeTruthy())
	fireEvent.press(view.getByText('Keep open'))
	await waitFor(async () => {
		const stored = await readSettings()
		expect(stored.ok && stored.value.explanations).toBe('open')
	})
})

test('mark or code is the reader’s choice and reaches every figure', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	await waitFor(() => expect(view.getByLabelText('Their code')).toBeTruthy())
	fireEvent.press(view.getByLabelText('Their code'))
	await waitFor(() => expect(getUnitStyle()).toBe('code'))

	// Not just this screen: the shared component every figure goes through.
	const figure = await renderScreen(
		<Amount value={{ units: 18050 }} unit={{ denom: 'iso4217:USD', divisor: 100 }} />,
	)
	expect(figure.getByText('USD')).toBeTruthy()
	expect(figure.queryByText('$')).toBeNull()
})

test('agreements and signed permissions are named, not presented as preferences', async () => {
	const view = await renderScreen(<Settings {...props()} />)
	// Path C: a party who comes looking finds the answer, not a gap.
	await waitFor(() => expect(view.getByText(/term of that tally/)).toBeTruthy())
	expect(view.getByText(/permission you sign/)).toBeTruthy()
	// The only thing named for credit here is the explanation's own ⓘ: no control.
	expect(view.queryAllByLabelText(/credit/i).every(node => /explanation/.test(String(node.props.accessibilityLabel)))).toBe(true)
})

test('what follows the party is stored, so a second device starts there', async () => {
	await writeSettings({ locale: 'en', unitStyle: 'code', displayUnit: 'CHIP' })
	const again = await readSettings()
	expect(again.ok && again.value.unitStyle).toBe('code')
	expect(again.ok && again.value.displayUnit).toBe('CHIP')
})
