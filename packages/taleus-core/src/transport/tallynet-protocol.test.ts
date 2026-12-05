import {
	TALLYNET_PROTOCOL,
	TallyNetTransport,
	type TallyNetTransportHost,
	type DialTarget,
	type PushWakeResult,
} from './tallynet-protocol.js'
import {
	DEFAULT_CONSENSUS_METHOD,
	MemberTypes,
	makeNonce,
	type QueryRequest,
	type QueryResponse,
	type TrxRecord,
	type UniQuery,
} from 'tallynet'
import { readFrame, writeFrame } from './comms.js'
import { addr, InMemoryNode } from './test-harness.js'

const SESSION = 's1'
const LINK = 'tally-1'

/** A minimal, well-formed discovery request: a first-visit `entrance` carrying the query + empty plan. */
function makeRequest(sessionCode: string = SESSION): QueryRequest<unknown, unknown> {
	const query: UniQuery<unknown> = {
		target: { address: { key: 'target-key' } },
		sessionCode,
		intents: {},
		maxDepth: 4,
		method: DEFAULT_CONSENSUS_METHOD,
	}
	return { entrance: { query, plan: { path: [], members: [] } }, budgetMs: 1000 }
}

/** A `reentrance` request (continue a prior visit deeper): its session code lives on the ticket, not a query. */
function makeReentranceRequest(sessionCode: string = SESSION): QueryRequest<unknown, unknown> {
	return { reentrance: { sessionCode, path: [] }, budgetMs: 1000 }
}

/** A minimal discovery response. `stats.gross` doubles as a round-trip marker in tests. */
function makeResponse(gross = 0): QueryResponse<unknown, unknown> {
	return { stats: { earliest: 0, latest: 0, gross, outstanding: 0 } }
}

/** A minimal, well-formed transaction record: two members (one a voter), one link, no signatures yet. */
function makeRecord(overrides: Partial<TrxRecord<unknown, unknown>> = {}): TrxRecord<unknown, unknown> {
	return {
		transactionCode: 't1',
		sessionCode: SESSION,
		payload: 'commit-vote', // a round-trip marker (opaque to the transport)
		topology: {
			members: [
				{ types: [MemberTypes.participant], address: { key: 'A-key' } },
				{ types: [MemberTypes.participant, MemberTypes.voter], address: { key: 'B-key' } },
			],
			links: {
				[makeNonce(SESSION, LINK)]: { source: 'A-key', target: 'B-key', intents: {} },
			},
		},
		method: DEFAULT_CONSENSUS_METHOD,
		linksRoot: '', // no Taleus settlement payload at this layer (the signed-core sentinel)
		promises: [],
		commits: [],
		...overrides,
	}
}

/** Build a host whose defaults are harmless; each test overrides what it exercises. */
function makeHost(node: InMemoryNode, overrides: Partial<TallyNetTransportHost> = {}): TallyNetTransportHost {
	return {
		node,
		resolveEdge: () => Promise.reject(new Error('resolveEdge not stubbed')),
		resolveAddress: () => Promise.reject(new Error('resolveAddress not stubbed')),
		isCounterparty: () => Promise.resolve(true),
		...overrides,
	}
}

/** Dial the protocol directly and return the raw reply frame — for probing inbound behavior. */
async function rawExchange(
	from: InMemoryNode,
	targetPeerId: string,
	frame: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const stream = await from.dialProtocol(addr(targetPeerId), TALLYNET_PROTOCOL, {})
	writeFrame(stream, frame)
	await stream.close()
	return readFrame<Record<string, unknown>>(stream, { maxBytes: 4096, timeoutMs: 1000, label: 'raw' })
}

