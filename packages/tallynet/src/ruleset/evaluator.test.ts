/**
 * Smoke tests for the lift evaluator (`evaluator.ts`) and the fact-set model (`facts.ts`): one
 * route, a handful of rule sets from the catalog, the headline behaviours. The exhaustive
 * 27-fixture matrix is the sibling ticket `tallynet-rule-set-evaluator-tests`.
 *
 * The route used throughout: payee `E`, middle `B`, payer `A`;
 * `t0 {giver: B, receiver: E, position: 0}`, `t1 {giver: A, receiver: B, position: 1}`.
 */

import { app, boolLit, intLit, type Expr } from './expr.js'
import type { ParamValue, RuleSet } from './model.js'
import { factId, mergeFacts, type FactSet, type SignedFact } from './facts.js'
import {
	alarms,
	licenceValid,
	liftOutcome,
	liftOutcomeDetail,
	tallyValue,
	type LiftContext,
	type TallyRef,
} from './evaluator.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
import {
	commitWinsRuleSet,
	correctedMajorityRuleSet,
	escalationLadderRuleSet,
	localLiftL1RuleSet,
	partitionUnwindRuleSet,
	payeeDecidesRuleSet,
	recoveryEquivSubmajorityRuleSet,
	voidWinsRuleSet,
} from './catalog.js'

/* ── the shared route ───────────────────────────────────────────────────────────────────── */

const T0: TallyRef = { id: 't0', giver: 'B', receiver: 'E', position: 0 }
const T1: TallyRef = { id: 't1', giver: 'A', receiver: 'B', position: 1 }

function ctx(
	ruleSet: RuleSet,
	facts: FactSet,
	values: Record<string, ParamValue | ParamValue[]> = {},
): LiftContext {
	return {
		ruleSet,
		facts,
		tallies: [T0, T1],
		payer: 'A',
		payee: 'E',
		participants: ['E', 'B', 'A'],
		params: { cid: '(unchecked)', values },
	}
}

function fact(kind: string, signer: string, extra: Partial<SignedFact> = {}): SignedFact {
	return { kind, signer, key: 'routine', ...extra }
}

const promises: SignedFact[] = ['E', 'B', 'A'].map((m) => fact('promise', m))

/** Deep-copy an expression swapping one op for another (used to contrast countx with count). */
function swapOp(e: Expr, from: string, to: string): Expr {
	if (e.k !== 'app') {
		return e
	}
	return { k: 'app', op: e.op === from ? to : e.op, args: e.args.map((a) => swapOp(a, from, to)) }
}

/* ── mergeFacts: the set model ──────────────────────────────────────────────────────────── */

describe('mergeFacts', () => {
	const a: FactSet = [fact('promise', 'E'), fact('vote.commit', 'E'), fact('release', 'B', { tally: 't0' })]
	const b: FactSet = [fact('promise', 'B'), fact('promise', 'E'), fact('vote.commit', 'E', { key: 'high' })]

	it('is commutative and idempotent', () => {
		const ab = mergeFacts(a, b)
		expect(mergeFacts(b, a)).toEqual(ab)
		expect(mergeFacts(ab, ab)).toEqual(ab)
		expect(mergeFacts(ab, [])).toEqual(ab)
	})

	it('keeps both key-class signings of one statement, but de-dupes identical facts', () => {
		const ab = mergeFacts(a, b)
		expect(ab.filter((f) => f.kind === 'vote.commit' && f.signer === 'E')).toHaveLength(2)
		expect(ab.filter((f) => f.kind === 'promise' && f.signer === 'E')).toHaveLength(1)
	})

	it('resolves a names-only collision to the lexicographically least, both ways', () => {
		const withAlice = [fact('secede', 'B', { arc: ['E', 'B'], names: 'alice' })]
		const withBob = [fact('secede', 'B', { arc: ['E', 'B'], names: 'bob' })]
		expect(factId(withAlice[0])).toBe(factId(withBob[0])) // names is outside identity
		expect(mergeFacts(withAlice, withBob)).toEqual(mergeFacts(withBob, withAlice))
		expect(mergeFacts(withAlice, withBob)[0].names).toBe('alice')
	})
})

/* ── convergence: outputs are a function of the set, not its order ──────────────────────── */

const ladderFacts: SignedFact[] = [
	...promises,
	fact('vote.commit', 'E'),
	fact('seal', 'E'),
	fact('seal', 'B'),
	fact('seal', 'A'),
	fact('abandon', 'B'),
	fact('abandon', 'A'),
]

function ladderReadout(facts: FactSet): string {
	const c = ctx(escalationLadderRuleSet, facts, { abandonNeed: 2 })
	return JSON.stringify([liftOutcomeDetail(c), tallyValue(c, 't0'), tallyValue(c, 't1'), alarms(c)])
}

