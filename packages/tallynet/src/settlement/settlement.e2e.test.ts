import { bytesToBase64url } from '../base64url.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import { liftOutcome, type LiftContext } from '../ruleset/evaluator.js'
import { factId, type SignedFact } from '../ruleset/facts.js'
import { VOUCH_KIND, confirmationOf } from '../ruleset/confirmation.js'
import type { Driver, SignRequest } from './driver.js'
import { payeeDecidesDriver } from './drivers/payee-decides.js'
import { escalationLadderDriver } from './drivers/escalation-ladder.js'
import { repairableReleaseDriver } from './drivers/repairable-release.js'
import {
	type MemberSpec,
	type LinkSpec,
	type Net,
	type NetNode,
	type NodeSpec,
	type Ring,
	keyring,
	makeSigner,
	liftRefFor,
	signFact,
	liveCodes,
	buildNet,
	startLift,
	restartNode,
	silentDriver,
	sortedReleases,
	factsJson,
	tracesOfType,
	signedKinds,
	offeredKinds,
	storedCore,
	pdCid,
	ladderCid,
	repairCid,
} from './test-harness.js'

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
 * The shared fixtures (`keyring` / `liftRefFor` / `signFact`), the clocked peers-map network
 * (`buildNet` and its `NodeSpec`/`NetNode`/`Net` types) and the trace read helpers all come from
 * `./test-harness.js` — the one home for the scaffolding these settlement suites used to each copy.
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

/* ── the 3-party linear lift: A ──n0──▶ B ──n1──▶ C (payee = C, the sole voter) ───────────── */

// Every member carries a person (high) key for the person-step suite, which signs ladder rungs with
// them; everywhere else no high fact is ever signed, so the keys are inert.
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

describe('SettlementNode e2e — happy path commits (3-party linear lift)', () => {
	it('every node reads commit, every moving tally releases success exactly once, stores are byte-identical, timers drain', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		// Begin the lift through the production originator entry point: start mints the code, folds the
		// plan, value-checks the route, signs A's promise and seeds it — the byte-identical replacement for
		// the hand-built promise seed (same final 4-fact store).
		const liftRef = await startLift(net, ring3, linearMembers, linearLinks)
		const tx = liftRef.transactionCode

		// Held from `start`: the originator reserved its OWN money — its "pending chit" hold on n0 —
		// synchronously inside `start`, through the same gate every other party's promise passes in
		// `advance`. So A already holds n0 BEFORE any message has flowed (A never restarts in this test,
		// so net.nodes.get('A') is the same node throughout).
		expect(net.nodes.get('A')!.holds).toContain('n0')

		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}

		// Every release balances a prior hold — the "pending chit" symmetry: a node only ever unwinds
		// value it reserved at promise time, the originator (held at `start`) no exception. Set
		// membership, not array equality — holds order follows the in/out link iteration, not release
		// order. Expected sets by topology A —n0→ B —n1→ C: A {n0}, B {n0, n1}, C {n1}.
		for (const n of [a, b, c]) {
			const held = new Set(n.holds)
			for (const { tally } of n.releases) {
				expect(held.has(tally)).toBe(true)
			}
		}
		expect(new Set(a.holds)).toEqual(new Set(['n0']))
		expect(new Set(b.holds)).toEqual(new Set(['n0', 'n1']))
		expect(new Set(c.holds)).toEqual(new Set(['n1']))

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

describe('SettlementNode e2e — start refuses a route-illegal value set (no promise, nothing stored)', () => {
	it('an escalation-ladder abandonNeed too small for the participant count is refused before any promise', async () => {
		// 3 participants; the ladder's `2 × abandonNeed > size(participant)` needs abandonNeed ≥ 2 here
		// (2×2=4 > 3). abandonNeed: 1 → 2 > 3 is false → a route-dependent violation deferred at acceptance,
		// caught by start's route-aware check — refused before any promise is signed or stored.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A', 'B', 'C'], {
			A: { driver: escalationLadderDriver() },
			B: { driver: escalationLadderDriver() },
			C: { driver: escalationLadderDriver() },
		})
		await expect(
			startLift(net, ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: { abandonNeed: 1 } }),
		).rejects.toThrow(/illegal|abandonNeed/i)
		expect(await net.nodes.get('A')!.store.listLifts()).toHaveLength(0)
	})
})

