/**
 * Tests for the pure URL view-parameter parser. No browser — plain query strings in, a typed {@link ViewParams}
 * out. Locks: every valid form parses to the right typed value; `service` is left out entirely; unknown/unparsable
 * values land in `notices` (one sentence each) and never throw; absent params yield `{ notices: [] }`. See
 * `view-params.ts` and design.md § Test hooks.
 */

import { parseViewParams } from './view-params.js'
import type { ViewParams } from './view-params.js'

describe('parseViewParams', () => {
	it('returns an empty-notices result for no params', () => {
		expect(parseViewParams('')).toStrictEqual<ViewParams>({ notices: [] })
		expect(parseViewParams(new URLSearchParams())).toStrictEqual<ViewParams>({ notices: [] })
	})

	it('accepts both a raw string and a URLSearchParams', () => {
		expect(parseViewParams('?sample=commit')).toStrictEqual<ViewParams>({ sample: 'commit', notices: [] })
		expect(parseViewParams(new URLSearchParams('sample=commit'))).toStrictEqual<ViewParams>({ sample: 'commit', notices: [] })
	})

	describe('sample (passed through unvalidated — the shell checks the bundled set)', () => {
		it('passes an arbitrary value through, including no-path', () => {
			expect(parseViewParams('sample=no-path').sample).toBe('no-path')
			expect(parseViewParams('sample=large').sample).toBe('large')
			// Not a bundled key, but the parser does not know the set — it passes it through, no notice.
			expect(parseViewParams('sample=whatever')).toStrictEqual<ViewParams>({ sample: 'whatever', notices: [] })
		})

		it('omits an empty sample', () => {
			expect(parseViewParams('sample=')).toStrictEqual<ViewParams>({ notices: [] })
		})
	})

	describe('at', () => {
		it('parses start / end', () => {
			expect(parseViewParams('at=start').at).toEqual({ kind: 'start' })
			expect(parseViewParams('at=end').at).toEqual({ kind: 'end' })
		})

		it('parses each phase name', () => {
			expect(parseViewParams('at=search').at).toEqual({ kind: 'phase', name: 'search' })
			expect(parseViewParams('at=promise').at).toEqual({ kind: 'phase', name: 'promise' })
			expect(parseViewParams('at=vote').at).toEqual({ kind: 'phase', name: 'vote' })
			expect(parseViewParams('at=settle').at).toEqual({ kind: 'phase', name: 'settle' })
		})

		it('parses a non-negative event index', () => {
			expect(parseViewParams('at=0').at).toEqual({ kind: 'event', index: 0 })
			expect(parseViewParams('at=12').at).toEqual({ kind: 'event', index: 12 })
		})

		it('notices an unparsable value (bogus, negative, fractional) and sets nothing', () => {
			for (const bad of ['bogus', '-1', '3.5', '1e3', '']) {
				const result = parseViewParams(`at=${bad}`)
				expect(result.at).toBeUndefined()
				expect(result.notices).toHaveLength(1)
			}
		})
	})

	describe('select', () => {
		it('maps a path letter to a zero-based route index (case-insensitive)', () => {
			expect(parseViewParams('select=A').select).toEqual({ kind: 'route', index: 0 })
			expect(parseViewParams('select=B').select).toEqual({ kind: 'route', index: 1 })
			expect(parseViewParams('select=C').select).toEqual({ kind: 'route', index: 2 })
			expect(parseViewParams('select=a').select).toEqual({ kind: 'route', index: 0 })
		})

		it('parses entity: and tally:', () => {
			expect(parseViewParams('select=entity:7').select).toEqual({ kind: 'entity', entity: 7 })
			expect(parseViewParams('select=entity:0').select).toEqual({ kind: 'entity', entity: 0 })
			expect(parseViewParams('select=tally:3').select).toEqual({ kind: 'tally', tally: 3 })
		})

		it('notices unparsable forms and sets nothing', () => {
			for (const bad of ['weird', 'AB', 'entity:', 'entity:-1', 'entity:x', 'tally:', '1']) {
				const result = parseViewParams(`select=${bad}`)
				expect(result.select).toBeUndefined()
				expect(result.notices).toHaveLength(1)
			}
		})
	})

	describe('focus', () => {
		it('parses off / payment / path', () => {
			expect(parseViewParams('focus=off').focus).toEqual({ kind: 'off' })
			expect(parseViewParams('focus=payment').focus).toEqual({ kind: 'payment' })
			expect(parseViewParams('focus=path').focus).toEqual({ kind: 'path' })
		})

		it('maps n1 / n2 / n3 to the neighbourhood hop count', () => {
			expect(parseViewParams('focus=n1').focus).toEqual({ kind: 'neighbourhood', hops: 1 })
			expect(parseViewParams('focus=n2').focus).toEqual({ kind: 'neighbourhood', hops: 2 })
			expect(parseViewParams('focus=n3').focus).toEqual({ kind: 'neighbourhood', hops: 3 })
		})

		it('notices an unknown focus (n9, nonsense) and sets nothing', () => {
			for (const bad of ['n9', 'n0', 'nonsense', '']) {
				const result = parseViewParams(`focus=${bad}`)
				expect(result.focus).toBeUndefined()
				expect(result.notices).toHaveLength(1)
			}
		})
	})

	describe('lens', () => {
		it('parses three finite comma-separated numbers (including floats and negatives)', () => {
			expect(parseViewParams('lens=10,20,4').lens).toEqual({ x: 10, y: 20, mag: 4 })
			expect(parseViewParams('lens=1.5,-2,3').lens).toEqual({ x: 1.5, y: -2, mag: 3 })
		})

		it('notices too few / too many / non-numeric parts and sets nothing', () => {
			for (const bad of ['1,2', '1,2,3,4', 'a,b,c', '1,,3', '1, ,3', '']) {
				const result = parseViewParams(`lens=${bad}`)
				expect(result.lens).toBeUndefined()
				expect(result.notices).toHaveLength(1)
			}
		})
	})

	describe('service is never parsed (owned by service-client)', () => {
		it('is left out of the result and produces no notice', () => {
			const result = parseViewParams('service=ws://localhost:9999')
			expect(result).toStrictEqual<ViewParams>({ notices: [] })
			expect('service' in result).toBe(false)
		})
	})

	describe('several params together', () => {
		it('parses every valid param in one string', () => {
			const result = parseViewParams('?sample=commit&at=end&select=entity:6&focus=payment&lens=100,200,5&service=ws://x')
			expect(result).toStrictEqual<ViewParams>({
				sample: 'commit',
				at: { kind: 'end' },
				select: { kind: 'entity', entity: 6 },
				focus: { kind: 'payment' },
				lens: { x: 100, y: 200, mag: 5 },
				notices: [],
			})
		})

		it('keeps the valid params and collects one notice per invalid one', () => {
			const result = parseViewParams('sample=commit&at=bogus&focus=n9&select=weird&lens=1,2')
			expect(result.sample).toBe('commit')
			expect(result.at).toBeUndefined()
			expect(result.focus).toBeUndefined()
			expect(result.select).toBeUndefined()
			expect(result.lens).toBeUndefined()
			expect(result.notices).toHaveLength(4)
			for (const notice of result.notices) {
				expect(notice).toMatch(/^Ignored the URL parameter/)
			}
		})
	})
})
