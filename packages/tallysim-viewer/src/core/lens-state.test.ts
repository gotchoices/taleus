/**
 * Tests for the pure lens-gesture state machine. No sigma, no DOM — a plain {@link LensGestureState} in,
 * transitions and {@link isShowing} out. Locks the semantics `shell.ts` drives: `Shift` is momentary, the
 * toolbar button is sticky (toggles), either alone is enough to want the lens, and `eligible`/`pointerInGraph`
 * both gate whether it actually shows.
 */

import {
	initialLensGestureState,
	shiftDown,
	shiftUp,
	toggleSticky,
	pointerEntered,
	pointerLeft,
	resetLensGesture,
	isShowing,
} from './lens-state.js'
import type { LensGestureState } from './lens-state.js'

describe('initial state', () => {
	it('is off: no modifier, not sticky, pointer not in graph', () => {
		expect(initialLensGestureState).toEqual({ shiftHeld: false, sticky: false, pointerInGraph: false })
	})

	it('does not show, even when eligible', () => {
		expect(isShowing(initialLensGestureState, true)).toBe(false)
	})
})

describe('Shift hold', () => {
	it('shows the lens once eligible and the pointer is in the graph', () => {
		let state = initialLensGestureState
		state = pointerEntered(state)
		state = shiftDown(state)
		expect(isShowing(state, true)).toBe(true)
	})

	it('does nothing when not eligible', () => {
		let state = initialLensGestureState
		state = pointerEntered(state)
		state = shiftDown(state)
		expect(isShowing(state, false)).toBe(false)
	})

	it('does nothing when the pointer is not in the graph', () => {
		const state = shiftDown(initialLensGestureState)
		expect(isShowing(state, true)).toBe(false)
	})

	it('Shift-up hides it again', () => {
		let state = initialLensGestureState
		state = pointerEntered(state)
		state = shiftDown(state)
		state = shiftUp(state)
		expect(isShowing(state, true)).toBe(false)
	})
})

describe('sticky toggle (the toolbar Lens button)', () => {
	it('the first press turns it on and shows it, given the pointer is in the graph', () => {
		let state = initialLensGestureState
		state = pointerEntered(state)
		state = toggleSticky(state)
		expect(state.sticky).toBe(true)
		expect(isShowing(state, true)).toBe(true)
	})

	it('a second press turns it back off', () => {
		let state: LensGestureState = initialLensGestureState
		state = pointerEntered(state)
		state = toggleSticky(state)
		state = toggleSticky(state)
		expect(state.sticky).toBe(false)
		expect(isShowing(state, true)).toBe(false)
	})

	it('stays on across a Shift hold/release (the two triggers are independent)', () => {
		let state = initialLensGestureState
		state = pointerEntered(state)
		state = toggleSticky(state)
		state = shiftDown(state)
		state = shiftUp(state)
		expect(isShowing(state, true)).toBe(true)
	})
})

describe('pointer leaving the graph', () => {
	it('hides the lens even while Shift is held or sticky is on', () => {
		let state = initialLensGestureState
		state = pointerEntered(state)
		state = shiftDown(state)
		state = toggleSticky(state)
		state = pointerLeft(state)
		expect(isShowing(state, true)).toBe(false)
	})
})

describe('reset (window blur / mode switch)', () => {
	it('clears both Shift and sticky', () => {
		const before = toggleSticky(shiftDown(pointerEntered(initialLensGestureState)))
		expect(before.shiftHeld && before.sticky).toBe(true) // sanity: both are actually set beforehand

		const after = resetLensGesture()
		expect(after).toEqual(initialLensGestureState)
		expect(isShowing(after, true)).toBe(false)
	})
})
