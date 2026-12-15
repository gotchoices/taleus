import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToBase64url } from '../base64url.js'
import type { Signer, Verifier } from '../crypto.js'
import { VirtualClock } from '../testing/clock.js'
import { generate } from '../session-code.js'
import type { TraceEvent } from '../trace.js'
import { DEFAULT_CONSENSUS_METHOD, type MemberType } from '../discovery/types.js'
import type { TrxLink } from '../consensus/types.js'
import type { TrxParticipantResource } from '../consensus/resource.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import type { KeyClass, SignedFact } from '../ruleset/facts.js'
import { payeeDecidesRuleSet, escalationLadderRuleSet, repairableReleaseRuleSet } from '../ruleset/catalog.js'
import { cidOf } from '../ruleset/encode.js'
import { catalogResolver } from '../ruleset/resolver.js'
import { liftOutcome, type LiftContext } from '../ruleset/evaluator.js'
import type { Driver, SignRequest } from './driver.js'
import { MapDriverRegistry } from './registry.js'
import { MemorySettlementStore } from './store.js'
import { SettlementNode } from './node.js'
import { payeeDecidesDriver } from './drivers/payee-decides.js'
import { escalationLadderDriver } from './drivers/escalation-ladder.js'
import { repairableReleaseDriver } from './drivers/repairable-release.js'

/**
 * The network-level acceptance proof the 13.862 spec demanded (ticket 13.8621): a small network of
 * {@link SettlementNode}s running a *trivial* reference driver over the real `payee-decides` rule set
 * commits and voids correctly, settles the SAME way whatever order messages arrive in, and closes a
 * stuck lift on a deadline. Everything here is real — real ed25519 keys and signatures, real session
 * codes (so the expiry/margin gates and recovery scheduling are live), the real evaluator read-outs,
 * and the production ingest/merge/push/advance/release/recovery machinery. Only two things are
 * test-local: the reference driver (deliberately the simplest rule that exercises promise → vote →
 * release) and the transport, which is `node.test.ts`'s peers-map wired onto ONE shared
 * {@link VirtualClock} so pushes carry a per-link latency and genuinely interleave.
 *
 * Harness decision (see the ticket + the prereq handoff): `testing/network.ts` wires discovery +
 * consensus and has NO SettlementNode plumbing; extending it is out of scope. The faithful cheap
 * equivalent of "over InMemoryNetwork + VirtualClock" is this peers-map + one VirtualClock, delivering
 * each push through `clock.setTimer` fire-and-forget (the `makeUpdatePeer` shape in
 * `network.ts:759-797`: schedule on the clock, never await the neighbour inline). Order-independence is
 * additionally proven by permuting direct `ingest` orders on fresh nodes (the `node.test.ts`
 * convergence pattern, now asserting the release side-effects too).
 *
 * The keyring / `liftRefFor` / `signFact` fixtures are LIFTED from `node.test.ts` (they are not
 * exported from it); the duplication is test-fixture only and is the path the ticket sanctions
 * ("import or lift them") over re-pointing `node.test.ts`'s imports and risking its passing suite.
 *
 * The lower describe blocks drive the THREE driver-backed rule sets a reference node accepts by
 * default — `payee-decides` (A, empty values), `escalation-ladder` (B, `{ abandonNeed: 2 }`) and
 * `repairable-release` (C, `{ expiry, step, deliveryBound }`) — through their PRODUCTION drivers
 * (not the reference driver), proving each threads its non-default `ruleSetValues` onto the stored
 * lift core, settles, and releases. These cases are still promise → settlement at the settlement-node
 * layer — no route discovery, exactly like the rest of the file. A node that does not accept the
 * proposed rule set (an empty registry: no driver for the CID) is a clean relay-only
 * (`driver-missing`) non-participation — it merges and relays facts but never signs, holds or
 * releases, and it is NEVER a void (a required endpoint's refusal just leaves the lift undecided).
 */