describe('TallyNetTransport', () => {
	function twoNodes(): { registry: Map<string, InMemoryNode>; a: InMemoryNode; b: InMemoryNode } {
		const registry = new Map<string, InMemoryNode>()
		return { registry, a: new InMemoryNode('A', registry), b: new InMemoryNode('B', registry) }
	}

	it('round-trips a discovery query between two cadre transports', async () => {
		const { a, b } = twoNodes()
		let seenLink: string | null = null
		let seenSession: string | null = null

		const transportB = new TallyNetTransport(makeHost(b, { isCounterparty: (peer, link) => Promise.resolve(peer === 'A' && link === LINK) }))
		transportB.registerEdge(SESSION, LINK)
		transportB.registerResponder((request, link) => {
			seenLink = link
			seenSession = request.entrance?.query.sessionCode ?? null
			return Promise.resolve(makeResponse(42))
		})
		await transportB.start()

		const transportA = new TallyNetTransport(makeHost(a, { resolveEdge: () => Promise.resolve({ peerId: 'B', addrs: [addr('B')] }) }))
		const response = await transportA.queryPeer(makeRequest(), LINK)

		expect(response.stats.gross).toBe(42)
		expect(seenLink).toBe(LINK)
		expect(seenSession).toBe(SESSION)
	})

	it('derives the nonce from a reentrance request whose session code rides on the ticket', async () => {
		const { a, b } = twoNodes()
		let reached = false

		const transportB = new TallyNetTransport(makeHost(b))
		transportB.registerEdge(SESSION, LINK)
		transportB.registerResponder(() => {
			reached = true
			return Promise.resolve(makeResponse(7))
		})
		await transportB.start()

		const transportA = new TallyNetTransport(makeHost(a, { resolveEdge: () => Promise.resolve({ peerId: 'B', addrs: [addr('B')] }) }))
		// The responder is only reached if `sessionCodeOf` read the code off the reentrance ticket:
		// a wrong code would compute a nonce B never registered → "unknown edge".
		const response = await transportA.queryPeer(makeReentranceRequest(), LINK)

		expect(response.stats.gross).toBe(7)
		expect(reached).toBe(true)
	})

	it('rejects a request that carries neither an entrance nor a reentrance', async () => {
		const { a } = twoNodes()
		const transportA = new TallyNetTransport(makeHost(a, { resolveEdge: () => Promise.resolve({ peerId: 'B', addrs: [addr('B')] }) }))

		const malformed: QueryRequest<unknown, unknown> = { budgetMs: 1000 }
		await expect(transportA.queryPeer(malformed, LINK)).rejects.toThrow(/neither an entrance nor a reentrance/)
	})

	it('pushes an updatePeer record to the addressed member', async () => {
		const { a, b } = twoNodes()
		const received: Array<{ record: TrxRecord<unknown, unknown>; from: string }> = []

		const transportB = new TallyNetTransport(makeHost(b))
		transportB.registerParticipant((record, from) => {
			received.push({ record, from })
			return Promise.resolve()
		})
		await transportB.start()

		const target: DialTarget = { peerId: 'B', addrs: [addr('B')], strandHint: LINK }
		const transportA = new TallyNetTransport(makeHost(a, { resolveAddress: () => Promise.resolve(target) }))

		// Arg order is (record, to), matching tallynet's TrxParticipant.updatePeer.
		await transportA.updatePeer(makeRecord(), { key: 'B-agent-key' })

		expect(received).toHaveLength(1)
		expect(received[0].record.transactionCode).toBe('t1')
		expect(received[0].record.payload).toBe('commit-vote')
		expect(received[0].from).toBe('A')
	})

	it('skips an unreachable/sleeping edge without failing sibling queries', async () => {
		const { a, b } = twoNodes()
		const transportB = new TallyNetTransport(makeHost(b))
		transportB.registerEdge(SESSION, 'reachable')
		transportB.registerResponder(() => Promise.resolve(makeResponse()))
		await transportB.start()

		const transportA = new TallyNetTransport(
			makeHost(a, {
				// A sleeping counterparty resolves to an address nobody answers on.
				resolveEdge: (link) => Promise.resolve({ peerId: link === 'asleep' ? 'ghost' : 'B', addrs: [addr(link === 'asleep' ? 'ghost' : 'B')] }),
			}),
			{ dialTimeoutMs: 100 },
		)

		await expect(transportA.queryPeer(makeRequest(), 'asleep')).rejects.toThrow(/unreachable/)
		// The dead edge did not poison the live one.
		await expect(transportA.queryPeer(makeRequest(), 'reachable')).resolves.toBeDefined()
	})

	it('rejects an edge that never responds within the dial timeout', async () => {
		const { a, b } = twoNodes()
		let release: () => void = () => {}
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})

		const transportB = new TallyNetTransport(makeHost(b))
		transportB.registerEdge(SESSION, LINK)
		transportB.registerResponder(async () => {
			await gate
			return makeResponse()
		})
		await transportB.start()

		const transportA = new TallyNetTransport(
			makeHost(a, { resolveEdge: () => Promise.resolve({ peerId: 'B', addrs: [addr('B')] }) }),
			{ dialTimeoutMs: 40 },
		)
		try {
			await expect(transportA.queryPeer(makeRequest(), LINK)).rejects.toThrow(/timed out after 40ms/)
		} finally {
			release()
		}
	})

	it('treats an unmappable nonce as an unknown edge, not an error, and does not invoke the responder', async () => {
		const { a, b } = twoNodes()
		let responderCalls = 0
		const transportB = new TallyNetTransport(makeHost(b))
		// Deliberately do NOT registerEdge, so the nonce maps to nothing.
		transportB.registerResponder(() => {
			responderCalls++
			return Promise.resolve(makeResponse())
		})
		await transportB.start()

		const reply = await rawExchange(a, 'B', {
			kind: 'query-request',
			nonce: makeNonce(SESSION, LINK),
			sessionCode: SESSION,
			body: makeRequest(),
		})

		expect(reply.kind).toBe('query-response')
		expect(reply.ok).toBe(false)
		expect(reply.reason).toBe('unknown edge')
		expect(responderCalls).toBe(0)
	})

	it('rejects an inbound query whose sender is not the edge counterparty', async () => {
		const { a, b } = twoNodes()
		let responderCalls = 0
		const transportB = new TallyNetTransport(makeHost(b, { isCounterparty: () => Promise.resolve(false) }))
		transportB.registerEdge(SESSION, LINK)
		transportB.registerResponder(() => {
			responderCalls++
			return Promise.resolve(makeResponse())
		})
		await transportB.start()

		const reply = await rawExchange(a, 'B', {
			kind: 'query-request',
			nonce: makeNonce(SESSION, LINK),
			sessionCode: SESSION,
			body: makeRequest(),
		})

		expect(reply.kind).toBe('error')
		expect(reply.reason).toMatch(/not the edge counterparty/)
		expect(responderCalls).toBe(0)
	})

	it('replies with an error for an unexpected frame kind', async () => {
		const { a, b } = twoNodes()
		const transportB = new TallyNetTransport(makeHost(b))
		await transportB.start()

		const reply = await rawExchange(a, 'B', { kind: 'bogus', body: {} })
		expect(reply.kind).toBe('error')
		expect(reply.reason).toMatch(/unexpected frame kind/)
	})

	it('caps concurrent inbound streams, rejecting the overflow', async () => {
		const { a, b } = twoNodes()
		let entered: () => void = () => {}
		const inFlight = new Promise<void>((resolve) => {
			entered = resolve
		})
		let release: () => void = () => {}
		const gate = new Promise<void>((resolve) => {
			release = resolve
		})
		let responderCalls = 0

		const transportB = new TallyNetTransport(
			makeHost(b, { isCounterparty: () => Promise.resolve(true) }),
			{ maxConcurrent: 1 },
		)
		transportB.registerEdge(SESSION, LINK)
		transportB.registerResponder(async () => {
			responderCalls++
			entered()
			await gate
			return makeResponse()
		})
		await transportB.start()

		const transportA = new TallyNetTransport(makeHost(a, { resolveEdge: () => Promise.resolve({ peerId: 'B', addrs: [addr('B')] }) }))

		const first = transportA.queryPeer(makeRequest(), LINK)
		await inFlight
		expect(transportB.activeCount).toBe(1)

		await expect(transportA.queryPeer(makeRequest(), LINK)).rejects.toThrow(/too many concurrent streams/)
		expect(responderCalls).toBe(1)

		release()
		await expect(first).resolves.toBeDefined()
	})

	it('push-wakes then retries a commit dial to a hibernating member', async () => {
		const { a, b } = twoNodes()
		const received: TrxRecord<unknown, unknown>[] = []
		const transportB = new TallyNetTransport(makeHost(b))
		transportB.registerParticipant((record) => {
			received.push(record)
			return Promise.resolve()
		})
		await transportB.start()

		const wakeCalls: Array<{ peerId: string; strandId: string; reason?: string }> = []
		let resolveCalls = 0
		const transportA = new TallyNetTransport(
			makeHost(a, {
				resolveAddress: () => {
					resolveCalls++
					// First resolution: asleep (unreachable). After wake: reachable.
					return Promise.resolve(
						resolveCalls === 1
							? { peerId: 'B', addrs: [addr('ghost')], strandHint: LINK }
							: { peerId: 'B', addrs: [addr('B')], strandHint: LINK },
					)
				},
				pushWake: (peerId, strandId, reason): Promise<PushWakeResult> => {
					wakeCalls.push({ peerId, strandId, reason })
					return Promise.resolve({ accepted: true })
				},
			}),
		)

		await transportA.updatePeer(makeRecord({ transactionCode: 't2' }), { key: 'B' })

		expect(wakeCalls).toEqual([{ peerId: 'B', strandId: LINK, reason: 'lift-commit' }])
		expect(received).toHaveLength(1)
		expect(received[0].transactionCode).toBe('t2')
	})

	it('fails the commit dial (not hang) when push-wake is refused', async () => {
		const { a } = twoNodes()
		const transportA = new TallyNetTransport(
			makeHost(a, {
				resolveAddress: () => Promise.resolve({ peerId: 'B', addrs: [addr('ghost')], strandHint: LINK }),
				pushWake: () => Promise.resolve({ accepted: false, reason: 'token stale' }),
			}),
		)

		await expect(
			transportA.updatePeer(makeRecord({ transactionCode: 't3' }), { key: 'B' }),
		).rejects.toThrow(/unreachable/)
	})

	it('start() and stop() are idempotent', async () => {
		const { b } = twoNodes()
		const transportB = new TallyNetTransport(makeHost(b))
		await transportB.start()
		await transportB.start()
		await transportB.stop()
		await transportB.stop()
		expect(transportB.activeCount).toBe(0)
	})
})

