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
import type { SignedFact } from '../../ruleset/facts.js'
import { repairableReleaseRuleSet } from '../../ruleset/catalog.js'
import { cidOf } from '../../ruleset/encode.js'
import { catalogResolver } from '../../ruleset/resolver.js'
import { alarms, authorisations, tallyValue } from '../../ruleset/evaluator.js'
import type { Driver, DriverView } from '../driver.js'
import { MapDriverRegistry } from '../registry.js'
import { MemorySettlementStore } from '../store.js'
import { SettlementNode } from '../node.js'
import { repairableReleaseDriver } from './repairable-release.js'

/**
 * The CONCRETE `repairableReleaseDriver` (the leading mix under the repair ranking — a late commit
 * proof outranks an earlier release) over the real {@link SettlementNode} machinery. The fixtures
 * are the escalation-ladder suite's (itself lifted from the payee-decides suite — the sanctioned
 * duplication; extraction is backlog `debt-extract-settlement-test-harness`) with the high-key
 * plumbing trimmed: every fact in this rule set is routine-keyed.
 *
 * The two release/reassert orderings the module doc fixes are both asserted here:
 *   - pre-lock revive (release + commit proof in one delivery → reassert signs first, locks moves);
 *   - post-lock conflict (release locks none, the late commit arrives → exactly one
 *     `tally-release-conflict`, the observable of "a released tally is never strictly final").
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
	signerFor: (label: string) => Signer
}

function keyring(ids: string[]): Ring {
	const reg = new Map<string, Signer>()
	for (const id of ids) {
		reg.set(id, makeSigner())
	}
	const signerFor = (label: string): Signer => {
		const signer = reg.get(label)
		if (!signer) {
			throw new Error(`fixture: no key for ${label}`)
		}
		return signer
	}
	return { key: (label) => bytesToBase64url(signerFor(label).publicKey), signerFor }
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

const repairCid = cidOf(repairableReleaseRuleSet)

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
		ruleSet: repairCid,
		ruleSetValues: {},
		linksRoot: '',
		...overrides,
	}
}

/** Sign one routine fact over the real preimage (this rule set declares no high licences). */
async function signFact(ring: Ring, liftRef: LiftRef, label: string, fact: Omit<SignedFact, 'signer'>): Promise<ProofFact> {
	const full: SignedFact = { ...fact, signer: ring.key(label) }
	const sig = bytesToBase64url(await ring.signerFor(label).sign(proofFactPreimage(liftRef, full)))
	return { fact: full, sig }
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
	traces: TraceEvent[]
}

interface Net {
	clock: VirtualClock
	nodes: Map<string, NetNode>
}

/**
 * A clocked peers-map network (the escalation-ladder harness without its high-key plumbing):
 * fire-and-forget pushes on one shared clock, per-node capture of signed kinds and the full trace
 * stream (the release-conflict assertions read `traces`).
 */
function buildNet(ring: Ring, liftRef: LiftRef, nodeLabels: string[], specs: Record<string, NodeSpec> = {}): Net {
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
						signer = ring.signerFor(label)
					} catch {
						return undefined
					}
					void keyClass
					const sig = bytesToBase64url(await signer.sign(proofFactPreimage(ref, fact)))
					return { fact, sig }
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
			resource,
			trace: (event) => {
				traces.push(event)
				if (event.type === 'fact-signed') {
					signed.push(event.kind)
				}
			},
		})
		peers.set(key, node)
		nodes.set(label, { label, key, node, store, releases, signed, traces })
	}
	return { clock, nodes }
}

const sortedReleases = (node: NetNode): { tally: string; success: boolean }[] =>
	[...node.releases].sort((a, b) => (a.tally < b.tally ? -1 : a.tally > b.tally ? 1 : 0))

const conflicts = (traces: TraceEvent[]) =>
	traces.filter((t): t is Extract<TraceEvent, { type: 'tally-release-conflict' }> => t.type === 'tally-release-conflict')

/** A driver-facing view for direct advance()/timers() assertions — both read only ctx and self. */
const viewFor = (ctx: unknown, self: string): DriverView<unknown, unknown> =>
	({ ctx, self, now: 0 }) as unknown as DriverView<unknown, unknown>

/* ── the 3-party linear lift: A ──n0──▶ B ──n1──▶ C (payee = C, the sole voter) ─────────── */

const ring3 = keyring(['A', 'B', 'C'])
const linearMembers: MemberSpec[] = [{ id: 'A' }, { id: 'B' }, { id: 'C', types: ['P', 'V'] }]
const linearLinks: LinkSpec[] = [
	{ nonce: 'n0', from: 'A', to: 'B' },
	{ nonce: 'n1', from: 'B', to: 'C' },
]
const LABELS3 = ['A', 'B', 'C']

