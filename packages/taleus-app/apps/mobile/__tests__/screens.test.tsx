import { fireEvent, waitFor } from '@testing-library/react-native'

import { Attention } from '../src/screens/Attention'
import { Position } from '../src/screens/Position'
import { TallyHistory } from '../src/screens/TallyHistory'
import { TallyList } from '../src/screens/TallyList'
import { TallyView } from '../src/screens/TallyView'
import { renderScreen, screenProps } from '../testUtils'

test('history keeps requests beside the ledger, each saying which way it runs', async () => {
	const view = await renderScreen(
		<TallyHistory
			{...screenProps('TallyHistory', { tallyId: 'tally:sam-bike' })}
		/>,
	)
	await waitFor(() => expect(view.getByText('Bike')).toBeTruthy())
	expect(view.getByText('Still being asked')).toBeTruthy()
	expect(view.getByText('Wheel truing')).toBeTruthy()
	// Story 21: the fixture's request is one this party asked, and the screen
	// used to file it under "being asked of you".
	expect(view.getByText(/Asked by you/)).toBeTruthy()
})

test('a balance after an entry states its side, never a bare figure', async () => {
	const view = await renderScreen(
		<TallyHistory
			{...screenProps('TallyHistory', { tallyId: 'tally:sam-bike' })}
		/>,
	)
	await waitFor(() => expect(view.getByText('Bike')).toBeTruthy())
	expect(view.getAllByText('Balance after:').length).toBeGreaterThan(0)
	expect(view.getAllByText('owed to you').length).toBeGreaterThan(0)
})

test('the tally list shows the tally asked for, not the only one in a fixture', async () => {
	const view = await renderScreen(
		<TallyView {...screenProps('TallyView', { tallyId: 'tally:mara-shop' })} />,
	)
	await waitFor(() => expect(view.getByText(/You owe Mara's Bike Shop/)).toBeTruthy())
})

test('both directions of terms are shown, each with its own effective date', async () => {
	const view = await renderScreen(
		<TallyView {...screenProps('TallyView', { tallyId: 'tally:sam-bike' })} />,
	)
	await waitFor(() => expect(view.getByText('Terms in force')).toBeTruthy())
	expect(view.getByText(/In force since Mar 2, 2026/)).toBeTruthy()
	expect(view.getByText(/In force since Nov 14, 2025/)).toBeTruthy()
})

test('an offered tally is not shown with a balance', async () => {
	const view = await renderScreen(<TallyList {...screenProps('TallyList', undefined)} />)
	await waitFor(() => expect(view.getByText('Rae Whitfield')).toBeTruthy())
	expect(view.getByText('Offered')).toBeTruthy()
	// An offer has no balance: the CHIP unit would appear beside a figure if one
	// were rendered, and no figure is.
	expect(view.queryByText('CHIP')).toBeNull()
	expect(view.getByText('Nothing traded yet')).toBeTruthy()
})

test('every tally row says when it last moved', async () => {
	const view = await renderScreen(<TallyList {...screenProps('TallyList', undefined)} />)
	await waitFor(() => expect(view.getByText('Sam Ortiz')).toBeTruthy())
	expect(view.getAllByText(/Last activity/).length).toBe(6)
})

test('another tally can be started from the header, with tallies already listed', async () => {
	const navigate = jest.fn()
	const props = screenProps('TallyList', undefined, navigate)
	const view = await renderScreen(<TallyList {...props} />)
	await waitFor(() => expect(view.getByText('Sam Ortiz')).toBeTruthy())
	const options = (props.navigation.setOptions as jest.Mock).mock.calls.at(-1)?.[0]
	const add = await renderScreen(options.headerRight())
	fireEvent.press(add.getByLabelText('Invite someone'))
	expect(navigate).toHaveBeenCalledWith('CreateInvitation')
})

test('attention items are reachable and say how long they have waited', async () => {
	const navigate = jest.fn()
	const view = await renderScreen(
		<Attention {...screenProps('Attention', undefined, navigate)} />,
	)
	await waitFor(() => expect(view.getByText('Rae Whitfield proposed terms')).toBeTruthy())
	expect(view.getAllByText(/Waiting \d+ days?/).length).toBeGreaterThan(0)
	fireEvent.press(view.getByLabelText('Rae Whitfield proposed terms'))
	expect(navigate).toHaveBeenCalled()
})

test('position separates owed from owing in the estimate too, and marks it', async () => {
	const view = await renderScreen(<Position {...screenProps('Position', undefined)} />)
	await waitFor(() => expect(view.getByText('Estimated overall')).toBeTruthy())
	expect(view.getByText('Leaving you')).toBeTruthy()
	expect(view.queryByText('Net')).toBeNull()
	// Three in the estimate, and CHIP's two figures where it shows how it got there.
	expect(view.getAllByText(/^≈/).length).toBe(5)
	// Six hours and seven minutes, not six-and-seven-hundredths.
	expect(view.getAllByText('60').length).toBeGreaterThan(0)
})

test('position shows how the estimate was worked out, and names what it left out', async () => {
	const view = await renderScreen(<Position {...screenProps('Position', undefined)} />)
	await waitFor(() => expect(view.getByText('How it was worked out')).toBeTruthy())
	// CHIP is priced both ways in the mock: both prices shown, and averaged.
	expect(view.getByText('At the average of your two prices:')).toBeTruthy()
	expect(view.getAllByText('Give up').length).toBe(2)
	expect(view.getByText('Leaves out: Dave-hours — no price set.')).toBeTruthy()
})

test('position says who owes it, so one partner holding most of it is plain (path D)', async () => {
	const view = await renderScreen(<Position {...screenProps('Position', undefined)} />)
	await waitFor(() => expect(view.getByText('Who owes it')).toBeTruthy())
	// Sam owes $180.00 of the $222.00 in dollars.
	expect(view.getByText('Sam Ortiz')).toBeTruthy()
	expect(view.getByText('81% of it')).toBeTruthy()
})

test('position keeps movement not yet settled apart from the figures (path E)', async () => {
	const view = await renderScreen(<Position {...screenProps('Position', undefined)} />)
	await waitFor(() => expect(view.getByText('On its way')).toBeTruthy())
	expect(view.getByText(/not counted above until it lands/)).toBeTruthy()
	expect(view.getByText(/you sent that has not reached them yet/)).toBeTruthy()
})

test('position shows how it moved, month by month (step 7)', async () => {
	const view = await renderScreen(<Position {...screenProps('Position', undefined)} />)
	await waitFor(() => expect(view.getByText('Over time')).toBeTruthy())
	expect(view.getAllByText('Dec 2026').length).toBe(2)
	// Dollars rose $12.00 from November to December.
	expect(view.getAllByText('+$12.00 on the month before').length).toBeGreaterThan(0)
})

test('what could be spent is per unit, held and extended kept apart (path C)', async () => {
	const view = await renderScreen(<Position {...screenProps('Position', undefined)} />)
	await waitFor(() => expect(view.getByText('What you could spend')).toBeTruthy())
	expect(view.getAllByText('Held for you by others').length).toBe(2)
	expect(view.getAllByText('Credit extended to you').length).toBe(2)
})
