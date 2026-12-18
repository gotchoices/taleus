import { base64urlToBytes, bytesToBase64url } from '../base64url.js'
import type { Signer } from '../crypto.js'
import { realClock, type Clock } from '../clock.js'
import { VirtualClock } from '../testing/clock.js'
import { generate } from '../session-code.js'
import type { TraceEvent } from '../trace.js'
import { signRecord, verifySignature } from '../consensus/signature.js'
import type { TrxRecord } from '../consensus/types.js'
import type { TrxParticipantResource } from '../consensus/resource.js'
import { RECOVERY_GIVEUP_MS } from '../consensus/participant.js'
import { DEFAULT_CONSENSUS_METHOD, type Address, type Plan, type UniQuery } from '../discovery/types.js'
import { chitProofAuthentic, proofFactPreimage, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import type { KeyClass, SignedFact } from '../ruleset/facts.js'
import { localLiftL0RuleSet, localLiftL0SeekFirstRuleSet } from '../ruleset/catalog.js'
import { cidOf } from '../ruleset/encode.js'
import { canonicalize } from '../ruleset/canonicalize.js'
import { app, param, sym, type Expr } from '../ruleset/expr.js'
import { catalogResolver, type RuleSetResolver } from '../ruleset/resolver.js'
import { authorisations, liftOutcome, tallyValue } from '../ruleset/evaluator.js'
import type { ParamValue, RuleSet } from '../ruleset/model.js'
import type { Driver } from './driver.js'
import { MapDriverRegistry } from './registry.js'
import { MemorySettlementStore, mergeProofFacts, type SettlementStore } from './store.js'
import { SettlementNode, type FactSigner, type FetchFactsFunc } from './node.js'
import { payeeDecidesDriver } from './drivers/payee-decides.js'
import { verifier, keyring, makeSigner, type Ring, type MemberSpec, type LinkSpec, liftRefFor, signFact, liveCodes, pdCid, ladderCid } from './test-harness.js'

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

/* ── fixtures: `verifier`, `keyring`/`Ring`, `liftRefFor`, `signFact` and `pdCid` now come from
   `./test-harness.js`; `forge`, `nullSigner`, `ringSigner`, `trivialDriver` and the single-node
   `makeNode` harness below stay per-file (node.test's own structural rig) ── */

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
	store: SettlementStore
	traces: TraceEvent[]
}

interface NodeOpts {
	/** key → node: a push to `to` becomes `peers.get(to.key).ingest(delivery, self)`. Absent key: silent drop. */
	peers?: Map<string, SettlementNode<unknown, unknown>>
	registry?: MapDriverRegistry<unknown, unknown>
	/** Convenience: register one driver into the (fresh or given) registry. */
	driver?: { cid: string; driver: Driver<unknown, unknown> }
	fetchFacts?: FetchFactsFunc
	nodeParams?: Record<string, ParamValue | ParamValue[]>
	clock?: Clock
	signer?: FactSigner
	resource?: TrxParticipantResource<unknown, unknown>
	/** Resolves the lift's rule-set CID; defaults to `catalogResolver()`. A synthetic rule set (one not
	 *  in the catalog) needs a resolver that knows it, or `liftContext` returns undefined. */
	resolver?: RuleSetResolver
	/** Override the per-lift identity resolver; default returns `{ key: selfKey }` for every lift. */
	selfIn?: (liftRef: LiftRef) => Promise<Address | undefined>
	/** Override the trace/instrumentation id; default is `selfKey`. */
	nodeId?: string
	/** The node's store; defaults to a fresh `MemorySettlementStore`. */
	store?: SettlementStore
}

function makeNode(selfKey: string, opts: NodeOpts = {}): TestNode {
	const store = opts.store ?? new MemorySettlementStore()
	const traces: TraceEvent[] = []
	const self = { key: selfKey }
	const registry = opts.registry ?? new MapDriverRegistry<unknown, unknown>()
	if (opts.driver) {
		registry.register(opts.driver.cid, opts.driver.driver)
	}
	const node = new SettlementNode<unknown, unknown>({
		selfIn: opts.selfIn ?? (() => Promise.resolve({ key: selfKey })),
		nodeId: opts.nodeId ?? selfKey,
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
		resolver: opts.resolver ?? catalogResolver(),
		...(opts.nodeParams ? { nodeParams: opts.nodeParams } : {}),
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
const conflicts = (traces: TraceEvent[]) =>
	traces.filter((t): t is Extract<TraceEvent, { type: 'high-key-conflict' }> => t.type === 'high-key-conflict')

/* ── the shared 2-party linear lift: A ──n0──▶ B (payee = B, the sole voter) ───────────── */

const ring2 = keyring([{ id: 'A' }, { id: 'B', high: true }])
const keyA = ring2.key('A')
const keyB = ring2.key('B')
const liftRef2 = liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }])

