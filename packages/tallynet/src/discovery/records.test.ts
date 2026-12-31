import { nobleHasher } from '../crypto.js'
import { makeNonce } from '../nonce.js'
import { generate } from '../session-code.js'
import { VirtualClock } from '../testing/clock.js'
import { InMemoryNetwork, negateNumericTerms, randomGraph, type NetworkGraph } from '../testing/network.js'
import { SeededRandom } from '../testing/random.js'
import { defaultHooks, type DiscoveryHooks } from './hooks.js'
import { rankPlans } from './originator.js'
import { planKey } from './rules.js'
import { considerAnswer, considerQuery, considerReverse, startReverse, startReverseFor, type HeldQuery, type RouteQuery, type SearchPorts } from './records.js'
import { DEFAULT_CONSENSUS_METHOD, MemberTypes, type FindAddressFunc, type Plan, type RouteHint, type UniQuery } from './types.js'

/*
 * A search over records, run in a world of tallies: each party holds its tallies, a query or an answer
 * recorded on a tally is taken up by the partner when it arrives, and nothing else passes between
 * parties. The parity cases run the same graphs through the request/response engine.
 */

type Terms = { balance: number }
type Payload = string

const NOW = 1_000_000
const ANY = { L: { balance: 1 } }

interface Edge {
	readonly id: string
	readonly partner: string
	readonly terms: Record<string, Terms>
}

/** What arrives on a tally: a query, or an answer to the query the receiver recorded there. */
type Arrival =
	| { kind: 'query' | 'reverse'; record: RouteQuery<Terms, Payload> }
	| { kind: 'answer'; session: string; plans: Plan<Terms, Payload>[] }

/** A party's policy here: how many tallies a route may have for it to spread a query onward, each way. */
interface Spread {
	forward?: number
	reverse?: number
}

class World {
	private readonly edges = new Map<string, Edge[]>()
	/** The query each party recorded on each tally, by `party|tally|session`: what an answer there replies to. */
	private readonly recorded = new Map<string, RouteQuery<Terms, Payload>>()
	private readonly queue: { to: string; tally: string; arrival: Arrival }[] = []
	/** The queries each party holds from its partners, by `direction|party|session`. */
	private readonly held = new Map<string, HeldQuery<Terms, Payload>[]>()
	/** The searcher's own start of its search. */
	private start?: { party: string; record: RouteQuery<Terms, Payload> }
	readonly found: Plan<Terms, Payload>[] = []
	steps = 0

	constructor(
		graph: NetworkGraph<Terms>,
		private readonly hooksFor: (party: string) => DiscoveryHooks<Terms, Payload> = () => defaultHooks(),
		private readonly ownKeysFor: (party: string) => string[] = (party) => [party],
		private readonly spread: Spread = {},
	) {
		for (const node of graph.nodes) this.edges.set(node, [])
		for (const link of graph.links) {
			this.edges.get(link.node1)!.push({ id: link.id, partner: link.node2, terms: link.intents })
			this.edges.get(link.node2)!.push({ id: link.id, partner: link.node1, terms: { L: negateNumericTerms(link.intents.L) } })
		}
	}

	ports(party: string): SearchPorts<Terms, Payload> {
		return { hooks: this.hooksFor(party), hasher: nobleHasher, findAddress: this.findAddress(party), now: () => NOW, ownKeys: this.ownKeysFor(party), spread: this.spread }
	}

	/**
	 * The searcher starts, and with `payee` the payee starts from its own end too (handed the query, as
	 * by a message); then every arrival is taken up in turn until nothing more is recorded.
	 */
	async search(from: string, query: UniQuery<Terms>, payee?: string, forPayee: readonly { party: string; tally: string }[] = []): Promise<Plan<Terms, Payload>[]> {
		const record = { query, plan: { path: [], members: [] } }
		this.start = { party: from, record }
		const start = await considerQuery(this.ports(from), record)
		if (!start.taken) throw new Error(start.reason)
		this.found.push(...start.answer)
		this.recordOnward(from, start.onward, 'query')
		if (payee) {
			const reverse = await startReverse(this.ports(payee), query)
			if (!reverse.taken) throw new Error(reverse.reason)
			this.recordOnward(payee, reverse.onward, 'reverse')
		}
		for (const end of forPayee) {
			const edge = this.edges.get(end.party)!.find((e) => e.id === end.tally)!
			const payeeMatch = { member: { types: [MemberTypes.participant], address: { key: edge.partner } } }
			const step = await startReverseFor(this.ports(end.party), query, { linkId: edge.id, intents: edge.terms, payee: payeeMatch })
			if (!step.taken) throw new Error(step.reason)
			this.recordOnward(end.party, step.onward, 'reverse')
		}
		while (this.queue.length > 0) {
			const { to, tally, arrival } = this.queue.shift()!
			this.steps++
			if (arrival.kind === 'answer') await this.takeAnswer(to, tally, arrival.session, arrival.plans)
			else if (arrival.kind === 'query') await this.takeQuery(to, tally, arrival.record)
			else await this.takeReverse(to, tally, arrival.record)
		}
		return rankPlans(this.found, query)
	}

