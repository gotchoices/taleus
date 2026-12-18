import type { ProofFact } from '../../ruleset/chit-proof.js'
import { alarms, tallyValue } from '../../ruleset/evaluator.js'
import { payeeDecidesDriver } from './payee-decides.js'
import {
	type MemberSpec,
	type LinkSpec,
	keyring,
	liftRefFor,
	signFact,
	liveCodes,
	buildNet,
	silentDriver,
	sortedReleases,
	factsJson,
	signedKinds,
} from '../test-harness.js'

/**
 * The CONCRETE `payeeDecidesDriver` over the real {@link SettlementNode} machinery — the acceptance
 * proof the ticket (13.8611) demanded for the first production settlement driver. The reference driver
 * in `settlement.e2e.test.ts` proves the node; these prove the driver's own policy: the commit/void
 * decision, the documented silent-payee stall (no autonomous cancel in base A), and — the path nothing
 * else exercises — the recovery `reverse(e)` a giver signs when the payee provably double-signed the
 * vote pair.
 *
 * Everything is real: real ed25519 keys and signatures, real session codes, the real evaluator
 * read-outs, the production ingest/merge/advance/release machinery, one shared {@link VirtualClock}.
 * The crypto/keyring/liftRef/signFact fixtures and the clocked peers-map network (`buildNet`) come
 * from `../test-harness.js`, the one home for the scaffolding these settlement suites used to copy.
 */

/* ── the 3-party linear lift: A ──n0──▶ B ──n1──▶ C (payee = C, the sole voter) ─────────── */

const ring3 = keyring([{ id: 'A' }, { id: 'B' }, { id: 'C', high: true }])
const linearMembers: MemberSpec[] = [{ id: 'A' }, { id: 'B' }, { id: 'C', types: ['P', 'V'] }]
const linearLinks: LinkSpec[] = [
	{ nonce: 'n0', from: 'A', to: 'B' },
	{ nonce: 'n1', from: 'B', to: 'C' },
]

// Cross-reference: `settlement.e2e.test.ts`'s "rule set A (payee-decides)" case drives this same
// driver over a network too, but as the cross-driver value-threading regression (asserting the CID +
// `{}` map ride the stored lift core). The cases below are the driver's OWN policy proofs — the
// commit/void decision, the documented silent-payee stall, and the recovery reverse(e) — not a
// duplicate of that one; the two files split payee-decides' network coverage that way deliberately.
describe('payeeDecidesDriver — commit happy path (default policy)', () => {
	it('every participant promises, the payee commits once all promised, every tally moves', async () => {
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
		// 3 promises + the payee's single commit converge byte-identically; no stray vote.void.
		expect(await a.store.getFacts(tx)).toHaveLength(4)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(signedKinds(c)).toContain('vote.commit')
		expect(signedKinds(c)).not.toContain('vote.void')
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('payeeDecidesDriver — void happy path (injected payeeVote: () => void)', () => {
	it('the payee votes void; every tally releases failure, no release conflict', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver({ payeeVote: () => 'void' }) },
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
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(signedKinds(c)).toContain('vote.void')
		expect(signedKinds(c)).not.toContain('vote.commit')
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('payeeDecidesDriver — the silent-payee stall (the documented base-A flaw)', () => {
	it('with the payee commit gate vetoing, all promise but nothing resolves and no void is ever signed', async () => {
		// shouldCommit:false vetoes the payee's vote.commit — indistinguishable on the record from a
		// withholding payee. The default policy NEVER escalates to void, so the lift stalls forever.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver(), shouldCommit: false },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		// All three promises diffused, but the vote never lands: the lift is undecided forever.
		expect(await a.store.getFacts(tx)).toHaveLength(3)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull()
			expect(n.releases).toEqual([])
			expect(signedKinds(n)).not.toContain('vote.void')
			expect(signedKinds(n)).not.toContain('vote.commit')
		}
	})
})

describe('payeeDecidesDriver — recovery reverse(e) on a payee that equivocated', () => {
	it('a giver holding the double-vote proof signs reverse; the reversed tally reads none, the other moves', async () => {
		// Seed a fact set where the payee C signed BOTH vote.commit and vote.void (equivocation) on top
		// of every promise, then ingest it into A (giver of n0). A's driver must sign reverse(n0).
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A'], {
			A: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!

		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.void', key: 'routine' }),
		]
		await a.node.ingest({ liftRef, facts: seeded })
		await net.clock.runUntilIdle()

		// A gives on n0, so it signs reverse(n0); it does NOT sign reverse(n1) (B is that tally's giver).
		expect(signedKinds(a).filter((k) => k === 'reverse')).toHaveLength(1)
		const facts = (await a.store.getFacts(tx)).map((pf) => pf.fact)
		const reverses = facts.filter((f) => f.kind === 'reverse')
		expect(reverses).toHaveLength(1)
		expect(reverses[0]).toMatchObject({ kind: 'reverse', signer: ring3.key('A'), tally: 'n0' })

		const ctx = (await a.node.liftContext(tx))!
		// The reversed tally reads none; the un-reversed one still takes the (equivocated) commit value.
		expect(tallyValue(ctx, 'n0').effect).toBe('none')
		expect(tallyValue(ctx, 'n0').ruleIndex).toBe(0) // the present(reverse(e)) rule — reverse outranks
		expect(tallyValue(ctx, 'n1').effect).toBe('moves')
		expect(tallyValue(ctx, 'n1').ruleIndex).toBe(1) // the else → lift-outcome rule
		// The alarm names the payee as the double-signer.
		const doubleAlarm = alarms(ctx).find((al) => al.kind === 'double-signer')
		expect(doubleAlarm?.signers).toEqual([ring3.key('C')])
	})

	it('reverse(e) is idempotent — a second advance over the same set re-proposes nothing', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A'], {
			A: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.void', key: 'routine' }),
		]
		await a.node.ingest({ liftRef, facts: seeded })
		await net.clock.runUntilIdle()
		const after = await factsJson(a, tx)
		// Re-run advance directly: a held reverse is never re-signed (already-held skip + authorisations gate).
		await a.node.advance(tx)
		await net.clock.runUntilIdle()
		expect(signedKinds(a).filter((k) => k === 'reverse')).toHaveLength(1)
		expect(await factsJson(a, tx)).toBe(after)
	})
})

describe('payeeDecidesDriver — order-independence of the settled set', () => {
	it('feeding the settled commit fact set in every permutation yields a byte-identical store and the same releases', async () => {
		// Settle the happy path once to capture the real merged set.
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
		const finalFacts = [...(await net.nodes.get('B')!.store.getFacts(tx))]
		expect(finalFacts).toHaveLength(4)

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
			// A fresh, silent-driver B merges the settled set; its outcome and releases are pure fact-set reads.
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
			const bytes = await factsJson(b, tx)
			reference ??= bytes
			expect(bytes).toBe(reference)
		}
	})
})
