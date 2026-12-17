import { act, fireEvent, waitFor } from '@testing-library/react-native'

import {
	claimNode,
	hasAlwaysOn,
	inspectNode,
	listDevices,
	planRetire,
	renameDevice,
	resetDevices,
	retireDevice,
} from '../src/data/devices'
import { resetParty } from '../src/data/party'
import { setVariant } from '../src/mock/variant'
import { Cadre } from '../src/screens/Cadre'
import { renderScreen, screenProps } from '../testUtils'

const cadre = () => renderScreen(<Cadre {...screenProps('Cadre', undefined)} />)

beforeEach(() => {
	resetDevices()
	resetParty()
	setVariant('happy')
})

test('every cadron in one list, devices and nodes alike, the one in hand marked', async () => {
	const view = await cadre()
	await waitFor(() => expect(view.getByText('Jan’s phone')).toBeTruthy())
	expect(view.getByText('Kitchen tablet')).toBeTruthy()
	expect(view.getByText('Home node')).toBeTruthy()
	expect(view.getByText('In hand')).toBeTruthy()
})

test('the terms are named and explained the first time they are met', async () => {
	const view = await cadre()
	await waitFor(() => expect(view.getByText('Cadrons')).toBeTruthy())
	expect(view.getByText(/Your cadre is all the machines that act for you/)).toBeTruthy()
	expect(view.getByText(/A cadron is one machine of your cadre/)).toBeTruthy()
})

test('a cadron not seen in weeks is obvious, without the app guessing why', async () => {
	const view = await cadre()
	// Story 13 step 2 and path B: how long, never why.
	await waitFor(() => expect(view.getByText(/Quiet for \d+ days$/)).toBeTruthy())
	expect(view.queryByText(/unplugged/i)).toBeNull()
})

test('a node that stays on is credited, and nothing is nagged about', async () => {
	const view = await cadre()
	await waitFor(() => expect(view.getByText(/Home node stays on, so your tallies keep working/)).toBeTruthy())
	expect(view.queryByText('Nothing of yours stays on')).toBeNull()
})

test('only a phone is a consequence, stated once, not a defect', async () => {
	setVariant('empty')
	const view = await cadre()
	// Stories 13 and 14, path A.
	await waitFor(() => expect(view.getByText(/anything that needs you waits until you open the app/)).toBeTruthy())
	expect(view.getByText('Your only cadron. It cannot be removed.')).toBeTruthy()
	expect(view.getByText('Only on this cadron')).toBeTruthy()
})

test('what lives where: tallies with partners, private records only on cadrons', async () => {
	const view = await cadre()
	await waitFor(() => expect(view.getByText('What lives where')).toBeTruthy())
	expect(view.getByText(/That safety is borrowed/)).toBeTruthy()
	expect(view.getByText('On your 3 cadrons')).toBeTruthy()
})

test('the one in hand is removed from another cadron, not offered here', async () => {
	// Story 13 path E.
	const view = await cadre()
	await waitFor(() => expect(view.getByText(/Remove this one from another of your cadrons/)).toBeTruthy())
	expect(view.queryByLabelText('Remove Jan’s phone')).toBeNull()
	expect(view.getByLabelText('Remove Kitchen tablet')).toBeTruthy()
	const plan = await planRetire('dev:phone-1')
	expect(plan.ok && plan.value.refusal).toBe('this-device')
})

test('removing says what else it changes, and only a confirmation removes', async () => {
	// Story 13 step 6, and path C 1.4.
	const view = await cadre()
	await waitFor(() => expect(view.getByLabelText('Remove Home node')).toBeTruthy())
	fireEvent.press(view.getByLabelText('Remove Home node'))
	await waitFor(() => expect(view.getByText('Remove Home node?')).toBeTruthy())
	expect(view.getByText(/withdraws 1 invitation it could have used/)).toBeTruthy()
	expect(view.getByText(/The key it held on 2 tallies is replaced now/)).toBeTruthy()
	expect(view.getByText(/your partner has to admit your new key/)).toBeTruthy()

	fireEvent.press(view.getByText('Cancel'))
	await waitFor(() => expect(view.queryByText('Remove Home node?')).toBeNull())
	expect(view.getByText('Home node')).toBeTruthy()

	fireEvent.press(view.getByLabelText('Remove Home node'))
	await waitFor(() => expect(view.getByText('Remove Home node?')).toBeTruthy())
	fireEvent.press(view.getByText('Remove'))
	await waitFor(() => expect(view.queryByText('Home node')).toBeNull())
})

