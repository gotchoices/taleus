/**
 * Tests for the lift evaluator (`evaluator.ts`) and the fact-set model (`facts.ts`): the core
 * smoke suite (one route, headline behaviours), followed by the exhaustive per-fixture matrix —
 * every `catalogFixtures` entry replayed against a fact set shaped like its named formal witness
 * (`formal/findings/*.md`) — and the cross-cutting convergence / `holds` / state-precedence checks.
 *
 * The route used throughout: payee `E`, middle `B`, payer `A`;
 * `t0 {giver: B, receiver: E, position: 0}`, `t1 {giver: A, receiver: B, position: 1}`.
 */

import { app, boolLit, intLit, param, sym, type Expr } from './expr.js'
import type { ParamValue, RuleSet } from './model.js'
import { factId, mergeFacts, type FactSet, type SignedFact } from './facts.js'
import {
	alarms,
	evalNumeric,
	licenceValid,
	liftOutcome,
	liftOutcomeDetail,
	tallyValue,
	type LiftContext,
	type TallyRef,
} from './evaluator.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
import {
	catalogFixtures,
	closedStepRuleSet,
	commitWinsRuleSet,
	correctedMajorityRuleSet,
	escalationLadderRuleSet,
	humanStallRuleSet,
	localLiftL0RuleSet,
	localLiftL0SeekFirstRuleSet,
	localLiftL1RuleSet,
	localLiftL2aRuleSet,
	localLiftL2bRuleSet,
	partitionUnwindRuleSet,
	payeeDecidesRuleSet,
	payeeTimekeeperRefereeRuleSet,
	payerReleaseRequestRuleSet,
	recoveryEquivAnyRuleSet,
	recoveryEquivSubmajorityRuleSet,
	recoveryVoidSetRuleSet,
	repairableReleaseRuleSet,
	sealWithReleaseRuleSet,
	secessionRuleSet,
	sequentialSigningRuleSet,
	silenceRuleSet,
	twoSignedReversalRuleSet,
	twoWayUnwindRuleSet,
	voidWinsRuleSet,
} from './catalog.js'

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