const factsJson = async (store: SettlementStore, tx: string): Promise<string> =>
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

	it('equivocating high-key pledges converge: store-then-read makes arrival order irrelevant', async () => {
		// The reproduction from ticket `tallynet-high-key-pledge-convergence`: B equivocates (pledges two
		// different high keys) and also signs a high fact. Under the old resolve-at-ingest rule, whether
		// the high fact was ADMITTED depended on which of the two pledges had arrived first — so two honest
		// nodes fed the same facts in different orders could disagree forever, and the union merge froze the
		// disagreement in. Now every self-authentic fact is stored unconditionally and "does it count" is a
		// pure read over the whole set (resolvedHighKey), so arrival order can no longer matter.
		const pledge1 = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: ring2.high('B') })
		const pledge2 = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: bytesToBase64url(makeSigner().publicKey) })
		const H = await signFact(ring2, liftRef2, 'B', { kind: 'release', key: 'high', tally: 'n0' })

		// One read-out string per node: the counted facts, the lift outcome, and n0's effect. Asserts no
		// high fact counts (B's pledges never resolve), then returns the serialised read for comparison.
		const read = async (node: SettlementNode<unknown, unknown>): Promise<string> => {
			const ctx = (await node.liftContext('tx-1'))!
			expect(ctx.facts.some((f) => f.key === 'high')).toBe(false)
			return JSON.stringify({ facts: ctx.facts, outcome: liftOutcome(ctx), n0: tallyValue(ctx, 'n0').effect })
		}

		// Two disconnected nodes, the three facts delivered as singletons in DIFFERENT orders.
		const y = makeNode(keyA)
		const z = makeNode(keyA)
		await y.node.ingest({ liftRef: liftRef2, facts: [pledge1] })
		await y.node.ingest({ liftRef: liftRef2, facts: [H] })
		await y.node.ingest({ liftRef: liftRef2, facts: [pledge2] })
		await z.node.ingest({ liftRef: liftRef2, facts: [pledge1] })
		await z.node.ingest({ liftRef: liftRef2, facts: [pledge2] })
		await z.node.ingest({ liftRef: liftRef2, facts: [H] })

		expect(await factsJson(y.store, 'tx-1')).toBe(await factsJson(z.store, 'tx-1'))
		expect(await y.store.getFacts('tx-1')).toHaveLength(3)
		expect(await read(y.node)).toBe(await read(z.node))

		// Cross-delivery leg: ingest each node's whole store into the other. Idempotent merge — still
		// byte-identical, still exactly the three stored facts.
		await y.node.ingest({ liftRef: liftRef2, facts: await z.store.getFacts('tx-1') })
		await z.node.ingest({ liftRef: liftRef2, facts: await y.store.getFacts('tx-1') })
		expect(await factsJson(y.store, 'tx-1')).toBe(await factsJson(z.store, 'tx-1'))
		expect(await y.store.getFacts('tx-1')).toHaveLength(3)

		// A fresh third node fed Y's whole set in ONE delivery agrees byte-for-byte and read-for-read.
		const w = makeNode(keyA)
		await w.node.ingest({ liftRef: liftRef2, facts: await y.store.getFacts('tx-1') })
		expect(await factsJson(w.store, 'tx-1')).toBe(await factsJson(y.store, 'tx-1'))
		expect(await read(w.node)).toBe(await read(y.node))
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

	it('a self-authentic high fact is stored unconditionally and counts once its pledge resolves — no re-delivery', async () => {
		const releaseHigh = await signFact(ring2, liftRef2, 'B', { kind: 'release', key: 'high', tally: 'n0' })
		const pledgeB = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: ring2.high('B') })

		// No pledge anywhere yet: the high fact is self-authentic (sig verifies against its own claimed
		// key), so it is STORED immediately — never dropped, as the old resolve-at-ingest rule did. It
		// simply does NOT count at read time until the signer's pledges resolve, so liftContext excludes
		// it. Once the pledge lands it counts, with NO re-delivery of the high fact — an improvement over
		// the old drops-then-readmits flow, which needed the fact re-delivered after the pledge arrived.
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: liftRef2, facts: [releaseHigh] })
		expect(await n.store.getFacts('tx-1')).toHaveLength(1)
		expect(rejections(n.traces)).toHaveLength(0)
		expect((await n.node.liftContext('tx-1'))!.facts.some((f) => f.key === 'high')).toBe(false)
		await n.node.ingest({ liftRef: liftRef2, facts: [pledgeB] })
		expect((await n.node.liftContext('tx-1'))!.facts.some((f) => f.key === 'high')).toBe(true)

		// Pledge and high fact in ONE delivery, the high fact listed FIRST: both store with zero
		// rejections (the single-pass self-authentication is order-independent within a delivery).
		const fresh = makeNode(keyA)
		await fresh.node.ingest({ liftRef: liftRef2, facts: [releaseHigh, pledgeB] })
		expect(await fresh.store.getFacts('tx-1')).toHaveLength(2)
		expect(rejections(fresh.traces)).toHaveLength(0)
	})

	it('a high fact without a claimed signerKey is dropped as unverifiable (high-key-unclaimed)', async () => {
		const pledgeB = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: ring2.high('B') })
		const { signerKey: _sk, ...bare } = await signFact(ring2, liftRef2, 'B', { kind: 'release', key: 'high', tally: 'n0' })
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: liftRef2, facts: [pledgeB, bare] })
		// A high fact is authenticated against its OWN claimed key; a bare one (no signerKey) is
		// unverifiable without resolving the signer's pledges — exactly the arrival-order dependence the
		// store-then-read split removes — so it is dropped. Only the authentic routine pledge stores.
		expect((await n.store.getFacts('tx-1')).map((pf) => pf.fact.kind)).toEqual(['high-key'])
		expect(rejections(n.traces).map((r) => r.reason)).toEqual([`high-key-unclaimed:${keyB}`])
	})

	it('a pledge naming the wrong key stores both, zero rejections, but the high fact never counts', async () => {
		const strayKey = bytesToBase64url(makeSigner().publicKey)
		const wrongPledge = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: strayKey })
		const releaseHigh = await signFact(ring2, liftRef2, 'B', { kind: 'release', key: 'high', tally: 'n0' })
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: liftRef2, facts: [wrongPledge, releaseHigh] })
		// The pledge is an authentic routine fact; the high fact is self-authentic against its OWN claimed
		// key (ring2.high('B')). BOTH store, zero rejections. But B's pledges resolve to the stray key,
		// which is not the fact's claimed signerKey, so the high fact is excluded at read time.
		expect((await n.store.getFacts('tx-1')).map((pf) => pf.fact.kind).sort()).toEqual(['high-key', 'release'])
		expect(rejections(n.traces)).toHaveLength(0)
		expect((await n.node.liftContext('tx-1'))!.facts.some((f) => f.key === 'high')).toBe(false)
	})

	it('conflicting pledges: all three store, the high fact never counts, the conflict is traced once', async () => {
		const realPledge = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: ring2.high('B') })
		const strayPledge = await signFact(ring2, liftRef2, 'B', { kind: 'high-key', key: 'routine', highKey: bytesToBase64url(makeSigner().publicKey) })
		const releaseHigh = await signFact(ring2, liftRef2, 'B', { kind: 'release', key: 'high', tally: 'n0' })
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: liftRef2, facts: [realPledge, strayPledge, releaseHigh] })
		// `highKey` is part of fact identity, so both pledges survive the merge (the equivocation is
		// durable evidence) and the self-authentic high fact stores too — nothing is ever dropped. B's
		// pledges resolve to NOTHING (never a silent pick), so its high fact is excluded at read time
		// while both pledges still read. The equivocation surfaces as one observational conflict trace.
		expect((await n.store.getFacts('tx-1')).map((pf) => pf.fact.kind).sort()).toEqual(['high-key', 'high-key', 'release'])
		expect(rejections(n.traces)).toHaveLength(0)
		const ctx = (await n.node.liftContext('tx-1'))!
		expect(ctx.facts.some((f) => f.key === 'high')).toBe(false)
		expect(ctx.facts.filter((f) => f.kind === 'high-key')).toHaveLength(2)
		expect(conflicts(n.traces)).toHaveLength(1)
		expect(conflicts(n.traces)[0].signer).toBe(keyB)
	})

	it('a routine-signed fact under a high licence is authentic (stored) yet never authorised — the two gates stay independent', async () => {
		const ladderRef = liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], {
			ruleSet: ladderCid,
			ruleSetValues: { abandonNeed: 2 },
		})
		const conveneRoutine = await signFact(ring2, ladderRef, 'B', { kind: 'convene', key: 'routine' })
		const n = makeNode(keyA)
		await n.node.ingest({ liftRef: ladderRef, facts: [conveneRoutine] })
		expect((await n.store.getFacts('tx-1')).map((pf) => pf.fact.kind)).toEqual(['convene'])
		expect(rejections(n.traces)).toHaveLength(0)
		// Every ladder rung licence demands a high key, so the routine fact fires no licence at all.
		expect(authorisations((await n.node.liftContext('tx-1'))!, conveneRoutine.fact)).toEqual([])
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
			selfIn: () => Promise.resolve({ key: keyA }),
			nodeId: keyA,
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

