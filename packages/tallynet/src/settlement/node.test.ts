import { ed25519 } from '@noble/curves/ed25519.js'
import { base64urlToBytes, bytesToBase64url } from '../base64url.js'
import type { Signer, Verifier } from '../crypto.js'
import { realClock, type Clock } from '../clock.js'
import { VirtualClock } from '../testing/clock.js'
import { generate } from '../session-code.js'
import type { TraceEvent } from '../trace.js'
import { DEFAULT_CONSENSUS_METHOD, type MemberType } from '../discovery/types.js'
import { signRecord, verifySignature } from '../consensus/signature.js'
import type { TrxLink, TrxRecord } from '../consensus/types.js'
import type { TrxParticipantResource } from '../consensus/resource.js'
import { chitProofAuthentic, proofFactPreimage, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import type { KeyClass, SignedFact } from '../ruleset/facts.js'
import { localLiftL0RuleSet, payeeDecidesRuleSet } from '../ruleset/catalog.js'
import { cidOf } from '../ruleset/encode.js'
import { catalogResolver } from '../ruleset/resolver.js'
import { liftOutcome, tallyValue } from '../ruleset/evaluator.js'
import type { ParamValue } from '../ruleset/model.js'
import type { Driver } from './driver.js'
import { MapDriverRegistry } from './registry.js'
import { MemorySettlementStore, mergeProofFacts } from './store.js'
import { SettlementNode, type FactSigner, type FetchFactsFunc } from './node.js'

/**
 * The settlement node's structural half, end to end over REAL ed25519 signatures: ingest verifies,
 * the merge converges regardless of arrival order, pushes propagate without echo storms, a node
 * without a driver still relays, the `LiftContext` builder maps the record topology onto the rule
 * language's route model, and a consensus-face fact is byte-identical to today's record signature
 * (the cutover guarantee). The behavioural half (`advance`/`releaseState`/recovery) follows in the
 * suites below (ticket 13.862): the sign/fixpoint loop and its gates, the signer-side `expects`
 * clock gate, outcome → per-tally value → release with the release-once + late-veto lock, and a
 * recovery smoke that pulls a settled peer.
 */

/* ── fixtures: verifier, keyring, lift builder (the chit-proof test's patterns, plus links) ── */

const verifier: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return ed25519.verify(signature, digest, publicKey)
		} catch {
			return false
		}
	},
}

function makeSigner(): Signer {
	const { secretKey, publicKey } = ed25519.keygen()
	return { publicKey, sign: (digest) => ed25519.sign(digest, secretKey) }
}

/** Mints real ed25519 pairs per member label; member identifiers in the topology ARE the routine keys. */
interface Ring {
	key: (label: string) => string
	high: (label: string) => string
	signerFor: (label: string, keyClass: KeyClass) => Signer
}

function keyring(members: { id: string; high?: boolean }[]): Ring {
	const reg = new Map<string, { routine: Signer; high?: Signer }>()
	for (const m of members) {
		reg.set(m.id, { routine: makeSigner(), high: m.high ? makeSigner() : undefined })
	}
	const signerFor = (label: string, keyClass: KeyClass): Signer => {
		const entry = reg.get(label)
		const signer = entry ? (keyClass === 'high' ? entry.high : entry.routine) : undefined
		if (!signer) {
			throw new Error(`fixture: no ${keyClass} key for ${label}`)
		}
		return signer
	}
	return {
		key: (label) => bytesToBase64url(signerFor(label, 'routine').publicKey),
		high: (label) => bytesToBase64url(signerFor(label, 'high').publicKey),
		signerFor,
	}
}

interface MemberSpec {
	id: string
	/** Default `['P']`; a referee is `['V']` alone. */
	types?: MemberType[]
	/** Labels of members this member nominates (referees). */
	dependsOn?: string[]
}

/** One directed link, by member label: `nonce: from → to`. */
interface LinkSpec {
	nonce: string
	from: string
	to: string
}

const pdCid = cidOf(payeeDecidesRuleSet)

/** A self-consistent LiftRef with a REAL linked topology (the chit-proof fixture had `links: {}`). */
function liftRefFor(ring: Ring, members: MemberSpec[], links: LinkSpec[], overrides: Partial<LiftRef> = {}): LiftRef {
	const linkMap: Record<string, TrxLink<unknown>> = {}
	for (const link of links) {
		linkMap[link.nonce] = { source: ring.key(link.from), target: ring.key(link.to), intents: {} }
	}
	return {
		transactionCode: 'tx-1',
		sessionCode: 'sc-1',
		topology: {
			members: members.map((m) => ({
				types: m.types ?? ['P'],
				address: { key: ring.key(m.id) },
				...(m.dependsOn ? { dependsOn: m.dependsOn.map((d) => ({ key: ring.key(d) })) } : {}),
			})),
			links: linkMap,
		},
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: pdCid,
		ruleSetValues: {},
		linksRoot: '',
		...overrides,
	}
}