test('removing down to one cadron is warned about before it happens', async () => {
	await retireDevice('dev:tablet-1')
	const view = await cadre()
	await waitFor(() => expect(view.getByLabelText('Remove Home node')).toBeTruthy())
	fireEvent.press(view.getByLabelText('Remove Home node'))
	await waitFor(() => expect(view.getByText(/exist in exactly one place/)).toBeTruthy())
})

test('the last cadron cannot be removed', async () => {
	setVariant('empty')
	const refused = await retireDevice('dev:phone-1')
	expect(refused.ok).toBe(false)
	expect(!refused.ok && refused.error.kind).toBe('last-device')
})

test('a cadron that cannot be reached is removed anyway', async () => {
	const after = await retireDevice('dev:tablet-1')
	expect(after.ok && after.value.map(device => device.id)).not.toContain('dev:tablet-1')
	const again = await retireDevice('dev:node-1')
	expect(again.ok && hasAlwaysOn(again.value)).toBe(false)
})

test('each cadron but this one shows whether it is connected now', async () => {
	const view = await cadre()
	await waitFor(() => expect(view.getByLabelText('Not connected')).toBeTruthy())
	expect(view.getAllByLabelText('Connected').length).toBeGreaterThan(0)
})

test('a party names their own cadrons', async () => {
	const renamed = await renameDevice('dev:tablet-1', 'The one in the kitchen')
	expect(renamed.ok && renamed.value.find(d => d.id === 'dev:tablet-1')?.name).toBe('The one in the kitchen')
	const listed = await listDevices()
	expect(listed.ok && listed.value.find(d => d.id === 'dev:tablet-1')?.name).toBe('The one in the kitchen')
})

test('a node is added by its code, after the party approves what it says', async () => {
	// Story 14 step 5.
	expect((await inspectNode('not a code')).ok).toBe(false)
	setVariant('empty')
	// A list that can be added to has its add in the header (`global/ui.md`).
	const props = screenProps('Cadre', undefined)
	const view = await renderScreen(<Cadre {...props} />)
	await waitFor(() => expect(view.getByText('Cadrons')).toBeTruthy())
	const setOptions = props.navigation.setOptions as jest.Mock
	const options = setOptions.mock.calls.at(-1)?.[0] as { headerRight: () => React.ReactElement<{ onPress(): void }> }
	// Pressed in place: a second render tree would leave this one's state behind.
	await act(async () => options.headerRight().props.onPress())
	await waitFor(() => expect(view.getByText('Add a node')).toBeTruthy())
	await waitFor(() => expect(view.getByLabelText('Node code')).toBeTruthy())
	fireEvent.changeText(view.getByLabelText('Node code'), 'sereus-join:1.sample')
	await waitFor(() => expect(view.getByLabelText('Node code').props.value).toBe('sereus-join:1.sample'))
	fireEvent.press(view.getByText('Read it'))
	await waitFor(() => expect(view.getByText(/show your owner key as k7Qm2x/)).toBeTruthy())
	fireEvent.press(view.getByText('Add to my cadre'))
	// A node has no name of its own to give: the party is asked for one at once.
	await waitFor(() => expect(view.getByLabelText('Name')).toBeTruthy())
	fireEvent.changeText(view.getByLabelText('Name'), 'Basement')
	await waitFor(() => expect(view.getByLabelText('Name').props.value).toBe('Basement'))
	fireEvent.press(view.getByText('Save'))
	await waitFor(() => expect(view.getByText('Basement')).toBeTruthy())
	expect(view.getByText(/Stays on/)).toBeTruthy()
})

test('claiming a node makes a cadron that stays on', async () => {
	const claimed = await claimNode('sereus-join:1.sample')
	expect(claimed.ok && claimed.value.find(device => device.id === 'dev:home-node')?.alwaysOn).toBe(true)
})