describe('SettlementNode e2e — void path (the payee votes void)', () => {
	it('every node reads void and releases failure; no late-veto conflict', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('void') },
		})
		const liftRef = await startLift(net, ring3, linearMembers, linearLinks)
		const tx = liftRef.transactionCode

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
			B: { driver: silentDriver }, // never promises — still relays and locks its tallies, but holds nothing to release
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
		expect(b.releases).toEqual([]) // B never promised, so it held nothing and gets no release
		expect(await b.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(await b.store.getReleaseDecision(tx, 'n1')).toBe('none')
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])

		// The payee signed its own void; the final set carries NO promise from B (the incomplete set).
		expect(tracesOfType(c.traces, 'fact-signed').some((t) => t.kind === 'vote.void')).toBe(true)
		const finalKinds = (await c.store.getFacts(tx)).map((pf) => `${pf.fact.kind}@${pf.fact.signer}`)
		expect(finalKinds).not.toContain(`promise@${ring3.key('B')}`)
		expect(net.clock.pendingTimers).toBe(0)
	})
})

/** Every ordering of a fact list. */
function permutations<T>(items: readonly T[]): T[][] {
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
		// Begin through the production originator entry point, as the linear happy-path test does. Here A is
		// payer AND payee (['P','V']) — the payee-originator shape the linear lift cannot exercise: A's own
		// promise is seeded by `start` (the explicit-sign path), while A's `vote.commit` is still proposed
		// and gated normally on the ensuing `advance` once every participant has promised.
		const liftRef = await startLift(net, ringC, members, links)
		const tx = liftRef.transactionCode

		// Held from `start`: A sits on BOTH its tallies (n0 as giver, n2 as receiver), so its single
		// originator promise reserves both — same gate, same hold shape as the linear case, now exercised
		// with two links on one member.
		expect(new Set(net.nodes.get('A')!.holds)).toEqual(new Set(['n0', 'n2']))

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

/* ── abort: the originator withdraws a lift it started ────────────────────────────────────── */

// The circular fixture the abort cases share: A ──n0──▶ B ──n1──▶ C ──n2──▶ A, payer = payee = A
// (A carries the voter role, so its vote.void IS the payee's — the member-role dependence abort rides).
const abortRingC = keyring([{ id: 'A', high: true }, { id: 'B' }, { id: 'C' }])
const abortCircMembers: MemberSpec[] = [{ id: 'A', types: ['P', 'V'] }, { id: 'B' }, { id: 'C' }]
const abortCircLinks: LinkSpec[] = [
	{ nonce: 'n0', from: 'A', to: 'B' },
	{ nonce: 'n1', from: 'B', to: 'C' },
	{ nonce: 'n2', from: 'C', to: 'A' },
]

describe('SettlementNode e2e — abort voids a circular lift the originator started', () => {
	it('the originator signs vote.void, every node reads void, both its tallies release failure, no equivocation', async () => {
		// Silent drivers everywhere: only A's seeded promise and A's explicit abort act, so the final set is
		// exactly {promise@A, vote.void@A} and the void is unambiguously A's own withdrawal.
		const net = buildNet(abortRingC, liftRefFor(abortRingC, abortCircMembers, abortCircLinks), ['A', 'B', 'C'], {
			A: { driver: silentDriver },
			B: { driver: silentDriver },
			C: { driver: silentDriver },
		})
		const liftRef = liftRefFor(abortRingC, abortCircMembers, abortCircLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(abortRingC, liftRef, 'A', { kind: 'promise', key: 'routine' })
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })

		// A is payer === payee here (the sole voter), so its vote.void decides — abort is effective.
		expect(await net.nodes.get('A')!.node.abort(tx)).toBe('aborted')
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('void')
		}
		// A sits on n0 (as giver) and n2 (as receiver); both release as failure exactly once, no conflict.
		expect(sortedReleases(a)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n2', success: false },
		])
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(await a.store.getReleaseDecision(tx, 'n2')).toBe('none')
		for (const n of [a, b, c]) {
			expect(tracesOfType(n.traces, 'tally-release-conflict')).toHaveLength(0)
		}
		// The only vote.void is A's single signing; no fact identity carries two signatures across the net.
		expect((await a.store.getFacts(tx)).filter((pf) => pf.fact.kind === 'vote.void')).toHaveLength(1)
		await assertNoEquivocation([a, b, c], tx)
	})

	it('a second abort returns already-decided (the lift is now void) and signs nothing more', async () => {
		const net = buildNet(abortRingC, liftRefFor(abortRingC, abortCircMembers, abortCircLinks), ['A', 'B', 'C'], {
			A: { driver: silentDriver },
			B: { driver: silentDriver },
			C: { driver: silentDriver },
		})
		const liftRef = liftRefFor(abortRingC, abortCircMembers, abortCircLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(abortRingC, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		const a = net.nodes.get('A')!

		expect(await a.node.abort(tx)).toBe('aborted')
		// The withdrawal already decided the lift (void), so a repeat is already-decided — idempotent, no
		// second signing (the already-decided guard precedes already-aborted; see the method's guard order).
		expect(await a.node.abort(tx)).toBe('already-decided')
		expect((await a.store.getFacts(tx)).filter((pf) => pf.fact.kind === 'vote.void')).toHaveLength(1)
		expect(await a.node.outcome(tx)).toBe('void')
	})
})