/** Sign one fact over the real preimage (`proofFactPreimage` — the ONE selector sign and verify share). */
async function signFact(ring: Ring, liftRef: LiftRef, label: string, fact: Omit<SignedFact, 'signer'>): Promise<ProofFact> {
	const full: SignedFact = { ...fact, signer: ring.key(label) }
	const sig = bytesToBase64url(await ring.signerFor(label, full.key).sign(proofFactPreimage(liftRef, full)))
	const pf: ProofFact = { fact: full, sig }
	if (full.key === 'high') {
		pf.signerKey = ring.high(label)
	}
	return pf
}

/** Flip the low bit of the first signature byte, keeping length so verify fails rather than throws. */
function forge(pf: ProofFact): ProofFact {
	const bytes = base64urlToBytes(pf.sig)
	bytes[0] ^= 0x01
	return { ...pf, sig: bytesToBase64url(bytes) }
}

/* ── node factory ──────────────────────────────────────────────────────────────────────── */

/** The FactSigner stub for structural tests: holds no keys at all. */
const nullSigner: FactSigner = { sign: () => Promise.resolve(undefined) }

/** A REAL FactSigner over the ring: signs `proofFactPreimage`; no key of the class → a clean undefined. */
function ringSigner(ring: Ring, label: string): FactSigner {
	return {
		sign: async (liftRef, fact, keyClass) => {
			let signer: Signer
			try {
				signer = ring.signerFor(label, keyClass)
			} catch {
				return undefined // we custody no such key — the node must drop the step cleanly
			}
			const sig = bytesToBase64url(await signer.sign(proofFactPreimage(liftRef, fact)))
			return { fact, sig, ...(keyClass === 'high' ? { signerKey: bytesToBase64url(signer.publicKey) } : {}) }
		},
	}
}

const trivialDriver: Driver<unknown, unknown> = { advance: () => [], timers: () => [] }

interface TestNode {
	node: SettlementNode<unknown, unknown>
	store: MemorySettlementStore
	traces: TraceEvent[]
}

interface NodeOpts {
	/** key → node: a push to `to` becomes `peers.get(to.key).ingest(delivery, self)`. Absent key: silent drop. */
	peers?: Map<string, SettlementNode<unknown, unknown>>
	registry?: MapDriverRegistry<unknown, unknown>
	/** Convenience: register one driver into the (fresh or given) registry. */
	driver?: { cid: string; driver: Driver<unknown, unknown> }
	resolveHighKey?: (member: string) => string | undefined
	fetchFacts?: FetchFactsFunc
	nodeParams?: Record<string, ParamValue | ParamValue[]>
	clock?: Clock
	signer?: FactSigner
	resource?: TrxParticipantResource<unknown, unknown>
}

function makeNode(selfKey: string, opts: NodeOpts = {}): TestNode {
	const store = new MemorySettlementStore()
	const traces: TraceEvent[] = []
	const self = { key: selfKey }
	const registry = opts.registry ?? new MapDriverRegistry<unknown, unknown>()
	if (opts.driver) {
		registry.register(opts.driver.cid, opts.driver.driver)
	}
	const node = new SettlementNode<unknown, unknown>({
		self,
		signer: opts.signer ?? nullSigner,
		verifier,
		store,
		updateFacts: async (delivery, to) => {
			const peer = opts.peers?.get(to.key)
			if (peer) {
				await peer.ingest(delivery, self)
			}
		},
		...(opts.fetchFacts ? { fetchFacts: opts.fetchFacts } : {}),
		clock: opts.clock ?? realClock,
		registry,
		resolver: catalogResolver(),
		...(opts.nodeParams ? { nodeParams: opts.nodeParams } : {}),
		...(opts.resolveHighKey ? { resolveHighKey: opts.resolveHighKey } : {}),
		...(opts.resource ? { resource: opts.resource } : {}),
		trace: (event) => {
			traces.push(event)
		},
	})
	return { node, store, traces }
}

const pushes = (traces: TraceEvent[]) =>
	traces.filter((t): t is Extract<TraceEvent, { type: 'facts-pushed' }> => t.type === 'facts-pushed')
const rejections = (traces: TraceEvent[]) =>
	traces.filter((t): t is Extract<TraceEvent, { type: 'fact-rejected' }> => t.type === 'fact-rejected')