describe('makeNonce parity (adopted from tallynet)', () => {
	it('is deterministic and session-salted, and never leaks the raw linkId', () => {
		const n1 = makeNonce(SESSION, LINK)
		const n2 = makeNonce(SESSION, LINK)
		expect(n1).toBe(n2)
		expect(n1).not.toContain(LINK)
		expect(makeNonce('s2', LINK)).not.toBe(n1)
		expect(makeNonce(SESSION, 'tally-2')).not.toBe(n1)
	})

	it('emits unpadded base64url (URL/filename-safe: no +, /, or =)', () => {
		const nonce = makeNonce(SESSION, LINK)
		expect(nonce).toMatch(/^[A-Za-z0-9_-]+$/)
		expect(nonce).not.toContain('+')
		expect(nonce).not.toContain('/')
		expect(nonce).not.toContain('=')
	})

	it('does not collide when the session/link boundary shifts (length-prefixed, not bare-concatenated)', () => {
		// A bare delimiter would hash ("a","bc") and ("ab","c") identically; the 4-byte length prefix prevents it.
		expect(makeNonce('a', 'bc')).not.toBe(makeNonce('ab', 'c'))
		expect(makeNonce('a b', 'c')).not.toBe(makeNonce('a', 'b c'))
		expect(makeNonce('ab', '')).not.toBe(makeNonce('a', 'b'))
	})

	it('handles an empty session code', () => {
		const nonce = makeNonce('', LINK)
		expect(nonce).toMatch(/^[A-Za-z0-9_-]+$/)
		expect(nonce).not.toBe(makeNonce(SESSION, LINK))
	})

	it('handles a multibyte-UTF-8 link id', () => {
		const nonce = makeNonce(SESSION, '🙂xＡ')
		expect(nonce).toMatch(/^[A-Za-z0-9_-]+$/)
		expect(nonce).not.toBe(makeNonce(SESSION, LINK))
	})
})