describe('SettlementNode e2e — abort refuses on a linear lift (no autonomous originator withdrawal under A/B/C)', () => {
	it('the originator is not the void decider: abort returns no-withdrawal, stores no vote.void, leaves the lift undecided', async () => {
		// Begin a linear A→B→C lift through the production start(...); B and C stay silent so the payee C
		// never votes and the lift stays undecided for A to attempt its withdrawal against.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: silentDriver },
			C: { driver: silentDriver },
		})
		const liftRef = await startLift(net, ring3, linearMembers, linearLinks)
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!

		// A is the payer but NOT the payee (C is), so A's vote.void would be authentic-but-inert — abort refuses.
		expect(await a.node.abort(tx)).toBe('no-withdrawal')
		const kinds = (await a.store.getFacts(tx)).map((pf) => `${pf.fact.kind}@${pf.fact.signer}`)
		expect(kinds).not.toContain(`vote.void@${ring3.key('A')}`)
		expect(await a.node.outcome(tx)).toBeNull()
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

/* ══ restart / resume: a node re-arms its stored lifts' timers on start-up ══════════════════ */

describe('SettlementNode e2e — restart under C (repairable-release) re-fires the overdue release', () => {
	it('B is down across the release(n0) deadline; resume() signs release(n0) and n0 settles void — matching a control', async () => {
		// Silent payee C (never commits) → a stuck lift whose only progress is B's timed release(n0) at
		// expiry + grace + step×position(n0) = 10000 + 5000 + 2000×1 = 17000 (the repairable-release
		// silent-payee shape in drivers/repairable-release.test.ts).
		const VALUES = { expiry: 10_000, step: 2_000, deliveryBound: 500 }
		const N0_DEADLINE = 17_000

		// Control: B stays up; its armed release:n0 timer fires at the deadline and locks n0 'none'.
		const control = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid }), ['A', 'B', 'C'], {
			A: { driver: repairableReleaseDriver() },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver({ payeeVote: () => 'wait' }) },
		})
		const controlLift = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid, ruleSetValues: VALUES, ...liveCodes(control.clock) })
		await control.nodes.get('A')!.node.ingest({ liftRef: controlLift, facts: [await signFact(ring3, controlLift, 'A', { kind: 'promise', key: 'routine' })] })
		await control.clock.advance(N0_DEADLINE + 1_000)
		const controlB = control.nodes.get('B')!
		expect(await controlB.store.getReleaseDecision(controlLift.transactionCode, 'n0')).toBe('none')
		expect(await controlB.node.outcome(controlLift.transactionCode)).toBeNull()

		// Restart run: same topology; crash B BEFORE its deadline, advance past it with B's timer gone.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid }), ['A', 'B', 'C'], {
			A: { driver: repairableReleaseDriver() },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver({ payeeVote: () => 'wait' }) },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid, ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.advance(1_000) // promises diffuse; B armed release:n0 at 17000, not yet fired
		expect(await net.nodes.get('B')!.store.getReleaseDecision(tx, 'n0')).toBeUndefined()

		// Crash B (dispose cancels its armed release:n0 timer), then run the clock past the deadline with
		// nothing armed for B — the timed release that a live B would have fired is now dead.
		const freshB = restartNode(net, ring3, liftRef, 'B')
		await net.clock.advance(N0_DEADLINE + 3_000) // now well past 17000; freshB has no armed timer
		expect(await freshB.store.getReleaseDecision(tx, 'n0')).toBeUndefined() // still dead — resume has not run
		expect(signedKinds(freshB)).toEqual([]) // the restarted instance has signed nothing yet

		// Start-up: resume re-activates the stored lift; the OVERDUE release(n0) signs on the advance loop
		// itself (the node's authorisedNow/clockExpects gate, not a timer), exactly as the control ended.
		await freshB.node.resume()
		expect(signedKinds(freshB)).toContain('release')
		expect(await freshB.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(sortedReleases(freshB)).toEqual([{ tally: 'n0', success: false }])
		expect(await freshB.node.outcome(tx)).toBeNull() // still stuck (no commit) — just as the control is
	}, 30_000)
})

