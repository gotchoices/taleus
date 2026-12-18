import { FORMAT_VERSION, type Network, type Tally } from '../model.js'
import type { TallyStore } from './entity.js'
import { buildTallyStore } from './ledger.js'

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
 * A node's net credit position computed from the shared tally records: `Σ balance where it is stock − Σ balance
 * where it is foil` (what it is owed, net). A relay conserves this across a lift (its in-leg gain offsets its
 * out-leg loss); the endpoints move by the lift amount. Pre-lift it is 0 for every node in a zeroed network.
 */
function storePosition(store: TallyStore, network: Network, entity: number): number {
	let pos = 0
	for (let t = 0; t < network.tallies.length; t++) {
		const { stock, foil } = network.tallies[t]
		if (stock === entity) {
			pos += store.record(t).balance
		} else if (foil === entity) {
			pos -= store.record(t).balance
		}
	}
	return pos
}

const ALL_COMMITTED = (): boolean => true

describe('buildTallyStore', () => {
	it('seeds each tally with one shared record from the tally\'s balance/limits', () => {
		const store = buildTallyStore(line(2, 1000, 7))
		expect(store.record(0)).toEqual({ balance: 7, stockCreditLimit: 1000, foilCreditLimit: 1000 })
	})

	it('throws when asked for a record on an absent tally', () => {
		const store = buildTallyStore(line(3))
		expect(() => store.record(99)).toThrow(/no record/)
	})
})

describe('TallyStore.book — conservation', () => {
	it('a relay nets back to its pre-lift position across its in-leg and out-leg; the whole line conserves', () => {
		const network = line(3)
		const store = buildTallyStore(network)
		const { route, tallyPath } = lineLift(3)
		const booked = store.book(network, route, tallyPath, 50, ALL_COMMITTED)

		expect(booked).toEqual([0, 1]) // both line hops booked
		expect(storePosition(store, network, 1)).toBe(0) // the relay conserves: in-leg +50 offsets out-leg −50
		expect(storePosition(store, network, 0)).toBe(-50) // the payer gave 50
		expect(storePosition(store, network, 2)).toBe(50) // the payee received 50
		const total = storePosition(store, network, 0) + storePosition(store, network, 1) + storePosition(store, network, 2)
		expect(total).toBe(0) // value is conserved across the whole lift
	})

	it('a circular lift nets every node back to zero (every node is a relay)', () => {
		const n = 3
		const network = ring(n)
		const store = buildTallyStore(network)
		const { route, tallyPath } = ringLift(n)
		const booked = store.book(network, route, tallyPath, 40, ALL_COMMITTED)

		expect(booked).toEqual([0, 1, 2]) // all three ring hops booked
		for (let entity = 0; entity < n; entity++) {
			expect(storePosition(store, network, entity)).toBe(0) // in-leg offsets out-leg at every node
		}
	})
})

describe('TallyStore.book — the fast entity refuses a partial commit', () => {
	// The fast entity books only fully-cooperative routes. A partial (some member did not commit) arises only
	// from a hostile non-relayer case the dropped `bad-actors` capability now refuses up front, so `book` throws
	// loudly rather than silently booking a subset — the partial-aware booking is the real entity's job (9.4).
	it('throws when the gate reports no member committed', () => {
		const network = line(3)
		const store = buildTallyStore(network)
		const { route, tallyPath } = lineLift(3)
		expect(() => store.book(network, route, tallyPath, 50, () => false)).toThrow(/partial/)
		expect(store.record(0).balance).toBe(0) // nothing moved — it threw before any decrement
		expect(store.record(1).balance).toBe(0)
	})

	it('throws when a single terminus is stranded (not every member committed)', () => {
		// Line 0-1-2-3 where node 3 never holds the commit: a partial route the fast entity will not book.
		const network = line(4)
		const store = buildTallyStore(network)
		const { route, tallyPath } = lineLift(4)
		expect(() => store.book(network, route, tallyPath, 30, (entity) => entity !== 3)).toThrow(/partial/)
	})
})

describe('TallyStore.book — the bounds assertion', () => {
	it('throws when the amount drives a balance past a finite credit limit', () => {
		const network = line(2, 100) // ±100 of room
		const store = buildTallyStore(network)
		const { route, tallyPath } = lineLift(2)
		expect(() => store.book(network, route, tallyPath, 150, ALL_COMMITTED)).toThrow(/out of bounds/)
	})
})

describe('TallyStore.project', () => {
	it('derives the forward/back directed capacities from the shared record, before and after a booking', () => {
		const network = line(2, 1000)
		const store = buildTallyStore(network)
		// balance 0: cap(S→F) = b + foilLimit = 1000; cap(F→S) = stockLimit − b = 1000
		expect(store.project(network, 0)).toEqual({ L: { capFwd: 1000, capBack: 1000, amount: 0 } })

		const { route, tallyPath } = lineLift(2)
		void store.book(network, route, tallyPath, 300, ALL_COMMITTED) // stock pays foil: b → −300
		// cap(S→F) = −300 + 1000 = 700; cap(F→S) = 1000 − (−300) = 1300
		expect(store.project(network, 0)).toEqual({ L: { capFwd: 700, capBack: 1300, amount: 0 } })
	})

	it('finite-caps an unlimited tally\'s capacities so the projected terms stay CBOR-safe', () => {
		const network = line(2, Infinity)
		const store = buildTallyStore(network)
		expect(store.project(network, 0)).toEqual({
			L: { capFwd: Number.MAX_SAFE_INTEGER, capBack: Number.MAX_SAFE_INTEGER, amount: 0 },
		})
	})
})

describe('TallyStore.settle — direct (outside-lift) balance moves', () => {
	it('moves the balance by the signed hop arithmetic: from = stock ⇒ balance falls, from = foil ⇒ rises', () => {
		const network = line(2, 10)
		const store = buildTallyStore(network)
		void store.settle(network, 0, 0, 3) // stock pays foil
		expect(store.record(0).balance).toBe(-3)
		void store.settle(network, 0, 1, 5) // foil pays stock
		expect(store.record(0).balance).toBe(2)
	})

	it('throws when the payer is not an endpoint of the tally', () => {
		const network = line(3, 10)
		const store = buildTallyStore(network)
		expect(() => store.settle(network, 0, 2, 1)).toThrow(/not an endpoint/)
	})

	it('throws when the settle would move the balance out of bounds (same guard as book)', () => {
		const network = line(2, 10)
		const store = buildTallyStore(network)
		expect(() => store.settle(network, 0, 0, 11)).toThrow(/out of bounds/)
	})
})
