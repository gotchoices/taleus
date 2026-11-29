import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

import { writeSettings } from '../data/settings'

/**
 * Help on demand (`global/ui.md` § Words and help).
 *
 * A screen names the concepts it explains. The first time a party meets one its explanation is
 * shown expanded; after that it folds behind an ⓘ. The party can keep every explanation open
 * instead. Which concepts this device has shown, and that choice, are device settings, so the
 * model keeps them across restarts.
 */
export type ExplanationMode = 'fold' | 'open'

interface HelpValue {
	mode: ExplanationMode
	/** Whether this device has already shown the concept's explanation expanded once. */
	isExplained(concept: string): boolean
	/** Record that the concept's explanation has been shown expanded. */
	markExplained(concept: string): void
	/** Apply what the model has stored, at startup. */
	load(mode: ExplanationMode, explained: readonly string[]): void
	setMode(mode: ExplanationMode): void
}

const HelpContext = createContext<HelpValue | undefined>(undefined)

export function HelpProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
	const [mode, setModeState] = useState<ExplanationMode>('fold')
	const explained = useRef(new Set<string>())

	const markExplained = useCallback((concept: string) => {
		if (explained.current.has(concept)) return
		explained.current.add(concept)
		void writeSettings({ explained: [...explained.current] }).catch((error: unknown) =>
			console.warn('help: could not record an explanation as read:', error),
		)
	}, [])

	const load = useCallback((stored: ExplanationMode, concepts: readonly string[]) => {
		explained.current = new Set(concepts)
		setModeState(stored)
	}, [])

	const setMode = useCallback((next: ExplanationMode) => {
		setModeState(next)
		void writeSettings({ explanations: next }).catch((error: unknown) =>
			console.warn('help: could not save the explanations setting:', error),
		)
	}, [])

	const value = useMemo(
		() => ({ mode, isExplained: (concept: string) => explained.current.has(concept), markExplained, load, setMode }),
		[mode, markExplained, load, setMode],
	)
	return <HelpContext.Provider value={value}>{children}</HelpContext.Provider>
}

export function useHelp(): HelpValue {
	const value = useContext(HelpContext)
	if (!value) throw new Error('useHelp outside HelpProvider')
	return value
}

/**
 * Whether one concept's explanation is open on this screen, and a way to flip it.
 *
 * Decided once, when the screen mounts: a concept met for the first time stays open for this visit
 * even though it is recorded as read at once, so the text does not vanish while being read.
 */
export function useExplanation(concept: string): { open: boolean; toggle(): void } {
	const help = useHelp()
	const [firstTime] = useState(() => !help.isExplained(concept))
	const [toggled, setToggled] = useState<boolean | null>(null)

	useEffect(() => {
		if (firstTime) help.markExplained(concept)
	}, [firstTime, concept, help])

	const open = toggled ?? (help.mode === 'open' || firstTime)
	const toggle = useCallback(() => setToggled(!open), [open])
	return { open, toggle }
}