/**
 * No-equivocation invariant across a whole net: no fact identity + key class carries two DIFFERENT
 * signatures anywhere. Each node signs only its own facts (the harness signer's owned-key gate),
 * ed25519 is deterministic, and the advance fixpoint skips held facts — so a node (even a takeover
 * instance over a different in-memory identity) can never produce a second signing of one fact.
 */
async function assertNoEquivocation(nodes: NetNode[], tx: string): Promise<void> {
	const sigByIdentity = new Map<string, string>()
	for (const n of nodes) {
		for (const pf of await n.store.getFacts(tx)) {
			const id = `${factId(pf.fact)}|${pf.fact.key}`
			const prior = sigByIdentity.get(id)
			if (prior !== undefined) {
				expect(pf.sig).toBe(prior) // same identity + key ⇒ same signature; never two signings
			} else {
				sigByIdentity.set(id, pf.sig)
			}
		}
	}
}

describe('SettlementNode e2e — takeover: a restarted node signs under the SAME member key, no equivocation', () => {
	it('freshB resumes member B, signs release(n0) under B’s key, and no fact identity carries two signatures across the net', async () => {
		// Silent payee C → a stuck lift whose only progress is B's timed release(n0) at
		// expiry + grace + step×position(n0) = 10000 + 5000 + 2000×1 = 17000. The takeover: crash B's node,
		// stand a FRESH node up over B's SAME store (restartNode reuses B's spec, so ownedKeys defaults to
		// {ring3.key('B')} and selfIn resolves the SAME member B — this is the per-lift takeover identity).
		const VALUES = { expiry: 10_000, step: 2_000, deliveryBound: 500 }
		const N0_DEADLINE = 17_000

		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid }), ['A', 'B', 'C'], {
			A: { driver: repairableReleaseDriver() },
			B: { driver: repairableReleaseDriver() },
			C: { driver: repairableReleaseDriver({ payeeVote: () => 'wait' }) },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: repairCid, ruleSetValues: VALUES, ...liveCodes(net.clock) })
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.advance(1_000) // promises diffuse; B armed release:n0 at 17000, not yet fired
		expect(await net.nodes.get('B')!.store.getReleaseDecision(tx, 'n0')).toBeUndefined()

		// Crash B (dispose cancels its armed release:n0 timer) and take over its member position with a fresh
		// instance over the SAME store, then run the clock past the deadline with nothing armed for B.
		const freshB = restartNode(net, ring3, liftRef, 'B')
		await net.clock.advance(N0_DEADLINE + 3_000)
		expect(await freshB.store.getReleaseDecision(tx, 'n0')).toBeUndefined() // still dead — resume has not run
		expect(signedKinds(freshB)).toEqual([]) // the restarted instance has signed nothing yet

		// Start-up: resume re-activates the stored lift; the OVERDUE release(n0) signs on the advance loop
		// itself (the node's authorisedNow/clockExpects gate, not a timer).
		await freshB.node.resume()
		expect(signedKinds(freshB)).toContain('release')
		expect(await freshB.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(sortedReleases(freshB)).toEqual([{ tally: 'n0', success: false }])
		expect(await freshB.node.outcome(tx)).toBeNull() // still stuck (silent payee) — just a timed release

		// The takeover identity: the release freshB signed carries member B's key — a single B-signed release.
		const bReleases = (await freshB.store.getFacts(tx)).filter((pf) => pf.fact.kind === 'release' && pf.fact.signer === ring3.key('B'))
		expect(bReleases).toHaveLength(1)

		// Diffuse the release to peers (one LATENCY_MS push), bounded so recovery (armed near the 600_000 code
		// expiry) never fires — then assert no peer produced a second B-signed release.
		await net.clock.advance(1_000)
		await assertNoEquivocation(['A', 'B', 'C'].map((l) => net.nodes.get(l)!), tx) // net.nodes.get('B') is now freshB
	}, 30_000)
})