/**
 * The rule-set values: `expiry` is an ABSOLUTE Clock.now()-ms deadline (the node/e2e convention),
 * `step`/`deliveryBound` durations with `step > deliveryBound` (the declared constraint); `grace`
 * is node-scoped and resolves from its declared default (5000). The virtual clock starts at 0, so:
 * n0 (position 1) releases at 10000 + 5000 + 2000×1 = 17000; n1 (position 0) is the payee's own
 * tally — barred from release entirely.
 */
const VALUES = { expiry: 10_000, step: 2_000, deliveryBound: 500 }
const N0_DEADLINE = 17_000

describe('repairableReleaseDriver — commit happy path (no release, no reassert, no conflict)', () => {
	it('all promise, the payee commits before any deadline; every tally moves', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), LABELS3, {
			A: { driver: repairableReleaseDriver() },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.runUntilIdle()

		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
			expect((await n.store.getFacts(tx)).map((pf) => pf.fact.kind).sort()).toEqual(['promise', 'promise', 'promise', 'vote.commit'])
			expect(conflicts(n.traces)).toEqual([])
			expect(n.signed).not.toContain('release')
			expect(n.signed).not.toContain('reassert')
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])
		expect(net.clock.pendingTimers).toBe(0)
	}, 30_000)
})

describe('repairableReleaseDriver — release on the expiry timer (silent payee)', () => {
	it('withholds before the position-stepped deadline, releases none at it; the payee tally is never released', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), LABELS3, {
			A: { driver: repairableReleaseDriver() },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver({ payeeVote: () => 'wait' }) },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		await a.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.advance(1000) // the three promises diffuse; the payee waits

		// Mid-window: PAST the naive expiry + grace (15000) but BEFORE the position-stepped deadline
		// (17000). The driver proposes on this manual advance; the node's expects gate withholds —
		// the after(deadline) arm has not been reached and B's own give (n1) is neither released nor
		// void (the seek-first clause has nothing to lean on either).
		await net.clock.advance(15_000) // now = 16000
		await b.node.advance(tx)
		expect((await b.store.getFacts(tx)).some((pf) => pf.fact.kind === 'release')).toBe(false)
		expect(b.releases).toEqual([])

		// The armed release:n0 timer fires at 17000: the node signs release(n0) and locks none.
		await net.clock.advance(2_000) // now = 18000; the release also diffused to A
		const releaseFacts = (await b.store.getFacts(tx)).filter((pf) => pf.fact.kind === 'release')
		expect(releaseFacts).toHaveLength(1)
		expect(releaseFacts[0].fact).toMatchObject({ kind: 'release', signer: b.key, tally: 'n0' })
		expect(sortedReleases(b)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull()
			expect(n.signed).not.toContain('reassert')
			expect(conflicts(n.traces)).toEqual([])
		}

		// The payee-self-release bar: n1 (position 0) is never released — no fact, no timer, and the
		// licence itself refuses a hypothetical payee release.
		expect((await c.store.getFacts(tx)).some((pf) => pf.fact.kind === 'release' && pf.fact.tally === 'n1')).toBe(false)
		expect(c.signed).toEqual(['promise'])
		expect(c.releases).toEqual([])
		const ctxC = (await c.node.liftContext(tx))!
		expect(authorisations(ctxC, { kind: 'release', signer: c.key, key: 'routine', tally: 'n1' })).toEqual([])
		expect(repairableReleaseDriver().timers(viewFor(ctxC, c.key))).toEqual([])
		// And B's tally is settled: the driver stops arming its release:n0 deadline (drain contract).
		const ctxB = (await b.node.liftContext(tx))!
		expect(repairableReleaseDriver().timers(viewFor(ctxB, b.key))).toEqual([])
	}, 30_000)
})

describe('repairableReleaseDriver — late commit, pre-lock: reassert revives cleanly', () => {
	it('release + full commit proof in ONE delivery: reassert signs before the lock, the tally locks moves, no conflict', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['B'], {
			B: { driver: repairableReleaseDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		// The jammed-then-resolved picture arrives at once: all promises, the deciding vote, and the
		// release B had signed under the jam. The advance fixpoint runs the driver BEFORE
		// evaluateReleases, so the reassert lands first and the FIRST lock is already moves.
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'release', key: 'routine', tally: 'n0' }),
		]
		await b.node.ingest({ liftRef, facts: seeded })

		expect(b.signed).toContain('reassert')
		const reasserts = (await b.store.getFacts(tx)).filter((pf) => pf.fact.kind === 'reassert')
		expect(reasserts).toHaveLength(1)
		expect(reasserts[0].fact).toMatchObject({ signer: b.key, tally: 'n0' })
		const ctx = (await b.node.liftContext(tx))!
		// reassert (rank rule 1) outranks release (rule 2): the value revives.
		expect(tallyValue(ctx, 'n0')).toMatchObject({ effect: 'moves', ruleIndex: 1 })
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(conflicts(b.traces)).toEqual([])
	})
})