	private async takeQuery(party: string, tally: string, record: RouteQuery<Terms, Payload>): Promise<void> {
		this.hold('query', party, { linkId: tally, record })
		const step = await considerQuery(this.ports(party), record, tally, this.holding('reverse', party, record))
		if (!step.taken) return
		if (step.answer.length > 0) this.record(party, tally, { kind: 'answer', session: record.query.sessionCode, plans: [...step.answer] })
		this.recordOnward(party, step.onward, 'query')
	}

	private async takeReverse(party: string, tally: string, record: RouteQuery<Terms, Payload>): Promise<void> {
		this.hold('reverse', party, { linkId: tally, record })
		const own = this.start?.party === party ? [{ record: this.start.record }] : []
		const step = await considerReverse(this.ports(party), record, tally, [...own, ...this.holding('query', party, record)])
		if (!step.taken) return
		for (const join of step.joins) {
			if (join.linkId === undefined) this.found.push(...join.plans)
			else this.record(party, join.linkId, { kind: 'answer', session: record.query.sessionCode, plans: [...join.plans] })
		}
		this.recordOnward(party, step.onward, 'reverse')
	}

	private hold(direction: 'query' | 'reverse', party: string, held: HeldQuery<Terms, Payload>): void {
		const key = `${direction}|${party}|${held.record.query.sessionCode}`
		this.held.set(key, [...(this.held.get(key) ?? []), held])
	}

	private holding(direction: 'query' | 'reverse', party: string, record: RouteQuery<Terms, Payload>): HeldQuery<Terms, Payload>[] {
		return this.held.get(`${direction}|${party}|${record.query.sessionCode}`) ?? []
	}

	private async takeAnswer(party: string, tally: string, session: string, plans: Plan<Terms, Payload>[]): Promise<void> {
		const onward = this.recorded.get(`${party}|${tally}|${session}`)!
		const inbound = this.inboundOf(party, onward)
		const step = await considerAnswer(this.ports(party), onward, plans, inbound)
		if (!step.taken || step.answer.length === 0) return
		if (inbound === undefined) this.found.push(...step.answer)
		else this.record(party, inbound, { kind: 'answer', session, plans: [...step.answer] })
	}

	/** The tally the party's own query was spread from: the one whose nonce precedes it on the route. */
	private inboundOf(party: string, onward: RouteQuery<Terms, Payload>): string | undefined {
		const path = onward.plan.path
		if (path.length < 2) return undefined
		const nonce = path[path.length - 2].nonce
		return this.edges.get(party)!.find((edge) => makeNonce(onward.query.sessionCode, edge.id, nobleHasher) === nonce)?.id
	}

	private recordOnward(party: string, onward: readonly { linkId: string; record: RouteQuery<Terms, Payload> }[], kind: 'query' | 'reverse'): void {
		for (const { linkId, record } of onward) {
			const key = `${kind === 'query' ? '' : 'reverse|'}${party}|${linkId}|${record.query.sessionCode}`
			if (this.recorded.has(key)) continue // one query per search per tally each way, never changed
			this.recorded.set(key, record)
			this.record(party, linkId, { kind, record })
		}
	}

	/** Record on a tally: it arrives at the party's partner there. */
	private record(party: string, tally: string, arrival: Arrival): void {
		const partner = this.edges.get(party)!.find((edge) => edge.id === tally)!.partner
		this.queue.push({ to: partner, tally, arrival })
	}

	private findAddress(party: string): FindAddressFunc<Terms, Payload> {
		const adjacency = this.edges.get(party)!
		return (query) =>
			Promise.resolve({
				self: { member: { types: [MemberTypes.participant], address: { key: party } } },
				selfIsMatch: query.target.address.key === party,
				peerMatch: adjacency
					.filter((edge) => edge.partner === query.target.address.key)
					.map((edge) => ({ match: { member: { types: [MemberTypes.participant], address: { key: edge.partner } } }, link: { id: edge.id, intents: edge.terms } })),
				candidates: adjacency.map((edge) => ({ id: edge.id, intents: edge.terms })),
			})
	}
}

function queryFor(target: string, maxDepth: number, hints?: RouteHint[]): UniQuery<Terms> {
	return {
		target: { address: { key: target } },
		sessionCode: generate(600_000, { now: NOW }),
		intents: ANY,
		maxDepth,
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: 'rule-set',
		ruleSetValues: {},
		...(hints ? { hints } : {}),
	}
}