describe('SettlementNode e2e — restart under A/B (payee-decides) re-arms the recovery loop', () => {
	it('a restarted inbound-dropped node pulls a peer’s settled set and converges — only because resume() re-armed recovery', async () => {
		// The recovery-liveness shape: A’s inbound is dropped but it may pull; B + C settle commit without
		// it. A is then crashed and restarted over its SAME store; resume() is the only thing that re-arms
		// its recovery loop (a crash loses the in-memory timer), and the re-armed tick pulls B’s full set.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit'), dropInbound: true, fetchFromPeers: true },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })

		// B + C settle commit; A is stuck with only its own promise (its inbound pushes are dropped).
		await net.clock.advance(1_000)
		expect(await net.nodes.get('B')!.node.outcome(tx)).toBe('commit')
		expect(await net.nodes.get('A')!.node.outcome(tx)).toBeNull()

		// Crash A (its armed recovery timer is cancelled) and rebuild it over the SAME store (keeping its
		// dropInbound + fetchFromPeers spec). Fresh instance: empty traces/releases, persisted store.
		const freshA = restartNode(net, ring3, liftRef, 'A')
		expect(await freshA.store.getReleaseDecision(tx, 'n0')).toBeUndefined()

		await freshA.node.resume()
		await net.clock.runUntilIdle()
		expect(await freshA.node.outcome(tx)).toBe('commit')
		expect(await freshA.store.getReleaseDecision(tx, 'n0')).toBe('moves')
		expect(sortedReleases(freshA)).toEqual([{ tally: 'n0', success: true }])
		expect(tracesOfType(freshA.traces, 'facts-pulled').some((t) => t.ok)).toBe(true)
		expect(net.clock.pendingTimers).toBe(0)
	}, 30_000)

	it('a node restarted AFTER expiry still re-arms recovery and converges (the post-expiry give-up window)', async () => {
		// The same recovery-liveness shape, but the crash lands PAST the lift's expiry — inside the hour-
		// wide post-expiry give-up window where a live node's recovery loop keeps polling. resume() must
		// re-establish that loop (it passes progressed=true so scheduleRecoveryTick's post-expiry storm
		// guard does not swallow the arm); resuming the old way (progressed=false) left the lift stuck.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit'), dropInbound: true, fetchFromPeers: true },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock)) // expiry 600_000
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.advance(1_000)
		expect(await net.nodes.get('B')!.node.outcome(tx)).toBe('commit')
		expect(await net.nodes.get('A')!.node.outcome(tx)).toBeNull()

		// Crash A (dispose cancels its pre-expiry recovery timer, armed ~expiry+grace), THEN run the clock
		// well past expiry with A dead — so its recovery tick never fired and the resume lands post-expiry.
		const freshA = restartNode(net, ring3, liftRef, 'A')
		await net.clock.advance(700_000) // now ~701_000, past expiry 600_000 + grace, still within give-up
		expect(await freshA.node.outcome(tx)).toBeNull() // still stuck — resume has not run

		await freshA.node.resume()
		await net.clock.runUntilIdle()
		expect(await freshA.node.outcome(tx)).toBe('commit')
		expect(await freshA.store.getReleaseDecision(tx, 'n0')).toBe('moves')
		expect(sortedReleases(freshA)).toEqual([{ tally: 'n0', success: true }])
		expect(tracesOfType(freshA.traces, 'facts-pulled').some((t) => t.ok)).toBe(true)
		expect(net.clock.pendingTimers).toBe(0)
	}, 30_000)
})

