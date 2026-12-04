/**
 * **Lens gesture** — the pure on/off/sticky decision behind the magnifying-lens toolbar button and the `Shift`-
 * hold gesture (ux.md § Large networks item 6). Whether the lens distortion and ring actually show right now
 * depends on three independent things this module tracks — is `Shift` held, is the toolbar Lens toggle "sticky"
 * on, is the pointer currently over the graph — plus one thing it does NOT own: whether a lens can show AT ALL
 * right now (`eligible`: a graph mode with a live WebGL view, decided by the shell from `state.mode`/`state.view`).
 * Pure and headless (no DOM, no sigma) so the shell drives a plain state object through these transitions instead
 * of loose closure `let` booleans — a sibling to `core/focus.ts`.
 *
 * Out of scope (stays in `shell.ts`): the lens's position/size/magnification (`lensCentre`/`lensRadius`/
 * `lensMagnification`) and the fine-aiming (`Ctrl`-held) mode — those are about geometry and continuous pointer
 * tracking, not this on/off decision.
 */

/** The lens gesture's state: momentary (`shiftHeld`), sticky (toggled by the toolbar button), and whether the
 *  pointer is currently over the graph container. */
export interface LensGestureState {
	readonly shiftHeld: boolean
	readonly sticky: boolean
	readonly pointerInGraph: boolean
}

/** The lens starts off: no modifier held, not stuck on, pointer not yet known to be over the graph. */
export const initialLensGestureState: LensGestureState = {
	shiftHeld: false,
	sticky: false,
	pointerInGraph: false,
}

/** `Shift` pressed down: arms the momentary lens (it shows once {@link isShowing}'s other conditions hold). */
export function shiftDown(state: LensGestureState): LensGestureState {
	return { ...state, shiftHeld: true }
}

/** `Shift` released: disarms the momentary lens (the sticky toggle, if on, keeps the lens showing). */
export function shiftUp(state: LensGestureState): LensGestureState {
	return { ...state, shiftHeld: false }
}

/** The toolbar Lens button: flips the sticky toggle (first press turns it on, a second press turns it off). */
export function toggleSticky(state: LensGestureState): LensGestureState {
	return { ...state, sticky: !state.sticky }
}

/** The pointer entered the graph container (a `mousemove` while it was previously outside). */
export function pointerEntered(state: LensGestureState): LensGestureState {
	return { ...state, pointerInGraph: true }
}

/** The pointer left the graph container (`mouseleave`), or a reload tore down the view it was over. */
export function pointerLeft(state: LensGestureState): LensGestureState {
	return { ...state, pointerInGraph: false }
}

/** A full reset — both the modifier and the sticky toggle are dropped, as for a window blur or a mode switch
 *  (the lens is per graph session: switching away from a graph view, or to a fresh one, must not inherit either). */
export function resetLensGesture(): LensGestureState {
	return initialLensGestureState
}

/** Is the lens actually showing right now? `shiftHeld` and `sticky` are independent "wants it" triggers (either
 *  is enough); `eligible` (a graph mode with a live WebGL view) and `pointerInGraph` must BOTH also hold — the
 *  lens never shows on the WebGL-missing fallback, in Experiments, or while the cursor is elsewhere. */
export function isShowing(state: LensGestureState, eligible: boolean): boolean {
	return (state.shiftHeld || state.sticky) && eligible && state.pointerInGraph
}