describe('convergence', () => {
	it('every read-out is identical however the fact list is ordered', () => {
		const base = ladderReadout(ladderFacts)
		expect(ladderReadout([...ladderFacts].reverse())).toBe(base)
		const interleaved = [...ladderFacts.filter((_, i) => i % 2 === 1), ...ladderFacts.filter((_, i) => i % 2 === 0)]
		expect(ladderReadout(interleaved)).toBe(base)
		expect(ladderReadout(mergeFacts(ladderFacts, ladderFacts))).toBe(base)
	})
})

/* ── liftOutcome: deciders, order, countx ───────────────────────────────────────────────── */

describe('liftOutcome', () => {
	const voters = { voter: ['E', 'B', 'A'] }

	it('chipnet: two views of one lift split by the facts each holds', () => {
		const commitView = ctx(chipnetRuleSet, [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')], voters)
		expect(liftOutcome(commitView)).toBe('commit')
		const voidView = ctx(chipnetRuleSet, [...promises, fact('refuse', 'A')], voters)
		expect(liftOutcome(voidView)).toBe('void')
	})

	it('corrected-majority: countx excludes a double signer where count would not', () => {
		const values = { ...voters, commitNeed: 2, voidNeed: 2 }
		// E double-votes: countx drops E from both counts, so neither need is met.
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B'), fact('vote.void', 'E')]
		expect(liftOutcomeDetail(ctx(correctedMajorityRuleSet, facts, values))).toEqual({
			outcome: null,
			held: [],
			tie: false,
		})
		// The same deciders with countx swapped for plain count would have committed on E's vote.
		const counted: RuleSet = {
			...correctedMajorityRuleSet,
			deciders: {
				conditions: Object.fromEntries(
					Object.entries(correctedMajorityRuleSet.deciders.conditions).map(([k, v]) => [k, swapOp(v, 'countx', 'count')]),
				),
			},
		}
		expect(liftOutcome(ctx(counted, facts, values))).toBe('commit')
	})

	it('order is inert over one consistent fact set', () => {
		const values = { ...voters, commitNeed: 2, voidNeed: 2 }
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')]
		expect(liftOutcome(ctx(commitWinsRuleSet, facts, values))).toBe('commit')
		expect(liftOutcome(ctx(voidWinsRuleSet, facts, values))).toBe('commit')
	})

	it('order decides when one set of facts forces both outcomes', () => {
		const values = { voter: ['E', 'B'], commitNeed: 1, voidNeed: 1 }
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'B')]
		const commitSide = liftOutcomeDetail(ctx(commitWinsRuleSet, facts, values))
		expect(commitSide).toEqual({ outcome: 'commit', held: ['commit', 'void'], tie: false })
		expect(liftOutcome(ctx(voidWinsRuleSet, facts, values))).toBe('void')
	})
})

/* ── tallyValue and alarms (the escalation ladder) ──────────────────────────────────────── */

describe('tallyValue and alarms', () => {
	it('ladder: the first agreed rule fixes the value even while a second agreed rule also holds', () => {
		const c = ctx(escalationLadderRuleSet, ladderFacts, { abandonNeed: 2 })
		// Rule 0 (complete seal over committed) and rule 1 (abandon majority) both hold — the value
		// stays on the first match.
		expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 0 })
		const raised = alarms(c)
		// B and A each signed both 'seal' and 'abandon' (a declared conflicts pair) …
		const doubles = raised.filter((a) => a.kind === 'double-signer')
		expect(doubles.map((a) => a.signers[0]).sort()).toEqual(['A', 'B'])
		// … and the two agreed rules clashing on both tallies raise ONE de-duped two-agreed alarm.
		const agreed = raised.filter((a) => a.kind === 'two-agreed')
		expect(agreed).toHaveLength(1)
		expect(agreed[0].signers).toEqual(['A', 'B'])
		expect(agreed[0].detail).toContain('t0')
		expect(agreed[0].detail).toContain('t1')
	})

	it('payee-decides: the implicit vote pair convicts with no conflicts key at all', () => {
		expect(payeeDecidesRuleSet.conflicts).toBeUndefined()
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')]
		const c = ctx(payeeDecidesRuleSet, facts)
		const raised = alarms(c)
		expect(raised).toHaveLength(1)
		expect(raised[0]).toMatchObject({ kind: 'double-signer', signers: ['E'] })
		// The double-signature proof licenses the giver's reverse.
		expect(licenceValid(c, fact('reverse', 'B', { tally: 't0' }))).toBe(true)
	})
})

/* ── licenceValid ───────────────────────────────────────────────────────────────────────── */