describe('SettlementNode — resume / dispose (the restart lifecycle)', () => {
	const llCid = cidOf(localLiftL0RuleSet)
	/** The release driver of the expects-clock suite: proposes release(n0) and arms one deadline at 15 000. */
	const releaseDriver = proposing(
		(self) => [{ fact: { kind: 'release', signer: self, key: 'routine', tally: 'n0' }, keyClass: 'routine', human: false }],
		[{ tag: 'release-deadline', atMs: 15_000 }],
	)
	/** A localLiftL0 lift with LIVE codes (so the recovery loop's `safeExpiry` resolves and arms a timer). */
	function armingLift(clock: VirtualClock): LiftRef {
		return liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], {
			transactionCode: generate(600_000, { now: clock.now() }),
			sessionCode: generate(600_000, { now: clock.now() }),
			ruleSet: llCid,
			ruleSetValues: { expiry: 10_000 }, // grace default 5 000 → release deadline 15 000, far before expiry
		})
	}

	it('resume() on an empty store is a clean no-op — no timer, no trace', async () => {
		const clock = new VirtualClock()
		const a = makeNode(keyA, { clock })
		await a.node.resume()
		expect(clock.pendingTimers).toBe(0)
		expect(a.traces).toHaveLength(0)
	})

	it('resume() twice arms no duplicate timers and signs nothing twice', async () => {
		const clock = new VirtualClock()
		const liftRef = armingLift(clock)
		const tx = liftRef.transactionCode
		const b = makeNode(keyB, { driver: { cid: llCid, driver: releaseDriver }, signer: ringSigner(ring2, 'B'), clock })
		await b.node.ingest({ liftRef, facts: [] })
		// Before the 15 000 deadline nothing is signed, but both a driver deadline and the recovery timer are armed.
		expect(await b.store.getFacts(tx)).toHaveLength(0)
		expect(clock.pendingTimers).toBe(2)

		await b.node.resume()
		const afterOne = clock.pendingTimers
		const signsAfterOne = factsSigned(b.traces).length
		await b.node.resume()
		// Identical pending-timer count after one vs two resumes (clear-then-set driver timer, has-guarded recovery timer).
		expect(clock.pendingTimers).toBe(afterOne)
		expect(afterOne).toBe(2)
		expect(factsSigned(b.traces).length).toBe(signsAfterOne)
		expect(await b.store.getFacts(tx)).toHaveLength(0) // still unsigned (now < 15 000); resume re-armed, did not force
	})

	it('dispose() clears every armed timer (driver deadline + recovery), leaving pendingTimers 0', async () => {
		const clock = new VirtualClock()
		const liftRef = armingLift(clock)
		const b = makeNode(keyB, { driver: { cid: llCid, driver: releaseDriver }, signer: ringSigner(ring2, 'B'), clock })
		await b.node.ingest({ liftRef, facts: [] })
		expect(clock.pendingTimers).toBe(2)
		b.node.dispose()
		expect(clock.pendingTimers).toBe(0)
	})

	it('a finished (committed) lift in the store is not resumed — resume arms nothing and signs nothing', async () => {
		const clock = new VirtualClock()
		// A fully-settled 2-party commit under payee-decides: B (payee) holds all facts, its tally locked.
		const committed = [
			await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring2, liftRef2, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' }),
		]
		const b = makeNode(keyB, { driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'B'), clock })
		await b.node.ingest({ liftRef: liftRef2, facts: committed })
		expect(await b.node.outcome('tx-1')).toBe('commit')
		expect(await b.store.getReleaseDecision('tx-1', 'n0')).toBe('moves')
		const signsBefore = factsSigned(b.traces).length
		const releasesBefore = b.traces.filter((t) => t.type === 'tally-released').length
		expect(clock.pendingTimers).toBe(0) // a settled lift cleared its recovery timer; payee-decides arms no driver timer

		await b.node.resume()
		expect(clock.pendingTimers).toBe(0)
		expect(factsSigned(b.traces).length).toBe(signsBefore)
		expect(b.traces.filter((t) => t.type === 'tally-released').length).toBe(releasesBefore)
	})

	it('a recovery tick already past the give-up ceiling still pushes the deadline fact it casts', async () => {
		const clock = new VirtualClock()
		const liftRef = armingLift(clock)
		const a = makeNode(keyA)
		const b = makeNode(keyB, { driver: { cid: llCid, driver: releaseDriver }, signer: ringSigner(ring2, 'B'), clock, peers: new Map([[keyA, a.node]]) })
		await b.store.saveLiftRef(liftRef)
		await clock.advance(600_000 + RECOVERY_GIVEUP_MS + 1)
		await b.node.onRecoveryTick(liftRef.transactionCode)
		expect(b.traces.filter((t) => t.type === 'recovery-abandoned')).toHaveLength(1)
		expect((await a.store.getFacts(liftRef.transactionCode)).map((pf) => [pf.fact.kind, pf.fact.signer])).toEqual([['release', keyB]])
	})
})

/* ── the signer-side clockExpects: combinators, subtraction, defaults, and the closed arc/slot surface ── */

/**
 * A local-lift (payee-decides + a `release(e)` licence) rule set whose single release licence carries a
 * custom signer-only `expects`. Built inline and resolved by {@link resolverWith} — it is test-local and
 * must NEVER be added to `catalog.ts`'s `catalogFixtures` (that would pin its CID in the wild). Only the
 * `release(e).expects` differs from `localLiftL0RuleSet`; facts/deciders/rank/params are inherited.
 */
function syntheticRelease(expects: Expr): RuleSet {
	return { ...localLiftL0RuleSet, licences: { 'release(e)': { by: app('receiver', sym('e')), expects } } }
}

/** `expiry + grace` — the flat release deadline (`expiry` signed 10 000, `grace` the node default 5 000 → 15 000). */
function flatDeadline(): Expr {
	return app('+', param('expiry'), param('grace'))
}

/**
 * A resolver answering each synthetic rule set by its own `cidOf(...)` (stored canonically, as the
 * catalog resolver does), else delegating to the catalog resolver. The node resolves then evaluates a
 * rule set — there is no acceptance/validation gate on this path — so a hand-built shape is enough.
 */
function resolverWith(...extra: RuleSet[]): RuleSetResolver {
	const base = catalogResolver()
	const map = new Map(extra.map((rs) => [cidOf(rs), canonicalize(rs)]))
	return { resolve: (cid) => map.get(cid) ?? base.resolve(cid) }
}

/** A driver that forever proposes `release` on `n0` — gates + the already-held skip do the rest (no timers). */
const releaseN0Driver = proposing((self) => [{ fact: { kind: 'release', signer: self, key: 'routine', tally: 'n0' }, keyClass: 'routine', human: false }])