/* ── the shared 2-party linear lift: A ──n0──▶ B (payee = B, the sole voter) ───────────── */

const ring2 = keyring([{ id: 'A' }, { id: 'B', high: true }])
const keyA = ring2.key('A')
const keyB = ring2.key('B')
const liftRef2 = liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }])

const factsJson = async (store: MemorySettlementStore, tx: string): Promise<string> =>
	JSON.stringify(await store.getFacts(tx))

describe('SettlementNode — convergence (no order-dependent state)', () => {
	it('two disconnected nodes ingesting the same facts in opposite orders hold byte-identical state and read-outs', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const promiseB = await signFact(ring2, liftRef2, 'B', { kind: 'promise', key: 'routine' })
		const commitB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' })

		const n1 = makeNode(keyA)
		const n2 = makeNode(keyB)
		await n1.node.ingest({ liftRef: liftRef2, facts: [promiseA] })
		await n1.node.ingest({ liftRef: liftRef2, facts: [commitB, promiseB] })
		await n2.node.ingest({ liftRef: liftRef2, facts: [promiseB, commitB] })
		await n2.node.ingest({ liftRef: liftRef2, facts: [promiseA] })

		expect(await factsJson(n1.store, 'tx-1')).toBe(await factsJson(n2.store, 'tx-1'))
		expect(await n1.store.getFacts('tx-1')).toHaveLength(3)

		const ctx1 = await n1.node.liftContext('tx-1')
		const ctx2 = await n2.node.liftContext('tx-1')
		expect(ctx1).toBeDefined()
		expect(ctx2).toBeDefined()
		expect(liftOutcome(ctx1!)).toBe(liftOutcome(ctx2!))
		for (const tally of ctx1!.tallies) {
			expect(tallyValue(ctx1!, tally.id).effect).toBe(tallyValue(ctx2!, tally.id).effect)
		}
	})
})

describe('SettlementNode — wired propagation and echo suppression', () => {
	it('a push reaches the peer, stores converge, and the primed skip prevents an echo storm', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const commitB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' })
		const voidB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.void', key: 'routine' })

		const peers = new Map<string, SettlementNode<unknown, unknown>>()
		const a = makeNode(keyA, { peers })
		const b = makeNode(keyB, { peers })
		peers.set(keyA, a.node)
		peers.set(keyB, b.node)

		await a.node.ingest({ liftRef: liftRef2, facts: [promiseA, commitB] })
		expect(await factsJson(b.store, 'tx-1')).toBe(await factsJson(a.store, 'tx-1'))
		expect(pushes(a.traces)).toEqual([expect.objectContaining({ to: keyB, factCount: 2, ok: true })])
		// B already holds exactly what A sent (the primed per-peer skip), so it never echoes back.
		expect(pushes(b.traces)).toHaveLength(0)

		// A second wave (the payee's OTHER vote face) re-pushes the changed set once — still no echo.
		await a.node.ingest({ liftRef: liftRef2, facts: [voidB] })
		expect(await b.store.getFacts('tx-1')).toHaveLength(3)
		expect(await factsJson(b.store, 'tx-1')).toBe(await factsJson(a.store, 'tx-1'))
		expect(pushes(a.traces)).toHaveLength(2)
		expect(pushes(b.traces)).toHaveLength(0)
	})
})

describe('SettlementNode — cutover byte-identity with the record signature model', () => {
	const record: TrxRecord<unknown, null> = { ...liftRef2, payload: null, promises: [], commits: [] }
	/** The node's own routine resolution: a member identifier IS its key. */
	const routineOnly = (member: string, keyClass: KeyClass): string | undefined =>
		keyClass === 'routine' ? member : undefined

	it('a TrxRecord signature verifies as a consensus-face ProofFact (old signer → new reader)', async () => {
		const sigP = await signRecord(ring2.signerFor('A', 'routine'), 'P', record)
		const asPromiseFact: ProofFact = { fact: { kind: 'promise', signer: keyA, key: 'routine' }, sig: sigP.value }
		expect(await chitProofAuthentic(verifier, liftRef2, { chit: asPromiseFact, proof: [] }, routineOnly)).toEqual({ authentic: true })

		const sigC = await signRecord(ring2.signerFor('B', 'routine'), 'C', record)
		const asVoteFact: ProofFact = { fact: { kind: 'vote.commit', signer: keyB, key: 'routine' }, sig: sigC.value }
		expect(await chitProofAuthentic(verifier, liftRef2, { chit: asVoteFact, proof: [] }, routineOnly)).toEqual({ authentic: true })
	})

	it('a ProofFact signed over proofFactPreimage verifies as a record Signature (new signer → old reader)', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		expect(await verifySignature(verifier, { type: 'P', address: keyA, value: promiseA.sig }, record)).toBe(true)

		const commitB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' })
		expect(await verifySignature(verifier, { type: 'C', address: keyB, value: commitB.sig }, record)).toBe(true)
	})
})