describe('repairableReleaseDriver — late commit, post-lock: the never-strictly-final conflict', () => {
	it('the release locks none first; the late commit drives a reassert and exactly one tally-release-conflict', async () => {
		// The payee votes commit only once the release deadline has passed — the live staging of the
		// post-lock ordering: B's timer releases n0 (locks none, pushes), the push wakes C, C now
		// commits, the proof returns to B, B reasserts — and the node will NOT un-release.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), LABELS3, {
			A: { driver: repairableReleaseDriver() },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver({ payeeVote: (view) => (view.now >= N0_DEADLINE ? 'commit' : 'wait') }) },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		await a.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.advance(25_000)

		// The lift ends decided committed, with all six facts everywhere.
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
			expect((await n.store.getFacts(tx)).map((pf) => pf.fact.kind).sort()).toEqual([
				'promise', 'promise', 'promise', 'reassert', 'release', 'vote.commit',
			])
		}
		// The evaluator reading revived (reassert outranks release) …
		const ctx = (await b.node.liftContext(tx))!
		expect(tallyValue(ctx, 'n0')).toMatchObject({ effect: 'moves', ruleIndex: 1 })
		// … but the lock is final: n0 stays released none on both its partners (no re-release — the
		// n0 entry appears exactly once), and each traces exactly ONE conflict naming the revival.
		for (const n of [a, b]) {
			const cs = conflicts(n.traces)
			expect(cs).toHaveLength(1)
			expect(cs[0]).toMatchObject({ tally: 'n0', stored: 'none', current: 'moves' })
		}
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: true }, // the decided commit still moves the payee-side tally
		])
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])
		// This conflict IS the "released is never strictly final" observable: the accounting revived,
		// the pledge did not — recovering the value needs the giver to re-lend (the documented
		// one-unit-overlift flaw, carried not fixed).
	}, 30_000)
})

describe('repairableReleaseDriver — recovery reverse (equivocating payee)', () => {
	it('the giver reverses on the double-signed vote pair; reverse outranks reassert; the alarm names the payee', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['B'], {
			B: { driver: repairableReleaseDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		// C signed BOTH votes (the equivocation). A already reversed its give (n0) — seeded, so the
		// reverse-vs-reassert ranking is observable on one tally: B holds the commit proof AND the
		// release, so it signs reassert(n0) too, and the reverse still wins.
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.void', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'release', key: 'routine', tally: 'n0' }),
			await signFact(ring3, liftRef, 'A', { kind: 'reverse', key: 'routine', tally: 'n0' }),
		]
		await b.node.ingest({ liftRef, facts: seeded })

		// B (giver of n1) signs its own reverse off the double-sign proof.
		expect(b.signed).toContain('reverse')
		const ctx = (await b.node.liftContext(tx))!
		expect((await b.store.getFacts(tx)).some((pf) => pf.fact.kind === 'reverse' && pf.fact.tally === 'n1' && pf.fact.signer === b.key)).toBe(true)
		// Reverse (rank rule 0) outranks the reassert B also signed on n0.
		expect((await b.store.getFacts(tx)).some((pf) => pf.fact.kind === 'reassert' && pf.fact.tally === 'n0')).toBe(true)
		expect(tallyValue(ctx, 'n0')).toMatchObject({ effect: 'none', ruleIndex: 0 })
		expect(tallyValue(ctx, 'n1')).toMatchObject({ effect: 'none', ruleIndex: 0 })
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		// The alarm names the double-signer — the payee.
		const doubles = alarms(ctx).filter((al) => al.kind === 'double-signer')
		expect(doubles).toHaveLength(1)
		expect(doubles[0].signers).toEqual([ring3.key('C')])
	})
})

