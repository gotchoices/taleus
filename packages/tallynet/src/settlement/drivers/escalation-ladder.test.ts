import { bytesToBase64url } from '../../base64url.js'
import { VirtualClock } from '../../testing/clock.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../../ruleset/chit-proof.js'
import type { SignedFact } from '../../ruleset/facts.js'
import { alarms, authorisations, liftOutcome, tallyValue } from '../../ruleset/evaluator.js'
import type { DriverView } from '../driver.js'
import {
	type MemberSpec,
	type LinkSpec,
	type Ring,
	keyring,
	liftRefFor,
	signFact,
	liveCodes,
	buildNet,
	sortedReleases,
	factsJson,
	signedKinds,
	offeredKinds,
	tracesOfType,
	ladderCid,
} from '../test-harness.js'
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
 * The fixtures come from `../test-harness.js`, the one home for the scaffolding these settlement
 * suites used to copy: its `signFact` sets `signerKey` on a high fact, and `buildNet` answers each
 * node's `FactSigner.highPublicKey` from the ring, so a node co-emits its routine-signed `high-key`
 * pledge whenever it signs its own promise under this `key: 'high'` rule set — ingest then resolves
 * every member's high key from the stored pledges, never from a port. A HAND-SEEDED promise never
 * co-emits: each suite that seeds a member's promise seeds that member's pledge too ({@link pledgeOf}),
 * or the member's high facts drop unresolved. The high-key rungs here are read through the shared harness's canonical
 * shapes — `signedKinds`/`offeredKinds` off the captured trace stream, `tracesOfType` for rejections.
 */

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

/**
 * A member's `high-key` pledge, hand-seeded beside every hand-seeded promise: a node co-emits its
 * own pledge only when IT signs its promise inside `advance`, so a test-seeded promise must carry
 * its pledge or the member's high facts drop unresolved.
 */
const pledgeOf = (ring: Ring, liftRef: LiftRef, label: string): Promise<ProofFact> =>
	signFact(ring, liftRef, label, { kind: 'high-key', key: 'routine', highKey: ring.high(label) })