describe('SettlementNode — ingest verification gates', () => {
	it('drops a forged fact, keeps its genuine neighbours in the same delivery, and traces the fault', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const commitB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' })
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: liftRef2, facts: [promiseA, forge(commitB)] })
		expect(await factsJson(n.store, 'tx-1')).toBe(JSON.stringify(mergeProofFacts([promiseA], [])))
		const rejected = rejections(n.traces)
		expect(rejected).toHaveLength(1)
		expect(rejected[0].reason).toMatch(/^forged:/)
		expect(rejected[0].signer).toBe(keyB)
	})

	it('drops a high-keyed fact when no high key resolves, stores it when the host resolves one', async () => {
		const releaseHigh = await signFact(ring2, liftRef2, 'B', { kind: 'release', key: 'high', tally: 'n0' })

		const bare = makeNode(keyA)
		await bare.node.ingest({ liftRef: liftRef2, facts: [releaseHigh] })
		expect(await bare.store.getFacts('tx-1')).toHaveLength(0)
		expect(rejections(bare.traces)[0].reason).toBe(`high-key-unresolved:${keyB}`)

		const resolving = makeNode(keyA, { resolveHighKey: (member) => (member === keyB ? ring2.high('B') : undefined) })
		await resolving.node.ingest({ liftRef: liftRef2, facts: [releaseHigh] })
		expect(await resolving.store.getFacts('tx-1')).toHaveLength(1)
		expect(rejections(resolving.traces)).toHaveLength(0)
	})

	it('drops a whole delivery whose lift core mismatches the stored one', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const promiseB = await signFact(ring2, liftRef2, 'B', { kind: 'promise', key: 'routine' })
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: liftRef2, facts: [promiseA] })

		const tampered: LiftRef = { ...liftRef2, ruleSetValues: { tampered: 1 } }
		const returned = await n.node.ingest({ liftRef: tampered, facts: [promiseB] }, { key: keyB })
		expect(JSON.stringify(returned.facts)).toBe(JSON.stringify(mergeProofFacts([promiseA], [])))
		expect(await n.store.getFacts('tx-1')).toHaveLength(1)
		expect(rejections(n.traces)[0].reason).toBe('core-mismatch')
	})
})

describe('SettlementNode — no driver still relays (the clean refusal)', () => {
	it('a driverless node traces driver-missing yet the facts still reach the driver-holding peer', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const peers = new Map<string, SettlementNode<unknown, unknown>>()
		const a = makeNode(keyA, { peers }) // empty registry: no driver for pdCid
		const registryB = new MapDriverRegistry<unknown, unknown>()
		registryB.register(pdCid, trivialDriver)
		const b = makeNode(keyB, { peers, registry: registryB })
		peers.set(keyA, a.node)
		peers.set(keyB, b.node)

		await a.node.ingest({ liftRef: liftRef2, facts: [promiseA] })
		expect(a.traces.some((t) => t.type === 'driver-missing')).toBe(true)
		expect(b.traces.some((t) => t.type === 'driver-missing')).toBe(false)
		expect(await b.store.getFacts('tx-1')).toHaveLength(1)
		expect(a.node.driverFor(pdCid)).toBeUndefined()
		expect(b.node.driverFor(pdCid)).toBe(trivialDriver)
	})
})

describe('SettlementNode — pull (record availability for facts)', () => {
	it('pullFacts fetches, verifies and merges a peer’s delivery; serveFacts answers only seen lifts', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const commitB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' })
		const a = makeNode(keyA)
		await a.node.ingest({ liftRef: liftRef2, facts: [promiseA, commitB] })

		const b = makeNode(keyB, { fetchFacts: (tx) => a.node.serveFacts(tx) })
		await b.node.pullFacts('tx-1') // unseen: a silent no-op (we would not know the peers)
		expect(await b.store.getFacts('tx-1')).toHaveLength(0)

		await b.node.ingest({ liftRef: liftRef2, facts: [] }) // first sight: core only
		await b.node.pullFacts('tx-1')
		expect(await factsJson(b.store, 'tx-1')).toBe(await factsJson(a.store, 'tx-1'))
		expect(b.traces.some((t) => t.type === 'facts-pulled' && t.ok)).toBe(true)

		expect(await a.node.serveFacts('never-seen')).toBeUndefined()
	})
})