describe('repairableReleaseDriver — circular lift (payee = origin; the payee-ward release cascade)', () => {
	it('each member releases its receive-tally; the seek-first clause carries the cascade ahead of the timer; the payee tally never locks', async () => {
		// n0 A→B (position 2), n1 B→C (position 1), n2 C→A (position 0 — the payee A's own tally,
		// barred). Silent payee: nothing decides, the deadlines do the work.
		const circMembers: MemberSpec[] = [{ id: 'A', types: ['P', 'V'] }, { id: 'B' }, { id: 'C' }]
		const circLinks: LinkSpec[] = [
			{ nonce: 'n0', from: 'A', to: 'B' },
			{ nonce: 'n1', from: 'B', to: 'C' },
			{ nonce: 'n2', from: 'C', to: 'A' },
		]
		const net = buildNet(ring3, liftRefFor(ring3, circMembers, circLinks), LABELS3, {
			A: { driver: repairableReleaseDriver({ payeeVote: () => 'wait' }) },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver() },
		})
		const liftRef = liftRefFor(ring3, circMembers, circLinks, { ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		await a.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })

		// C's n1 deadline is 17000 (position 1); B's n0 deadline would be 19000 (position 2). At
		// 18000 BOTH are released: C released n1 on its timer, and B's seek-first clause (its own
		// give n1 now carries a release) let it release n0 immediately — ahead of its 19000 timer.
		await net.clock.advance(18_000)
		const factsB = await b.store.getFacts(tx)
		expect(factsB.some((pf) => pf.fact.kind === 'release' && pf.fact.tally === 'n1' && pf.fact.signer === c.key)).toBe(true)
		expect(factsB.some((pf) => pf.fact.kind === 'release' && pf.fact.tally === 'n0' && pf.fact.signer === b.key)).toBe(true)
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])
		// The payee's own tally n2 is the documented stall shape: never released, never locked,
		// outcome forever null.
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull()
			expect((await n.store.getFacts(tx)).some((pf) => pf.fact.kind === 'release' && pf.fact.tally === 'n2')).toBe(false)
			expect(await n.store.getReleaseDecision(tx, 'n2')).toBeUndefined()
			expect(conflicts(n.traces)).toEqual([])
		}
	}, 30_000)
})

describe('repairableReleaseDriver — missing params (safe refusal)', () => {
	it('with no expiry/step values the driver arms no timer, never throws, and the node never signs a release', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['B'], {
			B: { driver: repairableReleaseDriver() },
		})
		// ruleSetValues deliberately empty: the deadline fold is undefined end to end.
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		await b.node.ingest({
			liftRef,
			facts: [
				await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			],
		})
		await net.clock.advance(30_000)
		await b.node.advance(tx)
		expect((await b.store.getFacts(tx)).map((pf) => pf.fact.kind)).toEqual(['promise', 'promise', 'promise'])
		expect(b.releases).toEqual([])
		const ctx = (await b.node.liftContext(tx))!
		expect(repairableReleaseDriver().timers(viewFor(ctx, b.key))).toEqual([])
	}, 30_000)
})

describe('repairableReleaseDriver — order-independence of the post-lock final set', () => {
	it('all 720 permutations converge to a byte-identical store; the lock shows the legitimate first-writer dichotomy', async () => {
		const template = liftRefFor(ring3, linearMembers, linearLinks)
		const clock0 = new VirtualClock()
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSetValues: VALUES, ...liveCodes(clock0) })
		const tx = liftRef.transactionCode
		// The post-lock final set: promises, the late commit, B's release, B's reassert.
		const finalSet: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'release', key: 'routine', tally: 'n0' }),
			await signFact(ring3, liftRef, 'B', { kind: 'reassert', key: 'routine', tally: 'n0' }),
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

		// Canonical (key-sorted) serialization: B may re-sign its own promise/reassert mid-stream;
		// ed25519 is deterministic (RFC 8032) so the bytes match the seeded copies, but property
		// insertion order differs — plain JSON would surface that, canon() does not.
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
		let lockedMoves = 0
		let lockedNone = 0
		for (const order of permutations(finalSet)) {
			const fresh = buildNet(ring3, template, ['B'], { B: { driver: repairableReleaseDriver() } })
			const b = fresh.nodes.get('B')!
			for (const pf of order) {
				await b.node.ingest({ liftRef, facts: [pf] })
			}
			// The FACT SET converges byte-identically, whatever the order …
			expect(await b.store.getFacts(tx)).toHaveLength(6)
			const bytes = JSON.stringify(canon(await b.store.getFacts(tx)))
			reference ??= bytes
			expect(bytes).toBe(reference)
			// … and the evaluator reading over it is the same revived value.
			const ctx = (await b.node.liftContext(tx))!
			expect(tallyValue(ctx, 'n0').effect).toBe('moves')
			// The LOCK is legitimately order-dependent (first-writer-wins): either the reassert (or
			// the commit proof) beat the lock — moves, no conflict — or the release locked none first
			// and the revival surfaced as exactly one conflict. Nothing else is acceptable.
			const stored = await b.store.getReleaseDecision(tx, 'n0')
			const cs = conflicts(b.traces).filter((t) => t.tally === 'n0')
			if (stored === 'moves') {
				lockedMoves++
				expect(cs).toEqual([])
			} else {
				expect(stored).toBe('none')
				lockedNone++
				expect(cs).toHaveLength(1)
				expect(cs[0]).toMatchObject({ stored: 'none', current: 'moves' })
			}
		}
		// Both orderings genuinely occur across the permutations.
		expect(lockedMoves).toBeGreaterThan(0)
		expect(lockedNone).toBeGreaterThan(0)
	}, 180_000)
})