describe('SettlementNode e2e — resume() is idempotent across a whole settled net', () => {
	it('resuming every node twice on a finished (committed) lift arms nothing, signs nothing, releases nothing', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: referenceDriver('commit') },
			B: { driver: referenceDriver('commit') },
			C: { driver: referenceDriver('commit') },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
		await net.clock.runUntilIdle()

		const nodes = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of nodes) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		const signsBefore = nodes.map((n) => signedKinds(n).length)
		const releasesBefore = nodes.map((n) => n.releases.length)
		expect(net.clock.pendingTimers).toBe(0)

		// A finished lift arms nothing on resume (fixpoint holds, releases locked, no driver deadline left,
		// recovery clears on settled) — and a second resume changes nothing either.
		for (const n of nodes) {
			await n.node.resume()
			await n.node.resume()
		}
		expect(net.clock.pendingTimers).toBe(0)
		nodes.forEach((n, i) => {
			expect(signedKinds(n).length).toBe(signsBefore[i])
			expect(n.releases.length).toBe(releasesBefore[i])
		})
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

// Cross-reference: `drivers/payee-decides.test.ts` holds payeeDecidesDriver's OWN policy proofs
// (commit/void decision, the silent-payee stall, the recovery reverse(e)). This case is the
// cross-driver value-threading regression — it asserts the proposed CID + `{}` map ride the stored
// lift core on every node — so it is NOT a duplicate of that file's happy path; the two split that way.
describe('SettlementNode e2e — rule set A (payee-decides), the PRODUCTION driver commits end to end', () => {
	it('swaps in payeeDecidesDriver(): every node commits, every tally releases, stores byte-identical, {} threads onto the core', async () => {
		// A declares NO originator params — `{}` is payee-decides' one legal value map, not an omission.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver() },
		})
		const liftRef = await startLift(net, ring3, linearMembers, linearLinks)
		const tx = liftRef.transactionCode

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
		const liftRef = await startLift(net, ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: VALUES3 })
		const tx = liftRef.transactionCode

		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		// 7 facts: 3 promise + 1 vote.commit + 3 seal, byte-identical everywhere (no person step, so no
		// raw high fact and no confirmation for the stores to differ by).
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
			const liftRef = await startLift(net, ring3, linearMembers, linearLinks, { ruleSet: repairCid, ruleSetValues: VALUES })
			const tx = liftRef.transactionCode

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

/* ══ person-signed facts: confirmed by the signer's tally partner, end to end ═══════════════ */

/**
 * The facts a node would serve a pull — its routine set, raw high facts stripped. Nodes holding the
 * same lift legitimately differ in raw high facts (only the signer's node and its link partners hold
 * one), so with person steps in play this, not the raw store, is what converges byte for byte.
 */
async function routineJson(n: NetNode, tx: string): Promise<string> {
	return JSON.stringify((await n.node.serveFacts(tx))!.facts)
}

/** The facts the lift's conditions count at `n` (`liftContext`'s read through the confirmations). */
async function countedJson(n: NetNode, tx: string): Promise<string> {
	return JSON.stringify((await n.node.liftContext(tx))!.facts)
}

/** Member labels back from routine keys, and `kind@label` for a fact — the readable form the assertions below compare. */
function labeller(ring: Ring, labels: readonly string[]): { labelOf: (key: string) => string | undefined; named: (fact: SignedFact) => string } {
	const byKey = new Map(labels.map((l) => [ring.key(l), l]))
	return { labelOf: (key) => byKey.get(key), named: (fact) => `${fact.kind}@${byKey.get(fact.signer)}` }
}

/** The person steps `n` counts, named and sorted. */
async function countedHigh(n: NetNode, tx: string, named: (fact: SignedFact) => string): Promise<{ node: string; counted: string[] }> {
	return { node: n.label, counted: (await n.node.liftContext(tx))!.facts.filter((f) => f.key === 'high').map(named).sort() }
}

/**
 * The ladder over the 3-party line, every node running its production driver: payee C's host commit
 * gate vetoes, so the lift never decides and the human rungs are the only way out. Returns once every
 * member has promised.
 */
async function jammedLadder(specs: Record<string, NodeSpec> = {}): Promise<{ net: Net; liftRef: LiftRef; nodes: NetNode[] }> {
	const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid }), ['A', 'B', 'C'], {
		A: { driver: escalationLadderDriver(), ...specs.A },
		B: { driver: escalationLadderDriver(), ...specs.B },
		C: { driver: escalationLadderDriver(), shouldCommit: false, ...specs.C },
	})
	const liftRef = liftRefFor(ring3, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: { abandonNeed: 2 }, ...liveCodes(net.clock) })
	await net.nodes.get('A')!.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })] })
	await net.clock.runUntilIdle()
	return { net, liftRef, nodes: ['A', 'B', 'C'].map((l) => net.nodes.get(l)!) }
}

