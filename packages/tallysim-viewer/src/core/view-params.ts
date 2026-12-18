/**
 * **URL view parameters** — the pure parser behind the viewer's "drive a state from the address bar" test hook
 * (design.md § Test hooks). An agent or script doing a visual check (open the page, click, screenshot, `eval`)
 * cannot reach into the WebGL canvas to click a node, so this lets the URL carry shortcuts to states the UI can
 * already reach by click: load a bundled sample, seek the replay head, pin/isolate a selection, set the Focus
 * mode, and place the magnifying lens.
 *
 * This module is **pure, headless, core-tier** (jest-tested with no browser): it reads a query string into a
 * typed {@link ViewParams} and never touches `window`, sigma, or the shell. `URLSearchParams` is a Node + browser
 * global, so it needs no import. The *application* of a {@link ViewParams} (loading the sample, driving the
 * replay, showing the lens) is the shell's job (`app/shell.ts`); the *reconciling* of a path letter against a
 * loaded trace's one drawable route is the replay controller's (`replay/controls.ts`).
 *
 * ── What is NOT here ─────────────────────────────────────────────────────────────────────────────────
 * - `?service=ws://…` is **owned by `live/service-client.ts`** (`resolveServiceUrl` reads it itself). This parser
 *   deliberately leaves it out — it never appears in {@link ViewParams} and never produces a notice.
 * - `sample` validity (is the value one of the bundled samples?) is **checked in the shell**, not here — this
 *   module does not know the sample set, so it passes the raw string through untouched.
 *
 * ── Notices, never throws ────────────────────────────────────────────────────────────────────────────
 * An unknown or unparsable value is **skipped** and recorded as one human sentence in {@link ViewParams.notices};
 * parsing a malformed URL never throws. The shell shows the notices in its load banner.
 */

import type { FocusMode } from './focus.js'

/** The four one-payment stages a `?at=<phase>` can seek to (they map to `PhaseBoundaries` in `core/phases.ts`). */
export type PhaseName = 'search' | 'promise' | 'vote' | 'settle'

/** Where `?at=` seeks the replay head: the bounds ends, a specific event of the selected session, or a phase start. */
export type SeekTarget =
	| { kind: 'start' }
	| { kind: 'end' }
	| { kind: 'event'; index: number }
	| { kind: 'phase'; name: PhaseName }

/** What `?select=` pins/isolates: a found route by its letter (A→0, B→1, …), an entity (= a node click), or a tally. */
export type SelectTarget =
	| { kind: 'route'; index: number }
	| { kind: 'entity'; entity: number }
	| { kind: 'tally'; tally: number }

/** A `?lens=x,y,mag` placement: the lens centre in graph-container px and its magnification (radius is the default). */
export interface LensParam {
	x: number
	y: number
	mag: number
}

/** The typed read-out of the viewer's URL parameters. Every field is optional; `notices` is always present. */
export interface ViewParams {
	/** The bundled sample to load (raw string — validity is the shell's to check, since the parser does not know the set). */
	sample?: string
	at?: SeekTarget
	select?: SelectTarget
	focus?: FocusMode
	lens?: LensParam
	/** One human sentence per unknown/unparsable value (the shell shows them in the load banner). */
	notices: string[]
}

/** The phase names a `?at=<phase>` accepts (the mapping to boundary times lives in the replay controller). */
const PHASE_NAMES: ReadonlySet<string> = new Set<PhaseName>(['search', 'promise', 'vote', 'settle'])

/** A string of one or more ASCII digits → that non-negative integer; anything else (sign, point, letters, empty) → undefined. */
function parseNonNegInt(value: string): number | undefined {
	return /^\d+$/.test(value) ? Number(value) : undefined
}

/** The non-negative integer after `prefix` (`entity:7` → 7), or undefined when the value is not `<prefix><nonneg int>`. */
function parsePrefixedInt(value: string, prefix: string): number | undefined {
	return value.startsWith(prefix) ? parseNonNegInt(value.slice(prefix.length)) : undefined
}

/** `?at=` → a {@link SeekTarget}: `start`/`end`, else a phase name, else a non-negative event index; else undefined. */
function parseAt(value: string): SeekTarget | undefined {
	if (value === 'start') {
		return { kind: 'start' }
	}
	if (value === 'end') {
		return { kind: 'end' }
	}
	if (PHASE_NAMES.has(value)) {
		return { kind: 'phase', name: value as PhaseName }
	}
	const index = parseNonNegInt(value)
	return index === undefined ? undefined : { kind: 'event', index }
}