/* ── the LiftContext builder over real linked topologies ───────────────────────────────── */

describe('SettlementNode — liftContext builder', () => {
	const ring3 = keyring([{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'R' }])
	const [kA, kB, kC, kR] = [ring3.key('A'), ring3.key('B'), ring3.key('C'), ring3.key('R')]

	it('maps a circular 3-party lift: payer = payee = origin, payee-first participants, positions by link', async () => {
		const circular = liftRefFor(
			ring3,
			[{ id: 'A', types: ['P', 'V'] }, { id: 'B' }, { id: 'C' }],
			[
				{ nonce: 'n0', from: 'A', to: 'B' },
				{ nonce: 'n1', from: 'B', to: 'C' },
				{ nonce: 'n2', from: 'C', to: 'A' },
			],
			{ transactionCode: 'tx-circ' },
		)
		const n = makeNode(kA)
		await n.node.ingest({ liftRef: circular, facts: [] })
		const ctx = await n.node.liftContext('tx-circ')
		expect(ctx).toBeDefined()
		expect(ctx!.payer).toBe(kA)
		expect(ctx!.payee).toBe(kA)
		expect(ctx!.participants).toEqual([kA, kC, kB])
		expect(ctx!.tallies).toEqual([
			{ id: 'n2', giver: kC, receiver: kA, position: 0 },
			{ id: 'n1', giver: kB, receiver: kC, position: 1 },
			{ id: 'n0', giver: kA, receiver: kB, position: 2 },
		])
	})

	it('maps a linear 3-party lift with a referee: payee last on the route, referees + nominator populated', async () => {
		const linear = liftRefFor(
			ring3,
			[
				{ id: 'A' },
				{ id: 'B' },
				{ id: 'C', types: ['P', 'V'], dependsOn: ['R'] },
				{ id: 'R', types: ['V'] },
			],
			[
				{ nonce: 'n0', from: 'A', to: 'B' },
				{ nonce: 'n1', from: 'B', to: 'C' },
			],
			{ transactionCode: 'tx-lin' },
		)
		const promiseA = await signFact(ring3, linear, 'A', { kind: 'promise', key: 'routine' })
		const n = makeNode(kA, { nodeParams: { localGrace: 5 } })
		await n.node.ingest({ liftRef: linear, facts: [promiseA] })
		const ctx = await n.node.liftContext('tx-lin')
		expect(ctx).toBeDefined()
		expect(ctx!.payer).toBe(kA)
		expect(ctx!.payee).toBe(kC)
		expect(ctx!.participants).toEqual([kC, kB, kA])
		expect(ctx!.tallies).toEqual([
			{ id: 'n1', giver: kB, receiver: kC, position: 0 },
			{ id: 'n0', giver: kA, receiver: kB, position: 1 },
		])
		expect(ctx!.referees).toEqual([kR])
		expect(ctx!.nominator).toEqual({ [kR]: kC })
		// params = the signed values overlaid with this node's own; facts = the canonical projection.
		expect(ctx!.params).toEqual({ cid: pdCid, values: { localGrace: 5 } })
		expect(ctx!.facts).toEqual([{ kind: 'promise', signer: kA, key: 'routine' }])
	})

	it('returns undefined — never throws — for an unseen lift or an unresolvable rule-set CID', async () => {
		const n = makeNode(keyA)
		expect(await n.node.liftContext('never-seen')).toBeUndefined()

		const unknownCid = liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], {
			transactionCode: 'tx-unres',
			ruleSet: 'bafyUnknownRuleSetCID',
		})
		await n.node.ingest({ liftRef: unknownCid, facts: [] })
		expect(await n.node.liftContext('tx-unres')).toBeUndefined()
	})
})

