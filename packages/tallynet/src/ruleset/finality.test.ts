/**
 * Tests for the forward-looking layer (`finality.ts`): the signable frontier, finality classes,
 * affordances, the ship test and can-finish-by-itself — each pinned to a hand-traced witness over
 * the catalog fixtures (`catalog.ts`, `examples.ts`), plus the convergence check (outputs are a
 * function of the fact set, not its order).
 *
 * The route mirrors `evaluator.test.ts`: payee `E`, middle `B`, payer `A`;
 * `t0 {giver: B, receiver: E, position: 0}`, `t1 {giver: A, receiver: B, position: 1}`.
 */

import type { ParamValue, RuleSet } from './model.js'
import type { FactSet, SignedFact } from './facts.js'
import { alarms, type LiftContext, type TallyRef } from './evaluator.js'
import { leadingCandidateRuleSet } from './examples.js'
import {
	catalogFixtures,
	commitWinsRuleSet,
	escalationLadderRuleSet,
	payeeDecidesRuleSet,
	repairableReleaseRuleSet,
	sealWithReleaseRuleSet,
} from './catalog.js'
import { affordances, canFinishByItself, shipReady, signableNow, tallyFinality, type Affordance } from './finality.js'

/* ── the shared route ───────────────────────────────────────────────────────────────────── */

const T0: TallyRef = { id: 't0', giver: 'B', receiver: 'E', position: 0 }
const T1: TallyRef = { id: 't1', giver: 'A', receiver: 'B', position: 1 }

function ctx(
	ruleSet: RuleSet,
	facts: FactSet,
	values: Record<string, ParamValue | ParamValue[]> = {},
	extra: Partial<LiftContext> = {},
): LiftContext {
	return {
		ruleSet,
		facts,
		tallies: [T0, T1],
		payer: 'A',
		payee: 'E',
		participants: ['E', 'B', 'A'],
		params: { cid: '(unchecked)', values },
		...extra,
	}
}

function fact(kind: string, signer: string, extra: Partial<SignedFact> = {}): SignedFact {
	return { kind, signer, key: 'routine', ...extra }
}

const promises: SignedFact[] = ['E', 'B', 'A'].map((m) => fact('promise', m))

/* ── payee decides: the single-decider base ─────────────────────────────────────────────── */

describe('payee-decides (A4)', () => {
	it('silent lift: every tally provisional (the payee vote could still change it), machine-finishable', () => {
		const c = ctx(payeeDecidesRuleSet, promises)
		expect(tallyFinality(c, 't0')).toBe('provisional')
		expect(tallyFinality(c, 't1')).toBe('provisional')
		expect(canFinishByItself(c)).toBe(true) // waiting on the payee's NODE, not a person
	})

	it("silent lift: the payee's votes are machine-routine affordances with opposite effects", () => {
		const c = ctx(payeeDecidesRuleSet, promises)
		const mine = affordances(c, 'E')
		const commit = mine.find((a) => a.kind === 'vote.commit')
		const voteVoid = mine.find((a) => a.kind === 'vote.void')
		expect(commit).toMatchObject({ key: 'routine', human: false })
		expect(commit?.effect).toEqual([
			{ tally: 't0', from: 'pending', to: 'moves' },
			{ tally: 't1', from: 'pending', to: 'moves' },
		])
		expect(voteVoid).toMatchObject({ key: 'routine', human: false })
		expect(voteVoid?.effect).toEqual([
			{ tally: 't0', from: 'pending', to: 'none' },
			{ tally: 't1', from: 'pending', to: 'none' },
		])
	})

	it('decided lift: final-unless-double (only a double vote then a reverse could change it)', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')])
		expect(tallyFinality(c, 't0')).toBe('final-unless-double')
		expect(tallyFinality(c, 't1')).toBe('final-unless-double')
	})

	it('a payee already committed to one face is offered no conflicting face', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')])
		expect(affordances(c, 'E').some((a) => a.kind === 'vote.void')).toBe(false)
		expect(signableNow(c).some((s) => s.kind === 'vote.void' && s.signer === 'E')).toBe(false)
	})

	it('declares no ship: shipReady null; the committed value grades final-unless-double (the fallback ceiling)', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')])
		expect(shipReady(c, 'E')).toBeNull()
		expect(tallyFinality(c, 't0')).toBe('final-unless-double')
	})
})

/* ── final vs repairable release: the measurable shortlist difference ───────────────────── */