/* ── fixtures (lifted from node.test.ts): verifier, keyring, lift builder, signer ─────────── */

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
	/** Default `['P']`; the payee is `['P', 'V']` (it votes). */
	types?: MemberType[]
}

/** One directed link, by member label: `nonce: from → to`. */
interface LinkSpec {
	nonce: string
	from: string
	to: string
}

const pdCid = cidOf(payeeDecidesRuleSet)
const ladderCid = cidOf(escalationLadderRuleSet)
const repairCid = cidOf(repairableReleaseRuleSet)

/** A self-consistent LiftRef with a REAL linked topology. Codes are overridden with live ones per test. */
function liftRefFor(ring: Ring, members: MemberSpec[], links: LinkSpec[], overrides: Partial<LiftRef> = {}): LiftRef {
	const linkMap: Record<string, TrxLink<unknown>> = {}
	for (const link of links) {
		linkMap[link.nonce] = { source: ring.key(link.from), target: ring.key(link.to), intents: {} }
	}
	return {
		transactionCode: 'tx-1',
		sessionCode: 'sc-1',
		topology: {
			members: members.map((m) => ({ types: m.types ?? ['P'], address: { key: ring.key(m.id) } })),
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
	return { fact: full, sig }
}

/** Mint live transaction + session codes anchored at the clock's current `now`, so expiry gates pass. */
const TTL_MS = 600_000
function liveCodes(clock: VirtualClock, ttlMs: number = TTL_MS): { transactionCode: string; sessionCode: string } {
	return {
		transactionCode: generate(ttlMs, { now: clock.now() }),
		sessionCode: generate(ttlMs, { now: clock.now() }),
	}
}

/* ── the reference driver (the trivial rule under test) ───────────────────────────────────── */

/** A routine fact WE propose to sign (`fact.key` equals `keyClass`, never human). */
function proposeSign(kind: string, signer: string): SignRequest {
	return { fact: { kind, signer, key: 'routine' }, keyClass: 'routine', human: false }
}

/**
 * The reference settlement policy for `payee-decides`, parameterised by what the payee does:
 *   - `'commit'`  — vote commit once EVERY participant has promised (the happy path).
 *   - `'void'`    — vote void as soon as we see the lift (the explicit-void path).
 *   - `{ deadlineAtMs }` — arm one `deadline` timer and vote void once `now >= deadlineAtMs` AND the
 *     outcome is still undecided (the deadline close of a stuck lift; NOT gated on promise completeness).
 * Every participant (payee included) promises once, when unpromised. Pure and non-throwing, per the
 * `Driver` contract: it reads only the evaluator's view and proposes — the node signs.
 */
type PayeeStrategy = 'commit' | 'void' | { deadlineAtMs: number }

function referenceDriver(strategy: PayeeStrategy = 'commit'): Driver<unknown, unknown> {
	const has = (ctx: LiftContext, kind: string, signer: string): boolean =>
		ctx.facts.some((f) => f.kind === kind && f.signer === signer)
	return {
		advance: (view) => {
			const { ctx, self, now } = view
			const reqs: SignRequest[] = []
			if (ctx.participants.includes(self) && !has(ctx, 'promise', self)) {
				reqs.push(proposeSign('promise', self))
			}
			if (self === ctx.payee && !has(ctx, 'vote.commit', self) && !has(ctx, 'vote.void', self)) {
				if (strategy === 'commit') {
					if (ctx.participants.every((p) => has(ctx, 'promise', p))) {
						reqs.push(proposeSign('vote.commit', self))
					}
				} else if (strategy === 'void') {
					reqs.push(proposeSign('vote.void', self))
				} else if (now >= strategy.deadlineAtMs && liftOutcome(ctx) === null) {
					reqs.push(proposeSign('vote.void', self))
				}
			}
			return reqs
		},
		timers: (view) =>
			typeof strategy === 'object' && view.self === view.ctx.payee ? [{ tag: 'deadline', atMs: strategy.deadlineAtMs }] : [],
	}
}

/** A driver that signs nothing and arms nothing (a participant that never promises; still relays + releases). */
const silentDriver: Driver<unknown, unknown> = { advance: () => [], timers: () => [] }

/* ── the clocked peers-map network harness ────────────────────────────────────────────────── */

/** A per-link push latency, so deliveries genuinely interleave on the shared clock. */
const LATENCY_MS = 100

interface NodeSpec {
	/** The driver to register under the lift's rule set; omitted → empty registry (relay-only). */
	driver?: Driver<unknown, unknown>
	/** Peers' pushes TO this node are silently not delivered (a down inbound link); it may still pull. */
	dropInbound?: boolean
	/** Wire `fetchFacts` to peers' `serveFacts` (so the recovery loop can pull). */
	fetchFromPeers?: boolean
}

interface NetNode {
	label: string
	key: string
	node: SettlementNode<unknown, unknown>
	store: MemorySettlementStore
	traces: TraceEvent[]
	/** Each `release` hook call, in call order: which tally and whether it committed (success). */
	releases: { tally: string; success: boolean }[]
}

interface Net {
	clock: VirtualClock
	nodes: Map<string, NetNode>
}

/**
 * Build a network of settlement nodes over one shared {@link VirtualClock}: each node's `updateFacts`
 * schedules the delivery on the clock with {@link LATENCY_MS} latency and resolves immediately
 * (fire-and-forget — it never awaits the neighbour's `ingest`, exactly as `network.ts`'s consensus
 * transport does). A `release` hook records every per-tally release so the side-effects can be asserted.
 */
function buildNet(ring: Ring, liftRef: LiftRef, labels: string[], specs: Record<string, NodeSpec> = {}): Net {
	const clock = new VirtualClock()
	const peers = new Map<string, SettlementNode<unknown, unknown>>()
	const nodes = new Map<string, NetNode>()
	const dropped = new Set<string>()
	for (const label of labels) {
		if (specs[label]?.dropInbound) {
			dropped.add(ring.key(label))
		}
	}
	for (const label of labels) {
		const spec = specs[label] ?? {}
		const key = ring.key(label)
		const self = { key }
		const store = new MemorySettlementStore()
		const traces: TraceEvent[] = []
		const releases: { tally: string; success: boolean }[] = []
		const registry = new MapDriverRegistry<unknown, unknown>()
		if (spec.driver) {
			registry.register(liftRef.ruleSet, spec.driver)
		}
		const resource: TrxParticipantResource<unknown, unknown> = {
			promise: () => {},
			release: (ctx) => {
				const tally = ctx.outLinks[0]?.nonce ?? ctx.inLinks[0]?.nonce ?? '?'
				releases.push({ tally, success: ctx.success })
			},
		}
		const node = new SettlementNode<unknown, unknown>({
			self,
			signer: {
				// A real FactSigner over the ring: signs its own member's facts, undefined for a key it lacks.
				sign: async (ref, fact, keyClass) => {
					let signer: Signer
					try {
						signer = ring.signerFor(label, keyClass)
					} catch {
						return undefined
					}
					return { fact, sig: bytesToBase64url(await signer.sign(proofFactPreimage(ref, fact))) }
				},
			},
			verifier,
			store,
			updateFacts: (delivery, to) => {
				if (!dropped.has(to.key)) {
					const peer = peers.get(to.key)
					if (peer) {
						// Fire-and-forget: schedule on the clock, resolve now, never await the neighbour inline.
						clock.setTimer(() => {
							void peer.ingest(delivery, self).then(
								() => {},
								() => {}, // a receiver-side throw is the neighbour's to log; never propagated to the sender
							)
						}, LATENCY_MS)
					}
				}
				return Promise.resolve()
			},
			...(spec.fetchFromPeers
				? {
						fetchFacts: (transactionCode, from) => {
							const peer = peers.get(from.key)
							return peer ? peer.serveFacts(transactionCode) : Promise.resolve(undefined)
						},
					}
				: {}),
			clock,
			registry,
			resolver: catalogResolver(),
			resource,
			trace: (event) => {
				traces.push(event)
			},
		})
		peers.set(key, node)
		nodes.set(label, { label, key, node, store, traces, releases })
	}
	return { clock, nodes }
}

/* ── small read helpers ───────────────────────────────────────────────────────────────────── */

function tracesOfType<T extends TraceEvent['type']>(traces: TraceEvent[], type: T): Extract<TraceEvent, { type: T }>[] {
	return traces.filter((event): event is Extract<TraceEvent, { type: T }> => event.type === type)
}

const factsJson = async (node: NetNode, tx: string): Promise<string> => JSON.stringify(await node.store.getFacts(tx))

/** Releases recorded by a node, sorted by tally so assertions do not depend on release order. */
const sortedReleases = (node: NetNode): { tally: string; success: boolean }[] =>
	[...node.releases].sort((a, b) => (a.tally < b.tally ? -1 : a.tally > b.tally ? 1 : 0))

/** The immutable lift core a node actually stored — the value-threading regression reads `ruleSet` + `ruleSetValues` off this. */
const storedCore = async (node: NetNode, tx: string): Promise<LiftRef> => (await node.store.getLiftRef(tx))!

/** The kinds this node auto-signed (the e2e harness captures traces, not the driver suites' `signed` arrays). */
const signedKinds = (node: NetNode): string[] => tracesOfType(node.traces, 'fact-signed').map((t) => t.kind)

/** The human-step kinds this node surfaced to a person (never auto-signed). */
const offeredKinds = (node: NetNode): string[] => tracesOfType(node.traces, 'human-step-offered').map((t) => t.kind)

/* ── the 3-party linear lift: A ──n0──▶ B ──n1──▶ C (payee = C, the sole voter) ───────────── */

const ring3 = keyring([{ id: 'A' }, { id: 'B' }, { id: 'C', high: true }])
const linearMembers: MemberSpec[] = [{ id: 'A' }, { id: 'B' }, { id: 'C', types: ['P', 'V'] }]
const linearLinks: LinkSpec[] = [
	{ nonce: 'n0', from: 'A', to: 'B' },
	{ nonce: 'n1', from: 'B', to: 'C' },
]

describe('SettlementNode e2e — happy path commits (3-party linear lift)', () => {
	it('every node reads commit, every moving tally releases success exactly once, stores are byte-identical, timers drain', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		// A fresh lift core with live codes, seeded on the originator with its own first fact.
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}

		// Every tally a node sits on moved and released success exactly once (A: n0; B: n0 + n1; C: n1).
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('moves')
		expect(await b.store.getReleaseDecision(tx, 'n0')).toBe('moves')
		expect(await b.store.getReleaseDecision(tx, 'n1')).toBe('moves')
		expect(await c.store.getReleaseDecision(tx, 'n1')).toBe('moves')

		// tally-released traces mirror the hook calls (one per moving tally per node), all success.
		expect(tracesOfType(b.traces, 'tally-released').map((t) => ({ tally: t.tally, effect: t.effect }))).toEqual(
			expect.arrayContaining([
				{ tally: 'n0', effect: 'moves' },
				{ tally: 'n1', effect: 'moves' },
			]),
		)

		// Byte-identical stores: the four facts (3 promises + the payee's commit) converge everywhere.
		expect(await a.store.getFacts(tx)).toHaveLength(4)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(await factsJson(c, tx)).toBe(await factsJson(a, tx))

		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — void path (the payee votes void)', () => {
	it('every node reads void and releases failure; no late-veto conflict', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('void') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('void')
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(await c.store.getReleaseDecision(tx, 'n1')).toBe('none')
		// A void outcome never re-reads to a moving value, so no tally-release-conflict fires anywhere.
		for (const n of [a, b, c]) {
			expect(tracesOfType(n.traces, 'tally-release-conflict')).toHaveLength(0)
		}
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — deadline void on an incomplete promise set', () => {
	it('one participant never promises; past the driver deadline the payee votes void and all settle void', async () => {
		const deadlineAtMs = 50_000
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') }, // promises
			B: { driver: silentDriver }, // never promises — still relays, still releases
			C: { driver: referenceDriver({ deadlineAtMs }) }, // promises; votes void only at the deadline
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })

		// Before the deadline: promises have diffused but B never promised, so commit is impossible and
		// the lift is undecided — nothing has released (the void path is NOT gated on promise completeness).
		await net.clock.advance(deadlineAtMs - 10_000)
		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull()
			expect(n.releases).toEqual([])
		}

		// Past the deadline the payee's timer fires, it signs vote.void, and everyone settles void.
		await net.clock.runUntilIdle()
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('void')
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])

		// The payee signed its own void; the final set carries NO promise from B (the incomplete set).
		expect(tracesOfType(c.traces, 'fact-signed').some((t) => t.kind === 'vote.void')).toBe(true)
		const finalKinds = (await c.store.getFacts(tx)).map((pf) => `${pf.fact.kind}@${pf.fact.signer}`)
		expect(finalKinds).not.toContain(`promise@${ring3.key('B')}`)
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — order-independence (permuted ingest on fresh nodes)', () => {
	it('feeding the settled fact set in every permutation yields the same outcome, releases, and byte-identical store', async () => {
		// First settle the happy-path net to obtain the real final merged fact set.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()
		const finalFacts = [...(await net.nodes.get('B')!.store.getFacts(tx))]
		expect(finalFacts).toHaveLength(4)

		// Feed those facts, as singleton deliveries, to a fresh node (member B, on both tallies) in EVERY
		// order. The merge is convergent, so the store bytes and the per-tally release effects must match.
		const permutations = <T>(items: readonly T[]): T[][] => {
			if (items.length <= 1) {
				return [items.slice()]
			}
			const out: T[][] = []
			items.forEach((item, i) => {
				for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) {
					out.push([item, ...rest])
				}
			})
			return out
		}

		let reference: string | undefined
		for (const order of permutations(finalFacts)) {
			const fresh = buildNet(ring3, liftRef, ['B'], { B: { driver: silentDriver } })
			const b = fresh.nodes.get('B')!
			for (const pf of order) {
				await b.node.ingest({ liftRef, facts: [pf] })
			}
			expect(await b.node.outcome(tx)).toBe('commit')
			expect(sortedReleases(b)).toEqual([
				{ tally: 'n0', success: true },
				{ tally: 'n1', success: true },
			])
			expect(await b.store.getReleaseDecision(tx, 'n0')).toBe('moves')
			expect(await b.store.getReleaseDecision(tx, 'n1')).toBe('moves')
			// A settled node clears its own recovery timer — no permutation leaves work armed.
			expect(fresh.clock.pendingTimers).toBe(0)
			const bytes = await factsJson(b, tx)
			if (reference === undefined) {
				reference = bytes
			}
			expect(bytes).toBe(reference)
		}
	})
})

