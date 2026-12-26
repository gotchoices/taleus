import { nobleHasher } from '../crypto.js'
import { makeNonce } from '../nonce.js'
import { generate } from '../session-code.js'
import { VirtualClock } from '../testing/clock.js'
import { InMemoryNetwork, negateNumericTerms, randomGraph, type NetworkGraph } from '../testing/network.js'
import { SeededRandom } from '../testing/random.js'
import { defaultHooks, type DiscoveryHooks } from './hooks.js'
import { rankPlans } from './originator.js'
import { considerAnswer, considerQuery, type RouteQuery, type SearchPorts } from './records.js'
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
type Arrival = { kind: 'query'; record: RouteQuery<Terms, Payload> } | { kind: 'answer'; session: string; plans: Plan<Terms, Payload>[] }

class World {
	private readonly edges = new Map<string, Edge[]>()
	/** The query each party recorded on each tally, by `party|tally|session`: what an answer there replies to. */
	private readonly recorded = new Map<string, RouteQuery<Terms, Payload>>()
	private readonly queue: { to: string; tally: string; arrival: Arrival }[] = []
	readonly found: Plan<Terms, Payload>[] = []
	steps = 0

	constructor(
		graph: NetworkGraph<Terms>,
		private readonly hooksFor: (party: string) => DiscoveryHooks<Terms, Payload> = () => defaultHooks(),
		private readonly ownKeysFor: (party: string) => string[] = (party) => [party],
	) {
		for (const node of graph.nodes) this.edges.set(node, [])
		for (const link of graph.links) {
			this.edges.get(link.node1)!.push({ id: link.id, partner: link.node2, terms: link.intents })
			this.edges.get(link.node2)!.push({ id: link.id, partner: link.node1, terms: { L: negateNumericTerms(link.intents.L) } })
		}
	}

	ports(party: string): SearchPorts<Terms, Payload> {
		return { hooks: this.hooksFor(party), hasher: nobleHasher, findAddress: this.findAddress(party), now: () => NOW, ownKeys: this.ownKeysFor(party) }
	}

	/** The searcher starts, then every arrival is taken up in turn until nothing more is recorded. */
	async search(from: string, query: UniQuery<Terms>): Promise<Plan<Terms, Payload>[]> {
		const start = await considerQuery(this.ports(from), { query, plan: { path: [], members: [] } })
		if (!start.taken) throw new Error(start.reason)
		this.found.push(...start.answer)
		this.recordOnward(from, start.onward)
		while (this.queue.length > 0) {
			const { to, tally, arrival } = this.queue.shift()!
			this.steps++
			await (arrival.kind === 'query' ? this.takeQuery(to, tally, arrival.record) : this.takeAnswer(to, tally, arrival.session, arrival.plans))
		}
		return rankPlans(this.found, query)
	}

	private async takeQuery(party: string, tally: string, record: RouteQuery<Terms, Payload>): Promise<void> {
		const step = await considerQuery(this.ports(party), record, tally)
		if (!step.taken) return
		if (step.answer.length > 0) this.record(party, tally, { kind: 'answer', session: record.query.sessionCode, plans: [...step.answer] })
		this.recordOnward(party, step.onward)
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

	private recordOnward(party: string, onward: readonly { linkId: string; record: RouteQuery<Terms, Payload> }[]): void {
		for (const { linkId, record } of onward) {
			const key = `${party}|${linkId}|${record.query.sessionCode}`
			if (this.recorded.has(key)) continue // one query per search per tally, never changed
			this.recorded.set(key, record)
			this.record(party, linkId, { kind: 'query', record })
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
