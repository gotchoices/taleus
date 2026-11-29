import { fireEvent, waitFor } from '@testing-library/react-native'

import { resetDevices } from '../src/data/devices'
import { readNotifications } from '../src/data/notifications'
import { resetParty } from '../src/data/party'
import { setVariant } from '../src/mock/variant'
import { Notifications } from '../src/screens/Notifications'
import { renderScreen, screenProps } from '../testUtils'

const props = (navigate = jest.fn()) => screenProps('Notifications', undefined, navigate)

beforeEach(() => {
	resetDevices()
	resetParty()
	setVariant('happy')
})

test('the app promises no notice it cannot raise', async () => {
	// Story 43: no control that would do nothing, and nothing claimed for a sleeping phone.
	const view = await renderScreen(<Notifications {...props()} />)
	await waitFor(() => expect(view.getByText(/raises no notices yet/)).toBeTruthy())
	expect(view.queryByRole('switch')).toBeNull()
	const read = await readNotifications()
	expect(read.ok && read.value.canNotify).toBe(false)
})

test('what needs the party is one tap away, in the Attention tab', async () => {
	const navigate = jest.fn()
	const view = await renderScreen(<Notifications {...props(navigate)} />)
	await waitFor(() => expect(view.getByText('Needs you')).toBeTruthy())
	fireEvent.press(view.getByText('Needs you'))
	expect(navigate).toHaveBeenCalledWith('AttentionTab', { screen: 'Attention' })
})

test('why a sleeping phone is not told is explained, and automatic settling never asks', async () => {
	const view = await renderScreen(<Notifications {...props()} />)
	await waitFor(() => expect(view.getByText(/Only Apple's or Google's push service can wake it/)).toBeTruthy())
	expect(view.getByText(/ever asks for your attention/)).toBeTruthy()
	expect(view.getByText(/Neither will show amounts or names on a lock screen/)).toBeTruthy()
})

test('a party with only a phone is pointed at a node, not at a setting', async () => {
	setVariant('empty')
	const navigate = jest.fn()
	const view = await renderScreen(<Notifications {...props(navigate)} />)
	await waitFor(() => expect(view.getByText('Add a node')).toBeTruthy())
	fireEvent.press(view.getByText('Add a node'))
	expect(navigate).toHaveBeenCalledWith('Cadre')
})

test('a party with a node that stays on is not offered one', async () => {
	const view = await renderScreen(<Notifications {...props()} />)
	await waitFor(() => expect(view.getByText('Needs you')).toBeTruthy())
	expect(view.queryByText('Add a node')).toBeNull()
})
