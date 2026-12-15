import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToBase64url } from '../../base64url.js'
import type { Signer, Verifier } from '../../crypto.js'
import { VirtualClock } from '../../testing/clock.js'
import { generate } from '../../session-code.js'
import type { TraceEvent } from '../../trace.js'
import { DEFAULT_CONSENSUS_METHOD, type MemberType } from '../../discovery/types.js'
import type { TrxLink } from '../../consensus/types.js'
import type { TrxParticipantResource } from '../../consensus/resource.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../../ruleset/chit-proof.js'
import type { KeyClass, SignedFact } from '../../ruleset/facts.js'
import { escalationLadderRuleSet } from '../../ruleset/catalog.js'
import { cidOf } from '../../ruleset/encode.js'
import { catalogResolver } from '../../ruleset/resolver.js'
import { alarms, authorisations, liftOutcome, tallyValue } from '../../ruleset/evaluator.js'
import type { Driver, DriverView } from '../driver.js'
import { MapDriverRegistry } from '../registry.js'
import { MemorySettlementStore } from '../store.js'
import { SettlementNode } from '../node.js'
import { payeeDecidesDriver } from './payee-decides.js'
import { escalationLadderDriver } from './escalation-ladder.js'

/**
 * The CONCRETE `escalationLadderDriver` (shortlist B — A + seal + the human rungs) over the real
 * {@link SettlementNode} machinery (ticket 13.8612). The human rungs (`convene`/`abandon`/
 * `abandon(e)`) are `key: 'high', human: true`: the node NEVER auto-signs them — it surfaces each
 * once (`human-step-offered`) and a person signs through the host's high-key custody. These tests
 * play that person: they sign the high facts with the keyring's per-member high keys and `ingest`
 * them, which is the intended simulation of a human acting.
 *
 * The fixtures are the payee-decides driver test's (lifted in turn from `settlement.e2e.test.ts`)
 * plus the high-key machinery from `node.test.ts`: `signFact` sets `signerKey` on a high fact, and
 * the net passes `resolveHighKey` so ingest can verify person-signed facts.
 */

/* ── fixtures ───────────────────────────────────────────────────────────────────────────── */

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
	types?: MemberType[]
}
interface LinkSpec {
	nonce: string
	from: string
	to: string
}

const ladderCid = cidOf(escalationLadderRuleSet)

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
		ruleSet: ladderCid,
		ruleSetValues: {},
		linksRoot: '',
		...overrides,
	}
}

/** Sign one fact over the real preimage; a high fact carries its `signerKey` (the ProofFact contract). */
async function signFact(ring: Ring, liftRef: LiftRef, label: string, fact: Omit<SignedFact, 'signer'>): Promise<ProofFact> {
	const full: SignedFact = { ...fact, signer: ring.key(label) }
	const sig = bytesToBase64url(await ring.signerFor(label, full.key).sign(proofFactPreimage(liftRef, full)))
	const pf: ProofFact = { fact: full, sig }
	if (full.key === 'high') {
		pf.signerKey = ring.high(label)
	}
	return pf
}

const TTL_MS = 600_000
function liveCodes(clock: VirtualClock, ttlMs: number = TTL_MS): { transactionCode: string; sessionCode: string } {
	return {
		transactionCode: generate(ttlMs, { now: clock.now() }),
		sessionCode: generate(ttlMs, { now: clock.now() }),
	}
}

const LATENCY_MS = 100

interface NodeSpec {
	driver?: Driver<unknown, unknown>
	/** The host's commit vote gate — `false` → the payee's vote.commit is vetoed; omitted → true. */
	shouldCommit?: boolean
}

interface NetNode {
	label: string
	key: string
	node: SettlementNode<unknown, unknown>
	store: MemorySettlementStore
	releases: { tally: string; success: boolean }[]
	signed: string[]
	offered: string[]
	traces: TraceEvent[]
}

interface Net {
	clock: VirtualClock
	nodes: Map<string, NetNode>
}

/**
 * A clocked peers-map network (the payee-decides harness plus high-key plumbing): fire-and-forget
 * pushes on one shared clock, `resolveHighKey` built over `memberLabels` (a member with no high
 * key — `ring.high` throws — resolves to nothing: the "no key" fixture signal), and per-node
 * capture of signed kinds, offered human steps and the full trace stream.
 */