describe('licenceValid', () => {
	it('ladder: a high-key licence rejects a routine-signed fact', () => {
		const c = ctx(escalationLadderRuleSet, promises, { abandonNeed: 2 })
		expect(licenceValid(c, fact('convene', 'E'))).toBe(false) // routine key
		expect(licenceValid(c, fact('convene', 'E', { key: 'high' }))).toBe(true)
	})

	it('partition-unwind: the reverse follows the neighbour tally state via prev(e)', () => {
		// t1 is the route's payer end: prev(t1) does not exist, so the wave cannot start there.
		const atEnd = ctx(partitionUnwindRuleSet, promises)
		expect(licenceValid(atEnd, fact('reverse', 'A', { tally: 't1' }))).toBe(false)
		// t0's prev is t1; with t1 released the giver of t0 may reverse, without it may not.
		const released = ctx(partitionUnwindRuleSet, [...promises, fact('release', 'B', { tally: 't1' })])
		expect(licenceValid(released, fact('reverse', 'B', { tally: 't0' }))).toBe(true)
		expect(licenceValid(ctx(partitionUnwindRuleSet, promises), fact('reverse', 'B', { tally: 't0' }))).toBe(false)
	})

	it('local-lift-l1: any one licence of a list authorises (the carried release)', () => {
		const release = fact('release', 'B', { tally: 't0' }) // B is giver of t0, not its receiver
		// The carry licence requires B's own receive tally (t1) to be released.
		const carried = ctx(localLiftL1RuleSet, [...promises, fact('release', 'A', { tally: 't1' })])
		expect(licenceValid(carried, release)).toBe(true)
		expect(licenceValid(ctx(localLiftL1RuleSet, promises), release)).toBe(false)
		// The receiver's own licence (no requires) still stands on its own.
		expect(licenceValid(ctx(localLiftL1RuleSet, promises), fact('release', 'E', { tally: 't0' }))).toBe(true)
	})

	it('recovery-equiv-submajority: the opaque pivotal op never authorises and never throws', () => {
		const values = { voter: ['E', 'B', 'A'], commitNeed: 2, voidNeed: 2 }
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')] // E double-votes
		const c = ctx(recoveryEquivSubmajorityRuleSet, facts, values)
		// All grounded conjuncts hold for x = E, but pivotal(x) is unknown → none → never shown.
		expect(licenceValid(c, fact('reverse', 'A', { tally: 't1' }))).toBe(false)
		// The lift outcome still computes over the same context (countx drops E: nothing decides).
		expect(liftOutcomeDetail(c)).toEqual({ outcome: null, held: [], tie: false })
	})

	it('no licence entry: valid iff the base kind is declared in facts', () => {
		const c = ctx(chipnetRuleSet, [], { voter: ['E', 'B', 'A'] })
		expect(licenceValid(c, fact('promise', 'B'))).toBe(true) // declared, no licence → any signer
		expect(licenceValid(c, fact('made-up', 'B'))).toBe(false) // undeclared kind, never valid
	})
})

/* ── empty and malformed inputs ─────────────────────────────────────────────────────────── */

describe('degenerate inputs', () => {
	it('a missing parameter value reads as none: no outcome, no throw', () => {
		const c = ctx(chipnetRuleSet, [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')], {})
		expect(liftOutcomeDetail(c)).toEqual({ outcome: null, held: [], tie: false })
	})

	it('tallyValue over an unknown tally with no facts falls to the catch-all', () => {
		const c = ctx(chipnetRuleSet, [], { voter: ['E', 'B', 'A'] })
		expect(tallyValue(c, 'no-such-tally')).toEqual({ then: 'lift-outcome', effect: 'pending', ruleIndex: 0 })
	})

	it('a structurally malformed rank condition throws (the evaluator never validates structure)', () => {
		const malformed: RuleSet = {
			language: 'tallynet.rules/0',
			requires: [],
			facts: ['promise'],
			deciders: { conditions: { commit: boolLit(true) } },
			rank: [
				{ if: app('+', intLit(1)), then: 'value' }, // '+' with one argument: wrong arity
				{ else: true, then: 'none' },
			],
			params: {},
			prose: chipnetRuleSet.prose,
		}
		expect(() => tallyValue(ctx(malformed, []), 't0')).toThrow(/expects 2 argument/)
		// The convergence read-out swallows the same error by design: unevaluable is "not held".
		expect(liftOutcomeDetail(ctx({ ...malformed, deciders: { conditions: { commit: app('+', intLit(1)) } } }, []))).toEqual({
			outcome: null,
			held: [],
			tie: false,
		})
	})

	it("sequential-signing-style sym access: a licence's unbound variable is an ordinary non-existent term", () => {
		// leadingCandidate release(e) requires position(e) > 0: valid on t1, not on the payee's t0.
		const c = ctx(leadingCandidateRuleSet, promises)
		expect(licenceValid(c, fact('release', 'B', { tally: 't1' }))).toBe(true)
		expect(licenceValid(c, fact('release', 'E', { tally: 't0' }))).toBe(false)
	})
})
