/** Shared plain-text formatting helpers used across the narration, step-panel, and replay-controller text. */

/** `"n thing"` / `"n things"` — count pluralisation for narration/summary/label text. */
export function plural(n: number, singular: string): string {
	return `${n} ${n === 1 ? singular : `${singular}s`}`
}
