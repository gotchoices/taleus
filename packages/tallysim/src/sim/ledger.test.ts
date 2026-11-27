import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import { bookCommit, buildNodeLedgers, ledgerEntry, projectTally, type NodeLedgers } from './ledger.js'

/**
 * A line `0 - 1 - … - (n-1)`: one tally per consecutive pair (`stock = i`, `foil = i + 1`), symmetric finite
 * limits, zero starting balance. Mirrors `consensus-harness.test.ts`'s `line(n)` so the two read the same.
 */
function line(n: number, limit = 1000, balance = 0): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return net(n, tallies)
}

/** A ring `0 - 1 - … - (n-1) - 0`: the line plus the closing tally `{ stock: n - 1, foil: 0 }`. */
function ring(n: number, limit = 1000): Network {
	const l = line(n, limit)
	l.tallies.push({ stock: n - 1, foil: 0, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	return l
}

function net(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** The route (`0 … n-1`) and tally path (`0 … n-2`) of a whole-line lift. */
function lineLift(n: number): { route: number[]; tallyPath: number[] } {
	return { route: Array.from({ length: n }, (_, i) => i), tallyPath: Array.from({ length: n - 1 }, (_, i) => i) }
}

/** The route (`0 … n-1, 0`) and tally path (`0 … n-1`) of a whole-ring lift back to the origin. */
function ringLift(n: number): { route: number[]; tallyPath: number[] } {
	return { route: [...Array.from({ length: n }, (_, i) => i), 0], tallyPath: Array.from({ length: n }, (_, i) => i) }
}

/**
 * A node's net credit position computed from ITS OWN ledger entries: `Σ balance where it is stock − Σ balance
 * where it is foil` (what it is owed, net). A relay conserves this across a lift (its in-leg gain offsets its
 * out-leg loss); the endpoints move by the lift amount. Pre-lift it is 0 for every node in a zeroed network.
 */
function ledgerPosition(ledgers: NodeLedgers, entity: number): number {
	let pos = 0
	for (const entry of ledgers.get(entity)!.values()) {
		pos += entry.isStock ? entry.balance : -entry.balance
	}
	return pos
}

const ALL_COMMITTED = (): boolean => true

describe('buildNodeLedgers', () => {
	it('gives each tally\'s two endpoints a mirrored entry starting from the tally\'s balance/limits', () => {
		const ledgers = buildNodeLedgers(line(2, 1000, 7))
		const stock = ledgerEntry(ledgers, 0, 0)
		const foil = ledgerEntry(ledgers, 1, 0)
		expect(stock).toEqual({ tally: 0, isStock: true, balance: 7, stockCreditLimit: 1000, foilCreditLimit: 1000 })
		expect(foil).toEqual({ tally: 0, isStock: false, balance: 7, stockCreditLimit: 1000, foilCreditLimit: 1000 })
	})

	it('throws when asked for an entry on a tally the entity is not party to', () => {
		const ledgers = buildNodeLedgers(line(3))
		expect(() => ledgerEntry(ledgers, 0, 1)).toThrow(/no ledger entry/) // node 0 is not on tally 1
	})
})

describe('bookCommit — conservation', () => {
	it('a relay nets back to its pre-lift position across its in-leg and out-leg; the whole line conserves', () => {
		const network = line(3)
		const ledgers = buildNodeLedgers(network)
		const { route, tallyPath } = lineLift(3)
		const booked = bookCommit(ledgers, network, route, tallyPath, 50, ALL_COMMITTED)

		expect(booked).toEqual([0, 1]) // both line hops booked
		expect(ledgerPosition(ledgers, 1)).toBe(0) // the relay conserves: in-leg +50 offsets out-leg −50
		expect(ledgerPosition(ledgers, 0)).toBe(-50) // the payer gave 50
		expect(ledgerPosition(ledgers, 2)).toBe(50) // the payee received 50
		const total = ledgerPosition(ledgers, 0) + ledgerPosition(ledgers, 1) + ledgerPosition(ledgers, 2)
		expect(total).toBe(0) // value is conserved across the whole lift
	})

	it('a circular lift nets every node back to zero (every node is a relay)', () => {
		const n = 3
		const network = ring(n)
		const ledgers = buildNodeLedgers(network)
		const { route, tallyPath } = ringLift(n)
		const booked = bookCommit(ledgers, network, route, tallyPath, 40, ALL_COMMITTED)

		expect(booked).toEqual([0, 1, 2]) // all three ring hops booked
		for (let entity = 0; entity < n; entity++) {
			expect(ledgerPosition(ledgers, entity)).toBe(0) // in-leg offsets out-leg at every node
		}
	})
})

describe('bookCommit — the both-committed gate', () => {
	it('books nothing when the gate reports no node committed', () => {
		const network = line(3)
		const ledgers = buildNodeLedgers(network)
		const { route, tallyPath } = lineLift(3)
		const booked = bookCommit(ledgers, network, route, tallyPath, 50, () => false)

		expect(booked).toEqual([]) // every hop gated out
		expect(ledgerEntry(ledgers, 0, 0).balance).toBe(0) // nothing moved
		expect(ledgerEntry(ledgers, 1, 1).balance).toBe(0)
	})

	it('a stranded terminus books only the hops whose both endpoints committed', () => {
		// Line 0-1-2-3 where node 3 never holds the commit: hop 2 (payer 2, payee 3) is gated, but hops 0 and 1
		// book. Node 2 is left stranded — it gave value on its in-leg (tally 1) with no out-leg to recover it —
		// yet the two mirrored entries of every BOOKED tally still agree, so no agreement assertion fires.
		const network = line(4)
		const ledgers = buildNodeLedgers(network)
		const { route, tallyPath } = lineLift(4)
		const booked = bookCommit(ledgers, network, route, tallyPath, 30, (entity) => entity !== 3)

		expect(booked).toEqual([0, 1]) // the hop into the uncommitted terminus is skipped
		expect(ledgerPosition(ledgers, 2)).toBe(30) // the relay is stranded: it holds a claim it could not pass on
		expect(ledgerEntry(ledgers, 2, 2).balance).toBe(0) // its out-leg tally never moved
		expect(ledgerEntry(ledgers, 3, 2).balance).toBe(0)
	})
})

describe('bookCommit — the mirror-agreement and bounds assertions', () => {
	it('throws when the two parties\' mirrors have been driven out of agreement before booking', () => {
		const network = line(2)
		const ledgers = buildNodeLedgers(network)
		// Deliberately diverge one party's mirror of the shared balance; booking applies the same flow to both,
		// so they stay apart and the post-booking agreement check fires.
		ledgerEntry(ledgers, 0, 0).balance = 50
		const { route, tallyPath } = lineLift(2)
		expect(() => bookCommit(ledgers, network, route, tallyPath, 10, ALL_COMMITTED)).toThrow(/disagree/)
	})

	it('throws when the amount drives a balance past a finite credit limit', () => {
		const network = line(2, 100) // ±100 of room
		const ledgers = buildNodeLedgers(network)
		const { route, tallyPath } = lineLift(2)
		expect(() => bookCommit(ledgers, network, route, tallyPath, 150, ALL_COMMITTED)).toThrow(/out of bounds/)
	})
})

describe('projectTally', () => {
	it('derives the forward/back directed capacities from the (agreeing) ledger entry, before and after a booking', () => {
		const network = line(2, 1000)
		const ledgers = buildNodeLedgers(network)
		// balance 0: cap(S→F) = b + foilLimit = 1000; cap(F→S) = stockLimit − b = 1000
		expect(projectTally(ledgers, network, 0)).toEqual({ L: { capFwd: 1000, capBack: 1000, amount: 0 } })

		const { route, tallyPath } = lineLift(2)
		bookCommit(ledgers, network, route, tallyPath, 300, ALL_COMMITTED) // stock pays foil: b → −300
		// cap(S→F) = −300 + 1000 = 700; cap(F→S) = 1000 − (−300) = 1300
		expect(projectTally(ledgers, network, 0)).toEqual({ L: { capFwd: 700, capBack: 1300, amount: 0 } })
	})

	it('finite-caps an unlimited tally\'s capacities so the projected terms stay CBOR-safe', () => {
		const network = line(2, Infinity)
		const ledgers = buildNodeLedgers(network)
		expect(projectTally(ledgers, network, 0)).toEqual({
			L: { capFwd: Number.MAX_SAFE_INTEGER, capBack: Number.MAX_SAFE_INTEGER, amount: 0 },
		})
	})
})