function chain(...nodes: string[]): NetworkGraph<Terms> {
	const links = nodes.slice(1).map((node, i) => ({ id: `t${i}`, node1: nodes[i], node2: node, intents: { L: { balance: 10 } } }))
	return { nodes, links }
}

/** A node exactly `hops` tallies from `from`, by breadth-first search. */
function atHops(graph: NetworkGraph<Terms>, from: string, hops: number): string {
	const near = new Map<string, string[]>(graph.nodes.map((node) => [node, []]))
	for (const link of graph.links) {
		near.get(link.node1)!.push(link.node2)
		near.get(link.node2)!.push(link.node1)
	}
	let frontier = [from]
	const seen = new Set(frontier)
	for (let hop = 0; hop < hops; hop++) {
		frontier = frontier.flatMap((node) => near.get(node)!.filter((next) => !seen.has(next) && seen.add(next)))
	}
	if (frontier.length === 0) throw new Error(`nothing ${hops} hops from ${from}`)
	return frontier[0]
}

const keysOf = (plan: Plan<Terms, Payload>) => plan.members.map((member) => member.address.key)

describe('route search over records', () => {
	it('finds a payment route hop by hop, each party adding itself on the way back', async () => {
		const routes = await new World(chain('A', 'B', 'C', 'D')).search('A', queryFor('D', 5))
		expect(routes).toHaveLength(1)
		expect(routes[0].path).toHaveLength(3)
		expect(keysOf(routes[0])).toEqual(['A', 'B', 'C', 'D'])
	})

	it('finds an L-hop route at maxDepth L and not at L − 1', async () => {
		expect(await new World(chain('A', 'B', 'C', 'D')).search('A', queryFor('D', 3))).toHaveLength(1)
		expect(await new World(chain('A', 'B', 'C', 'D')).search('A', queryFor('D', 2))).toHaveLength(0)
	})

	it('closes a circular lift on its originator over distinct tallies, never bouncing back over one', async () => {
		const ring: NetworkGraph<Terms> = {
			nodes: ['A', 'B', 'C'],
			links: [
				{ id: 'ab', node1: 'A', node2: 'B', intents: { L: { balance: 10 } } },
				{ id: 'bc', node1: 'B', node2: 'C', intents: { L: { balance: 10 } } },
				{ id: 'ca', node1: 'C', node2: 'A', intents: { L: { balance: 10 } } },
			],
		}
		const routes = await new World(ring).search('A', queryFor('A', 4))
		expect(routes.length).toBeGreaterThan(0)
		for (const route of routes) {
			expect(route.path).toHaveLength(3)
			expect(new Set(route.path.map((link) => link.nonce)).size).toBe(3)
		}
	})

	it('stops spreading where a party can answer at once', async () => {
		// B can answer for C; it records no onward query toward D.
		const world = new World(chain('A', 'B', 'C', 'D'))
		await world.search('A', queryFor('C', 5))
		expect(world.steps).toBe(2) // A's query at B, B's answer at A, and nothing past B
	})

	it('drops a route a partner splices in that does not extend the query it answers', async () => {
		const query = queryFor('D', 5)
		const ports = new World(chain('A', 'B', 'C', 'D')).ports('A')
		const start = await considerQuery(ports, { query, plan: { path: [], members: [] } })
		if (!start.taken) throw new Error(start.reason)
		const onward = start.onward[0].record
		const spliced: Plan<Terms, Payload> = { path: [{ nonce: 'elsewhere', intents: ANY }, ...onward.plan.path], members: [] }
		const step = await considerAnswer(ports, onward, [spliced])
		expect(step).toEqual({ taken: true, answer: [] })
	})

	it('declines a query its acceptance hook refuses, and one whose session code has expired', async () => {
		const refusing: DiscoveryHooks<Terms, Payload> = { ...defaultHooks(), acceptsQuery: () => false }
		const world = new World(chain('A', 'B'), (party) => (party === 'B' ? refusing : defaultHooks()))
		expect(await world.search('A', queryFor('Z', 3))).toHaveLength(0)
		const late: SearchPorts<Terms, Payload> = { ...world.ports('A'), now: () => NOW + 3_600_000 }
		const step = await considerQuery(late, { query: queryFor('B', 3), plan: { path: [], members: [] } })
		expect(step.taken).toBe(false)
	})

	it('a hinted party that cannot answer for the target drops the query; an unnamed one relays it', async () => {
		const hint: RouteHint = { party: 'B', knowsTarget: true }
		expect(await new World(chain('A', 'B', 'C', 'D')).search('A', queryFor('D', 5, [hint]))).toHaveLength(0)
		expect(await new World(chain('A', 'B', 'C', 'D')).search('A', queryFor('D', 5, [{ party: 'B' }]))).toHaveLength(1)
		expect(await new World(chain('A', 'B', 'C')).search('A', queryFor('C', 5, [hint]))).toHaveLength(1)
	})
})

