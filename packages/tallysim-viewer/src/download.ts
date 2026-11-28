/**
 * The one browser download helper, shared by the app shell (Save ▸ Output of a loaded trace) and the live-run
 * panel (Save ▸ Output / Save ▸ Network of a generated run). A leaf util with no tier deps so both can import it
 * without an app↔live layering inversion. Touches `Blob`/`URL`/`document`, so it is browser-only (no jest).
 */

/** Download `text` as a named NDJSON file (one Blob + anchor click; revoked right after). */
export function downloadNdjson(fileName: string, text: string): void {
	const blob = new Blob([text], { type: 'application/x-ndjson' })
	const url = URL.createObjectURL(blob)
	const anchor = document.createElement('a')
	anchor.href = url
	anchor.download = fileName
	anchor.click()
	// NOTE: revoke is synchronous after click() — fine in the Chrome dev target; if a browser is ever seen
	// aborting the download, defer the revoke (e.g. setTimeout) until after it has started.
	URL.revokeObjectURL(url)
}