describe('SettlementNode — transport failure is traced, never thrown', () => {
	it('a throwing push yields facts-pushed ok:false, persists our facts, and does NOT record the peer delivery (so it retries)', async () => {
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const store = new MemorySettlementStore()
		const traces: TraceEvent[] = []
		const node = new SettlementNode<unknown, unknown>({
			self: { key: keyA },
			signer: nullSigner,
			verifier,
			store,
			updateFacts: () => Promise.reject(new Error('transport down')),
			clock: realClock,
			registry: new MapDriverRegistry<unknown, unknown>(),
			resolver: catalogResolver(),
			trace: (event) => {
				traces.push(event)
			},
		})
		const returned = await node.ingest({ liftRef: liftRef2, facts: [promiseA] })
		expect(returned.facts).toHaveLength(1) // ingest still merges + returns; a failed push never loses our state
		expect(await store.getFacts('tx-1')).toHaveLength(1)
		expect(pushes(traces)).toEqual([expect.objectContaining({ to: keyB, factCount: 1, ok: false })])
		// A failed push must not be recorded as the peer's last delivery, or the skip test would suppress the retry.
		expect(await store.getPeerDelivery('tx-1', keyB)).toBeUndefined()
	})

	it('a throwing pull yields facts-pulled ok:false and does not abort the sweep', async () => {
		const n = makeNode(keyA, { fetchFacts: () => Promise.reject(new Error('fetch down')) })
		await n.node.ingest({ liftRef: liftRef2, facts: [] }) // first sight: core only, so we know our peers
		await n.node.pullFacts('tx-1')
		expect(n.traces.some((t) => t.type === 'facts-pulled' && !t.ok)).toBe(true)
		expect(await n.store.getFacts('tx-1')).toHaveLength(0) // a failed fetch injects nothing
	})
})

/* ── the behavioural half: the advance loop, gates, timers, release, recovery ───────────── */

/** A driver that always proposes the same request(s) — gates + the already-held skip do the rest. */
function proposing(requests: (self: string) => { fact: SignedFact; keyClass: KeyClass; human: boolean }[], timers: { tag: string; atMs: number }[] = []): Driver<unknown, unknown> {
	return { advance: (view) => requests(view.self), timers: () => timers }
}

const factsSigned = (traces: TraceEvent[]) => traces.filter((t) => t.type === 'fact-signed')

describe('SettlementNode — advance signs what the driver proposes', () => {
	const voidDriver = proposing((self) => [{ fact: { kind: 'vote.void', signer: self, key: 'routine' }, keyClass: 'routine', human: false }])

	it('signs a routine fact once, merges + pushes it, and re-runs are a fixpoint no-op (sloppy re-proposal included)', async () => {
		const peers = new Map<string, SettlementNode<unknown, unknown>>()
		const a = makeNode(keyA, { peers })
		const b = makeNode(keyB, { peers, driver: { cid: pdCid, driver: voidDriver }, signer: ringSigner(ring2, 'B') })
		peers.set(keyA, a.node)
		peers.set(keyB, b.node)

		await b.node.ingest({ liftRef: liftRef2, facts: [] })
		const facts = await b.store.getFacts('tx-1')
		expect(facts).toHaveLength(1)
		expect(facts[0].fact).toEqual({ kind: 'vote.void', signer: keyB, key: 'routine' })
		// the signature is REAL: the peer verified and merged it off the push
		expect(await a.store.getFacts('tx-1')).toHaveLength(1)

		// the driver re-proposes the held fact forever — the already-held skip converges, never loops
		await b.node.advance('tx-1')
		await b.node.advance('tx-1')
		expect(await b.store.getFacts('tx-1')).toHaveLength(1)
		expect(factsSigned(b.traces)).toHaveLength(1)
	})

	it('never auto-signs a human step, and offers it (traces) once across repeated advances', async () => {
		const humanDriver = proposing((self) => [{ fact: { kind: 'vote.void', signer: self, key: 'routine' }, keyClass: 'routine', human: true }])
		const b = makeNode(keyB, { driver: { cid: pdCid, driver: humanDriver }, signer: ringSigner(ring2, 'B') })
		await b.node.ingest({ liftRef: liftRef2, facts: [] })
		await b.node.advance('tx-1')
		await b.node.advance('tx-1')
		expect(await b.store.getFacts('tx-1')).toHaveLength(0)
		expect(factsSigned(b.traces)).toHaveLength(0)
		expect(b.traces.filter((t) => t.type === 'human-step-offered')).toEqual([
			expect.objectContaining({ transactionCode: 'tx-1', kind: 'vote.void' }),
		])
	})

	it('a key class we do not custody drops cleanly: no throw, no fact, no fact-signed trace', async () => {
		const highDriver = proposing((self) => [{ fact: { kind: 'vote.void', signer: self, key: 'high' }, keyClass: 'high', human: false }])
		// A holds no high key, so the signer port returns undefined
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: highDriver }, signer: ringSigner(ring2, 'A') })
		await a.node.ingest({ liftRef: liftRef2, facts: [] })
		await a.node.advance('tx-1')
		expect(await a.store.getFacts('tx-1')).toHaveLength(0)
		expect(factsSigned(a.traces)).toHaveLength(0)
	})
})

