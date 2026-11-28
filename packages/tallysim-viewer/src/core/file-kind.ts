/**
 * Classify what kind of simulator file a user dropped onto the viewer, from its content — never from a mode
 * the user picked first (see `docs/ux.md` § First use: "the kind is read from its content, never from a mode
 * the user had to choose first"). Pure and browser-free: given a file name and a **head** sample of its text
 * (not necessarily the whole file), {@link classifyFileKind} decides one of:
 *
 *   - `trace`       — a `tallysim` NDJSON recording: first non-blank line is a one-line JSON object with
 *                     `kind:"header"` (see `TraceHeader` in `tallysim`'s `sim/trace-format.ts`; also carries
 *                     `traceFormatVersion`). A trace's lines run `header` → `network` → `event`…
 *   - `network`     — a *bare* network snapshot: first non-blank line is a one-line JSON object with
 *                     `kind:"network"`, with no header line before it. This is exactly what the live tier's
 *                     Save ▸ Network writes (`serializeTraceLine(snapshot)`, one line).
 *   - `sweep-jsonl` — a JSON-lines sweep record: the first object has no `kind` but carries `metrics` (or
 *                     `generator` + `seed`) — see the embedded `SAMPLE_SWEEP` in `sweeps/source.ts`.
 *   - `sweep-csv`   — a CSV sweep summary: first non-blank line is not JSON, and names `generator` with a
 *                     comma (mirrors `detectSweepFormat` in `sweeps/source.ts`, which keys CSV off that
 *                     header).
 *   - `setup`       — a single JSON object (usually pretty-printed over many lines, so its first line is
 *                     just `{`) that parses whole to either a `SimScenario` (`network` + `workload`) or a
 *                     sweep spec (`base` + `vary` + `seeds`).
 *   - `state`       — the forward-looking marker `kind:"state"`. No on-disk state format exists yet (a later
 *                     phase defines it); detected here as a stub so it slots in without another pass over
 *                     this module.
 *   - `unknown`     — empty content, unrecognised text, or JSON of the wrong shape.
 *
 * Detection is **content-first**; `fileName`'s extension is only a **tiebreak**, consulted solely when the
 * content sample itself is inconclusive.
 *
 * ── The routing contract (this module does not implement it) ─────────────────────────────────────────
 * The page-level drop handler (`shell.ts`'s `routeDroppedFile`, ticket `tallysim-viewer-drop-open`) calls
 * {@link classifyFileKind} with a dropped file's text (it already has the full text in hand to route; for an
 * NDJSON file this classifies off the first line alone, never a whole-file parse), then routes that text:
 *   - `trace`                      → `shell.loadTraceText(name, fullText)` (One payment)
 *   - `sweep-jsonl` / `sweep-csv`   → the Experiments view, via a `loadText` entry point `SweepView` adds
 *   - `setup` / `network` / `state` → a banner: "This is a `<kind>` file — opens in a later phase (phase 4)."
 *   - `unknown`                    → a banner naming the file (parse/unrecognised failure)
 * The full-text readers (`loadTraceText`, the sweep loader) do their own full parse of the whole file and
 * surface their own errors — this module only ever sees the head sample, so it never parses a whole file.
 */

export type FileKind = 'trace' | 'sweep-jsonl' | 'sweep-csv' | 'setup' | 'network' | 'state' | 'unknown'

/** The first non-blank line of `text`, trimmed; `''` if `text` is empty or all blank lines. */
function firstNonBlankLine(text: string): string {
	for (const line of text.split('\n')) {
		const trimmed = line.trim()
		if (trimmed !== '') {
			return trimmed
		}
	}
	return ''
}

/**
 * Classify a parsed JSON value by its `kind` marker or its shape — whether it came from a one-line NDJSON
 * record or a whole pretty-printed object (both resolve to the same kinds). `unknown` for any other object.
 */
function classifyJsonObject(record: unknown): FileKind {
	if (typeof record !== 'object' || record === null) {
		return 'unknown'
	}
	const obj = record as Record<string, unknown>
	if (obj.kind === 'header') {
		return 'trace'
	}
	if (obj.kind === 'network') {
		return 'network'
	}
	if (obj.kind === 'state') {
		return 'state'
	}
	if (obj.metrics !== undefined || (obj.generator !== undefined && obj.seed !== undefined)) {
		return 'sweep-jsonl'
	}
	if (obj.network !== undefined && obj.workload !== undefined) {
		return 'setup'
	}
	if (obj.base !== undefined && obj.vary !== undefined && obj.seeds !== undefined) {
		return 'setup'
	}
	return 'unknown'
}

/** CSV-sniff a non-JSON first line, else fall back to the `.csv` extension tiebreak. */
function classifyNonJsonLine(firstLine: string, fileName: string): FileKind {
	if (firstLine.includes('generator') && firstLine.includes(',')) {
		return 'sweep-csv'
	}
	return fileName.toLowerCase().endsWith('.csv') ? 'sweep-csv' : 'unknown'
}

/**
 * Classify a dropped file's kind from a **head** sample of its content (not necessarily the whole file);
 * `fileName`'s extension is consulted only when the content sample is inconclusive. See the module header
 * for the discriminators and the routing contract that consumes this.
 */
export function classifyFileKind(fileName: string, head: string): FileKind {
	const trimmedHead = head.trim()
	if (trimmedHead === '') {
		return 'unknown'
	}

	const firstLine = firstNonBlankLine(head)
	if (!firstLine.startsWith('{')) {
		return classifyNonJsonLine(firstLine, fileName)
	}

	// The first line starts with `{`, so the content is JSON, never CSV — classify it solely by its parsed
	// shape (a successfully-parsed object is never re-sniffed as a CSV header). Try the first line alone as a
	// one-line NDJSON record first.
	try {
		return classifyJsonObject(JSON.parse(firstLine))
	} catch {
		// The first line alone doesn't parse: either a multi-line pretty-printed object, or a head truncated
		// mid-line. Try the whole sample as one JSON value before falling back to a substring sniff.
	}

	try {
		return classifyJsonObject(JSON.parse(trimmedHead))
	} catch {
		// The head is truncated mid-object (the full file may still be valid) — a substring sniff still
		// catches a setup file without needing the closing brace.
		return trimmedHead.includes('"workload"') && trimmedHead.includes('"network"') ? 'setup' : 'unknown'
	}
}