/* ── the circular lift: A ──n0──▶ B ──n1──▶ C ──n2──▶ A (payer = payee = origin A) ────────── */

describe('SettlementNode e2e — circular lift (each member on two tallies)', () => {
	it('every member releases both of its tallies independently with their own effects — not one flag', async () => {
		const ringC = keyring([{ id: 'A', high: true }, { id: 'B' }, { id: 'C' }])
		const members: MemberSpec[] = [{ id: 'A', types: ['P', 'V'] }, { id: 'B' }, { id: 'C' }]
		const links: LinkSpec[] = [
			{ nonce: 'n0', from: 'A', to: 'B' },
			{ nonce: 'n1', from: 'B', to: 'C' },
			{ nonce: 'n2', from: 'C', to: 'A' },
		]
		const net = buildNet(ringC, liftRefFor(ringC, members, links), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ringC, members, links, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ringC, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		// Two independent releases per member, each on its own tally, each moving — no per-transaction flag.
		expect(sortedReleases(a)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n2', success: true },
		])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([
			{ tally: 'n1', success: true },
			{ tally: 'n2', success: true },
		])
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('moves')
		expect(await a.store.getReleaseDecision(tx, 'n2')).toBe('moves')
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(await factsJson(c, tx)).toBe(await factsJson(a, tx))
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — recovery liveness (inbound dropped, settles by pulling)', () => {
	it('a node that never receives pushes recovers via its pull, settles, releases, and clears its timer', async () => {
		// A's inbound pushes are dropped, but it may pull; B + C settle without it, then A recovers past expiry.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit'), dropInbound: true, fetchFromPeers: true },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)

		await a.node.ingest({ liftRef, facts: [promiseA] })

		// Before the recovery window: B + C settle commit; A is stuck with only its own promise.
		await net.clock.advance(1_000)
		expect(await b.node.outcome(tx)).toBe('commit')
		expect(await c.node.outcome(tx)).toBe('commit')
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBeUndefined()
		expect(await a.node.outcome(tx)).toBeNull()

		// Past expiry + SKEW_GRACE_MS the recovery tick fires: A pulls B's full set, settles, and releases.
		await net.clock.runUntilIdle()
		expect(await a.node.outcome(tx)).toBe('commit')
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('moves')
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(tracesOfType(a.traces, 'facts-pulled').some((t) => t.ok)).toBe(true)
		expect(tracesOfType(a.traces, 'recovery-abandoned')).toHaveLength(0)
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — a no-driver middle node relays (the others settle through it)', () => {
	it('an empty-registry relay forwards facts but never signs, holds or releases; the endpoints settle', async () => {
		// Topology has no physical addresses, so A and C reach each other ONLY through B (their link partner).
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: {}, // empty registry: relay-only
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		// B holds no settlement driver so it will never promise; seed its promise (pre-signed) so commit can form.
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		const promiseB = await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA, promiseB] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		// The endpoints settled commit, each releasing its own tally.
		expect(await a.node.outcome(tx)).toBe('commit')
		expect(await c.node.outcome(tx)).toBe('commit')
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])

		// The relay forwarded every fact (it holds the full set) yet signed, held and released nothing.
		expect(await b.store.getFacts(tx)).toHaveLength(4)
		expect(await b.node.outcome(tx)).toBe('commit') // it can READ the outcome; it just never acts on it
		expect(b.releases).toEqual([])
		expect(tracesOfType(b.traces, 'fact-signed')).toHaveLength(0)
		expect(tracesOfType(b.traces, 'tally-released')).toHaveLength(0)
		expect(tracesOfType(b.traces, 'driver-missing').length).toBeGreaterThan(0)
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/* ══ non-default rule sets, through the PRODUCTION drivers ══════════════════════════════════ */

describe('SettlementNode e2e — rule set A (payee-decides), the PRODUCTION driver commits end to end', () => {
	it('swaps in payeeDecidesDriver(): every node commits, every tally releases, stores byte-identical, {} threads onto the core', async () => {
		// A declares NO originator params — `{}` is payee-decides' one legal value map, not an omission.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])

		// Four facts (3 promises + the payee's commit — no reverse: nobody double-signed), byte-identical.
		expect(await a.store.getFacts(tx)).toHaveLength(4)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(await factsJson(c, tx)).toBe(await factsJson(a, tx))

		// The headline value-threading regression: the proposed CID + the legal `{}` map ride the core everywhere.
		for (const n of [a, b, c]) {
			const core = await storedCore(n, tx)
			expect(core.ruleSet).toBe(pdCid)
			expect(core.ruleSetValues).toEqual({})
		}
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — rule set B (escalation-ladder), production driver, { abandonNeed: 2 }', () => {
	it('the happy commit path seals without a human rung ever being signed; { abandonNeed: 2 } threads onto the core', async () => {
		// { abandonNeed: 2 } is a strict majority of 3 (2×2 > 3, 2 ≤ 3) and route-independent, so the
		// deferred route constraints do not touch its legality. The TEMPLATE liftRef must carry ladderCid:
		// buildNet registers each node's driver under the TEMPLATE's `ruleSet` (not the ingested one).
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A', 'B', 'C'], {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver() },
		})
		const VALUES3 = { abandonNeed: 2 }
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		// 7 facts: 3 promise + 1 vote.commit + 3 seal, byte-identical everywhere.
		expect(await a.store.getFacts(tx)).toHaveLength(7)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(await factsJson(c, tx)).toBe(await factsJson(a, tx))

		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])

		for (const n of [a, b, c]) {
			// NOTE: the shipped escalationLadderDriver DOES offer `convene` once per node on the happy
			// path (its `requires`/`expects` hold during the all-promised → fully-sealed window), so the
			// correct assertion is NOT "zero human offers" — it is that no human/high fact is ever
			// auto-SIGNED, the convene offer is moot (one per node), and `abandon` is never offered
			// (its `requires present(convene)` never holds — no convene fact ever enters the store).
			// Do not "fix" this to expect zero convene offers; that would contradict the shipped driver
			// (mirrored in drivers/escalation-ladder.test.ts, the "commit + full seal" happy path).
			for (const kind of signedKinds(n)) {
				expect(['promise', 'vote.commit', 'seal']).toContain(kind)
			}
			expect(offeredKinds(n).filter((k) => k === 'convene')).toEqual(['convene'])
			expect(offeredKinds(n)).not.toContain('abandon')
			// Value threading: the ladder CID + { abandonNeed: 2 } ride the core on every node.
			const core = await storedCore(n, tx)
			expect(core.ruleSet).toBe(ladderCid)
			expect(core.ruleSetValues).toEqual(VALUES3)
		}
		// The ladder arms no driver timers; recovery clears on settlement.
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('SettlementNode e2e — rule set C (repairable-release), production driver, non-default clock values', () => {
	it(
		'commits before any release deadline: no release/reassert, every tally moves, values thread onto the core, timers drain',
		async () => {
			// step (2000) > deliveryBound (1000) holds. The only timed release (n0, position 1) would fire
			// at expiry + grace + step×1 = 60000 + 5000 + 2000 = 67000 — far past the sub-second commit —
			// so once the lift decides commit the driver stops arming it (drain contract) and it never signs.
			const VALUES = { expiry: 60_000, step: 2_000, deliveryBound: 1_000 }
			const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid }), ['A', 'B', 'C'], {
				A: { driver: repairableReleaseDriver() },
				B: { driver: repairableReleaseDriver() },
				C: { driver: repairableReleaseDriver() },
			})
			const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid, ruleSetValues: VALUES, ...liveCodes(net.clock) })
			const tx = liftRef.transactionCode
			const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

			await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
			await net.clock.runUntilIdle()

			const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
			for (const n of [a, b, c]) {
				expect(await n.node.outcome(tx)).toBe('commit')
				// 3 promises + the payee's commit — no release, no reassert, no conflict.
				expect((await n.store.getFacts(tx)).map((pf) => pf.fact.kind).sort()).toEqual(['promise', 'promise', 'promise', 'vote.commit'])
				expect(signedKinds(n)).not.toContain('release')
				expect(signedKinds(n)).not.toContain('reassert')
				expect(tracesOfType(n.traces, 'tally-release-conflict')).toHaveLength(0)
			}
			expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
			expect(sortedReleases(b)).toEqual([
				{ tally: 'n0', success: true },
				{ tally: 'n1', success: true },
			])
			expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])

			for (const n of [a, b, c]) {
				const core = await storedCore(n, tx)
				expect(core.ruleSet).toBe(repairCid)
				expect(core.ruleSetValues).toEqual(VALUES)
			}
			expect(net.clock.pendingTimers).toBe(0)
		},
		30_000,
	)
})