describe('SettlementNode — consensus-face resource gates', () => {
	/** The shared 2-party lift re-minted with LIVE codes, so the expiry/margin gates can pass. */
	function liveLift(clock: VirtualClock): LiftRef {
		return liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], {
			transactionCode: generate(600_000, { now: clock.now() }),
			sessionCode: generate(600_000, { now: clock.now() }),
		})
	}
	const promiseDriver = proposing((self) => [{ fact: { kind: 'promise', signer: self, key: 'routine' }, keyClass: 'routine', human: false }])

	it('shouldPromise false skips the promise and never calls the hold', async () => {
		const clock = new VirtualClock()
		const liftRef = liveLift(clock)
		let held = 0
		const a = makeNode(keyA, {
			driver: { cid: pdCid, driver: promiseDriver }, signer: ringSigner(ring2, 'A'), clock,
			resource: { shouldPromise: () => false, promise: () => { held++ }, release: () => {} },
		})
		await a.node.ingest({ liftRef, facts: [] })
		expect(await a.store.getFacts(liftRef.transactionCode)).toHaveLength(0)
		expect(held).toBe(0)
	})

	it('a throwing promise hook skips the promise (a declined promise holds nothing, signs nothing)', async () => {
		const clock = new VirtualClock()
		const liftRef = liveLift(clock)
		const a = makeNode(keyA, {
			driver: { cid: pdCid, driver: promiseDriver }, signer: ringSigner(ring2, 'A'), clock,
			resource: { promise: () => { throw new Error('cannot hold') }, release: () => {} },
		})
		await a.node.ingest({ liftRef, facts: [] })
		expect(await a.store.getFacts(liftRef.transactionCode)).toHaveLength(0)
	})

	it('a passing gate signs — and the promise verifies as a record P signature (cutover through the live loop)', async () => {
		const clock = new VirtualClock()
		const liftRef = liveLift(clock)
		const a = makeNode(keyA, {
			driver: { cid: pdCid, driver: promiseDriver }, signer: ringSigner(ring2, 'A'), clock,
			resource: { promise: () => {}, release: () => {} },
		})
		await a.node.ingest({ liftRef, facts: [] })
		const facts = await a.store.getFacts(liftRef.transactionCode)
		expect(facts).toHaveLength(1)
		const record: TrxRecord<unknown, null> = { ...liftRef, payload: null, promises: [], commits: [] }
		expect(await verifySignature(verifier, { type: 'P', address: keyA, value: facts[0].sig }, record)).toBe(true)
	})

	it('shouldCommit false skips vote.commit, but vote.void is never gated', async () => {
		const clock = new VirtualClock()
		const liftRef = liveLift(clock)
		const bothVotes = proposing((self) => [
			{ fact: { kind: 'vote.commit', signer: self, key: 'routine' }, keyClass: 'routine', human: false },
			{ fact: { kind: 'vote.void', signer: self, key: 'routine' }, keyClass: 'routine', human: false },
		])
		const b = makeNode(keyB, {
			driver: { cid: pdCid, driver: bothVotes }, signer: ringSigner(ring2, 'B'), clock,
			resource: { promise: () => {}, release: () => {}, shouldCommit: () => false },
		})
		await b.node.ingest({ liftRef, facts: [] })
		const facts = await b.store.getFacts(liftRef.transactionCode)
		expect(facts.map((pf) => pf.fact.kind)).toEqual(['vote.void'])
	})
})

describe('SettlementNode — the signer-side expects clock gate (localLiftL0)', () => {
	const llCid = cidOf(localLiftL0RuleSet)

	it('release(e) is refused before expiry + grace and signed by the driver timer once past it', async () => {
		const clock = new VirtualClock()
		const liftRef = liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], {
			transactionCode: 'tx-ll',
			ruleSet: llCid,
			ruleSetValues: { expiry: 10_000 }, // grace is node-scoped, default 5 000 → deadline 15 000
		})
		const releaseDriver = proposing(
			(self) => [{ fact: { kind: 'release', signer: self, key: 'routine', tally: 'n0' }, keyClass: 'routine', human: false }],
			[{ tag: 'release-deadline', atMs: 15_000 }],
		)
		const b = makeNode(keyB, { driver: { cid: llCid, driver: releaseDriver }, signer: ringSigner(ring2, 'B'), clock })
		await b.node.ingest({ liftRef, facts: [] })
		expect(await b.store.getFacts('tx-ll')).toHaveLength(0) // now 0 < 15 000: after(expiry + grace) refuses
		expect(clock.pendingTimers).toBe(1) // the driver deadline is armed

		await clock.advance(15_000)
		const facts = await b.store.getFacts('tx-ll')
		expect(facts.map((pf) => pf.fact.kind)).toEqual(['release'])
		expect(clock.pendingTimers).toBe(0) // the elapsed deadline is not re-armed (no busy loop)
		// present(release) outranks: the tally locked as 'none' through the same advance
		expect(await b.node.releaseState('tx-ll', 'n0')).toEqual({ released: true, effect: 'none' })
	})
})

