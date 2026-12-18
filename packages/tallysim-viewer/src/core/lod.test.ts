/**
 * Tests for the pure level-of-detail rules. No sigma, no DOM — plain numbers and {@link ImportantNodeSets}
 * fixtures in, bands / booleans out. Locks the semantics from ux.md § Large networks item 4: the ratio→band
 * mapping (with its boundary inclusivity), the "important node keeps its label" rule across every set, and the
 * message-dot colour-only cap.
 */

import { detailBand, isImportantNode, dotsAsColourOnly } from './lod.js'
import type { ImportantNodeSets } from './lod.js'

const THRESHOLDS = { near: 0.5, mid: 1.2 }

describe('detailBand', () => {
	it('maps a small (zoomed-in) ratio to near', () => {
		expect(detailBand(0.1, THRESHOLDS)).toBe('near')
		expect(detailBand(0, THRESHOLDS)).toBe('near')
	})

	it('maps a mid ratio to mid', () => {
		expect(detailBand(0.8, THRESHOLDS)).toBe('mid')
		expect(detailBand(1, THRESHOLDS)).toBe('mid')
	})

	it('maps a large (zoomed-out) ratio to far', () => {
		expect(detailBand(2, THRESHOLDS)).toBe('far')
		expect(detailBand(1000, THRESHOLDS)).toBe('far')
	})

	it('is inclusive on the lower band at each boundary', () => {
		// Exactly on `near` → near (not mid); exactly on `mid` → mid (not far); just past each → the looser band.
		expect(detailBand(0.5, THRESHOLDS)).toBe('near')
		expect(detailBand(0.5 + 1e-9, THRESHOLDS)).toBe('mid')
		expect(detailBand(1.2, THRESHOLDS)).toBe('mid')
		expect(detailBand(1.2 + 1e-9, THRESHOLDS)).toBe('far')
	})
})

describe('isImportantNode', () => {
	/** An {@link ImportantNodeSets} with empty path/voters and no single-value roles; tests override one field. */
	function sets(over: Partial<ImportantNodeSets> = {}): ImportantNodeSets {
		return { path: new Set(), voters: new Set(), ...over }
	}

	it('is false when the id matches no set', () => {
		expect(isImportantNode(7, sets({ selected: 1, payer: 2, path: new Set([3]), voters: new Set([4]) }))).toBe(false)
	})

	it('is true for the selected (pinned) entity', () => {
		expect(isImportantNode(5, sets({ selected: 5 }))).toBe(true)
	})

	it('is true for the hovered entity', () => {
		expect(isImportantNode(5, sets({ hovered: 5 }))).toBe(true)
	})

	it('is true for the payer and the recipient', () => {
		expect(isImportantNode(2, sets({ payer: 2 }))).toBe(true)
		expect(isImportantNode(9, sets({ recipient: 9 }))).toBe(true)
	})

	it('is true for a node on the path', () => {
		expect(isImportantNode(3, sets({ path: new Set([1, 3, 5]) }))).toBe(true)
	})

	it('is true for a voter', () => {
		expect(isImportantNode(8, sets({ voters: new Set([8]) }))).toBe(true)
	})

	it('does not treat an unset single-value role as matching an undefined-like id', () => {
		// A real entity id (0) must not count as important merely because `selected` is absent.
		expect(isImportantNode(0, sets())).toBe(false)
	})
})

describe('dotsAsColourOnly', () => {
	it('is false at or below the cap and true above it', () => {
		expect(dotsAsColourOnly(0)).toBe(false)
		expect(dotsAsColourOnly(200)).toBe(false) // exactly the cap is not "above 200"
		expect(dotsAsColourOnly(201)).toBe(true)
	})

	it('honours a custom cap', () => {
		expect(dotsAsColourOnly(50, 50)).toBe(false)
		expect(dotsAsColourOnly(51, 50)).toBe(true)
	})
})