describe('SettlementNode — the signer-side clockExpects (combinators, subtraction, defaults, arc/slot)', () => {
	/**
	 * Build a B-node over a synthetic `release(e).expects`, set the clock to `nowMs`, ingest the core.
	 * No driver timer is armed, so `clock.advance` only moves `now` (it fires nothing); drive each case
	 * by setting `now` BEFORE ingest, since ingest triggers `advance` at the current `now`.
	 */
	async function driveAt(expects: Expr, nowMs: number): Promise<TestNode> {
		const ruleSet = syntheticRelease(expects)
		const cid = cidOf(ruleSet)
		const liftRef = liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], {
			transactionCode: 'tx-exp',
			ruleSet: cid,
			ruleSetValues: { expiry: 10_000 }, // grace unsupplied → its node-scoped default 5 000
		})
		const clock = new VirtualClock()
		const b = makeNode(keyB, {
			driver: { cid, driver: releaseN0Driver }, signer: ringSigner(ring2, 'B'), clock,
			resolver: resolverWith(ruleSet),
		})
		if (nowMs > 0) {
			await clock.advance(nowMs)
		}
		await b.node.ingest({ liftRef, facts: [] })
		return b
	}
	const releaseKinds = async (b: TestNode): Promise<string[]> => (await b.store.getFacts('tx-exp')).map((pf) => pf.fact.kind)

	it('before(expiry + grace): signs strictly before the deadline (15 000), refuses at/after it', async () => {
		expect(await releaseKinds(await driveAt(app('before', flatDeadline()), 0))).toEqual(['release'])
		const late = await driveAt(app('before', flatDeadline()), 20_000)
		expect(await releaseKinds(late)).toEqual([]) // now ≥ 15 000 → before false → nothing signed
		expect(factsSigned(late.traces)).toHaveLength(0)
	})

	it('not(after(expiry + grace)): the mirror of after — signs before the deadline, refuses at/after it', async () => {
		expect(await releaseKinds(await driveAt(app('not', app('after', flatDeadline())), 0))).toEqual(['release'])
		expect(await releaseKinds(await driveAt(app('not', app('after', flatDeadline())), 20_000))).toEqual([])
	})

	it('after(expiry - grace): folds the `-` AND falls back to grace’s declared default (boundary 5 000)', async () => {
		// 10 000 − 5 000 = 5 000 only if the unsupplied node-scoped `grace` resolved to its declared default
		// (5 000) and `-` folded: 4 999 < 5 000 → refuses, 5 000 ≥ 5 000 → signs. This proves both at once.
		const minus = app('after', app('-', param('expiry'), param('grace')))
		expect(await releaseKinds(await driveAt(minus, 4_999))).toEqual([])
		expect(await releaseKinds(await driveAt(minus, 5_000))).toEqual(['release'])
	})

	it('after(slot(i)): an arc/slot-bound deadline is unevaluable signer-side → safe refusal however far the clock runs', async () => {
		// `slot`/`arc` are the licence validator's bindings (the node.ts NOTE), never available here, so the
		// deadline reads undefined and the node never signs no matter how far `now` advances.
		expect(await releaseKinds(await driveAt(app('after', app('slot', sym('i'))), 1_000_000))).toEqual([])
	})
})

describe('SettlementNode — clockExpects and/or over the seek-first local lift (3-party)', () => {
	const ring = keyring([{ id: 'A' }, { id: 'B' }, { id: 'C' }])
	const kB = ring.key('B')
	const seekCid = cidOf(localLiftL0SeekFirstRuleSet) // release(e).expects = and(after(expiry+grace), or(present(release(give(self))), state(give(self))=committed))
	// A ─n0▶ B ─n1▶ C, payee = C. Node = B (the middle): B receives on n0 and gives on n1, so `give(B)`
	// resolves to n1 and the inner `or` can actually decide (a 2-party payee would have no give-tally).
	function linearLift(): LiftRef {
		return liftRefFor(
			ring,
			[{ id: 'A' }, { id: 'B' }, { id: 'C', types: ['P', 'V'] }],
			[{ nonce: 'n0', from: 'A', to: 'B' }, { nonce: 'n1', from: 'B', to: 'C' }],
			{ transactionCode: 'tx-seek', ruleSet: seekCid, ruleSetValues: { expiry: 10_000 } },
		)
	}
	function nodeB(clock: VirtualClock): TestNode {
		return makeNode(kB, { driver: { cid: seekCid, driver: releaseN0Driver }, signer: ringSigner(ring, 'B'), clock })
	}

	it('the `or` is false when B’s own give (n1) is neither released nor committed → B refuses release(n0)', async () => {
		const clock = new VirtualClock()
		await clock.advance(20_000) // past the 15 000 deadline, so the `after` conjunct is already true
		const b = nodeB(clock)
		await b.node.ingest({ liftRef: linearLift(), facts: [] })
		expect(await b.store.getFacts('tx-seek')).toHaveLength(0) // after ∧ or(false) → B refuses
	})

	it('a release on B’s own give-tally (n1) makes the `or` true → B signs release(n0)', async () => {
		const clock = new VirtualClock()
		await clock.advance(20_000)
		const b = nodeB(clock)
		const lift = linearLift()
		// An authentic release on n1 by its receiver C. Ingest stores it on AUTHENTICITY alone — its own
		// licence sufficiency is the evaluator's concern and is never checked at ingest, so this is NOT a
		// licence bypass; `present(release(give(B))) = present(release(n1))` simply reads what is present.
		const releaseN1ByC = await signFact(ring, lift, 'C', { kind: 'release', key: 'routine', tally: 'n1' })
		await b.node.ingest({ liftRef: lift, facts: [releaseN1ByC] })
		const facts = await b.store.getFacts('tx-seek')
		expect(facts.some((pf) => pf.fact.kind === 'release' && pf.fact.signer === kB && pf.fact.tally === 'n0')).toBe(true)
	})
})

describe('SettlementNode — evaluateReleases across every leg a node sits on', () => {
	const ring = keyring([{ id: 'A' }, { id: 'B' }, { id: 'C' }])
	const mA = ring.key('A')
	// A circular lift A ─n0▶ B ─n1▶ C ─n2▶ A, payee = A (payer = payee = origin). Default ruleSet = pdCid.
	// A sits on n0 (as giver) and n2 (as receiver) but NOT n1, so its release loop fires on two legs.
	const circular = liftRefFor(
		ring,
		[{ id: 'A', types: ['P', 'V'] }, { id: 'B' }, { id: 'C' }],
		[
			{ nonce: 'n0', from: 'A', to: 'B' },
			{ nonce: 'n1', from: 'B', to: 'C' },
			{ nonce: 'n2', from: 'C', to: 'A' },
		],
		{ transactionCode: 'tx-multi' },
	)
	function releaseRecorder(): { released: boolean[]; resource: TrxParticipantResource<unknown, unknown> } {
		const released: boolean[] = []
		return { released, resource: { promise: () => {}, release: ({ success }) => { released.push(success) } } }
	}
	async function committedFacts(): Promise<ProofFact[]> {
		return [
			await signFact(ring, circular, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring, circular, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring, circular, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring, circular, 'A', { kind: 'vote.commit', key: 'routine' }), // the payee decides
		]
	}

	it('a committed lift releases BOTH legs the payee sits on exactly once; re-ingest never re-releases', async () => {
		const { released, resource } = releaseRecorder()
		const a = makeNode(mA, { driver: { cid: pdCid, driver: trivialDriver }, resource })
		const facts = await committedFacts()
		await a.node.ingest({ liftRef: circular, facts })

		expect(await a.node.outcome('tx-multi')).toBe('commit')
		// Two legs touched → the release hook fired exactly twice, both successful. Assert via the hook
		// count + the per-nonce decisions, NEVER release order (the loop runs in map-entry order).
		expect(released).toHaveLength(2)
		expect(released.every((success) => success)).toBe(true)
		expect(await a.store.getReleaseDecision('tx-multi', 'n0')).toBe('moves')
		expect(await a.store.getReleaseDecision('tx-multi', 'n2')).toBe('moves')
		expect(await a.store.getReleaseDecision('tx-multi', 'n1')).toBeUndefined() // A is not on n1 — skipped

		// The per-tally lock: re-ingesting the committed set and re-advancing re-releases neither leg.
		await a.node.ingest({ liftRef: circular, facts })
		await a.node.advance('tx-multi')
		expect(released).toHaveLength(2)
	})

	it('release balances only a hold: a refused promise gets no release on void, and no hold lands after the lock', async () => {
		const clock = new VirtualClock()
		const live = liftRefFor(ring, [{ id: 'A', types: ['P', 'V'] }, { id: 'B' }, { id: 'C' }], [
			{ nonce: 'n0', from: 'A', to: 'B' },
			{ nonce: 'n1', from: 'B', to: 'C' },
			{ nonce: 'n2', from: 'C', to: 'A' },
		], { transactionCode: generate(600_000, { now: clock.now() }), sessionCode: generate(600_000, { now: clock.now() }) })
		const released: boolean[] = []
		let accepting = false
		let held = 0
		const b = makeNode(ring.key('B'), {
			driver: { cid: pdCid, driver: proposing((self) => [{ fact: { kind: 'promise', signer: self, key: 'routine' }, keyClass: 'routine', human: false }]) },
			signer: ringSigner(ring, 'B'),
			clock,
			resource: { shouldPromise: () => accepting, promise: () => { held++ }, release: ({ success }) => { released.push(success) } },
		})
		await b.node.ingest({ liftRef: live, facts: [await signFact(ring, live, 'A', { kind: 'promise', key: 'routine' })] })
		await b.node.ingest({ liftRef: live, facts: [await signFact(ring, live, 'A', { kind: 'vote.void', key: 'routine' })] })

		expect(await b.node.outcome(live.transactionCode)).toBe('void')
		expect(released).toEqual([])
		expect(await b.store.getReleaseDecision(live.transactionCode, 'n0')).toBeDefined() // locked all the same

		// The gate now accepts, but B's tallies are locked: a hold here could never be released.
		accepting = true
		await b.node.advance(live.transactionCode)
		expect(held).toBe(0)
		expect(released).toEqual([])
	})
})