function buildNet(ring: Ring, memberLabels: string[], liftRef: LiftRef, nodeLabels: string[], specs: Record<string, NodeSpec> = {}): Net {
	const highByRoutineKey = new Map<string, string>()
	for (const label of memberLabels) {
		try {
			highByRoutineKey.set(ring.key(label), ring.high(label))
		} catch {
			// no high key for this member — resolveHighKey will return undefined for it
		}
	}
	const clock = new VirtualClock()
	const peers = new Map<string, SettlementNode<unknown, unknown>>()
	const nodes = new Map<string, NetNode>()
	for (const label of nodeLabels) {
		const spec = specs[label] ?? {}
		const key = ring.key(label)
		const self = { key }
		const store = new MemorySettlementStore()
		const releases: { tally: string; success: boolean }[] = []
		const signed: string[] = []
		const offered: string[] = []
		const traces: TraceEvent[] = []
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
			...(spec.shouldCommit !== undefined ? { shouldCommit: () => spec.shouldCommit! } : {}),
		}
		const node = new SettlementNode<unknown, unknown>({
			self,
			signer: {
				sign: async (ref, fact, keyClass) => {
					let signer: Signer
					try {
						signer = ring.signerFor(label, keyClass)
					} catch {
						return undefined
					}
					const sig = bytesToBase64url(await signer.sign(proofFactPreimage(ref, fact)))
					return { fact, sig, ...(keyClass === 'high' ? { signerKey: bytesToBase64url(signer.publicKey) } : {}) }
				},
			},
			verifier,
			store,
			updateFacts: (delivery, to) => {
				const peer = peers.get(to.key)
				if (peer) {
					clock.setTimer(() => {
						void peer.ingest(delivery, self).then(
							() => {},
							() => {},
						)
					}, LATENCY_MS)
				}
				return Promise.resolve()
			},
			clock,
			registry,
			resolver: catalogResolver(),
			resolveHighKey: (member) => highByRoutineKey.get(member),
			resource,
			trace: (event) => {
				traces.push(event)
				if (event.type === 'fact-signed') {
					signed.push(event.kind)
				} else if (event.type === 'human-step-offered') {
					offered.push(event.kind)
				}
			},
		})
		peers.set(key, node)
		nodes.set(label, { label, key, node, store, releases, signed, offered, traces })
	}
	return { clock, nodes }
}

const sortedReleases = (node: NetNode): { tally: string; success: boolean }[] =>
	[...node.releases].sort((a, b) => (a.tally < b.tally ? -1 : a.tally > b.tally ? 1 : 0))

const factsJson = async (node: NetNode, tx: string): Promise<string> => JSON.stringify(await node.store.getFacts(tx))

const rejections = (traces: TraceEvent[]) =>
	traces.filter((t): t is Extract<TraceEvent, { type: 'fact-rejected' }> => t.type === 'fact-rejected')

/* ── the 3-party linear lift: A ──n0──▶ B ──n1──▶ C (payee = C, the sole voter) ─────────── */

const ring3 = keyring([
	{ id: 'A', high: true },
	{ id: 'B', high: true },
	{ id: 'C', high: true },
])
const linearMembers: MemberSpec[] = [{ id: 'A' }, { id: 'B' }, { id: 'C', types: ['P', 'V'] }]
const linearLinks: LinkSpec[] = [
	{ nonce: 'n0', from: 'A', to: 'B' },
	{ nonce: 'n1', from: 'B', to: 'C' },
]
const LABELS3 = ['A', 'B', 'C']

/** The 3-party ladder values: abandonNeed 2 is a strict majority of 3 (2×2 > 3, 2 ≤ 3). */
const VALUES3 = { abandonNeed: 2 }

