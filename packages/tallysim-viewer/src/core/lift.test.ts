import type { TraceLiftEntry } from 'tallysim'
import { liftOutcome, liftRoute } from './lift.js'

describe('liftRoute / liftOutcome — the settled lift from the header (no decode)', () => {
	const pathLift: TraceLiftEntry = {
		sessionCode: 'session-alpha',
		transactionCode: 'TX1',
		route: [0, 1, 2, 3],
		tallyPath: [0, 1, 2],
		memberKeys: { m0: 0, m1: 1, m2: 2, m3: 3 },
		amount: 100,
	}
	const loopLift: TraceLiftEntry = {
		sessionCode: 'session-beta',
		transactionCode: 'TXL',
		route: [0, 1, 2, 0],
		tallyPath: [0, 1, 2],
		memberKeys: { m0: 0, m1: 1, m2: 2 },
		amount: 100,
	}

	it('reads a path lift straight from the header — exact nodes and tallies, no inference', () => {
		expect(liftRoute(pathLift)).toEqual({
			kind: 'path',
			nodes: [0, 1, 2, 3],
			tallies: [0, 1, 2],
			hops: 3,
			transactionCode: 'TX1',
		})
	})

	it('classifies a circular lift (route returns to origin) as a loop', () => {
		expect(liftRoute(loopLift)).toEqual({
			kind: 'loop',
			nodes: [0, 1, 2, 0],
			tallies: [0, 1, 2],
			hops: 3,
			transactionCode: 'TXL',
		})
	})

	it('maps the settled decision to the outcome badge', () => {
		expect(liftOutcome('commit')).toBe('committed')
		expect(liftOutcome('void')).toBe('voided')
		// An unsettled lift (a tie / no settlement) is `stalled`; the panel renders this word as "unsettled".
		expect(liftOutcome(undefined)).toBe('stalled')
	})
})
