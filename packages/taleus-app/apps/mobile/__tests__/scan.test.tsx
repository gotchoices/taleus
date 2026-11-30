import { act, fireEvent, waitFor } from '@testing-library/react-native'

import { buildInviteLink } from '../src/data/inviteLink'
import { nodeCodes } from '../src/data/node-codes'
import { Cadre } from '../src/screens/Cadre'
import { Scan } from '../src/screens/Scan'
import { TallyList } from '../src/screens/TallyList'
import { setVariant } from '../src/mock/variant'
import { renderScreen, screenProps } from '../testUtils'

jest.mock('@react-navigation/native', () => ({
	...jest.requireActual('@react-navigation/native'),
	useIsFocused: () => true,
}))

describe('opening an invitation handed over in person (story 02)', () => {
	it('opens the invitation a scanned code links to', async () => {
		const navigate = jest.fn()
		const view = await renderScreen(<Scan {...screenProps('Scan', undefined, navigate)} />)
		await act(async () => view.getByTestId('code-scanner').props.scan(buildInviteLink('inv:jan-bike-7c1')))
		expect(navigate).toHaveBeenCalledWith('ReviewInvitation', { token: 'inv:jan-bike-7c1' })
	})

	it('names a code that is not an invitation, and opens nothing', async () => {
		const navigate = jest.fn()
		const view = await renderScreen(<Scan {...screenProps('Scan', undefined, navigate)} />)
		await act(async () => view.getByTestId('code-scanner').props.scan('https://example.com/menu'))
		expect(view.getByText(/not an invitation or a node code/)).toBeTruthy()
		expect(navigate).not.toHaveBeenCalled()
	})

	it('opens a pasted link, or pasted invitation text, for review', async () => {
		const navigate = jest.fn()
		const view = await renderScreen(<Scan {...screenProps('Scan', undefined, navigate)} />)
		await fireEvent.changeText(view.getByLabelText('Invitation link'), `  ${buildInviteLink('inv:jan-bike-7c1')}  `)
		await fireEvent.press(view.getByText('Open it'))
		expect(navigate).toHaveBeenLastCalledWith('ReviewInvitation', { token: 'inv:jan-bike-7c1' })
		await fireEvent.changeText(view.getByLabelText('Invitation link'), 'inv:jan-shop-2b8')
		await fireEvent.press(view.getByText('Open it'))
		expect(navigate).toHaveBeenLastCalledWith('ReviewInvitation', { token: 'inv:jan-shop-2b8' })
	})

	it('is where "I have an invitation" goes from an empty tally list', async () => {
		setVariant('empty')
		const navigate = jest.fn()
		const view = await renderScreen(<TallyList {...screenProps('TallyList', undefined, navigate)} />)
		await waitFor(() => expect(view.getByText('I have an invitation')).toBeTruthy())
		await fireEvent.press(view.getByText('I have an invitation'))
		expect(navigate).toHaveBeenCalledWith('Scan')
		setVariant('happy')
	})
})

describe('a cadre node code, from wherever it is read (story 14 step 5)', () => {
	afterEach(() => void nodeCodes.take())

	it('a scanned node code goes to Cadre, held for approval there', async () => {
		const navigate = jest.fn()
		const view = await renderScreen(<Scan {...screenProps('Scan', undefined, navigate)} />)
		await act(async () => view.getByTestId('code-scanner').props.scan('sereus-join:1.sample'))
		expect(navigate).toHaveBeenCalledWith('SettingsTab', { screen: 'Cadre', initial: false })
		expect(nodeCodes.pending.get()).toBe('sereus-join:1.sample')
	})

	it('a code opened from outside opens Cadre on what it says, claiming nothing on its own', async () => {
		setVariant('empty')
		nodeCodes.offer('sereus-join:1.sample')
		const view = await renderScreen(<Cadre {...screenProps('Cadre', undefined)} />)
		await waitFor(() => expect(view.getByText(/show your owner key as k7Qm2x/)).toBeTruthy())
		expect(view.getByText('Add to my cadre')).toBeTruthy()
		expect(nodeCodes.pending.get()).toBeNull()
		setVariant('happy')
	})

	it('the add-a-node card has its own camera', async () => {
		setVariant('empty')
		const props = screenProps('Cadre', undefined)
		const view = await renderScreen(<Cadre {...props} />)
		await waitFor(() => expect(view.getByText('Cadrons')).toBeTruthy())
		const options = (props.navigation.setOptions as jest.Mock).mock.calls.at(-1)?.[0] as {
			headerRight: () => React.ReactElement<{ onPress(): void }>
		}
		await act(async () => options.headerRight().props.onPress())
		await waitFor(() => expect(view.getByText('Scan')).toBeTruthy())
		fireEvent.press(view.getByText('Scan'))
		await waitFor(() => expect(view.getByTestId('code-scanner')).toBeTruthy())
		await act(async () => view.getByTestId('code-scanner').props.scan('sereus-join:1.sample'))
		await waitFor(() => expect(view.getByText(/show your owner key as k7Qm2x/)).toBeTruthy())
		setVariant('happy')
	})
})