/** `?select=` → a {@link SelectTarget}: a single path letter (case-insensitive), `entity:<id>`, or `tally:<id>`; else undefined. */
function parseSelect(value: string): SelectTarget | undefined {
	if (/^[A-Za-z]$/.test(value)) {
		return { kind: 'route', index: value.toUpperCase().charCodeAt(0) - 'A'.charCodeAt(0) }
	}
	const entity = parsePrefixedInt(value, 'entity:')
	if (entity !== undefined) {
		return { kind: 'entity', entity }
	}
	const tally = parsePrefixedInt(value, 'tally:')
	if (tally !== undefined) {
		return { kind: 'tally', tally }
	}
	return undefined
}

/** `?focus=` → a {@link FocusMode}: `off`/`payment`/`path` or `n1`/`n2`/`n3` (→ Neighbourhood 1/2/3 hops); else undefined. */
function parseFocus(value: string): FocusMode | undefined {
	switch (value) {
		case 'off': {
			return { kind: 'off' }
		}
		case 'payment': {
			return { kind: 'payment' }
		}
		case 'path': {
			return { kind: 'path' }
		}
		case 'n1': {
			return { kind: 'neighbourhood', hops: 1 }
		}
		case 'n2': {
			return { kind: 'neighbourhood', hops: 2 }
		}
		case 'n3': {
			return { kind: 'neighbourhood', hops: 3 }
		}
		default: {
			return undefined
		}
	}
}

/** `?lens=x,y,mag` → a {@link LensParam}: exactly three finite comma-separated numbers; else undefined (so `lens=1,2` fails). */
function parseLens(value: string): LensParam | undefined {
	const parts = value.split(',')
	if (parts.length !== 3) {
		return undefined
	}
	// An empty / whitespace part is not a number (Number('') is 0, which would pass a bare isFinite — reject it first).
	const nums = parts.map((part) => (part.trim() === '' ? Number.NaN : Number(part)))
	if (!nums.every((n) => Number.isFinite(n))) {
		return undefined
	}
	return { x: nums[0], y: nums[1], mag: nums[2] }
}

/**
 * Read one present param with `parse`, pushing a notice (naming the `expected` forms) when it is present but
 * unparsable. An absent param returns undefined with no notice.
 */
function readParam<T>(
	params: URLSearchParams,
	key: string,
	parse: (value: string) => T | undefined,
	expected: string,
	notices: string[],
): T | undefined {
	const value = params.get(key)
	if (value === null) {
		return undefined
	}
	const parsed = parse(value)
	if (parsed === undefined) {
		notices.push(`Ignored the URL parameter "${key}=${value}" — expected ${expected}.`)
	}
	return parsed
}

/**
 * Parse the viewer's URL parameters into a typed {@link ViewParams}. Accepts a raw query string (`?a=1&b=2` or
 * `a=1&b=2`) or a ready {@link URLSearchParams}. Never throws: unknown/unparsable values are skipped and recorded
 * in `notices`. `service` is left out (owned by `live/service-client.ts`); `sample` is passed through unvalidated.
 */
export function parseViewParams(search: string | URLSearchParams): ViewParams {
	const params = typeof search === 'string' ? new URLSearchParams(search) : search
	const notices: string[] = []
	const result: ViewParams = { notices }

	// `sample` is passed through as-is (empty ⇒ omitted); the shell checks it against the bundled set.
	const sample = params.get('sample')
	if (sample !== null && sample !== '') {
		result.sample = sample
	}

	const at = readParam(params, 'at', parseAt, 'start, end, a phase name (search, promise, vote or settle), or an event number', notices)
	if (at !== undefined) {
		result.at = at
	}
	const select = readParam(params, 'select', parseSelect, 'a path letter (A, B, …), entity:<id>, or tally:<id>', notices)
	if (select !== undefined) {
		result.select = select
	}
	const focus = readParam(params, 'focus', parseFocus, 'off, payment, path, or n1/n2/n3', notices)
	if (focus !== undefined) {
		result.focus = focus
	}
	const lens = readParam(params, 'lens', parseLens, 'three numbers as x,y,mag', notices)
	if (lens !== undefined) {
		result.lens = lens
	}

	return result
}