describe('SettlementNode e2e — a person-signed fact counts once the signer’s tally partner confirms it', () => {
	const { labelOf, named } = labeller(ring3, ['A', 'B', 'C'])

	it('partner-confirmed convene + majority abandon voids a jammed lift everywhere; an unregistered-key claim is refused by the partner and never counts', async () => {
		// Each person signs at their own node, which pushes the raw step to its link partners alone; a
		// partner that finds the key among those the member registered on their shared tally signs a
		// routine `vouch`, and that confirmation is what diffuses and counts.
		const { net, liftRef, nodes } = await jammedLadder()
		const tx = liftRef.transactionCode
		const [a, b, c] = nodes
		const rawHigh = async (n: NetNode): Promise<string[]> =>
			(await n.store.getFacts(tx)).filter((pf) => pf.fact.key === 'high').map((pf) => named(pf.fact)).sort()
		// All promised; jammed (C vetoes), nothing decided.
		for (const n of nodes) {
			expect((await n.store.getFacts(tx)).map((pf) => pf.fact.kind)).toEqual(['promise', 'promise', 'promise'])
			expect(await n.node.outcome(tx)).toBeNull()
		}

		// A's person convenes and abandons at A's node. C's node holds an abandon in C's name signed with
		// a key C never registered: self-authentic, so C's own node keeps it, but C's partner B refuses
		// to confirm it. Had it counted, it and A's abandon would make the majority and void the lift.
		const stray = makeSigner()
		const strayFact: SignedFact = { kind: 'abandon', signer: ring3.key('C'), key: 'high' }
		const strayClaim: ProofFact = {
			fact: strayFact,
			sig: bytesToBase64url(await stray.sign(proofFactPreimage(liftRef, strayFact))),
			signerKey: bytesToBase64url(stray.publicKey),
		}
		await a.node.ingest({
			liftRef,
			facts: [await signFact(ring3, liftRef, 'A', { kind: 'convene', key: 'high' }), await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })],
		})
		await c.node.ingest({ liftRef, facts: [strayClaim] })
		await net.clock.runUntilIdle()

		expect(tracesOfType(b.traces, 'fact-rejected').map((r) => r.reason)).toContain(`person-key-refused:${ring3.key('C')}`)
		for (const n of nodes) {
			expect(await countedHigh(n, tx, named)).toEqual({ node: n.label, counted: ['abandon@A', 'convene@A'] })
			expect(n.releases).toEqual([]) // one counted abandon is below abandonNeed 2
		}

		// B's person abandons at B's node: with A's, a strict majority — every node counts it through A's
		// and C's confirmations, and the majority-abandon rung voids every tally over the undecided lift.
		await b.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'B', { kind: 'abandon', key: 'high' })] })
		await net.clock.runUntilIdle()

		for (const n of nodes) {
			expect(await countedHigh(n, tx, named)).toEqual({ node: n.label, counted: ['abandon@A', 'abandon@B', 'convene@A'] })
			expect(await n.node.outcome(tx)).toBeNull()
			expect(tracesOfType(n.traces, 'confirmation-unbacked')).toHaveLength(0)
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: false },
			{ tally: 'n1', success: false },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])

		// Each raw step sits only on its signer's node and that node's link partners — never relayed —
		// while every partner's confirmation reaches every node.
		expect(await rawHigh(a)).toEqual(['abandon@A', 'abandon@B', 'convene@A'])
		expect(await rawHigh(b)).toEqual(['abandon@A', 'abandon@B', 'convene@A'])
		expect(await rawHigh(c)).toEqual(['abandon@B', 'abandon@C'])
		const confirmations = (await a.store.getFacts(tx))
			.filter((pf) => pf.fact.kind === VOUCH_KIND)
			.map((pf) => `${labelOf(pf.fact.signer)}/${pf.fact.tally}: ${named(pf.fact.confirms!)}`)
			.sort()
		expect(confirmations).toEqual(['A/n0: abandon@B', 'B/n0: abandon@A', 'B/n0: convene@A', 'C/n1: abandon@B'])
		expect(await routineJson(b, tx)).toBe(await routineJson(a, tx))
		expect(await routineJson(c, tx)).toBe(await routineJson(a, tx))
		expect(await countedJson(b, tx)).toBe(await countedJson(a, tx))
		expect(await countedJson(c, tx)).toBe(await countedJson(a, tx))
	})

	it('a partner with no person-key port confirms nothing: the step is refused unchecked and counts on no node', async () => {
		const { net, liftRef, nodes } = await jammedLadder({ B: { personKeys: false } })
		const tx = liftRef.transactionCode
		const [a, b] = nodes
		await a.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'A', { kind: 'abandon', key: 'high' })] })
		await net.clock.runUntilIdle()

		expect(tracesOfType(b.traces, 'fact-rejected').map((r) => r.reason)).toContain(`person-key-unchecked:${ring3.key('A')}`)
		for (const n of nodes) {
			expect(await countedHigh(n, tx, named)).toEqual({ node: n.label, counted: [] })
			expect((await n.store.getFacts(tx)).filter((pf) => pf.fact.kind === VOUCH_KIND)).toEqual([])
		}
	})

	it('a lying partner’s confirmation counts everywhere and is signed by it; the member’s own node raises confirmation-unbacked naming it', async () => {
		// B confirms an abandon in A's name that A's person never signed. Nothing remote can tell — B
		// is A's tally partner, the one party entitled to vouch — so it counts; but the confirmation
		// carries B's signature, and A's node, holding no such step of its own, names B.
		const { net, liftRef, nodes } = await jammedLadder()
		const tx = liftRef.transactionCode
		const [a, b, c] = nodes
		const neverSigned: SignedFact = { kind: 'abandon', signer: ring3.key('A'), key: 'high' }
		await b.node.ingest({ liftRef, facts: [await signFact(ring3, liftRef, 'B', confirmationOf(ring3.key('B'), 'n0', neverSigned))] })
		await net.clock.runUntilIdle()

		expect(await countedHigh(c, tx, named)).toEqual({ node: 'C', counted: ['abandon@A'] })
		const evidence = (await c.store.getFacts(tx)).filter((pf) => pf.fact.kind === VOUCH_KIND).map((pf) => pf.fact.signer)
		expect(evidence).toEqual([ring3.key('B')])
		expect(tracesOfType(a.traces, 'confirmation-unbacked').map(({ signer, member }) => ({ signer, member }))).toEqual([
			{ signer: ring3.key('B'), member: ring3.key('A') },
		])
		for (const n of [b, c]) {
			expect(tracesOfType(n.traces, 'confirmation-unbacked')).toHaveLength(0)
		}
	})
})