describe('release finality (leading candidate vs repairable release)', () => {
	const released = [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' })]

	it("final ranking: the released tally's none is final (a reverse also gives none; commit sits below)", () => {
		expect(tallyFinality(ctx(leadingCandidateRuleSet, released), 't1')).toBe('final')
	})

	it("repair ranking: the same released none is provisional (a reassert could revive it)", () => {
		const c = ctx(repairableReleaseRuleSet, released)
		expect(tallyFinality(c, 't1')).toBe('provisional')
		// The reviving step is on the frontier right now: release present + the inline commit proof held.
		const reassert = signableNow(c).find((s) => s.kind === 'reassert' && s.binding?.tally === 't1')
		expect(reassert).toMatchObject({ signer: 'B', key: 'routine', human: false })
	})
})

/* ── commit wins: A21 (nothing below a double proof is strictly final) ──────────────────── */

describe('commit-wins (A2)', () => {
	it('a counted commit is final-unless-double: a byzantine double vote un-decides it', () => {
		const c = ctx(
			commitWinsRuleSet,
			[...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')],
			{ voter: ['E', 'B', 'A'], commitNeed: 2, voidNeed: 2 },
		)
		expect(tallyFinality(c, 't0')).toBe('final-unless-double')
		expect(tallyFinality(c, 't1')).toBe('final-unless-double')
	})
})

/* ── escalation ladder: provisional until sealed, agreed-final after ────────────────────── */

describe('escalation-ladder (shortlist B)', () => {
	const committed = [...promises, fact('vote.commit', 'E')]
	const seals = ['E', 'B', 'A'].map((m) => fact('seal', m))
	const values = { abandonNeed: 2 }

	it('committed but unsealed: provisional — three honest human signings can still abandon it', () => {
		// convene(X), then both partners' abandon(e) (or two bare abandons): depth exactly 3.
		expect(tallyFinality(ctx(escalationLadderRuleSet, committed, values), 't0')).toBe('provisional')
	})

	it('fully sealed: the agreed rule fires — final, and a later double signer only alarms', () => {
		const sealed = ctx(escalationLadderRuleSet, [...committed, ...seals], values)
		expect(tallyFinality(sealed, 't0')).toBe('final')
		// B now also signs abandon (conflicting with its own seal): the value stays put, the alarm raises.
		const withDouble = ctx(escalationLadderRuleSet, [...committed, ...seals, fact('abandon', 'B', { key: 'high' })], values)
		expect(tallyFinality(withDouble, 't0')).toBe('final')
		expect(alarms(withDouble).some((a) => a.kind === 'double-signer' && a.signers.includes('B'))).toBe(true)
	})

	it("affordances surface key/human faithfully (ladder steps heavy, seal a machine step)", () => {
		// A convened and signed abandon; what can B do?
		const facts = [...committed, fact('convene', 'A', { key: 'high' }), fact('abandon', 'A', { key: 'high' })]
		const c = ctx(escalationLadderRuleSet, facts, values)
		const mine = affordances(c, 'B')
		const byKind = (kind: string, tally?: string): Affordance | undefined =>
			mine.find((a) => a.kind === kind && a.binding?.tally === tally)
		// Completing the abandon rung: a heavy human step that takes every tally to none.
		expect(byKind('abandon')).toMatchObject({ key: 'high', human: true })
		expect(byKind('abandon')?.effect).toEqual([
			{ tally: 't0', from: 'moves', to: 'none' },
			{ tally: 't1', from: 'moves', to: 'none' },
		])
		// Per-tally abandons: B partners both tallies; alone, neither completes a rung (no effect yet).
		expect(byKind('abandon', 't0')).toMatchObject({ key: 'high', human: true, effect: [] })
		expect(byKind('abandon', 't1')).toMatchObject({ key: 'high', human: true, effect: [] })
		// A second convene (distinct signer): legal, heavy, changes nothing.
		expect(byKind('convene')).toMatchObject({ key: 'high', human: true, effect: [] })
		// A redundant seal: a machine step, kept with an empty effect (the symmetry case).
		expect(byKind('seal')).toMatchObject({ key: 'routine', human: false, effect: [] })
	})

	it('sealed-and-stuck: cannot finish by itself (the last seal is conflict-blocked, the rest is human)', () => {
		const stuck = [
			...committed,
			fact('seal', 'E'),
			fact('seal', 'B'),
			fact('convene', 'A', { key: 'high' }),
			fact('abandon', 'A', { key: 'high' }),
		]
		expect(canFinishByItself(ctx(escalationLadderRuleSet, stuck, values))).toBe(false)
	})

	it("waiting on A's node: without A's abandon, the last seal is machine-reachable", () => {
		const waiting = [...committed, fact('seal', 'E'), fact('seal', 'B'), fact('convene', 'A', { key: 'high' })]
		expect(canFinishByItself(ctx(escalationLadderRuleSet, waiting, values))).toBe(true)
	})
})

/* ── can-finish across the catalog: a healthy lift never reads stuck ────────────────────── */

describe('can-finish across the catalog', () => {
	// `sequential-signing` reads false by every method: its slot-0 `link` is unlicensable as
	// transcribed (`evaluator.test.ts` "slot 0 is unlicensable as transcribed").
	const fixtures = Object.entries(catalogFixtures).filter(([slug]) => slug !== 'sequential-signing')

	/** A payee-first chain of `n` members (`E ← … ← A`), its first `promised` members promised. */
	function chainCtx(ruleSet: RuleSet, n: number, promised: number): LiftContext {
		const members = ['E', ...['D', 'C', 'B', 'A'].slice(5 - n)]
		const majority = Math.floor(n / 2) + 1
		return {
			ruleSet,
			// The `high-key` pledge makes a promise valid under the rule sets with high-key licences.
			facts: members.slice(0, promised).flatMap((m) => [fact('promise', m), fact('high-key', m, { highKey: `hk-${m}` })]),
			tallies: members.slice(1).map((giver, i) => ({ id: `t${i}`, giver, receiver: members[i], position: i })),
			payer: 'A',
			payee: 'E',
			participants: members,
			params: {
				cid: '(unchecked)',
				values: {
					abandonNeed: majority,
					commitNeed: majority,
					voidNeed: n - majority + 1,
					voter: members,
					expiry: 1000,
					step: 100,
					deliveryBound: 100,
				},
			},
		}
	}

	it.each([3, 4, 5])('a fault-free %i-party lift, forming or promised, can finish by itself under every fixture', (n) => {
		for (const [slug, ruleSet] of fixtures) {
			for (const promised of [2, n]) {
				expect([slug, promised, canFinishByItself(chainCtx(ruleSet, n, promised))]).toEqual([slug, promised, true])
			}
		}
	})
})

/* ── the payee's three ship states (seal-with-release) ──────────────────────────────────── */

describe('ship states (seal-with-release)', () => {
	const committed = [...promises, fact('vote.commit', 'E')]
	const seals = ['E', 'B', 'A'].map((m) => fact('seal', m))

	it('safe to ship: outcome commit and the declared ship condition holds', () => {
		const c = ctx(sealWithReleaseRuleSet, [...committed, ...seals])
		expect(shipReady(c, 'E')).toBe(true)
	})

	it('not yet: committed but unsealed (ship false), or still silent (outcome undecided)', () => {
		expect(shipReady(ctx(sealWithReleaseRuleSet, committed), 'E')).toBe(false)
		const silent = ctx(sealWithReleaseRuleSet, promises)
		expect(shipReady(silent, 'E')).toBe(false)
	})

	it('failed, do not ship: outcome void, nothing moves', () => {
		const c = ctx(sealWithReleaseRuleSet, [...promises, fact('vote.void', 'E')])
		expect(shipReady(c, 'E')).toBe(false)
	})
})

/* ── convergence: outputs are a function of the set, not its order ──────────────────────── */

describe('convergence', () => {
	const facts = [
		...promises,
		fact('vote.commit', 'E'),
		fact('convene', 'A', { key: 'high' }),
		fact('abandon', 'A', { key: 'high' }),
	]
	const values = { abandonNeed: 2 }

	const permutations: FactSet[] = [
		facts,
		[...facts].reverse(),
		[facts[3], facts[0], facts[5], facts[1], facts[4], facts[2]], // interleaved
	]

	it('signableNow, tallyFinality and affordances are identical under any fact order', () => {
		const read = (f: FactSet): string => {
			const c = ctx(escalationLadderRuleSet, f, values)
			return JSON.stringify({
				signable: signableNow(c),
				finality: [tallyFinality(c, 't0'), tallyFinality(c, 't1')],
				affordances: affordances(c, 'B'),
			})
		}
		const baseline = read(permutations[0])
		for (const p of permutations.slice(1)) {
			expect(read(p)).toBe(baseline)
		}
	})
})