describe('escalationLadderDriver — commit + full seal (the happy path, ship signal)', () => {
	it('all promise, the payee commits, every participant seals; every tally moves and reads rung 1', async () => {
		const net = buildNet(ring3, LABELS3, liftRefFor(ring3, linearMembers, linearLinks), LABELS3, {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		// 3 promises + the payee's vote.commit + 3 seals, byte-identical everywhere.
		expect(await a.store.getFacts(tx)).toHaveLength(7)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(await factsJson(c, tx)).toBe(await factsJson(a, tx))
		// Every committed tally releases moves (the gate lets rung 4 release at decided(commit);
		// the completed seal later reads the same effect — no conflict).
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])
		// The ship signal: the complete seal — every tally now reads rung 1 (value, agreed).
		const ctx = (await a.node.liftContext(tx))!
		for (const tally of ['n0', 'n1']) {
			expect(tallyValue(ctx, tally)).toMatchObject({ effect: 'moves', ruleIndex: 0 })
		}
		for (const n of [a, b, c]) {
			// No high/human fact is ever auto-signed; the routine facts are the only signatures.
			for (const kind of n.signed) {
				expect(['promise', 'vote.commit', 'seal']).toContain(kind)
			}
			// The convene offer is unavoidable (the all-promised → commit window) but MOOT: the seal
			// completed. It surfaces exactly once per node (the offer dedup); no abandon is ever
			// offered (no convene fact exists, so the rung is unreachable).
			expect(n.offered.filter((k) => k === 'convene')).toEqual(['convene'])
			expect(n.offered).not.toContain('abandon')
		}
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('escalationLadderDriver — convene + majority abandon voids the whole lift', () => {
	it('a jammed lift is convened and a strict majority of abandons reads every tally none, agreed', async () => {
		// The jam: the payee's commit gate vetoes, so the lift never decides — the stall from the
		// payee-decides suite, now with the ladder above it.
		const net = buildNet(ring3, LABELS3, liftRefFor(ring3, linearMembers, linearLinks), LABELS3, {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver(), shouldCommit: false },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		// All promised, nothing decided — and the driver has offered the convene rung on every node.
		expect(await a.store.getFacts(tx)).toHaveLength(3)
		for (const n of [a, b, c]) {
			expect(n.offered).toContain('convene')
			expect(n.releases).toEqual([])
		}

		// A person convenes the roll call: the test signs A's high-keyed convene and ingests it.
		const conveneA = await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' })
		await a.node.ingest({ liftRef, facts: [conveneA] })
		await net.clock.runUntilIdle()
		// With a convene present the abandon rung becomes reachable — offered, never auto-signed.
		for (const n of [a, b, c]) {
			expect(n.offered).toContain('abandon')
			expect(n.releases).toEqual([]) // one convene alone releases nothing
		}

		// A strict majority (abandonNeed = 2) abandons: rung 2 → every tally none, agreed.
		const abandonA = await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })
		const abandonB = await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high' })
		await a.node.ingest({ liftRef, facts: [abandonA, abandonB] })
		await net.clock.runUntilIdle()

		const ctx = (await a.node.liftContext(tx))!
		for (const tally of ['n0', 'n1']) {
			expect(tallyValue(ctx, tally)).toMatchObject({ effect: 'none', ruleIndex: 1 })
		}
		// The whole lift voids to the null outcome: nothing was ever decided, yet the agreed rung
		// releases failure everywhere.
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull()
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])
		// No node ever auto-signed a high/human fact: the only node signatures are promises (A's own
		// was test-seeded, so A's node signed nothing at all).
		for (const n of [a, b, c]) {
			expect(n.signed.filter((k) => k !== 'promise')).toEqual([])
		}
		expect(await a.store.getFacts(tx)).toHaveLength(6)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
	})

	it('a convene with abandons below abandonNeed releases nothing — the lift stays provisional (stays locked)', async () => {
		const net = buildNet(ring3, LABELS3, liftRefFor(ring3, linearMembers, linearLinks), LABELS3, {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver(), shouldCommit: false },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.runUntilIdle()
		const conveneA = await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' })
		const abandonA = await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [conveneA, abandonA] })
		await net.clock.runUntilIdle()
		// One abandon of the two needed: the reading is the rank catch-all over an undecided lift —
		// provisional, so nothing releases and nothing throws. Liveness is a human property here.
		for (const n of LABELS3.map((l) => net.nodes.get(l)!)) {
			expect(n.releases).toEqual([])
			expect(await n.node.outcome(tx)).toBeNull()
		}
	})
})

