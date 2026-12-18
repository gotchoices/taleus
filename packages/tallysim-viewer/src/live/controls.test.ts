import { emptyWorldReaction } from './controls.js'

describe('emptyWorldReaction', () => {
	it('is the ordinary first-attach prompt when nothing was ever drawn', () => {
		expect(emptyWorldReaction(false)).toEqual({ message: 'Pick a size, then Generate.', dropStaleNetwork: false })
	})

	it('names the service restart and drops the stale graph when a network had been drawn', () => {
		const reaction = emptyWorldReaction(true)
		expect(reaction.dropStaleNetwork).toBe(true)
		expect(reaction.message).toBe('The simulation service restarted; its world is empty. Generate a network to continue.')
	})
})
