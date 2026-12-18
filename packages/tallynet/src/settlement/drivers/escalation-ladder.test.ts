import { bytesToBase64url } from '../../base64url.js'
import { VirtualClock } from '../../testing/clock.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../../ruleset/chit-proof.js'
import { canonicalFactJson, type SignedFact } from '../../ruleset/facts.js'
import { CONFIRM_KIND, confirmationOf } from '../../ruleset/confirmation.js'
import { alarms, authorisations, liftOutcome, tallyValue } from '../../ruleset/evaluator.js'
import type { DriverView } from '../driver.js'
import {
	type MemberSpec,
	type LinkSpec,
	type NetNode,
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
 * A person step counts only once the signer's tally partner confirms it. The fixtures come from
 * `../test-harness.js`: its `signFact` sets `signerKey` on a high fact, and `buildNet` answers each
 * node's person-key port from the ring, so a raw high fact ingested at its signer's own node is pushed
 * to that member's link partners, whose nodes confirm it. A single-node suite either is the signer's
 * partner (its node confirms what it ingests) or seeds the partner's confirmation itself
 * ({@link confirmOf}). The rungs are read through the harness's canonical shapes — `signedKinds`/
 * `offeredKinds` off the captured trace stream, `tracesOfType` for rejections and alarms.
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

/** `partner`'s confirmation of `pf` over their shared tally — the fact `partner`'s node signs on ingest. */
const confirmOf = (ring: Ring, liftRef: LiftRef, partner: string, tally: string, pf: ProofFact): Promise<ProofFact> =>
	signFact(ring, liftRef, partner, confirmationOf(ring.key(partner), tally, pf.fact))

/** A node's stored routine facts — the part every node holds alike; raw person steps sit only where they may. */
const routineJson = async (node: NetNode, tx: string): Promise<string> =>
	JSON.stringify((await node.store.getFacts(tx)).filter((pf) => pf.fact.key !== 'high'))

/** What a node counts, canonically serialised: a statement two partners confirmed may merge from either copy. */
const countedJson = async (node: NetNode, tx: string): Promise<string> =>
	JSON.stringify((await node.node.liftContext(tx))!.facts.map(canonicalFactJson))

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
			// No high/human fact is ever auto-signed; the routine facts (promises, the vote, the seals)
			// are the only signatures.
			for (const kind of signedKinds(n)) {
				expect(['promise', 'vote.commit', 'seal']).toContain(kind)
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

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = LABELS3.map((l) => net.nodes.get(l)!)
		// All promised, nothing decided — and the driver has offered the convene rung on every node.
		expect(await a.store.getFacts(tx)).toHaveLength(3)
		for (const n of [a, b, c]) {
			expect(offeredKinds(n)).toContain('convene')
			expect(n.releases).toEqual([])
		}

		// A person convenes the roll call through A's own node; B's node, A's partner on n0, confirms it.
		const conveneA = await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' })
		await a.node.ingest({ liftRef, facts: [conveneA] })
		await net.clock.runUntilIdle()
		// With a convene present the abandon rung becomes reachable — offered, never auto-signed.
		for (const n of [a, b, c]) {
			expect(offeredKinds(n)).toContain('abandon')
			expect(n.releases).toEqual([]) // one convene alone releases nothing
		}

		// A strict majority (abandonNeed = 2) abandons, each person through their own node: rung 2 →
		// every tally none, agreed.
		const abandonA = await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })
		const abandonB = await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high' })
		await a.node.ingest({ liftRef, facts: [abandonA] })
		await b.node.ingest({ liftRef, facts: [abandonB] })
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
		// No node ever auto-signed a high/human fact: the only node signatures are promises and partner
		// confirmations (A's promise was test-seeded). Every confirmation was backed by its signer's own node.
		for (const n of [a, b, c]) {
			expect(signedKinds(n).filter((k) => k !== 'promise' && k !== CONFIRM_KIND)).toEqual([])
			expect(tracesOfType(n.traces, 'confirmation-unbacked')).toEqual([])
		}
		// Raw person steps sit only on their signer's node and its partners' (C never holds A's), so the
		// nodes agree on the routine set — 3 promises + 4 confirmations (B of A's convene and abandon, A
		// and C of B's abandon) — and on what they count: the promises and the 3 confirmed person steps.
		const routine = (await a.store.getFacts(tx)).filter((pf) => pf.fact.key !== 'high')
		expect(routine).toHaveLength(7)
		expect(routine.filter((pf) => pf.fact.kind === CONFIRM_KIND)).toHaveLength(4)
		expect(ctx.facts).toHaveLength(6)
		for (const n of [b, c]) {
			expect(await routineJson(n, tx)).toBe(await routineJson(a, tx))
			expect(await countedJson(n, tx)).toBe(await countedJson(a, tx))
		}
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
			facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })],
		})
		await net.clock.runUntilIdle()
		const conveneA = await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' })
		const abandonA = await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [conveneA, abandonA] })
		await net.clock.runUntilIdle()
		// One abandon of the two needed, and it counts (B's node confirmed it): the reading is the rank
		// catch-all over an undecided lift — provisional, so nothing releases and nothing throws.
		// Liveness is a human property here.
		const ctx = (await net.nodes.get('C')!.node.liftContext(tx))!
		expect(ctx.facts.filter((f) => f.kind === 'abandon')).toHaveLength(1)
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
			facts: [await signFact(ring4, liftRef, 'A', { kind: 'promise', key: 'routine' })],
		})
		await net.clock.advance(2000) // all four promises diffuse; D waits (its policy)

		await a.node.ingest({ liftRef, facts: [await signFact(ring4, liftRef, 'A', { kind: 'convene', key: 'high' })] })
		await net.clock.advance(2000)

		// Both partners of n1 — and ONLY they — sign the bilateral void (high, person-signed), each
		// through their own node; each half is confirmed by the signer's partners (B's by A and C, C's by B and D).
		const abandonN1B = await signFact(ring4, liftRef, 'B', { kind: 'abandon', key: 'high', tally: 'n1' })
		const abandonN1C = await signFact(ring4, liftRef, 'C', { kind: 'abandon', key: 'high', tally: 'n1' })
		await b.node.ingest({ liftRef, facts: [abandonN1B] })
		await c.node.ingest({ liftRef, facts: [abandonN1C] })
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
		// evaluated over the complete picture. B is A's and C's only tally partner, so its node is the
		// one that confirms their person steps — the stock confirmation path, run even while B's person
		// refuses the ladder.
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
	it('a stolen high key completing the victim’s abandon(e) lands the −1 on the victim’s own tally; the victim’s node flags the unbacked confirmation', async () => {
		// The documented worst case (catalog/escalation-ladder.md § Known flaws): A colludes, a thief
		// holding B's person key signs B's half of abandon(n0) and hands it to A's node. The key IS
		// registered on n0, so A's node confirms it. B (the victim) sealed honestly. B's node first sees
		// the lift in A's push — the void already in it — and reads n0 none (rung 3 outranks the
		// committed value) → the framed victim B is −1 at its own tally. A node that had already released
		// n0 at commit would instead keep `moves` via the late-veto lock (tally-release-conflict): the
		// short lands only where the void arrived first. The remedy is out of this ticket's scope — but
		// B's node meets a confirmation of a step in its name it never signed and says so, the record
		// shows B "equivocating" (sealed AND voided), and A's node holds the raw fact signed with B's
		// registered key: the fraud is attributable evidence.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A', 'B'], {
			B: { driver: escalationLadderDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		const [a, b] = ['A', 'B'].map((l) => net.nodes.get(l)!)
		const stolen = await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high', tally: 'n0' })
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'seal', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'seal', key: 'routine' }),
			await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' }),
			await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high', tally: 'n0' }), // genuine
			stolen,
		]
		await a.node.ingest({ liftRef, facts: seeded })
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
		// The victim's node names the confirming partner; the raw forgery never left A's node.
		expect(tracesOfType(b.traces, 'confirmation-unbacked').map(({ signer, member }) => ({ signer, member }))).toEqual([
			{ signer: ring3.key('A'), member: ring3.key('B') },
		])
		const holds = async (node: NetNode): Promise<boolean> => (await node.store.getFacts(tx)).some((pf) => pf.sig === stolen.sig)
		expect(await holds(a)).toBe(true)
		expect(await holds(b)).toBe(false)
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
		const conveneA = await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' })
		const abandonA = await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })
		await a.node.ingest({
			liftRef,
			facts: [
				await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
				await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
				conveneA,
				abandonA,
				// B's confirmations ride in the same delivery: the guard reads counted facts, so an abandon
				// still awaiting its partner's confirmation would not hold the seal.
				await confirmOf(ring3, liftRef, 'B', 'n0', conveneA),
				await confirmOf(ring3, liftRef, 'B', 'n0', abandonA),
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
		// B's node confirms A's steps itself (B is A's partner on n0); B's own abandon counts through
		// A's confirmation, seeded as A's node would have signed it.
		const abandonB = await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high' })
		const settledSet: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' }),
			await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' }),
			abandonB,
			await confirmOf(ring3, liftRef, 'A', 'n0', abandonB),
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
		// Deterministic sample: every 126th of the 5040 orders, plus the full reversal.
		const all = permutations(settledSet)
		const sample = all.filter((_, i) => i % 126 === 0)
		sample.push([...settledSet].reverse())

		// Canonical (key-sorted) serialization: the wire format is canonical DAG-CBOR, so convergence
		// is over canonical bytes. B signs its own promise as soon as a foreign fact lands; ed25519 is
		// deterministic (RFC 8032), so its SIGNATURE equals the seeded copy's — but the ProofFact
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
			const fresh = buildNet(ring3, template, ['B'], { B: { driver: escalationLadderDriver() } })
			const b = fresh.nodes.get('B')!
			for (const pf of order) {
				await b.node.ingest({ liftRef, facts: [pf] })
			}
			expect(await b.node.outcome(tx)).toBeNull()
			// The 7 seeded + B's 2 confirmations (A's convene and abandon).
			const stored = await b.store.getFacts(tx)
			expect(stored).toHaveLength(9)
			expect(stored.filter((pf) => pf.fact.kind === CONFIRM_KIND)).toHaveLength(3)
			expect(sortedReleases(b)).toEqual([
				{ tally: 'n0', success: false },
				{ tally: 'n1', success: false },
			])
			const bytes = JSON.stringify(canon(stored))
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