// The two abandons carry the HIGH key, licensed by a high-keyed convene: rung 2's
// count(abandon, participant) is MEANT to fire here. The smoke suite below (`tallyValue and alarms`)
// pins the agreed-rule clash (rung 0 complete-seal + rung 2 abandon-majority) and the seal/abandon
// double-signers, and both of those exist only when the abandons count. A routine key would be
// filtered out — no licence of the abandon shape accepts it — so neither the clash nor the
// double-signers would appear; the routine-key exclusion itself is pinned in the
// `escalation-ladder (beyond the smoke suite)` describe.
const ladderFacts: SignedFact[] = [
	...promises,
	fact('vote.commit', 'E'),
	fact('convene', 'E', { key: 'high' }),
	fact('seal', 'E'),
	fact('seal', 'B'),
	fact('seal', 'A'),
	fact('abandon', 'B', { key: 'high' }),
	fact('abandon', 'A', { key: 'high' }),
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

/* ── liftOutcome: deciders, order ───────────────────────────────────────────────────────── */

describe('liftOutcome', () => {
	const voters = { voter: ['E', 'B', 'A'] }

	it('chipnet: two views of one lift split by the facts each holds', () => {
		const commitView = ctx(chipnetRuleSet, [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')], voters)
		expect(liftOutcome(commitView)).toBe('commit')
		const voidView = ctx(chipnetRuleSet, [...promises, fact('refuse', 'A')], voters)
		expect(liftOutcome(voidView)).toBe('void')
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
		// The lift outcome still computes over the same context (one vote each way: nothing decides).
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

/* ═══ The per-fixture matrix: every catalog entry against its formal witness ══════════════════
 *
 * One suite per catalog fixture, replaying the fact shapes of that design's named witness from
 * `formal/findings/summary.md`. Where the smoke suite above already pins a fixture's headline
 * scenario (chipnet split, commit/void-wins order, ladder agreed rules,
 * partition-unwind prev(e), local-lift-l1 any-of, recovery-equiv-submajority pivotal) these
 * describes extend it rather than repeat it. The `witnesses` table at the end feeds the
 * whole-catalog convergence loop and is checked for exhaustiveness against `catalogFixtures`.
 */

const VOTERS = { voter: ['E', 'B', 'A'] }
const NEEDS22 = { ...VOTERS, commitNeed: 2, voidNeed: 2 }

/** The timekeeper context extras: one referee `R`, nominated by the middle `B` (anchor(R) = 1). */
const REFEREE_R: Partial<LiftContext> = { referees: ['R'], nominator: { R: 'B' } }

/** The sequential-signing chain: one link per signing slot, each extending the one before it. */
const link0 = fact('link', 'E', { slot: 0 })
const link1 = fact('link', 'B', { slot: 1, extends: factId(link0) })
const link2 = fact('link', 'A', { slot: 2, extends: factId(link1) })

describe('chipnet-today', () => {
	it('a refusal voids even while a commit quorum also holds (order: void first)', () => {
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B'), fact('refuse', 'A')]
		expect(liftOutcomeDetail(ctx(chipnetRuleSet, facts, VOTERS))).toEqual({
			outcome: 'void',
			held: ['commit', 'void'],
			tie: false,
		})
	})
})

describe('leading-mix-final (the leading candidate)', () => {
	const committed = [...promises, fact('vote.commit', 'E')]

	it('PayeeHonestCommit: promises plus the payee commit vote commit the lift, both tallies move', () => {
		const c = ctx(leadingCandidateRuleSet, committed)
		expect(liftOutcomeDetail(c)).toEqual({ outcome: 'commit', held: ['commit'], tie: false })
		expect(tallyValue(c, 't0').effect).toBe('moves')
		expect(tallyValue(c, 't1').effect).toBe('moves')
	})

	it('a release zeroes its own tally despite the commit, leaving the neighbour moving', () => {
		const c = ctx(leadingCandidateRuleSet, [...committed, fact('release', 'B', { tally: 't1' })])
		expect(liftOutcome(c)).toBe('commit')
		expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 2 })
	})

	it('reverse by the giver needs the payee double-vote proof', () => {
		const reverse = fact('reverse', 'A', { tally: 't1' })
		expect(licenceValid(ctx(leadingCandidateRuleSet, committed), reverse)).toBe(false)
		expect(licenceValid(ctx(leadingCandidateRuleSet, [...committed, fact('vote.void', 'E')]), reverse)).toBe(true)
	})
})

describe('corrected-majority (beyond the smoke suite)', () => {
	it('CorrectedVoteEquiv: one equivocator past a tolerance of 0 makes both outcomes held, tie-broken', () => {
		const facts = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E'), fact('vote.commit', 'B'), fact('vote.void', 'A')]
		const c = ctx(correctedMajorityRuleSet, facts, NEEDS22)
		// E counts on both sides, so both needs of 2 are met; with no `order`, the alphabetical pick.
		expect(liftOutcomeDetail(c)).toEqual({
			outcome: 'commit',
			held: ['commit', 'void'],
			tie: true,
		})
		// The equivocator is visibly convicted: the implicit vote pair raises one double-signer alarm
		// naming E (the evidence a remedy acts on).
		expect(alarms(c)).toEqual([
			{ kind: 'double-signer', signers: ['E'], detail: "E signed both 'vote.commit' and 'vote.void'" },
		])
	})

	it('CorrectedRefusalSplit contrapositive: two one-sided views each decide their own way', () => {
		const commitView = ctx(correctedMajorityRuleSet, [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')], NEEDS22)
		expect(liftOutcomeDetail(commitView)).toEqual({ outcome: 'commit', held: ['commit'], tie: false })
		const voidView = ctx(correctedMajorityRuleSet, [fact('vote.void', 'B'), fact('vote.void', 'A')], NEEDS22)
		expect(liftOutcomeDetail(voidView)).toEqual({ outcome: 'void', held: ['void'], tie: false })
	})
})

/* ── delivery order: counts only grow, so no order decides a second outcome ─────────────── */

/** Every ordering of `xs` (callers keep n ≤ 5: at most 120). */
function permutations<T>(xs: readonly T[]): T[][] {
	if (xs.length === 0) {
		return [[]]
	}
	return xs.flatMap((x, i) => permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((rest) => [x, ...rest]))
}

const VOTE_COUNTS = [app('count', sym('vote.commit'), param('voter')), app('count', sym('vote.void'), param('voter'))]

/**
 * Deliver `votes` to one node in every order (promises always held) and read every prefix: the
 * outcomes ever decided, whether some order saw a decided outcome change, and whether a vote count
 * ever went down.
 */
function deliveryOrders(
	rs: RuleSet,
	votes: readonly SignedFact[],
	values: Record<string, ParamValue>,
): { decided: string[]; changed: boolean; countDropped: boolean } {
	const decided = new Set<string>()
	let changed = false
	let countDropped = false
	for (const order of permutations(votes)) {
		let outcome: string | null = null
		let counts = [0, 0]
		for (let n = 0; n <= order.length; n++) {
			const c = ctx(rs, [...promises, ...order.slice(0, n)], values)
			const now = liftOutcome(c)
			const nowCounts = VOTE_COUNTS.map((e) => evalNumeric(c, e) ?? -1)
			changed = changed || (outcome !== null && now !== outcome)
			countDropped = countDropped || nowCounts.some((k, i) => k < counts[i])
			if (now !== null) {
				decided.add(now)
			}
			outcome = now
			counts = nowCounts
		}
	}
	return { decided: [...decided].sort(), changed, countDropped }
}

describe('corrected-majority: delivery-order convergence', () => {
	const steady = { decided: [], changed: false, countDropped: false }

	it('the old exclusion-count split, and one two-way voter within f = 1: every order decides one outcome and keeps it', () => {
		// E and B commit, then B also voids (needs 2/2, f = 0): exclusion counting decided commit on a
		// prefix and then un-decided it; a plain count never drops, and void never reaches 2.
		const split = [fact('vote.commit', 'E'), fact('vote.commit', 'B'), fact('vote.void', 'B')]
		expect(deliveryOrders(correctedMajorityRuleSet, split, NEEDS22)).toEqual({ ...steady, decided: ['commit'] })
		// One two-way voter (B) against a declared f = 1: needs 3/2.
		const oneEquivocator = [...split, fact('vote.void', 'A')]
		const tolerant = { ...VOTERS, commitNeed: 3, voidNeed: 2, equivocators: 1 }
		expect(deliveryOrders(correctedMajorityRuleSet, oneEquivocator, tolerant)).toEqual({ ...steady, decided: ['void'] })
	})

	it('past the declared tolerance, different orders decide opposite outcomes (the alarm case)', () => {
		const oneEquivocator = [fact('vote.commit', 'E'), fact('vote.commit', 'B'), fact('vote.void', 'B'), fact('vote.void', 'A')]
		const { decided, countDropped } = deliveryOrders(correctedMajorityRuleSet, oneEquivocator, NEEDS22)
		expect(decided).toEqual(['commit', 'void'])
		expect(countDropped).toBe(false)
	})
})

describe('payee-decides', () => {
	it('PayeeSilent: promises alone decide nothing and the tallies wait', () => {
		const c = ctx(payeeDecidesRuleSet, promises)
		expect(liftOutcomeDetail(c)).toEqual({ outcome: null, held: [], tie: false })
		expect(tallyValue(c, 't0')).toEqual({ then: 'lift-outcome', effect: 'pending', ruleIndex: 1 })
		expect(tallyValue(c, 't1')).toEqual({ then: 'lift-outcome', effect: 'pending', ruleIndex: 1 })
	})

	it('PayeeHonestCommit: the payee vote commits and both tallies move', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')])
		expect(liftOutcome(c)).toBe('commit')
		expect(tallyValue(c, 't1').effect).toBe('moves')
	})

	it('a double-voting payee licenses the giver reverse; the reversed tally alone goes dark', () => {
		const doubled = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')]
		const reverse = fact('reverse', 'A', { tally: 't1' })
		expect(licenceValid(ctx(payeeDecidesRuleSet, doubled), reverse)).toBe(true)
		const c = ctx(payeeDecidesRuleSet, [...doubled, reverse])
		expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
		expect(tallyValue(c, 't0').then).toBe('lift-outcome') // t0 still follows the lift outcome
		// Both outcomes held, no order declared: a tie the finality machinery must read.
		expect(liftOutcomeDetail(c)).toEqual({ outcome: 'commit', held: ['commit', 'void'], tie: true })
	})
})

describe('local-lift-l0 and local-lift-l0-seek-first', () => {
	const committed = [...promises, fact('vote.commit', 'E')]
	const released = [...committed, fact('release', 'B', { tally: 't1' })]

	it('the payee tally is releasable: L0 has no position guard', () => {
		for (const rs of [localLiftL0RuleSet, localLiftL0SeekFirstRuleSet]) {
			expect(licenceValid(ctx(rs, promises), fact('release', 'E', { tally: 't0' }))).toBe(true)
		}
	})

	it('a release beats a committed state, identically under both fixtures (expects is never read)', () => {
		for (const rs of [localLiftL0RuleSet, localLiftL0SeekFirstRuleSet]) {
			const c = ctx(rs, released)
			expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
			expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 1 })
		}
	})
})

describe('repairable-release', () => {
	const releasedCommit = [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' })]

	it('a receiver holding the full commit proof may reassert its released tally', () => {
		const reassert = fact('reassert', 'B', { tally: 't1' })
		expect(licenceValid(ctx(repairableReleaseRuleSet, releasedCommit), reassert)).toBe(true)
		// No release to repair, or an incomplete commit proof, and the licence fails.
		expect(licenceValid(ctx(repairableReleaseRuleSet, [...promises, fact('vote.commit', 'E')]), reassert)).toBe(false)
		expect(licenceValid(ctx(repairableReleaseRuleSet, [...promises, fact('release', 'B', { tally: 't1' })]), reassert)).toBe(false)
		// Only the tally's own receiver.
		expect(licenceValid(ctx(repairableReleaseRuleSet, releasedCommit), fact('reassert', 'A', { tally: 't1' }))).toBe(false)
	})

	it('the reassert revives the released value; a reverse proof still outranks it', () => {
		const reasserted = [...releasedCommit, fact('reassert', 'B', { tally: 't1' })]
		expect(tallyValue(ctx(repairableReleaseRuleSet, reasserted), 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 1 })
		const reversed = [...reasserted, fact('vote.void', 'E'), fact('reverse', 'A', { tally: 't1' })]
		expect(tallyValue(ctx(repairableReleaseRuleSet, reversed), 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
	})
})

describe('local-lift-l2a', () => {
	const committed = [...promises, fact('vote.commit', 'E')]

	it("the payer's confirm needs its own give committed, and only the payer signs it", () => {
		expect(licenceValid(ctx(localLiftL2aRuleSet, promises), fact('confirm', 'A'))).toBe(false)
		expect(licenceValid(ctx(localLiftL2aRuleSet, committed), fact('confirm', 'A'))).toBe(true)
		expect(licenceValid(ctx(localLiftL2aRuleSet, committed), fact('confirm', 'B'))).toBe(false)
	})

	it('the reassert licence is satisfiable: a release never shadows the committed state', () => {
		// All three conjuncts hold together: the receiver holds the payer's confirm, state(e) stays
		// 'committed' alongside the release (state is the lift's decision only — a tally fact never
		// changes it), and the release is present. L2a's repair path is live.
		const intended = [...committed, fact('release', 'B', { tally: 't1' }), fact('confirm', 'A')]
		expect(licenceValid(ctx(localLiftL2aRuleSet, intended), fact('reassert', 'B', { tally: 't1' }))).toBe(true)
		// Without the release, present(release(e)) fails: there is nothing to repair.
		expect(licenceValid(ctx(localLiftL2aRuleSet, [...committed, fact('confirm', 'A')]), fact('reassert', 'B', { tally: 't1' }))).toBe(false)
	})

	it('rank: a present reassert outranks the release it repairs', () => {
		const released = [...committed, fact('release', 'B', { tally: 't1' }), fact('confirm', 'A')]
		expect(tallyValue(ctx(localLiftL2aRuleSet, released), 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		const reasserted = [...released, fact('reassert', 'B', { tally: 't1' })]
		expect(tallyValue(ctx(localLiftL2aRuleSet, reasserted), 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 0 })
	})
})

describe('local-lift-l2b', () => {
	it('the same facts including the confirm: the release still wins — confirm carries no rank weight', () => {
		const facts = [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' }), fact('confirm', 'A')]
		const c = ctx(localLiftL2bRuleSet, facts)
		expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
		expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 1 })
	})
})

describe('two-way-unwind', () => {
	it('the next-arm mirror: a released t0 licenses the payer-end reverse, and vice versa', () => {
		const payeeEndReleased = ctx(twoWayUnwindRuleSet, [...promises, fact('release', 'E', { tally: 't0' })])
		expect(licenceValid(payeeEndReleased, fact('reverse', 'A', { tally: 't1' }))).toBe(true) // next(t1) = t0, released
		// For t0 the next arm points off the route's payee end (non-existent → false) and prev(t0) = t1 is pending.
		expect(licenceValid(payeeEndReleased, fact('reverse', 'B', { tally: 't0' }))).toBe(false)
		const payerEndReleased = ctx(twoWayUnwindRuleSet, [...promises, fact('release', 'B', { tally: 't1' })])
		expect(licenceValid(payerEndReleased, fact('reverse', 'B', { tally: 't0' }))).toBe(true) // the inherited prev arm
		expect(licenceValid(payerEndReleased, fact('reverse', 'A', { tally: 't1' }))).toBe(false)
	})
})

describe('payer-release-request', () => {
	it('every release is gated on the payer-signed request', () => {
		const release = fact('release', 'B', { tally: 't1' })
		expect(licenceValid(ctx(payerReleaseRequestRuleSet, promises), release)).toBe(false)
		expect(licenceValid(ctx(payerReleaseRequestRuleSet, [...promises, fact('release-request', 'A')]), release)).toBe(true)
		// Only the payer may sign the request itself.
		expect(licenceValid(ctx(payerReleaseRequestRuleSet, promises), fact('release-request', 'A'))).toBe(true)
		expect(licenceValid(ctx(payerReleaseRequestRuleSet, promises), fact('release-request', 'B'))).toBe(false)
	})
})

describe('two-signed-reversal', () => {
	const committed = [...promises, fact('vote.commit', 'E')]

	it('either partner may sign the reverse; outsiders may not', () => {
		const c = ctx(twoSignedReversalRuleSet, committed)
		expect(licenceValid(c, fact('reverse', 'A', { tally: 't1' }))).toBe(true)
		expect(licenceValid(c, fact('reverse', 'B', { tally: 't1' }))).toBe(true)
		expect(licenceValid(c, fact('reverse', 'E', { tally: 't1' }))).toBe(false)
	})

	it('the complete pair is final by agreement; a lone signature leaves the tally moving', () => {
		const both = [...committed, fact('reverse', 'A', { tally: 't1' }), fact('reverse', 'B', { tally: 't1' })]
		expect(tallyValue(ctx(twoSignedReversalRuleSet, both), 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
		// One signature: the agreement rule fails, and the lone reverse does not change state(t1) —
		// state is the lift's decision only, so the committed rule still fires and a unilateral
		// reverse cannot zero the tally. Both partners' signatures are needed, as the design intends.
		const one = [...committed, fact('reverse', 'A', { tally: 't1' })]
		expect(tallyValue(ctx(twoSignedReversalRuleSet, one), 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 2 })
		expect(tallyValue(ctx(twoSignedReversalRuleSet, one), 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 2 })
	})
})

describe('silence', () => {
	const committed = [...promises, fact('vote.commit', 'E')]
	const timeout = fact('timeout', 'A', { tally: 't1' })

	it('the giver may time out its own tally; the receiver may not', () => {
		expect(licenceValid(ctx(silenceRuleSet, promises), timeout)).toBe(true)
		expect(licenceValid(ctx(silenceRuleSet, promises), fact('timeout', 'B', { tally: 't1' }))).toBe(false)
	})

	it('a reassert needs the timeout present AND the commit decision held', () => {
		const reassert = fact('reassert', 'B', { tally: 't1' })
		expect(licenceValid(ctx(silenceRuleSet, [...committed, timeout]), reassert)).toBe(true)
		expect(licenceValid(ctx(silenceRuleSet, committed), reassert)).toBe(false) // no timeout to answer
		expect(licenceValid(ctx(silenceRuleSet, [...promises, timeout]), reassert)).toBe(false) // no commit decision
	})

	it('rank: the commit-backed reassert re-takes the value over the provisional timeout', () => {
		expect(tallyValue(ctx(silenceRuleSet, [...committed, timeout]), 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		const reasserted = [...committed, timeout, fact('reassert', 'B', { tally: 't1' })]
		expect(tallyValue(ctx(silenceRuleSet, reasserted), 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 0 })
	})
})

describe('recovery-equiv-any', () => {
	it('the seat/anchor boundary: only givers on the payer side of the equivocator may reverse', () => {
		const doubledB = [...promises, fact('vote.commit', 'B'), fact('vote.void', 'B')]
		const c = ctx(recoveryEquivAnyRuleSet, doubledB, NEEDS22)
		expect(licenceValid(c, fact('reverse', 'B', { tally: 't0' }))).toBe(false) // seat(B) = 1 ≯ anchor(B) = 1
		expect(licenceValid(c, fact('reverse', 'A', { tally: 't1' }))).toBe(true) // seat(A) = 2 > 1
	})

	it('a double-voting payee (anchor 0) licenses both reverses', () => {
		const doubledE = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')]
		const c = ctx(recoveryEquivAnyRuleSet, doubledE, NEEDS22)
		expect(licenceValid(c, fact('reverse', 'B', { tally: 't0' }))).toBe(true)
		expect(licenceValid(c, fact('reverse', 'A', { tally: 't1' }))).toBe(true)
	})
})

describe('recovery-equiv-submajority (beyond the smoke suite)', () => {
	it('liftOutcome still works on the commit-wins base under clean votes', () => {
		const clean = [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B')]
		expect(liftOutcome(ctx(recoveryEquivSubmajorityRuleSet, clean, NEEDS22))).toBe('commit')
	})
})

describe('recovery-void-set', () => {
	it('the equivocation proof alone is insufficient: the void decision must also hold', () => {
		const doubledB = [...promises, fact('vote.commit', 'B'), fact('vote.void', 'B')]
		const reverse = fact('reverse', 'A', { tally: 't1' })
		expect(licenceValid(ctx(recoveryVoidSetRuleSet, doubledB, NEEDS22), reverse)).toBe(false)
		// Two more voiders make void's count 3 (B counts too) and decide void: the reverse is licensed.
		const voided = [...doubledB, fact('vote.void', 'E'), fact('vote.void', 'A')]
		expect(licenceValid(ctx(recoveryVoidSetRuleSet, voided, NEEDS22), reverse)).toBe(true)
	})
})

describe('payee-timekeeper-referee', () => {
	const committed = [...promises, fact('vote.commit', 'E')]
	const rCtx = (facts: FactSet): LiftContext => ctx(payeeTimekeeperRefereeRuleSet, facts, {}, REFEREE_R)

	it('a receipt needs the payee commit vote held, and only the referee signs it', () => {
		expect(licenceValid(rCtx(promises), fact('receipt', 'R'))).toBe(false)
		expect(licenceValid(rCtx(committed), fact('receipt', 'R'))).toBe(true)
		expect(licenceValid(rCtx(committed), fact('receipt', 'B'))).toBe(false)
	})

	it('expired unwinds (and licenses the reverse); a receipt stands permanently', () => {
		const expired = rCtx([...committed, fact('expired', 'R')])
		expect(tallyValue(expired, 't0')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		expect(tallyValue(expired, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		expect(licenceValid(expired, fact('reverse', 'A', { tally: 't1' }))).toBe(true)
		expect(licenceValid(rCtx(committed), fact('reverse', 'A', { tally: 't1' }))).toBe(false)
		const receipted = rCtx([...committed, fact('receipt', 'R')])
		expect(tallyValue(receipted, 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 2 })
	})

	it('a double-signing referee triggers recovery against its nominator seat (t1 only)', () => {
		const doubled = rCtx([...committed, fact('receipt', 'R'), fact('expired', 'R')])
		expect(tallyValue(doubled, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 }) // seat(A) = 2 > anchor(R) = 1
		expect(tallyValue(doubled, 't0')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 }) // seat(B) = 1 ≯ 1: the expired rule instead
		// (receipt, expired) is a declared `conflicts` pair: the double-signing referee raises the
		// alarm naming it, so an app can show the person the evidence.
		expect(alarms(doubled)).toEqual([{ kind: 'double-signer', signers: ['R'], detail: "R signed both 'receipt' and 'expired'" }])
	})
})

describe('seal-with-release', () => {
	const committed = [...promises, fact('vote.commit', 'E')]

	it('a seal needs the commit decision', () => {
		expect(licenceValid(ctx(sealWithReleaseRuleSet, promises), fact('seal', 'B'))).toBe(false)
		expect(licenceValid(ctx(sealWithReleaseRuleSet, committed), fact('seal', 'B'))).toBe(true)
	})

	it('the rank is the base unchanged: a release still zeroes its tally below a complete seal', () => {
		const sealed = [...committed, fact('seal', 'E'), fact('seal', 'B'), fact('seal', 'A'), fact('release', 'B', { tally: 't1' })]
		const c = ctx(sealWithReleaseRuleSet, sealed)
		expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 2 })
	})
})

describe('escalation-ladder (beyond the smoke suite)', () => {
	const committed = [...promises, fact('vote.commit', 'E')]

	it('abandon requires a convened proceeding', () => {
		const abandon = fact('abandon', 'B', { key: 'high' })
		expect(licenceValid(ctx(escalationLadderRuleSet, committed, { abandonNeed: 2 }), abandon)).toBe(false)
		const convened = [...committed, fact('convene', 'E', { key: 'high' })]
		expect(licenceValid(ctx(escalationLadderRuleSet, convened, { abandonNeed: 2 }), abandon)).toBe(true)
	})

	it('rung 3: both partners abandoning one tally darkens that tally only', () => {
		const facts = [
			...committed,
			fact('convene', 'E', { key: 'high' }),
			fact('abandon', 'A', { tally: 't1', key: 'high' }),
			fact('abandon', 'B', { tally: 't1', key: 'high' }),
		]
		const c = ctx(escalationLadderRuleSet, facts, { abandonNeed: 2 })
		expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 2 })
		expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
	})

	it('rung 3 is routine-proof: routine-keyed abandon(e) by both partners never darkens the tally', () => {
		// The tally-bound abandon(e) shape is high-licensed too, under its own licence key `abandon(e)`
		// (distinct from the bare `abandon` the headline test exercises). Routine-keyed, both partners'
		// abandon(e) are filtered before rung 2's all(abandon(e), partnersE()) is read, so t1 stays
		// committed (rung 3) exactly as if no abandon(e) existed — confirms keyClassLicensed resolves
		// the suffixed licence key, not only the bare one.
		const facts = [
			...committed,
			fact('convene', 'E', { key: 'high' }),
			fact('abandon', 'A', { tally: 't1' }),
			fact('abandon', 'B', { tally: 't1' }),
		]
		const c = ctx(escalationLadderRuleSet, facts, { abandonNeed: 2 })
		expect(tallyValue(c, 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
		expect(tallyValue(c, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
	})

	const convene = fact('convene', 'E', { key: 'high' })

	it('the headline guarantee: a routine-keyed bare abandon never satisfies rung 2; high does', () => {
		// Two routine-keyed abandons from peers: no licence of the abandon shape (key: 'high') accepts
		// a routine key, so they never count. Rung 2 (count(abandon, participant) >= 2) does not fire —
		// both tallies stay committed (rung 3), and the lift outcome is unchanged from committed.
		const routine = ctx(escalationLadderRuleSet, [...committed, convene, fact('abandon', 'A'), fact('abandon', 'B')], {
			abandonNeed: 2,
		})
		expect(tallyValue(routine, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
		expect(tallyValue(routine, 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
		expect(liftOutcomeDetail(routine).outcome).toBe('commit')
		// Flip both abandons to the high key: rung 2 now fires — the fix excludes routine, admits high.
		const high = ctx(
			escalationLadderRuleSet,
			[...committed, convene, fact('abandon', 'A', { key: 'high' }), fact('abandon', 'B', { key: 'high' })],
			{ abandonNeed: 2 },
		)
		expect(tallyValue(high, 't0')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
		expect(tallyValue(high, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 1 })
	})

	it('a mixed high+routine abandon pair counts as one: rung 2 needs two licensed abandons', () => {
		// A's abandon is high (counts), B's is routine (filtered): count = 1 < 2, so rung 2 is silent.
		const mixed = ctx(
			escalationLadderRuleSet,
			[...committed, convene, fact('abandon', 'A', { key: 'high' }), fact('abandon', 'B')],
			{ abandonNeed: 2 },
		)
		expect(tallyValue(mixed, 't0')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
		expect(tallyValue(mixed, 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 3 })
	})

	it('a routine-keyed convene does not satisfy a high abandon\'s requires(present(convene))', () => {
		// abandon.requires is present(convene); the requires now reads the key-class-filtered set, so a
		// routine convene (filtered out) no longer satisfies it — a high abandon needs a high convene.
		const abandon = fact('abandon', 'B', { key: 'high' })
		const routineConvene = ctx(escalationLadderRuleSet, [...committed, fact('convene', 'E')], { abandonNeed: 2 })
		expect(licenceValid(routineConvene, abandon)).toBe(false)
		const highConvene = ctx(escalationLadderRuleSet, [...committed, convene], { abandonNeed: 2 })
		expect(licenceValid(highConvene, abandon)).toBe(true)
	})

	it('alarm surface: a routine abandon by a seal signer raises no seal/abandon double-signer', () => {
		// B signs a genuine (routine) seal AND a routine abandon. The routine abandon is filtered before
		// the double-signer scan, so B is not spuriously convicted of the seal/abandon conflict.
		const seals = ['E', 'B', 'A'].map((m) => fact('seal', m))
		const routine = ctx(escalationLadderRuleSet, [...committed, ...seals, fact('abandon', 'B')], { abandonNeed: 2 })
		expect(alarms(routine).filter((a) => a.kind === 'double-signer')).toEqual([])
		// A genuine high-keyed abandon by that same seal signer IS a real conflict — convict then.
		const high = ctx(escalationLadderRuleSet, [...committed, convene, ...seals, fact('abandon', 'B', { key: 'high' })], {
			abandonNeed: 2,
		})
		expect(alarms(high).filter((a) => a.kind === 'double-signer').map((a) => a.signers[0])).toEqual(['B'])
	})

	it('convergence holds for a routine-vs-high mix: read-outs are order-independent', () => {
		const mix: FactSet = [
			...committed,
			convene,
			fact('abandon', 'A', { key: 'high' }), // licensed, counts
			fact('abandon', 'B'), // routine, filtered — never counts
			fact('seal', 'E'),
			fact('seal', 'B'),
		]
		const readout = (facts: FactSet): string => {
			const c = ctx(escalationLadderRuleSet, facts, { abandonNeed: 2 })
			return JSON.stringify([liftOutcomeDetail(c), tallyValue(c, 't0'), tallyValue(c, 't1'), alarms(c)])
		}
		const base = readout(mix)
		expect(readout([...mix].reverse())).toBe(base)
		const interleaved = [...mix.filter((_, i) => i % 2 === 1), ...mix.filter((_, i) => i % 2 === 0)]
		expect(readout(interleaved)).toBe(base)
		expect(readout(mergeFacts(mix, mix))).toBe(base)
	})
})

describe('closed-step', () => {
	const voided = [...promises, fact('vote.void', 'E'), fact('vote.void', 'B')]
	const closedAll = ['E', 'B', 'A'].map((m) => fact('closed', m))

	it('closing needs the void decision', () => {
		expect(licenceValid(ctx(closedStepRuleSet, promises, NEEDS22), fact('closed', 'E'))).toBe(false)
		expect(licenceValid(ctx(closedStepRuleSet, voided, NEEDS22), fact('closed', 'E'))).toBe(true)
	})

	it('a full closed set makes the void agreed; a partial one falls to the lift outcome', () => {
		const full = ctx(closedStepRuleSet, [...voided, ...closedAll], NEEDS22)
		expect(tallyValue(full, 't0')).toEqual({ then: 'void', effect: 'void', ruleIndex: 0 })
		const partial = ctx(closedStepRuleSet, [...voided, closedAll[0], closedAll[1]], NEEDS22)
		expect(tallyValue(partial, 't0')).toEqual({ then: 'lift-outcome', effect: 'none', ruleIndex: 1 })
		expect(liftOutcome(partial)).toBe('void')
	})
})

describe('sequential-signing', () => {
	const chain = [link0, link1, link2]

	it('a complete extends-linked chain commits; a mis-linked one does not', () => {
		const c = ctx(sequentialSigningRuleSet, [...promises, ...chain])
		expect(liftOutcome(c)).toBe('commit')
		expect(tallyValue(c, 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 1 })
		const broken = [...promises, link0, link1, fact('link', 'A', { slot: 2, extends: factId(link0) })]
		expect(liftOutcome(ctx(sequentialSigningRuleSet, broken))).toBe(null)
	})

	it('two distinct links at one slot darken every tally even while the chain still commits', () => {
		const doubled = ctx(sequentialSigningRuleSet, [...promises, ...chain, fact('link', 'B', { slot: 1 })])
		expect(liftOutcome(doubled)).toBe('commit') // the honest chain is still complete …
		expect(tallyValue(doubled, 't0')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 }) // … but the double darkens both tallies
		expect(tallyValue(doubled, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
	})

	it('licences: each slot needs its predecessor present; slot 0 is unlicensable as transcribed', () => {
		const c = ctx(sequentialSigningRuleSet, [...promises, link0])
		expect(licenceValid(c, link1)).toBe(true) // slot(1) = B, link(0) present
		expect(licenceValid(c, fact('link', 'A', { slot: 1 }))).toBe(false) // the wrong signer for slot 1
		// link(0) requires present(link(-1)), a non-existent term: false. The slot-0 tension the core
		// ticket reported — asserted as the documented behaviour, not masked.
		expect(licenceValid(ctx(sequentialSigningRuleSet, promises), link0)).toBe(false)
	})
})

describe('secession', () => {
	const arc = ['B', 'A']
	const secedes = [fact('secede', 'B', { arc }), fact('secede', 'A', { arc })]
	const committed = [...promises, fact('vote.commit', 'E')]

	it('a fully-signed arc darkens its internal tallies only; outside ones follow the lift', () => {
		const c = ctx(secessionRuleSet, [...committed, ...secedes])
		expect(tallyValue(c, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 }) // both ends inside the arc
		expect(tallyValue(c, 't0')).toEqual({ then: 'lift-outcome', effect: 'moves', ruleIndex: 1 }) // E is outside it
	})

	it('only arc members may sign the secede for that arc', () => {
		const c = ctx(secessionRuleSet, committed)
		expect(licenceValid(c, fact('secede', 'B', { arc }))).toBe(true)
		expect(licenceValid(c, fact('secede', 'E', { arc }))).toBe(false)
	})

	it('the names field never influences any result', () => {
		const named = [fact('secede', 'B', { arc, names: 'brigid' }), fact('secede', 'A', { arc })]
		const read = (extraFacts: FactSet): string => {
			const c = ctx(secessionRuleSet, [...committed, ...extraFacts])
			return JSON.stringify([liftOutcomeDetail(c), tallyValue(c, 't0'), tallyValue(c, 't1'), alarms(c)])
		}
		expect(read(named)).toBe(read(secedes))
		expect(licenceValid(ctx(secessionRuleSet, [...committed, ...named]), named[0])).toBe(
			licenceValid(ctx(secessionRuleSet, [...committed, ...secedes]), secedes[0]),
		)
	})
})

describe('human-stall', () => {
	const stallPair = [fact('stall', 'A', { tally: 't1' }), fact('stall', 'B', { tally: 't1' })]

	it('a two-signed stall freezes the tally below commit, and a late commit heals it', () => {
		const stalled = ctx(humanStallRuleSet, [...promises, ...stallPair])
		expect(tallyValue(stalled, 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 3 })
		const healed = ctx(humanStallRuleSet, [...promises, ...stallPair, fact('vote.commit', 'E')])
		expect(tallyValue(healed, 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 2 })
	})

	it('the joint payer+payee override re-takes a stuck tally; a reverse proof stays on top', () => {
		const overrides = [fact('override', 'E', { tally: 't1', key: 'high' }), fact('override', 'A', { tally: 't1', key: 'high' })]
		const overridden = [...promises, ...stallPair, ...overrides]
		expect(tallyValue(ctx(humanStallRuleSet, overridden), 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 1 })
		const reversed = [...overridden, fact('vote.commit', 'E'), fact('vote.void', 'E'), fact('reverse', 'A', { tally: 't1' })]
		expect(tallyValue(ctx(humanStallRuleSet, reversed), 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 0 })
	})

	it('override licence: payer or payee with a high key; never the middle, never routine', () => {
		const c = ctx(humanStallRuleSet, promises)
		expect(licenceValid(c, fact('override', 'E', { tally: 't1', key: 'high' }))).toBe(true)
		expect(licenceValid(c, fact('override', 'A', { tally: 't1', key: 'high' }))).toBe(true)
		expect(licenceValid(c, fact('override', 'E', { tally: 't1' }))).toBe(false) // routine key
		expect(licenceValid(c, fact('override', 'B', { tally: 't1', key: 'high' }))).toBe(false)
	})

	it('a routine-keyed override does not satisfy the joint override rung (counts, not just licences)', () => {
		// override(e) is key: 'high'. Routine-keyed overrides are filtered before rung 1's
		// all(override(e), set(payer, payee)) is read, so they never re-take the tally — it stays frozen
		// at the two-signed stall (rung 3). A genuine high-keyed joint override does fire rung 1.
		const routine = [...promises, ...stallPair, fact('override', 'E', { tally: 't1' }), fact('override', 'A', { tally: 't1' })]
		expect(tallyValue(ctx(humanStallRuleSet, routine), 't1')).toEqual({ then: 'none', effect: 'none', ruleIndex: 3 })
		const high = [
			...promises,
			...stallPair,
			fact('override', 'E', { tally: 't1', key: 'high' }),
			fact('override', 'A', { tally: 't1', key: 'high' }),
		]
		expect(tallyValue(ctx(humanStallRuleSet, high), 't1')).toEqual({ then: 'value', effect: 'moves', ruleIndex: 1 })
	})
})

/* ── convergence over the whole catalog: every fixture's witness set ─────────────────────── */

interface Witness {
	facts: FactSet
	values?: Record<string, ParamValue | ParamValue[]>
	extra?: Partial<LiftContext>
}

/** One representative witness fact set per catalog fixture, exercising its interesting path. */
const witnesses: Record<string, Witness> = {
	'chipnet-today': { facts: [...promises, fact('vote.commit', 'E'), fact('vote.commit', 'B'), fact('refuse', 'A')], values: VOTERS },
	'leading-mix-final': { facts: [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E'), fact('reverse', 'A', { tally: 't1' })] },
	'corrected-majority': {
		facts: [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E'), fact('vote.commit', 'B'), fact('vote.void', 'A')],
		values: NEEDS22,
	},
	'commit-wins': {
		facts: [...promises, fact('vote.commit', 'E'), fact('vote.void', 'B')],
		values: { voter: ['E', 'B'], commitNeed: 1, voidNeed: 1 },
	},
	'void-wins': {
		facts: [...promises, fact('vote.commit', 'E'), fact('vote.void', 'B')],
		values: { voter: ['E', 'B'], commitNeed: 1, voidNeed: 1 },
	},
	'payee-decides': { facts: [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E'), fact('reverse', 'A', { tally: 't1' })] },
	'local-lift-l0': { facts: [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' })] },
	'local-lift-l0-seek-first': { facts: [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' })] },
	'repairable-release': {
		facts: [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' }), fact('reassert', 'B', { tally: 't1' })],
	},
	'local-lift-l1': { facts: [...promises, fact('release', 'B', { tally: 't1' }), fact('release', 'B', { tally: 't0' })] },
	'local-lift-l2a': {
		facts: [
			...promises,
			fact('vote.commit', 'E'),
			fact('release', 'B', { tally: 't1' }),
			fact('confirm', 'A'),
			fact('reassert', 'B', { tally: 't1' }),
		],
	},
	'local-lift-l2b': { facts: [...promises, fact('vote.commit', 'E'), fact('release', 'B', { tally: 't1' }), fact('confirm', 'A')] },
	'partition-unwind': { facts: [...promises, fact('release', 'B', { tally: 't1' }), fact('reverse', 'B', { tally: 't0' })] },
	'two-way-unwind': { facts: [...promises, fact('release', 'E', { tally: 't0' }), fact('reverse', 'A', { tally: 't1' })] },
	'payer-release-request': { facts: [...promises, fact('release-request', 'A'), fact('release', 'B', { tally: 't1' })] },
	'two-signed-reversal': {
		facts: [...promises, fact('vote.commit', 'E'), fact('reverse', 'A', { tally: 't1' }), fact('reverse', 'B', { tally: 't1' })],
	},
	silence: {
		facts: [...promises, fact('vote.commit', 'E'), fact('timeout', 'A', { tally: 't1' }), fact('reassert', 'B', { tally: 't1' })],
	},
	'recovery-equiv-any': {
		facts: [...promises, fact('vote.commit', 'B'), fact('vote.void', 'B'), fact('reverse', 'A', { tally: 't1' })],
		values: NEEDS22,
	},
	'recovery-equiv-submajority': { facts: [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')], values: NEEDS22 },
	'recovery-void-set': {
		facts: [
			...promises,
			fact('vote.commit', 'B'),
			fact('vote.void', 'B'),
			fact('vote.void', 'E'),
			fact('vote.void', 'A'),
			fact('reverse', 'A', { tally: 't1' }),
		],
		values: NEEDS22,
	},
	'payee-timekeeper-referee': {
		facts: [...promises, fact('vote.commit', 'E'), fact('receipt', 'R'), fact('expired', 'R')],
		extra: REFEREE_R,
	},
	'seal-with-release': {
		facts: [...promises, fact('vote.commit', 'E'), fact('seal', 'E'), fact('seal', 'B'), fact('seal', 'A'), fact('release', 'B', { tally: 't1' })],
	},
	'escalation-ladder': {
		facts: [
			...promises,
			fact('vote.commit', 'E'),
			fact('convene', 'E', { key: 'high' }),
			fact('abandon', 'A', { tally: 't1', key: 'high' }),
			fact('abandon', 'B', { tally: 't1', key: 'high' }),
		],
		values: { abandonNeed: 2 },
	},
	'closed-step': {
		facts: [...promises, fact('vote.void', 'E'), fact('vote.void', 'B'), fact('closed', 'E'), fact('closed', 'B'), fact('closed', 'A')],
		values: NEEDS22,
	},
	'sequential-signing': { facts: [...promises, link0, link1, link2, fact('link', 'B', { slot: 1 })] },
	secession: {
		facts: [...promises, fact('vote.commit', 'E'), fact('secede', 'B', { arc: ['B', 'A'] }), fact('secede', 'A', { arc: ['B', 'A'] })],
	},
	'human-stall': {
		facts: [
			...promises,
			fact('stall', 'A', { tally: 't1' }),
			fact('stall', 'B', { tally: 't1' }),
			fact('override', 'E', { tally: 't1', key: 'high' }),
			fact('override', 'A', { tally: 't1', key: 'high' }),
		],
	},
}

describe('convergence across the whole catalog', () => {
	it('a witness exists for every catalog fixture (and only those)', () => {
		expect(Object.keys(witnesses).sort()).toEqual(Object.keys(catalogFixtures).sort())
	})

	function fullReadout(slug: string, facts: FactSet): string {
		const w = witnesses[slug]
		const c = ctx(catalogFixtures[slug], facts, w.values ?? {}, w.extra)
		return JSON.stringify([liftOutcomeDetail(c), tallyValue(c, 't0'), tallyValue(c, 't1'), alarms(c)])
	}

	for (const slug of Object.keys(witnesses)) {
		it(`${slug}: shuffled and re-merged facts give byte-identical read-outs`, () => {
			const facts = witnesses[slug].facts
			const base = fullReadout(slug, facts)
			expect(fullReadout(slug, [...facts].reverse())).toBe(base)
			const interleaved = [...facts.filter((_, i) => i % 2 === 1), ...facts.filter((_, i) => i % 2 === 0)]
			expect(fullReadout(slug, interleaved)).toBe(base)
			expect(fullReadout(slug, mergeFacts(interleaved, facts))).toBe(base)
		})
	}
})

/* ── holds over the merged set: the proof counts whoever contributed it ──────────────────── */

describe('holds over the merged set', () => {
	it('holds(self, decided(commit)) is true exactly when the full proof is in the merged set', () => {
		// The silence reassert requires present(timeout(e)) AND holds(self, decided(commit)).
		const mine: FactSet = [fact('timeout', 'A', { tally: 't1' }), fact('promise', 'B')]
		const theirs: FactSet = [...promises, fact('vote.commit', 'E')]
		const reassert = fact('reassert', 'B', { tally: 't1' })
		expect(licenceValid(ctx(silenceRuleSet, mine), reassert)).toBe(false) // no commit proof held
		expect(licenceValid(ctx(silenceRuleSet, theirs), reassert)).toBe(false) // proof but no timeout
		expect(licenceValid(ctx(silenceRuleSet, mergeFacts(mine, theirs)), reassert)).toBe(true) // whoever contributed what
	})
})

/* ── state(e) derivation (probed through a rank whose rules name each state) ─────────────── */

describe('state(e) derivation', () => {
	function probeState(value: string): Expr {
		return app('=', app('state', sym('e')), sym(value))
	}

	/** Deciders that do NOT require promises, so the committed test's own promise check is isolated. */
	const stateProbe: RuleSet = {
		language: 'tallynet.rules/0',
		requires: [],
		facts: ['promise', 'vote.commit', 'vote.void', 'release', 'reverse'],
		deciders: {
			conditions: {
				commit: app('any', sym('vote.commit'), sym('payee')),
				void: app('any', sym('vote.void'), sym('payee')),
			},
			order: ['commit', 'void'],
		},
		rank: [
			{ if: probeState('committed'), then: 'was-committed' },
			{ if: probeState('void'), then: 'was-void' },
			{ else: true, then: 'was-pending' },
		],
		params: {},
		prose: chipnetRuleSet.prose,
	}

	const stateOf = (facts: FactSet, e: string, rs: RuleSet = stateProbe): string => tallyValue(ctx(rs, facts), e).then

	it('tally facts never change state: a release or reverse leaves a committed tally committed', () => {
		const committed = [...promises, fact('vote.commit', 'E')]
		expect(stateOf(committed, 't0')).toBe('was-committed')
		expect(stateOf([...committed, fact('release', 'E', { tally: 't0' })], 't0')).toBe('was-committed')
		expect(stateOf([...committed, fact('release', 'E', { tally: 't0' }), fact('reverse', 'B', { tally: 't0' })], 't0')).toBe('was-committed')
	})

	it('committed requires both partners promised: a promise-less partner reads pending', () => {
		// The lift's commit condition holds (the payee voted), but t0's receiver E never promised.
		const facts = [fact('promise', 'B'), fact('promise', 'A'), fact('vote.commit', 'E')]
		expect(stateOf(facts, 't0')).toBe('was-pending')
		expect(stateOf(facts, 't1')).toBe('was-committed') // t1's partners A and B both promised
	})

	it('a decided void reads void', () => {
		expect(stateOf([fact('vote.void', 'E')], 't0')).toBe('was-void')
	})

	it('both outcomes decided over one fact set: deciders.order breaks the tie', () => {
		const both = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')]
		expect(stateOf(both, 't0')).toBe('was-committed') // order: ['commit', 'void']
		const voidFirst: RuleSet = { ...stateProbe, deciders: { ...stateProbe.deciders, order: ['void', 'commit'] } }
		expect(stateOf(both, 't0', voidFirst)).toBe('was-void')
	})

	it('both decided with no deciders.order: commit wins by default', () => {
		// The no-order branch of the tie-break (matching liftOutcomeDetail's alphabetical held[0]).
		const noOrder: RuleSet = { ...stateProbe, deciders: { conditions: stateProbe.deciders.conditions } }
		const both = [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')]
		expect(stateOf(both, 't0', noOrder)).toBe('was-committed')
	})
})

/* ── evalNumeric: the shared numeric (deadline) fold ────────────────────────────────────── */

describe('evalNumeric', () => {
	// The leading candidate's release deadline shape: expiry + grace + step × position(e).
	const deadline: Expr = app(
		'+',
		app('+', param('expiry'), param('grace')),
		app('×', param('step'), app('position', sym('e'))),
	)
	const values = { expiry: 10_000, step: 2_000, deliveryBound: 500 }

	it('folds the per-position deadline, resolving grace from its declared default', () => {
		const c = ctx(leadingCandidateRuleSet, [], values)
		// grace defaults to 5000 (node-scoped, no value supplied): t1 is position 1, t0 position 0.
		expect(evalNumeric(c, deadline, { e: 't1' })).toBe(17_000)
		expect(evalNumeric(c, deadline, { e: 't0' })).toBe(15_000)
	})

	it('is undefined without the tally binding position(e) needs', () => {
		expect(evalNumeric(ctx(leadingCandidateRuleSet, [], values), deadline)).toBeUndefined()
	})

	it('is undefined when a parameter has no value and no default', () => {
		// expiry and step are lift-scoped with no default — an empty value set is unevaluable.
		expect(evalNumeric(ctx(leadingCandidateRuleSet, [], {}), deadline, { e: 't1' })).toBeUndefined()
	})

	it('is undefined (never a throw) on a malformed expression', () => {
		// '+' needs exactly two operands — the internal evaluator throws; the wrapper refuses.
		expect(evalNumeric(ctx(leadingCandidateRuleSet, []), app('+', intLit(1)))).toBeUndefined()
	})

	it('folds -, × and / to plain numbers, including non-integer rationals', () => {
		const c = ctx(leadingCandidateRuleSet, [])
		expect(evalNumeric(c, app('-', intLit(10), intLit(4)))).toBe(6)
		expect(evalNumeric(c, app('×', intLit(3), intLit(7)))).toBe(21)
		expect(evalNumeric(c, app('/', intLit(7), intLit(2)))).toBe(3.5)
	})

	it('is undefined on a non-numeric result', () => {
		expect(evalNumeric(ctx(leadingCandidateRuleSet, []), sym('payee'))).toBeUndefined()
	})
})