/* ── order independence with person steps: the inverse of the 13.897 split ──────────────────── */

describe('SettlementNode e2e — person steps settle the same in every arrival order', () => {
	// A registered two person keys on its tally with B, so one abandon reaches B twice, once under each.
	const ringK = keyring([{ id: 'A', high: 2 }, { id: 'B', high: true }, { id: 'C', high: true }])

	it('120 orders at B (both A’s and C’s partner): identical counted set, outcome, per-tally release decision and store', async () => {
		// Under the old pledge, one ordering of these facts transiently counted an abandon that a later
		// fact excluded, so the first-writer-wins release lock split across orders (30 of 120 locked
		// none/none, the rest stayed pending). Counting is now monotone — no fact un-counts another —
		// so every order locks the same decision. Each fact arrives from its signer's node, B's own
		// abandon from B's own person.
		const liftRef = liftRefFor(ringK, linearMembers, linearLinks, { ruleSet: ladderCid, ruleSetValues: { abandonNeed: 2 } })
		const tx = liftRef.transactionCode
		const { named } = labeller(ringK, ['A', 'B', 'C'])
		const bAbandon = await signFact(ringK, liftRef, 'B', { kind: 'abandon', key: 'high' })
		const base: ProofFact[] = await Promise.all(['A', 'B', 'C'].map((l) => signFact(ringK, liftRef, l, { kind: 'promise', key: 'routine' })))
		const permuted: ProofFact[] = [
			await signFact(ringK, liftRef, 'A', { kind: 'convene', key: 'high' }, 0),
			await signFact(ringK, liftRef, 'A', { kind: 'abandon', key: 'high' }, 0),
			await signFact(ringK, liftRef, 'A', { kind: 'abandon', key: 'high' }, 1),
			bAbandon,
			await signFact(ringK, liftRef, 'C', confirmationOf(ringK.key('C'), 'n1', bAbandon.fact)),
		]
		const fromOf = (pf: ProofFact) => (pf.fact.signer === ringK.key('B') ? undefined : { key: pf.fact.signer })

		let reference: string | undefined
		for (const order of permutations(permuted)) {
			const b = buildNet(ringK, liftRef, ['B'], { B: { driver: silentDriver } }).nodes.get('B')!
			for (const pf of [...base, ...order]) {
				await b.node.ingest({ liftRef, facts: [pf] }, fromOf(pf))
			}
			// A's two signings of one abandon are one step, confirmed once; with B's it is a majority.
			expect(await countedHigh(b, tx, named)).toEqual({ node: 'B', counted: ['abandon@A', 'abandon@B', 'convene@A'] })
			expect((await b.store.getFacts(tx)).filter((pf) => pf.fact.kind === VOUCH_KIND)).toHaveLength(3)
			const release = { n0: await b.store.getReleaseDecision(tx, 'n0'), n1: await b.store.getReleaseDecision(tx, 'n1') }
			expect(release).toEqual({ n0: 'none', n1: 'none' })
			const settled = JSON.stringify({
				counted: await countedJson(b, tx),
				outcome: await b.node.outcome(tx),
				release,
				store: await factsJson(b, tx),
			})
			reference ??= settled
			expect(settled).toBe(reference)
		}
	})
})