describe('escalationLadderDriver — bilateral abandon(e) (the secession boundary)', () => {
	it('both partners of ONE tally void it; the ±1 stays contained to the two signers, every remote party even', async () => {
		// 4-party chain A ──n0─▶ B ──n1─▶ C ──n2─▶ D, payee D, abandonNeed 3 (majority of 4).
		// A and D run the ladder; B and C run plain payee-decides (they promise and vote but never
		// seal and never climb a rung themselves — the "ignores the ladder" shape).
		const ring4 = keyring([
			{ id: 'A', high: true },
			{ id: 'B', high: true },
			{ id: 'C', high: true },
			{ id: 'D', high: true },
		])
		const members4: MemberSpec[] = [{ id: 'A' }, { id: 'B' }, { id: 'C' }, { id: 'D', types: ['P', 'V'] }]
		const links4: LinkSpec[] = [
			{ nonce: 'n0', from: 'A', to: 'B' },
			{ nonce: 'n1', from: 'B', to: 'C' },
			{ nonce: 'n2', from: 'C', to: 'D' },
		]
		const labels4 = ['A', 'B', 'C', 'D']
		// Stage the void BEFORE the commit deterministically: D's payee policy waits until both
		// abandon(n1) halves are present, then commits.
		const voidThenCommit = (view: DriverView<unknown, unknown>): 'commit' | 'wait' =>
			view.ctx.facts.filter((f) => f.kind === 'abandon' && f.tally === 'n1').length >= 2 ? 'commit' : 'wait'
		const net = buildNet(ring4, labels4, liftRefFor(ring4, members4, links4), labels4, {
			A: { driver: escalationLadderDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver() },
			D: { driver: escalationLadderDriver({ payeeVote: voidThenCommit }) },
		})
		const liftRef = liftRefFor(ring4, members4, links4, { ruleSetValues: { abandonNeed: 3 }, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const [a, b, c, d] = labels4.map((l) => net.nodes.get(l)!)

		// advance(), not runUntilIdle(): the staged steps must stay inside the TTL — running the
		// recovery loop to its give-up ceiling would put `now` hours past expiry and the consensus
		// gate would then refuse D's vote.commit (anyCodeExpired).
		await a.node.ingest({ liftRef, facts: [await signFact(ring4, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.advance(2000) // all four promises diffuse; D waits (its policy)

		await a.node.ingest({ liftRef, facts: [await signFact(ring4, liftRef, 'A', { kind: 'convene', key: 'high' })] })
		await net.clock.advance(2000)

		// Both partners of n1 — and ONLY they — sign the bilateral void (high, person-signed).
		const abandonN1B = await signFact(ring4, liftRef, 'B', { kind: 'abandon', key: 'high', tally: 'n1' })
		const abandonN1C = await signFact(ring4, liftRef, 'C', { kind: 'abandon', key: 'high', tally: 'n1' })
		await a.node.ingest({ liftRef, facts: [abandonN1B, abandonN1C] })
		await net.clock.advance(2000) // rung 3 releases n1 (none, agreed); then D commits; A and D seal
		await net.clock.advance(2000)
		await net.clock.runUntilIdle() // everyone is settled now — recovery clears and the queue drains

		for (const n of [a, b, c, d]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		const ctx = (await b.node.liftContext(tx))!
		expect(tallyValue(ctx, 'n1')).toMatchObject({ effect: 'none', ruleIndex: 2 }) // rung 3: both partners
		expect(tallyValue(ctx, 'n0').effect).toBe('moves')
		expect(tallyValue(ctx, 'n2').effect).toBe('moves')
		// THE CONTAINMENT ASSERTION: the voided tally's ±1 lands on its two signers only — B and C
		// are each short exactly their n1 half; A and D (the remote parties) are exactly even.
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: false },
		])
		expect(sortedReleases(c)).toEqual([
			{ tally: 'n1', success: false },
			{ tally: 'n2', success: true },
		])
		expect(sortedReleases(d)).toEqual([{ tally: 'n2', success: true }])
		// Honest shape: B and C never sealed, so no (seal, abandon) conflict — no alarm at all.
		expect(alarms(ctx)).toEqual([])
		// The void's signers are exactly the two partners.
		const voidSigners = ctx.facts.filter((f) => f.kind === 'abandon' && f.tally === 'n1').map((f) => f.signer)
		expect(voidSigners.sort()).toEqual([ring4.key('B'), ring4.key('C')].sort())
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('escalationLadderDriver — a routine-key cheat gains only silence', () => {
	// B custodies NO high key: it can refuse to act, but can sign no rung fact and move no value.
	const ringCheat = keyring([{ id: 'A', high: true }, { id: 'B' }, { id: 'C', high: true }])

	it('a forged high-keyed fact in the keyless member’s name drops at ingest (high-key-unresolved)', async () => {
		const net = buildNet(ringCheat, LABELS3, liftRefFor(ringCheat, linearMembers, linearLinks), ['A'], {
			A: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!
		// The forgery: B's routine key signs the preimage but the fact CLAIMS key 'high'.
		const fact: SignedFact = { kind: 'abandon', signer: ringCheat.key('B'), key: 'high' }
		const sig = bytesToBase64url(await ringCheat.signerFor('B', 'routine').sign(proofFactPreimage(liftRef, fact)))
		await a.node.ingest({ liftRef, facts: [{ fact, sig }] })
		await net.clock.runUntilIdle()
		// The forgery never enters the store (A's node signs its OWN promise during the same ingest's
		// advance — that routine fact is the only thing stored).
		expect((await a.store.getFacts(tx)).some((pf) => pf.fact.kind === 'abandon')).toBe(false)
		const reasons = rejections(a.traces).map((r) => r.reason)
		expect(reasons.some((r) => r.startsWith('high-key-unresolved'))).toBe(true)
	})

	it('a majority void moves no value past the refusing cheat, and a routine-keyed rung is never authorised', async () => {
		// B (the cheat's node) runs plain payee-decides under the ladder CID: promises, ignores the
		// ladder, never seals. Seed the full void-over-commit set in ONE ingest so the rank is first
		// evaluated over the complete picture.
		const net = buildNet(ringCheat, LABELS3, liftRefFor(ringCheat, linearMembers, linearLinks), ['B'], {
			B: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		const seeded: ProofFact[] = [
			await signFact(ringCheat, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ringCheat, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ringCheat, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ringCheat, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ringCheat, liftRef, 'A', { kind: 'convene', key: 'high' }),
			await signFact(ringCheat, liftRef, 'A', { kind: 'abandon', key: 'high' }),
			await signFact(ringCheat, liftRef, 'C', { kind: 'abandon', key: 'high' }),
		]
		await b.node.ingest({ liftRef, facts: seeded })
		await net.clock.runUntilIdle()

		const ctx = (await b.node.liftContext(tx))!
		// The lift IS decided committed — yet the majority-void rung outranks the committed value:
		// every tally reads none. The cheat's refusal to seal bought it nothing but the null outcome.
		expect(liftOutcome(ctx)).toBe('commit')
		for (const tally of ['n0', 'n1']) {
			expect(tallyValue(ctx, tally)).toMatchObject({ effect: 'none', ruleIndex: 1 })
		}
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		// A routine-keyed rung fact is never authorised: every rung licence demands a high key.
		for (const hypothetical of [
			{ kind: 'abandon', signer: ringCheat.key('B'), key: 'routine' as const },
			{ kind: 'abandon', signer: ringCheat.key('B'), key: 'routine' as const, tally: 'n0' },
			{ kind: 'convene', signer: ringCheat.key('B'), key: 'routine' as const },
		]) {
			expect(authorisations(ctx, hypothetical)).toEqual([])
		}
	})

	it('a keyless ladder participant is offered the rung to a person; the driver holds no value and never throws', async () => {
		const net = buildNet(ringCheat, LABELS3, liftRefFor(ringCheat, linearMembers, linearLinks), ['B'], {
			B: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const b = net.nodes.get('B')!
		await b.node.ingest({
			liftRef,
			facts: [
				await signFact(ringCheat, liftRef, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ringCheat, liftRef, 'B', { kind: 'promise', key: 'routine' }),
				await signFact(ringCheat, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			],
		})
		await net.clock.runUntilIdle()
		// The convene rung is surfaced to a person; the node auto-signs nothing (there is nothing it
		// could sign — human steps are never auto-signed regardless of key custody).
		expect(b.offered).toContain('convene')
		expect(b.signed).toEqual([])
	})
})

describe('escalationLadderDriver — the forged bilateral half (documented worst case: carried, not fixed)', () => {
	it('a stolen high key completing the victim’s abandon(e) lands the −1 on the victim’s own tally and shows it equivocating', async () => {
		// The documented worst case (catalog/escalation-ladder.md § Known flaws): A colludes, a thief
		// holding B's high key signs B's half of abandon(n0). B (the victim) sealed honestly. A fresh
		// node seeing the void before any release reads n0 none (rung 3 outranks the committed value)
		// → the framed victim B is −1 at its own tally. A node that had already released n0 at commit
		// would instead keep `moves` via the late-veto lock (tally-release-conflict): the short lands
		// only where the void arrived first. The remedy is out of this ticket's scope — the record at
		// least shows B "equivocating" (sealed AND voided), so the fraud is attributable evidence.
		const net = buildNet(ring3, LABELS3, liftRefFor(ring3, linearMembers, linearLinks), ['B'], {
			B: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'seal', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'seal', key: 'routine' }),
			await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' }),
			await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high', tally: 'n0' }), // genuine
			await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high', tally: 'n0' }), // THE THEFT
		]
		await b.node.ingest({ liftRef, facts: seeded })
		await net.clock.runUntilIdle()

		const ctx = (await b.node.liftContext(tx))!
		expect(tallyValue(ctx, 'n0')).toMatchObject({ effect: 'none', ruleIndex: 2 })
		expect(tallyValue(ctx, 'n1').effect).toBe('moves') // A never sealed, so rung 1 is incomplete
		// The framed victim is −1 at its own tally: receives nothing on n0, still gives on n1.
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: true },
		])
		// The record convicts: B "signed" both seal and abandon(n0) — the double-signer alarm names
		// the victim, which is exactly the frame a reviewer must be able to see.
		const doubleAlarms = alarms(ctx).filter((al) => al.kind === 'double-signer')
		expect(doubleAlarms).toHaveLength(1)
		expect(doubleAlarms[0].signers).toEqual([ring3.key('B')])
	})
})

describe('escalationLadderDriver — no self-double-sign (seal vs abandon)', () => {
	it('a self that abandoned never proposes seal, even when the lift is decided committed', async () => {
		const net = buildNet(ring3, LABELS3, liftRefFor(ring3, linearMembers, linearLinks), ['A'], {
			A: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!
		await a.node.ingest({
			liftRef,
			facts: [
				await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
				await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' }),
				await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' }),
			],
		})
		await net.clock.runUntilIdle()
		// liftOutcome IS 'commit' (abandons never un-decide it — the guard is self's own abandon
		// facts, not decided(commit) un-holding), yet A must not seal over its own abandon.
		const ctx = (await a.node.liftContext(tx))!
		expect(liftOutcome(ctx)).toBe('commit')
		expect(a.signed).not.toContain('seal')
		expect((await a.store.getFacts(tx)).some((pf) => pf.fact.kind === 'seal')).toBe(false)
		expect(alarms(ctx)).toEqual([])
	})
})

describe('escalationLadderDriver — order-independence of the settled void set', () => {
	it('sampled permutations of the majority-void set converge to a byte-identical store, same releases, null outcome', async () => {
		const template = liftRefFor(ring3, linearMembers, linearLinks)
		const clock0 = new VirtualClock()
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES3, ...liveCodes(clock0) })
		const tx = liftRef.transactionCode
		const settledSet: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' }),
			await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' }),
			await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high' }),
		]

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
		// Deterministic sample: every 12th of the 720 orders, plus the full reversal.
		const all = permutations(settledSet)
		const sample = all.filter((_, i) => i % 12 === 0)
		sample.push([...settledSet].reverse())

		// Canonical (key-sorted) serialization: the wire format is canonical DAG-CBOR, so convergence
		// is over canonical bytes. B signs its own promise as soon as a foreign fact lands; ed25519 is
		// deterministic (RFC 8032), so its SIGNATURE equals the seeded copy's — but the two ProofFact
		// objects were built with different property insertion order, which plain JSON would surface.
		const canon = (v: unknown): unknown =>
			Array.isArray(v)
				? v.map(canon)
				: v !== null && typeof v === 'object'
					? Object.fromEntries(
							Object.entries(v as Record<string, unknown>)
								.sort(([x], [y]) => (x < y ? -1 : 1))
								.map(([k, val]) => [k, canon(val)]),
						)
					: v

		let reference: string | undefined
		for (const order of sample) {
			// A fresh ladder-driver node (self = B) merges the set one fact at a time. No runUntilIdle
			// inside the loop: signing happens synchronously inside ingest's advance and there are no
			// peers, so each permutation stays cheap.
			const fresh = buildNet(ring3, LABELS3, template, ['B'], { B: { driver: escalationLadderDriver() } })
			const b = fresh.nodes.get('B')!
			for (const pf of order) {
				await b.node.ingest({ liftRef, facts: [pf] })
			}
			expect(await b.node.outcome(tx)).toBeNull()
			expect(await b.store.getFacts(tx)).toHaveLength(6)
			expect(sortedReleases(b)).toEqual([
				{ tally: 'n0', success: false },
				{ tally: 'n1', success: false },
			])
			const bytes = JSON.stringify(canon(await b.store.getFacts(tx)))
			reference ??= bytes
			expect(bytes).toBe(reference)
		}
	})
})

describe('escalationLadderDriver — untimed (no driver timer ever)', () => {
	it('timers() is always [] — the rungs are human licences with no clock', () => {
		const driver = escalationLadderDriver()
		// The implementation ignores the view entirely (timers: () => []), so a dummy view suffices.
		expect(driver.timers(undefined as unknown as DriverView<unknown, unknown>)).toEqual([])
	})
})