describe('SettlementNode e2e — a no-driver node under a non-default rule set declines cleanly', () => {
	it('a no-driver MIDDLE relay under repairable-release forwards facts but never signs/holds/releases; the endpoints settle', async () => {
		// Linear A→B→C under repairable-release: A and C run the production driver; B has an EMPTY
		// registry (relay-only). A and C reach each other ONLY through B (their link partner), so this
		// proves relay-through. B holds no driver so it will never promise — seed B's promise so commit
		// can form. The commit lands fast (well before any deadline), so no stray release-none appears.
		const VALUES = { expiry: 60_000, step: 2_000, deliveryBound: 1_000 }
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid }), ['A', 'B', 'C'], {
			A: { driver: repairableReleaseDriver() },
			B: {}, // empty registry: relay-only
			C: { driver: repairableReleaseDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid, ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		const promiseB = await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA, promiseB] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		expect(await a.node.outcome(tx)).toBe('commit')
		expect(await c.node.outcome(tx)).toBe('commit')
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])

		// The relay forwarded every fact (holds the full 4-fact set) yet signed, held and released nothing.
		expect(await b.store.getFacts(tx)).toHaveLength(4)
		expect(b.releases).toEqual([])
		expect(tracesOfType(b.traces, 'fact-signed')).toHaveLength(0)
		expect(tracesOfType(b.traces, 'tally-released')).toHaveLength(0)
		expect(tracesOfType(b.traces, 'driver-missing').length).toBeGreaterThan(0)

		// The CID + non-default values still thread onto every stored core — including the relay's.
		for (const n of [a, b, c]) {
			const core = await storedCore(n, tx)
			expect(core.ruleSet).toBe(repairCid)
			expect(core.ruleSetValues).toEqual(VALUES)
		}
		expect(net.clock.pendingTimers).toBe(0)
	})

	it('a refusing ENDPOINT/voter under the escalation-ladder stalls the lift (outcome null); no node falsely commits or releases', async () => {
		// The ladder (NOT repairable-release) here: it has NO timed release, so a stuck lift stays `null`
		// with zero releases even through runUntilIdle — repairable-release would fire a timed release at
		// the deadline and muddy the "no node releases" assertion. Payee C is the SOLE voter and has an
		// EMPTY registry (relay-only); A and B run the ladder. C never promises and never votes, so
		// `commit` (all(promise, participant) AND any(vote.commit, payee)) can never form and the lift
		// stays undecided. `convene` is never offered (its `requires all(promise, participant)` fails —
		// C never promised). A and B recovery-poll to the give-up ceiling then go quiet, so runUntilIdle
		// terminates. A refusal here is clean non-participation (relay-only) — NEVER a void (so we assert
		// `null`, never a void outcome).
		const VALUES3 = { abandonNeed: 2 }
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A', 'B', 'C'], {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: {}, // the refusing payee/voter: empty registry, relay-only
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull() // undecided, NOT void — a clean refusal never voids
			expect(n.releases).toEqual([])
		}
		// No node locked a release on any of its own tallies, and the refusing payee never got to vote.
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBeUndefined()
		expect(await b.store.getReleaseDecision(tx, 'n0')).toBeUndefined()
		expect(await b.store.getReleaseDecision(tx, 'n1')).toBeUndefined()
		expect(await c.store.getReleaseDecision(tx, 'n1')).toBeUndefined()
		// convene is never offered (C never promised, so all(promise, participant) fails for the rung).
		for (const n of [a, b, c]) {
			expect(offeredKinds(n)).toEqual([])
		}
		expect(tracesOfType(c.traces, 'driver-missing').length).toBeGreaterThan(0)
	}, 30_000)
})