describe('SettlementNode — outcome → per-tally value → release (release-once + the late-veto lock)', () => {
	async function committedFacts(): Promise<ProofFact[]> {
		return [
			await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring2, liftRef2, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' }),
		]
	}
	function releaseRecorder(): { released: boolean[]; resource: TrxParticipantResource<unknown, unknown> } {
		const released: boolean[] = []
		return { released, resource: { promise: () => {}, release: ({ success }) => { released.push(success) } } }
	}

	it('a committed lift releases our tally exactly once with effect moves; re-ingest and re-advance never re-release', async () => {
		const { released, resource } = releaseRecorder()
		const b = makeNode(keyB, { driver: { cid: pdCid, driver: trivialDriver }, resource })
		const facts = await committedFacts()
		await b.node.ingest({ liftRef: liftRef2, facts })
		expect(released).toEqual([true])
		expect(await b.store.getReleaseDecision('tx-1', 'n0')).toBe('moves')
		expect(b.traces.filter((t) => t.type === 'tally-released')).toEqual([
			expect.objectContaining({ tally: 'n0', effect: 'moves', success: true }),
		])
		await b.node.ingest({ liftRef: liftRef2, facts })
		await b.node.advance('tx-1')
		expect(released).toEqual([true])
	})

	it('a late veto cannot flip a locked release: the stored decision holds and the conflict is traced', async () => {
		const { released, resource } = releaseRecorder()
		const b = makeNode(keyB, { driver: { cid: pdCid, driver: trivialDriver }, resource })
		await b.node.ingest({ liftRef: liftRef2, facts: await committedFacts() })
		expect(await b.store.getReleaseDecision('tx-1', 'n0')).toBe('moves')

		// authentic reverse(e) by the giver — ingest stores it (sufficiency is the evaluator's concern),
		// flipping the FRESH tallyValue reading to 'none'; the locked decision must not move.
		const reverseA = await signFact(ring2, liftRef2, 'A', { kind: 'reverse', key: 'routine', tally: 'n0' })
		await b.node.ingest({ liftRef: liftRef2, facts: [reverseA] })
		expect(await b.node.releaseState('tx-1', 'n0')).toEqual({ released: true, effect: 'moves' })
		expect(b.traces.filter((t) => t.type === 'tally-release-conflict')).toEqual([
			expect.objectContaining({ tally: 'n0', stored: 'moves', current: 'none' }),
		])
		expect(released).toEqual([true])
	})

	it('an undecided lift reads pending and releases nothing', async () => {
		const b = makeNode(keyB, { driver: { cid: pdCid, driver: trivialDriver } })
		await b.node.ingest({ liftRef: liftRef2, facts: [await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })] })
		expect(await b.node.releaseState('tx-1', 'n0')).toEqual({ released: false, effect: 'pending' })
		expect(await b.store.getReleaseDecision('tx-1', 'n0')).toBeUndefined()
		expect(await b.node.outcome('tx-1')).toBeNull()
	})
})

describe('SettlementNode — recovery pulls a settled peer and settles (smoke)', () => {
	it('onRecoveryTick pulls the missing vote, releases, and reads commit', async () => {
		const a = makeNode(keyA) // the already-settled peer: relay-only is enough, it just serves facts
		const promiseA = await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })
		const promiseB = await signFact(ring2, liftRef2, 'B', { kind: 'promise', key: 'routine' })
		const commitB = await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' })
		await a.node.ingest({ liftRef: liftRef2, facts: [promiseA, promiseB, commitB] })

		const released: boolean[] = []
		const b = makeNode(keyB, {
			driver: { cid: pdCid, driver: trivialDriver },
			fetchFacts: (tx) => a.node.serveFacts(tx),
			resource: { promise: () => {}, release: ({ success }) => { released.push(success) } },
		})
		await b.node.ingest({ liftRef: liftRef2, facts: [promiseA, promiseB] }) // missing the deciding vote
		expect(await b.store.getReleaseDecision('tx-1', 'n0')).toBeUndefined()

		await b.node.onRecoveryTick('tx-1')
		expect(await b.store.getReleaseDecision('tx-1', 'n0')).toBe('moves')
		expect(released).toEqual([true])
		expect(await b.node.outcome('tx-1')).toBe('commit')
	})
})
