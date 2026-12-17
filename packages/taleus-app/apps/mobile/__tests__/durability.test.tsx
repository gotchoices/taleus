import { waitFor } from '@testing-library/react-native'

import { DurabilityMark } from '../src/components'
import { setVariant } from '../src/mock/variant'
import { EntryDetail } from '../src/screens/EntryDetail'
import { TallyHistory } from '../src/screens/TallyHistory'
import { TallyList } from '../src/screens/TallyList'
import { TallyView } from '../src/screens/TallyView'
import { HelpProvider } from '../src/help'
import { ThemeProvider } from '../src/theme'
import { renderScreen, screenProps } from '../testUtils'

// `global/ui.md` § Where an act stands: lists wear the dial, details wear the words.

beforeEach(() => setVariant('happy'))

test('a history row wears the dial, read out in words, and not the chip', async () => {
	const view = await renderScreen(<TallyHistory {...screenProps('TallyHistory', { tallyId: 'tally:mara-shop' })} />)
	await waitFor(() => expect(view.getByText('Toward the brake service')).toBeTruthy())
	expect(view.getByTestId('durability-here-only')).toBeTruthy()
	expect(view.getByLabelText('Not yet with Mara\'s Bike Shop')).toBeTruthy()
	expect(view.queryByText('Not yet with Mara\'s Bike Shop')).toBeNull()
})

test('an act seen in detail keeps its words, with the dial at their head', async () => {
	const view = await renderScreen(
		<EntryDetail {...screenProps('EntryDetail', { tallyId: 'tally:mara-shop', entryId: 'entry:0101' })} />,
	)
	await waitFor(() => expect(view.getByText('Not yet with Mara\'s Bike Shop')).toBeTruthy())
	expect(view.getByTestId('durability-here-only')).toBeTruthy()
})

test('the tally list leads what is not yet with them with the least-filled dial', async () => {
	const view = await renderScreen(<TallyList {...screenProps('TallyList', undefined)} />)
	await waitFor(() => expect(view.getByText(/not yet with them/)).toBeTruthy())
	expect(view.getByTestId('durability-here-only')).toBeTruthy()
})

test('a stalled act keeps its warning in words beside its dial', async () => {
	setVariant('error')
	const view = await renderScreen(<TallyView {...screenProps('TallyView', { tallyId: 'tally:mara-shop' })} />)
	await waitFor(() => expect(view.getAllByText('Not getting through').length).toBeGreaterThan(0))
	expect(view.getByTestId('durability-sending')).toBeTruthy()
})

test('may not go through is the ring, and is read out', async () => {
	const view = await renderScreen(<DurabilityMark delivery="waiting" mayFail name="Sam" />)
	expect(view.getByLabelText('Waiting to send. May not go through')).toBeTruthy()
})

test('delivered draws nothing, except full for a moment when it is seen to arrive', async () => {
	expect((await renderScreen(<DurabilityMark delivery="delivered" name="Sam" />)).queryByTestId('durability-delivered')).toBeNull()

	const view = await renderScreen(<DurabilityMark delivery="sending" name="Sam" />)
	await view.rerender(themed(<DurabilityMark delivery="delivered" name="Sam" />))
	await waitFor(() => expect(view.getByLabelText('With Sam')).toBeTruthy())
	// Timers are real in this suite (jest.config.js): the dial goes after its moment.
	await waitFor(() => expect(view.queryByTestId('durability-delivered')).toBeNull(), { timeout: 4000 })
})

/** What `renderScreen` wraps a screen in, for a rerender that keeps the same tree. */
function themed(element: React.ReactElement): React.ReactElement {
	return (
		<ThemeProvider>
			<HelpProvider>{element}</HelpProvider>
		</ThemeProvider>
	)
}