/* ── per-lift identity: one node, a different member key per lift; relay-only when it owns none ──── */

describe('SettlementNode — per-lift identity (one node custodies several members)', () => {
	it('settles two concurrent lifts under a DIFFERENT member key each, signing by fact.signer', async () => {
		// One always-on settlement service that custodies two member keys (N1 and N2) and resolves WHICH
		// member it is per lift via selfIn. Two independent 2-party lifts, each payee a different owned member.
		const clock = new VirtualClock()
		const ring = keyring([{ id: 'X1' }, { id: 'N1' }, { id: 'X2' }, { id: 'N2' }])
		const owned = new Set([ring.key('N1'), ring.key('N2')])
		const signerCalls: { tx: string; signer: string; keyClass: KeyClass }[] = []
		// A real FactSigner over the ring, restricted to the keys this node custodies, recording each call —
		// it selects WHICH member key to sign with from fact.signer (set by the driver from view.self).
		const signer: FactSigner = {
			sign: async (ref, fact, keyClass) => {
				if (!owned.has(fact.signer)) {
					return undefined
				}
				const s = ring.signerByKey(fact.signer, keyClass)
				if (!s) {
					return undefined
				}
				signerCalls.push({ tx: ref.transactionCode, signer: fact.signer, keyClass })
				const sig = bytesToBase64url(await s.sign(proofFactPreimage(ref, fact)))
				return { fact, sig, ...(keyClass === 'high' ? { signerKey: bytesToBase64url(s.publicKey) } : {}) }
			},
		}
		const lift1 = liftRefFor(ring, [{ id: 'X1' }, { id: 'N1', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'X1', to: 'N1' }], liveCodes(clock))
		const lift2 = liftRefFor(ring, [{ id: 'X2' }, { id: 'N2', types: ['P', 'V'] }], [{ nonce: 'm0', from: 'X2', to: 'N2' }], liveCodes(clock))
		const tx1 = lift1.transactionCode
		const tx2 = lift2.transactionCode
		const { node, store } = makeNode('settlement-service', {
			driver: { cid: pdCid, driver: payeeDecidesDriver() },
			signer,
			nodeId: 'settlement-service',
			clock,
			// The owned member present in each lift's topology (N1 in lift1, N2 in lift2) — never cached across lifts.
			selfIn: (ref) => Promise.resolve(ref.topology.members.find((m) => owned.has(m.address.key))?.address),
		})

		// Feed each payer's promise; payee-decides settles each lift in that single ingest's advance fixpoint
		// (promise → vote.commit), with no timers and no clock advance.
		await node.ingest({ liftRef: lift1, facts: [await signFact(ring, lift1, 'X1', { kind: 'promise', key: 'routine' })] })
		await node.ingest({ liftRef: lift2, facts: [await signFact(ring, lift2, 'X2', { kind: 'promise', key: 'routine' })] })

		expect(await node.outcome(tx1)).toBe('commit')
		expect(await node.outcome(tx2)).toBe('commit')

		// lift1's own facts are all signed under N1 (with a vote.commit); lift2's under N2 — never crossed.
		const own1 = (await store.getFacts(tx1)).filter((pf) => owned.has(pf.fact.signer))
		expect(own1.every((pf) => pf.fact.signer === ring.key('N1'))).toBe(true)
		expect(own1.some((pf) => pf.fact.kind === 'vote.commit')).toBe(true)
		const own2 = (await store.getFacts(tx2)).filter((pf) => owned.has(pf.fact.signer))
		expect(own2.every((pf) => pf.fact.signer === ring.key('N2'))).toBe(true)
		expect(own2.some((pf) => pf.fact.kind === 'vote.commit')).toBe(true)

		// The signer was invoked under the matching member key for each lift, and under neither for the other.
		const calls1 = signerCalls.filter((c) => c.tx === tx1)
		const calls2 = signerCalls.filter((c) => c.tx === tx2)
		expect(calls1.length).toBeGreaterThan(0)
		expect(calls2.length).toBeGreaterThan(0)
		expect(calls1.every((c) => c.signer === ring.key('N1'))).toBe(true)
		expect(calls2.every((c) => c.signer === ring.key('N2'))).toBe(true)
	})

	it('selfIn → undefined is relay-only even while the node HOLDS the driver: merges + reads, never signs/holds/releases', async () => {
		// The node holds the payee-decides driver AND a resource, but is not a member of this lift (selfIn
		// resolves undefined). ingest verifies + merges the complete settling set, advance hits the
		// selfKey === undefined relay-only short-circuit, so the node signs nothing, holds nothing, releases
		// nothing — yet can still READ the committed outcome off the merged facts.
		const ring = keyring([{ id: 'X' }, { id: 'Y', high: true }])
		const relayLift = liftRefFor(ring, [{ id: 'X' }, { id: 'Y', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'X', to: 'Y' }], { transactionCode: 'tx-relay' })
		const releases: string[] = []
		const relay = makeNode('relay', {
			driver: { cid: pdCid, driver: payeeDecidesDriver() },
			nodeId: 'relay',
			selfIn: () => Promise.resolve(undefined),
			resource: { promise: () => {}, release: (ctx) => { releases.push(ctx.outLinks[0]?.nonce ?? ctx.inLinks[0]?.nonce ?? '?') } },
		})
		const facts = [
			await signFact(ring, relayLift, 'X', { kind: 'promise', key: 'routine' }),
			await signFact(ring, relayLift, 'Y', { kind: 'promise', key: 'routine' }),
			await signFact(ring, relayLift, 'Y', { kind: 'vote.commit', key: 'routine' }),
		]
		await relay.node.ingest({ liftRef: relayLift, facts })

		expect(factsSigned(relay.traces)).toHaveLength(0)
		expect(releases).toEqual([])
		expect(relay.traces.filter((t) => t.type === 'tally-released')).toHaveLength(0)
		expect(await relay.store.getFacts('tx-relay')).toHaveLength(3)
		expect(await relay.node.outcome('tx-relay')).toBe('commit')
	})
})