describe('escalationLadderDriver — commit + full seal (the happy path, ship signal)', () => {
	it('all promise, the payee commits, every participant seals; every tally moves and reads rung 1', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), LABELS3, {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		const pledgeA = await pledgeOf(ring3, liftRef, 'A')

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA, pledgeA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		// 3 promises + 3 high-key pledges + the payee's vote.commit + 3 seals, byte-identical everywhere.
		expect(await a.store.getFacts(tx)).toHaveLength(10)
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
			// No high/human fact is ever auto-signed; the routine facts (promises with their co-emitted
			// high-key pledges, the vote, the seals) are the only signatures.
			for (const kind of signedKinds(n)) {
				expect(['promise', 'high-key', 'vote.commit', 'seal']).toContain(kind)
			}
			// The convene offer is unavoidable (the all-promised → commit window) but MOOT: the seal
			// completed. It surfaces exactly once per node (the offer dedup); no abandon is ever
			// offered (no convene fact exists, so the rung is unreachable).
			expect(offeredKinds(n).filter((k) => k === 'convene')).toEqual(['convene'])
			expect(offeredKinds(n)).not.toContain('abandon')
		}
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('escalationLadderDriver — convene + majority abandon voids the whole lift', () => {
	it('a jammed lift is convened and a strict majority of abandons reads every tally none, agreed', async () => {
		// The jam: the payee's commit gate vetoes, so the lift never decides — the stall from the
		// payee-decides suite, now with the ladder above it.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), LABELS3, {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver(), shouldCommit: false },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		const pledgeA = await pledgeOf(ring3, liftRef, 'A')

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA, pledgeA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		// All promised (each promise with its high-key pledge), nothing decided — and the driver has
		// offered the convene rung on every node.
		expect(await a.store.getFacts(tx)).toHaveLength(6)
		for (const n of [a, b, c]) {
			expect(offeredKinds(n)).toContain('convene')
			expect(n.releases).toEqual([])
		}

		// A person convenes the roll call: the test signs A's high-keyed convene and ingests it.
		const conveneA = await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' })
		await a.node.ingest({ liftRef, facts: [conveneA] })
		await net.clock.runUntilIdle()
		// With a convene present the abandon rung becomes reachable — offered, never auto-signed.
		for (const n of [a, b, c]) {
			expect(offeredKinds(n)).toContain('abandon')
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
		// No node ever auto-signed a high/human fact: the only node signatures are promises and their
		// co-emitted high-key pledges (A's own were test-seeded, so A's node signed nothing at all).
		for (const n of [a, b, c]) {
			expect(signedKinds(n).filter((k) => k !== 'promise' && k !== 'high-key')).toEqual([])
		}
		expect(await a.store.getFacts(tx)).toHaveLength(9)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
	})

	it('a convene with abandons below abandonNeed releases nothing — the lift stays provisional (stays locked)', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), LABELS3, {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver(), shouldCommit: false },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({
			liftRef,
			facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }), await pledgeOf(ring3, liftRef, 'A')],
		})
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
		const net = buildNet(ring4, liftRefFor(ring4, members4, links4, { ruleSet: ladderCid }), labels4, {
			A: { driver: escalationLadderDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver() },
			D: { driver: escalationLadderDriver({ payeeVote: voidThenCommit }) },
		})
		const liftRef = liftRefFor(ring4, members4, links4, { ruleSet: ladderCid, ruleSetValues: { abandonNeed: 3 }, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const [a, b, c, d] = labels4.map((l) => net.nodes.get(l)!)

		// advance(), not runUntilIdle(): the staged steps must stay inside the TTL — running the
		// recovery loop to its give-up ceiling would put `now` hours past expiry and the consensus
		// gate would then refuse D's vote.commit (anyCodeExpired).
		await a.node.ingest({
			liftRef,
			facts: [await signFact(ring4, liftRef, 'A', { kind: 'promise', key: 'routine' }), await pledgeOf(ring4, liftRef, 'A')],
		})
		await net.clock.advance(2000) // all four promises (with their high-key pledges) diffuse; D waits (its policy)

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

	it('a high-keyed fact in the keyless member’s name with no claimed key drops at ingest (high-key-unclaimed)', async () => {
		const net = buildNet(ringCheat, liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A'], {
			A: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!
		// The cheat: B's routine key signs the preimage but the fact CLAIMS key 'high' — and carries no
		// claimed `signerKey`. A high fact is authenticated against its OWN claimed key, so a bare one is
		// unverifiable and dropped (high-key-unclaimed), never stored.
		const fact: SignedFact = { kind: 'abandon', signer: ringCheat.key('B'), key: 'high' }
		const sig = bytesToBase64url(await ringCheat.signerFor('B', 'routine').sign(proofFactPreimage(liftRef, fact)))
		await a.node.ingest({ liftRef, facts: [{ fact, sig }] })
		await net.clock.runUntilIdle()
		// The forgery never enters the store (A's node signs its OWN promise during the same ingest's
		// advance — that routine fact is the only thing stored).
		expect((await a.store.getFacts(tx)).some((pf) => pf.fact.kind === 'abandon')).toBe(false)
		const reasons = tracesOfType(a.traces, 'fact-rejected').map((r) => r.reason)
		expect(reasons.some((r) => r.startsWith('high-key-unclaimed'))).toBe(true)
	})

	it('a majority void moves no value past the refusing cheat, and a routine-keyed rung is never authorised', async () => {
		// B (the cheat's node) runs plain payee-decides under the ladder CID: promises, ignores the
		// ladder, never seals. Seed the full void-over-commit set in ONE ingest so the rank is first
		// evaluated over the complete picture.
		const net = buildNet(ringCheat, liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSet: ladderCid }), ['B'], {
			B: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		const seeded: ProofFact[] = [
			await signFact(ringCheat, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ringCheat, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ringCheat, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await pledgeOf(ringCheat, liftRef, 'A'), // single-pass ingest: pledges and high facts are order-independent within a delivery
			await pledgeOf(ringCheat, liftRef, 'C'), // (B custodies no high pair — no pledge, the point)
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
		const net = buildNet(ringCheat, liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSet: ladderCid }), ['B'], {
			B: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ringCheat, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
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
		expect(offeredKinds(b)).toContain('convene')
		expect(signedKinds(b)).toEqual([])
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
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['B'], {
			B: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const b = net.nodes.get('B')!
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await pledgeOf(ring3, liftRef, 'A'),
			await pledgeOf(ring3, liftRef, 'B'),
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
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A'], {
			A: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!
		await a.node.ingest({
			liftRef,
			facts: [
				await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
				await pledgeOf(ring3, liftRef, 'A'),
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
		expect(signedKinds(a)).not.toContain('seal')
		expect((await a.store.getFacts(tx)).some((pf) => pf.fact.kind === 'seal')).toBe(false)
		expect(alarms(ctx)).toEqual([])
	})
})

describe('escalationLadderDriver — order-independence of the settled void set', () => {
	it('sampled permutations of the majority-void set converge to a byte-identical store, same releases, null outcome', async () => {
		const template = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid })
		const clock0 = new VirtualClock()
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(clock0) })
		const tx = liftRef.transactionCode
		const settledSet: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await pledgeOf(ring3, liftRef, 'A'),
			await pledgeOf(ring3, liftRef, 'B'),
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
		// Deterministic sample: every 1008th of the 40320 orders, plus the full reversal.
		const all = permutations(settledSet)
		const sample = all.filter((_, i) => i % 1008 === 0)
		sample.push([...settledSet].reverse())

		// Canonical (key-sorted) serialization: the wire format is canonical DAG-CBOR, so convergence
		// is over canonical bytes. B signs its own promise (co-emitting its high-key pledge) as soon
		// as a foreign fact lands; ed25519 is deterministic (RFC 8032), so each SIGNATURE equals the
		// seeded copy's — but the ProofFact objects were built with different property insertion
		// order, which plain JSON would surface.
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
			const fresh = buildNet(ring3, template, ['B'], { B: { driver: escalationLadderDriver() } })
			const b = fresh.nodes.get('B')!
			for (const pf of order) {
				await b.node.ingest({ liftRef, facts: [pf] })
			}
			// Per-fact one-shot delivery is NOT convergent for high facts: a pledge arriving after its
			// member's high fact dropped that high fact, and nothing re-delivers inside the loop. The
			// next exchange does — simulate it with one full-set re-ingest, then assert convergence.
			await b.node.ingest({ liftRef, facts: settledSet })
			expect(await b.node.outcome(tx)).toBeNull()
			expect(await b.store.getFacts(tx)).toHaveLength(8)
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