describe('a search from both ends', () => {
	const chain5 = () => chain('A', 'B', 'C', 'D', 'E')

	it('meets in the middle: neither end alone reaches two tallies in, together they find the route', async () => {
		const spread = { forward: 2, reverse: 2 }
		expect(await new World(chain5(), undefined, undefined, spread).search('A', queryFor('E', 4))).toHaveLength(0)
		const routes = await new World(chain5(), undefined, undefined, spread).search('A', queryFor('E', 4), 'E')
		expect(routes).toHaveLength(1)
		expect(routes[0].path).toHaveLength(4)
		expect(keysOf(routes[0])).toEqual(['A', 'B', 'C', 'D', 'E'])
	})

	it('finds the same route a one-ended search finds', async () => {
		const query = queryFor('E', 4)
		const one = await new World(chain5()).search('A', query)
		const both = await new World(chain5()).search('A', query, 'E')
		expect(both.map(planKey)).toContain(planKey(one[0]))
		expect(keysOf(both[0])).toEqual(keysOf(one[0]))
	})

	it('meets at the searcher itself when the payee’s end reaches all the way back', async () => {
		const routes = await new World(chain('A', 'B', 'C'), undefined, undefined, { forward: 0 }).search('A', queryFor('C', 3), 'C')
		expect(routes).toHaveLength(1)
		expect(keysOf(routes[0])).toEqual(['A', 'B', 'C'])
	})

	it('a partner of the payee, reached on its behalf, starts the payee’s end from its tally to the payee', async () => {
		// The payee E is not reached; D, its partner, starts for it. Neither end alone gets there.
		const spread = { forward: 2, reverse: 2 }
		expect(await new World(chain5(), undefined, undefined, spread).search('A', queryFor('E', 4), undefined, [{ party: 'D', tally: 't3' }])).toHaveLength(1)
		expect(await new World(chain5(), undefined, undefined, spread).search('A', queryFor('E', 4))).toHaveLength(0)
	})

	it('disturbs far fewer parties than a search from one end, each end searching half as far', async () => {
		const graph = randomGraph<Terms>(3000, 6000, new SeededRandom(7), (random) => ({ balance: random.nextInt(100) + 1 }))
		const payee = atHops(graph, 'N0', 6)
		const query = queryFor(payee, 6)
		const one = new World(graph)
		const oneRoutes = await one.search('N0', query)
		const both = new World(graph, undefined, undefined, { forward: 3, reverse: 3 })
		const bothRoutes = await both.search('N0', query, payee)
		expect(oneRoutes.length).toBeGreaterThan(0)
		expect(bothRoutes.length).toBeGreaterThan(0)
		expect(bothRoutes[0].path.length).toBe(oneRoutes[0].path.length)
		// 3,000 parties, the payee six tallies away: about 4,200 arrivals from one end against 160 from two.
		expect(both.steps * 10).toBeLessThan(one.steps)
	})

	it('drops a reverse query that does not start on the tally it arrived by', async () => {
		const world = new World(chain('A', 'B', 'C'))
		const query = queryFor('C', 3)
		const started = await startReverse(world.ports('C'), query)
		if (!started.taken) throw new Error(started.reason)
		const step = await considerReverse(world.ports('A'), started.onward[0].record, 't0')
		expect(step).toEqual({ taken: false, reason: 'Inbound link does not match the plan' })
	})
})

describe('parity with the request/response engine', () => {
	it.each([1, 2, 3, 4, 5, 6, 7, 8])('on random graph %i: a route exactly when it finds one, as short as its best', async (seed) => {
		const graph = randomGraph<Terms>(14, 22, new SeededRandom(seed), (random) => ({ balance: random.nextInt(100) + 1 }))
		const [from, target] = [graph.nodes[0], graph.nodes[graph.nodes.length - 1]]
		const net = new InMemoryNetwork<Terms, Payload>({ graph, clock: new VirtualClock(), baseSeed: seed, invertTerms: negateNumericTerms })
		const viaRequests = net.discover(from, { address: { key: target } }, ANY, { maxDepth: 5 })
		await net.clock.runUntilIdle()
		const expected = (await viaRequests).plans
		const routes = await new World(graph).search(from, queryFor(target, 5))
		expect(routes.length > 0).toBe(expected.length > 0)
		if (expected.length > 0) expect(routes[0].path.length).toBe(expected[0].path.length)
	})
})