/* ── start(...): the originator entry point ─────────────────────────────────────────────── */

describe('SettlementNode — start(...) refusals leave nothing stored', () => {
	const members: MemberSpec[] = [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }]
	const links: LinkSpec[] = [{ nonce: 'n0', from: 'A', to: 'B' }]

	function startInputs(clock: VirtualClock, over: Partial<UniQuery<unknown>> = {}): { plan: Plan<unknown, unknown>; query: UniQuery<unknown> } {
		const plan: Plan<unknown, unknown> = {
			members: members.map((m) => ({ types: m.types ?? ['P'], address: { key: ring2.key(m.id) } })),
			path: links.map((l) => ({ nonce: l.nonce, intents: {} })),
		}
		const query: UniQuery<unknown> = {
			target: { address: { key: ring2.key('B') } },
			sessionCode: generate(600_000, { now: clock.now() }),
			intents: {},
			maxDepth: members.length,
			method: DEFAULT_CONSENSUS_METHOD,
			ruleSet: pdCid,
			ruleSetValues: {},
			ttlMs: 600_000,
			...over,
		}
		return { plan, query }
	}

	it('no driver for the rule set: throws, nothing stored', async () => {
		const clock = new VirtualClock()
		const a = makeNode(keyA, { signer: ringSigner(ring2, 'A'), clock }) // empty registry: no driver for pdCid
		await expect(a.node.start(startInputs(clock))).rejects.toThrow(/no driver/)
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('the rule set does not resolve: throws, nothing stored', async () => {
		const clock = new VirtualClock()
		const syntheticCid = 'bafySyntheticUnresolvableRuleSetCID'
		// A driver is registered under the synthetic CID, but the catalog resolver cannot resolve it.
		const a = makeNode(keyA, { driver: { cid: syntheticCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A'), clock })
		await expect(a.node.start(startInputs(clock, { ruleSet: syntheticCid }))).rejects.toThrow(/does not resolve/)
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('a route-illegal value set is refused before any promise: throws, nothing stored', async () => {
		const clock = new VirtualClock()
		// 2 participants (A, B); the ladder's `2 × abandonNeed > size(participant)` needs 2×1=2 > 2 → false.
		const a = makeNode(keyA, { driver: { cid: ladderCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A'), clock })
		await expect(a.node.start(startInputs(clock, { ruleSet: ladderCid, ruleSetValues: { abandonNeed: 1 } }))).rejects.toThrow(/illegal|abandonNeed/i)
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('this node is not a member of the lift: throws, nothing stored', async () => {
		const clock = new VirtualClock()
		const a = makeNode(keyA, {
			driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A'), clock,
			selfIn: () => Promise.resolve(undefined),
		})
		await expect(a.node.start(startInputs(clock))).rejects.toThrow(/not a member/)
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('no routine key to sign our promise: throws, nothing stored', async () => {
		const clock = new VirtualClock()
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: trivialDriver }, signer: nullSigner, clock })
		await expect(a.node.start(startInputs(clock))).rejects.toThrow(/no routine key/)
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('a high rule set with no custodied high key: throws before any store write', async () => {
		const clock = new VirtualClock()
		// { abandonNeed: 2 } is route-legal for 2 participants (2×2 > 2, 2 ≤ 2), so the value gate
		// passes and the refusal is the missing high key: the plain ringSigner has no highPublicKey hook.
		const a = makeNode(keyA, { driver: { cid: ladderCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A'), clock })
		await expect(a.node.start(startInputs(clock, { ruleSet: ladderCid, ruleSetValues: { abandonNeed: 2 } }))).rejects.toThrow(/no high key/)
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('the resource gate refuses the originator promise (shouldPromise false): throws, nothing held, nothing stored', async () => {
		const clock = new VirtualClock()
		let held = 0
		const a = makeNode(keyA, {
			driver: { cid: pdCid, driver: trivialDriver },
			signer: ringSigner(ring2, 'A'),
			clock,
			resource: { shouldPromise: () => false, promise: () => { held++ }, release: () => {} },
		})
		await expect(a.node.start(startInputs(clock))).rejects.toThrow(/resource gate refused/)
		expect(held).toBe(0) // gate refused before the hold ran — the originator reserved nothing
		expect(await a.store.listLifts()).toHaveLength(0)
	})

	it('the resource hold throws on the originator promise: throws, nothing stored', async () => {
		const clock = new VirtualClock()
		const a = makeNode(keyA, {
			driver: { cid: pdCid, driver: trivialDriver },
			signer: ringSigner(ring2, 'A'),
			clock,
			resource: { promise: () => { throw new Error('cannot hold') }, release: () => {} },
		})
		await expect(a.node.start(startInputs(clock))).rejects.toThrow(/resource gate refused/)
		expect(await a.store.listLifts()).toHaveLength(0)
	})
})

describe('SettlementNode — start(...) seeds exactly one originator promise (no duplicate on advance)', () => {
	it('start signs the originator promise once; the ensuing advances never add a second', async () => {
		const clock = new VirtualClock()
		const members: MemberSpec[] = [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }]
		const links: LinkSpec[] = [{ nonce: 'n0', from: 'A', to: 'B' }]
		const plan: Plan<unknown, unknown> = {
			members: members.map((m) => ({ types: m.types ?? ['P'], address: { key: ring2.key(m.id) } })),
			path: links.map((l) => ({ nonce: l.nonce, intents: {} })),
		}
		const query: UniQuery<unknown> = {
			target: { address: { key: ring2.key('B') } },
			sessionCode: generate(600_000, { now: clock.now() }),
			intents: {}, maxDepth: 2, method: DEFAULT_CONSENSUS_METHOD, ruleSet: pdCid, ruleSetValues: {}, ttlMs: 600_000,
		}
		// payeeDecidesDriver re-proposes the originator's own promise every advance; the already-held skip prevents a second.
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: payeeDecidesDriver() }, signer: ringSigner(ring2, 'A'), clock })
		const liftRef = await a.node.start({ plan, query })
		const tx = liftRef.transactionCode
		await a.node.advance(tx)
		await a.node.advance(tx)
		const promisesByA = (await a.store.getFacts(tx)).filter((pf) => pf.fact.kind === 'promise' && pf.fact.signer === keyA)
		expect(promisesByA).toHaveLength(1)
	})

	it('payee-originator: start seeds the promise once; the ensuing advance signs its own vote.commit once too', async () => {
		const clock = new VirtualClock()
		// Self-pay circular 2-party lift: A ─n0▶ B ─n1▶ A. A is payer AND payee (['P','V']) — the
		// interaction the plain payer-originator case above cannot exercise: `start` seeds A's promise
		// through the explicit-sign path, but A's own `vote.commit` is still PROPOSED by the driver and
		// gated normally (through `consensusGatePasses`'s `shouldCommit` face) on the ensuing `advance` —
		// only the promise has a separate seed-at-start path.
		const members: MemberSpec[] = [{ id: 'A', types: ['P', 'V'] }, { id: 'B' }]
		const links: LinkSpec[] = [
			{ nonce: 'n0', from: 'A', to: 'B' },
			{ nonce: 'n1', from: 'B', to: 'A' },
		]
		const plan: Plan<unknown, unknown> = {
			members: members.map((m) => ({ types: m.types ?? ['P'], address: { key: ring2.key(m.id) } })),
			path: links.map((l) => ({ nonce: l.nonce, intents: {} })),
		}
		const query: UniQuery<unknown> = {
			target: { address: { key: ring2.key('A') } },
			sessionCode: generate(600_000, { now: clock.now() }),
			intents: {}, maxDepth: members.length, method: DEFAULT_CONSENSUS_METHOD, ruleSet: pdCid, ruleSetValues: {}, ttlMs: 600_000,
		}
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: payeeDecidesDriver() }, signer: ringSigner(ring2, 'A'), clock })
		const liftRef = await a.node.start({ plan, query })
		const tx = liftRef.transactionCode

		// Hand-ingest B's promise so the participant set completes and A's payee-decides driver can commit.
		await a.node.ingest({ liftRef, facts: [await signFact(ring2, liftRef, 'B', { kind: 'promise', key: 'routine' })] })
		await a.node.advance(tx)
		await a.node.advance(tx) // re-run: neither fact should duplicate

		const facts = await a.store.getFacts(tx)
		expect(facts.filter((pf) => pf.fact.kind === 'promise' && pf.fact.signer === keyA)).toHaveLength(1)
		expect(facts.filter((pf) => pf.fact.kind === 'vote.commit' && pf.fact.signer === keyA)).toHaveLength(1)
	})

	it('under a high rule set, start seeds exactly the promise + the routine-signed high-key pledge naming the custodied key', async () => {
		const clock = new VirtualClock()
		const plan: Plan<unknown, unknown> = {
			members: [
				{ types: ['P'], address: { key: keyA } },
				{ types: ['P', 'V'], address: { key: keyB } },
			],
			path: [{ nonce: 'n0', intents: {} }],
		}
		const query: UniQuery<unknown> = {
			target: { address: { key: keyB } },
			sessionCode: generate(600_000, { now: clock.now() }),
			intents: {}, maxDepth: 2, method: DEFAULT_CONSENSUS_METHOD, ruleSet: ladderCid, ruleSetValues: { abandonNeed: 2 }, ttlMs: 600_000,
		}
		const someKey = bytesToBase64url(makeSigner().publicKey)
		const a = makeNode(keyA, {
			driver: { cid: ladderCid, driver: trivialDriver },
			signer: { ...ringSigner(ring2, 'A'), highPublicKey: () => Promise.resolve(someKey) },
			clock,
		})
		const liftRef = await a.node.start({ plan, query })
		const facts = await a.store.getFacts(liftRef.transactionCode)
		expect(facts.map((pf) => pf.fact.kind).sort()).toEqual(['high-key', 'promise'])
		expect(facts.find((pf) => pf.fact.kind === 'high-key')!.fact).toEqual({ kind: 'high-key', signer: keyA, key: 'routine', highKey: someKey })
	})
})

/* ── abort(...): the originator withdraws a lift it started ──────────────────────────────── */

describe('SettlementNode — abort(...) guards', () => {
	/** A self-pay circular 2-party lift A ─n0▶ B ─n1▶ A: payer === payee === A (the sole voter). */
	function selfPayLift(transactionCode: string): LiftRef {
		return liftRefFor(
			ring2,
			[{ id: 'A', types: ['P', 'V'] }, { id: 'B' }],
			[{ nonce: 'n0', from: 'A', to: 'B' }, { nonce: 'n1', from: 'B', to: 'A' }],
			{ transactionCode },
		)
	}

	it('unknown: a transaction we never saw returns unknown, never throws', async () => {
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A') })
		expect(await a.node.abort('never-seen')).toBe('unknown')
	})

	it('not-originator: a non-payer member, and a relay-only node, both return not-originator', async () => {
		// B is the payee of the linear 2-party lift, not the payer — abort is the payer/originator's action.
		const b = makeNode(keyB, { driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'B') })
		await b.node.ingest({ liftRef: liftRef2, facts: [await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })] })
		expect(await b.node.abort('tx-1')).toBe('not-originator')

		// A relay-only node (selfIn → undefined) is likewise not the originator.
		const relay = makeNode('relay', { driver: { cid: pdCid, driver: trivialDriver }, selfIn: () => Promise.resolve(undefined) })
		await relay.node.ingest({ liftRef: liftRef2, facts: [await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' })] })
		expect(await relay.node.abort('tx-1')).toBe('not-originator')
	})

	it('already-decided: a committed lift is too late to abort', async () => {
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A') })
		await a.node.ingest({
			liftRef: liftRef2,
			facts: [
				await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ring2, liftRef2, 'B', { kind: 'promise', key: 'routine' }),
				await signFact(ring2, liftRef2, 'B', { kind: 'vote.commit', key: 'routine' }),
			],
		})
		expect(await a.node.outcome('tx-1')).toBe('commit')
		expect(await a.node.abort('tx-1')).toBe('already-decided')
	})

	it('already-aborted: the payer’s vote.void already in the set (inert on a linear lift) is an idempotent no-op', async () => {
		// Hand-ingest A's authentic (but inert — A is not the payee) vote.void on the linear 2-party lift,
		// so the outcome stays null yet the withdrawal fact is already present when abort re-forms it.
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A') })
		await a.node.ingest({
			liftRef: liftRef2,
			facts: [
				await signFact(ring2, liftRef2, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ring2, liftRef2, 'A', { kind: 'vote.void', key: 'routine' }),
			],
		})
		expect(await a.node.outcome('tx-1')).toBeNull() // A's vote.void is inert here (the payee is B)
		expect(await a.node.abort('tx-1')).toBe('already-aborted')
	})

	it('no-withdrawal: an effective abort with no routine key to sign stores nothing', async () => {
		// Self-pay circular lift: A's vote.void WOULD void it (A is payer === payee), but the node holds no
		// key, so the sign fails cleanly and nothing is stored.
		const selfPay = selfPayLift('tx-selfpay')
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: trivialDriver }, signer: nullSigner })
		await a.node.ingest({ liftRef: selfPay, facts: [await signFact(ring2, selfPay, 'A', { kind: 'promise', key: 'routine' })] })
		expect(await a.node.outcome('tx-selfpay')).toBeNull()
		expect(await a.node.abort('tx-selfpay')).toBe('no-withdrawal')
		expect((await a.store.getFacts('tx-selfpay')).some((pf) => pf.fact.kind === 'vote.void')).toBe(false)
	})

	it('aborted: a self-pay circular lift the payer started voids on its vote.void', async () => {
		const selfPay = selfPayLift('tx-selfpay2')
		const a = makeNode(keyA, { driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'A') })
		await a.node.ingest({ liftRef: selfPay, facts: [await signFact(ring2, selfPay, 'A', { kind: 'promise', key: 'routine' })] })
		expect(await a.node.abort('tx-selfpay2')).toBe('aborted')
		expect(await a.node.outcome('tx-selfpay2')).toBe('void')
		expect((await a.store.getFacts('tx-selfpay2')).filter((pf) => pf.fact.kind === 'vote.void' && pf.fact.signer === keyA)).toHaveLength(1)
	})
})

describe('SettlementNode — per-lift serialization and dispose', () => {
	/** A store whose every operation first crosses a real macrotask — the shape of a durable store doing
	 *  I/O, under which two calls for one lift genuinely interleave (the memory store settles in microtasks). */
	function slowStore(): SettlementStore {
		const inner = new MemorySettlementStore()
		const hop = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
		return new Proxy(inner, {
			get(target, prop, receiver) {
				const value = Reflect.get(target, prop, receiver) as unknown
				if (typeof value !== 'function') {
					return value
				}
				return async (...args: unknown[]) => {
					await hop()
					return (value as (...a: unknown[]) => unknown).apply(target, args)
				}
			},
		})
	}

	function recordingResource(): { resource: TrxParticipantResource<unknown, unknown>; promises: number; releases: number } {
		const counts = { promises: 0, releases: 0 }
		return Object.assign(counts, {
			resource: {
				promise: () => { counts.promises++ },
				release: () => { counts.releases++ },
			},
		})
	}

	const promiseDriver = proposing((self) => [{ fact: { kind: 'promise', signer: self, key: 'routine' }, keyClass: 'routine', human: false }])
	const liftFor = (clock: VirtualClock) =>
		liftRefFor(ring2, [{ id: 'A' }, { id: 'B', types: ['P', 'V'] }], [{ nonce: 'n0', from: 'A', to: 'B' }], liveCodes(clock))

	it('two concurrent advances (driver timer + host nudge) hold our promise once', async () => {
		const clock = new VirtualClock()
		const liftRef = liftFor(clock)
		const store = slowStore()
		await store.saveLiftRef(liftRef)
		const rec = recordingResource()
		const b = makeNode(keyB, { store, clock, driver: { cid: pdCid, driver: promiseDriver }, signer: ringSigner(ring2, 'B'), resource: rec.resource })
		await Promise.all([b.node.advance(liftRef.transactionCode), b.node.advance(liftRef.transactionCode)])
		expect(rec.promises).toBe(1)
	})

	it('two concurrent advances over a committed lift release our tally once', async () => {
		const clock = new VirtualClock()
		const liftRef = liftFor(clock)
		const store = slowStore()
		await store.saveLiftRef(liftRef)
		await store.saveFacts(liftRef.transactionCode, mergeProofFacts([], [
			await signFact(ring2, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring2, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring2, liftRef, 'B', { kind: 'vote.commit', key: 'routine' }),
		]))
		const rec = recordingResource()
		const b = makeNode(keyB, { store, clock, driver: { cid: pdCid, driver: trivialDriver }, signer: ringSigner(ring2, 'B'), resource: rec.resource })
		await Promise.all([b.node.advance(liftRef.transactionCode), b.node.advance(liftRef.transactionCode)])
		expect(rec.releases).toBe(1)
	})

	it('a node disposed while a recovery pull is in flight acts on nothing the late reply brings', async () => {
		const clock = new VirtualClock()
		const liftRef = liftFor(clock)
		const store = new MemorySettlementStore()
		await store.saveLiftRef(liftRef)
		const rec = recordingResource()
		let fetched!: () => void
		const fetchStarted = new Promise<void>((resolve) => { fetched = resolve })
		let reply!: (delivery: { liftRef: LiftRef; facts: ProofFact[] }) => void
		const fetchFacts: FetchFactsFunc = () => {
			fetched()
			return new Promise((resolve) => { reply = resolve })
		}
		const b = makeNode(keyB, { store, clock, fetchFacts, driver: { cid: pdCid, driver: promiseDriver }, signer: ringSigner(ring2, 'B'), resource: rec.resource })
		const tick = b.node.onRecoveryTick(liftRef.transactionCode)
		await fetchStarted
		b.node.dispose()
		reply({ liftRef, facts: [await signFact(ring2, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await tick
		expect(rec.promises).toBe(0)
		expect(clock.pendingTimers).toBe(0)
	})

	/** A memory store whose next `saveFacts` for `tx`, once `hold()` is called, stops until `release()`. */
	function holdNextSave(tx: string): { store: SettlementStore; hold: () => void; reached: Promise<void>; release: () => void } {
		const store = new MemorySettlementStore()
		const save = store.saveFacts.bind(store)
		let armed = false
		let reach!: () => void
		let release!: () => void
		const reached = new Promise<void>((resolve) => { reach = resolve })
		const released = new Promise<void>((resolve) => { release = resolve })
		store.saveFacts = async (code, facts) => {
			if (armed && code === tx) {
				armed = false
				reach()
				await released
			}
			return save(code, facts)
		}
		return { store, hold: () => { armed = true }, reached, release }
	}

	it('standDown(X) waits for X’s running step and the push it owes, then leaves X inert and Y untouched', async () => {
		const clock = new VirtualClock()
		const liftX = liftFor(clock)
		const liftY = liftFor(clock)
		const txX = liftX.transactionCode
		const txY = liftY.transactionCode
		const held = holdNextSave(txX)
		const a = makeNode(keyA)
		const driver = proposing(
			(self) => [{ fact: { kind: 'promise', signer: self, key: 'routine' }, keyClass: 'routine', human: false }],
			[{ tag: 'deadline', atMs: clock.now() + 60_000 }],
		)
		const b = makeNode(keyB, { store: held.store, clock, driver: { cid: pdCid, driver }, signer: ringSigner(ring2, 'B'), peers: new Map([[keyA, a.node]]) })
		await b.node.ingest({ liftRef: liftX, facts: [] })
		await b.node.ingest({ liftRef: liftY, facts: [] })
		expect(clock.pendingTimers).toBe(4) // per lift: the driver deadline + the recovery timer

		// X's lane step is held mid-save when standDown lands.
		held.hold()
		const delivering = b.node.ingest({ liftRef: liftX, facts: [await signFact(ring2, liftX, 'A', { kind: 'promise', key: 'routine' })] })
		await held.reached
		let stoodDown = false
		const standingDown = b.node.standDown(txX).then(() => { stoodDown = true })
		expect(clock.pendingTimers).toBe(2) // X's timers cancelled at once
		await new Promise((resolve) => setTimeout(resolve, 0))
		expect(stoodDown).toBe(false)
		held.release()
		await standingDown
		// The owed push has reached A: A's own promise came back to it only in B's push.
		expect((await a.store.getFacts(txX)).some((pf) => pf.fact.signer === keyA)).toBe(true)
		await delivering
		expect(clock.pendingTimers).toBe(2) // the held step, finishing after the mark, armed nothing for X

		// X is inert: a fresh delivery traces and stores nothing, abort throws.
		const tracesBefore = b.traces.length
		const factsBefore = await factsJson(b.store, txX)
		const late = await b.node.ingest({ liftRef: liftX, facts: [await signFact(ring2, liftX, 'A', { kind: 'vote.void', key: 'routine' })] })
		expect(late.facts).toHaveLength(0)
		expect(b.traces.length).toBe(tracesBefore)
		expect(await factsJson(b.store, txX)).toBe(factsBefore)
		await expect(b.node.abort(txX)).rejects.toThrow('stood down')

		// Y still acts: its delivery is merged and relayed to A.
		await b.node.ingest({ liftRef: liftY, facts: [await signFact(ring2, liftY, 'A', { kind: 'promise', key: 'routine' })] })
		expect((await a.store.getFacts(txY)).some((pf) => pf.fact.signer === keyA)).toBe(true)

		// resume(X) re-arms X's two timers — so the two left armed above were Y's.
		await b.node.resume(txX)
		expect(clock.pendingTimers).toBe(4)
	})
})
