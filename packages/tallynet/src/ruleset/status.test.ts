/**
 * Tests for the consumer-facing status read-out (`status.ts`): the lift phase, per-member ship
 * state, per-tally dispositions, action projection, roster + silence scan, the attention signal and
 * the action→fact builder — each over real catalog rule sets (`catalog.ts`) and hand-assembled
 * contexts with real facts, mirroring `finality.test.ts`.
 *
 * The shared route mirrors `evaluator.test.ts`: payee `E`, middle `B`, payer `A`;
 * `t0 {giver: B, receiver: E, position: 0}`, `t1 {giver: A, receiver: B, position: 1}`.
 */

import type { ParamValue, RuleSet } from './model.js'
import type { FactSet, SignedFact } from './facts.js'
import { tallyValue, type LiftContext, type TallyRef } from './evaluator.js'
import { tallyFinality, type Signable } from './finality.js'
import {
	commitWinsRuleSet,
	escalationLadderRuleSet,
	localLiftL2bRuleSet,
	partitionUnwindRuleSet,
	payeeDecidesRuleSet,
	payeeTimekeeperRefereeRuleSet,
	repairableReleaseRuleSet,
	sealWithReleaseRuleSet,
} from './catalog.js'
import {
	attentionEvents,
	attentionState,
	liftStatus,
	toSignedFact,
	type AttentionState,
	type LiftAction,
} from './status.js'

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

/** An attention reading with just the fields `attentionEvents` reads. */
function att(needsAttention: boolean, settled: boolean): AttentionState {
	return { needsAttention, reasons: [], settled, outcome: null }
}

/* ── phase derivation ───────────────────────────────────────────────────────────────────── */

describe('phase', () => {
	it('forming: not every participant has promised', () => {
		const c = ctx(payeeDecidesRuleSet, [fact('promise', 'E'), fact('promise', 'B')])
		expect(liftStatus(c, 'B').phase).toBe('forming')
	})

	it('promised: every participant promised, no vote yet', () => {
		expect(liftStatus(ctx(payeeDecidesRuleSet, promises), 'B').phase).toBe('promised')
	})

	it('deciding: a vote face is present but the outcome is still null (commit-wins, 1 of 2 votes)', () => {
		const c = ctx(
			commitWinsRuleSet,
			[...promises, fact('vote.commit', 'E')],
			{ voter: ['E', 'B', 'A'], commitNeed: 2, voidNeed: 2 },
		)
		const s = liftStatus(c, 'B')
		expect(s.outcome).toBeNull()
		expect(s.phase).toBe('deciding')
	})

	it('decided: outcome held but the declared ship signal does not (seal-with-release, unsealed)', () => {
		const c = ctx(sealWithReleaseRuleSet, [...promises, fact('vote.commit', 'E')])
		const s = liftStatus(c, 'E')
		expect(s.outcome).toBe('commit')
		expect(s.phase).toBe('decided')
	})

	it('settled: outcome held and the ship signal holds (fully sealed)', () => {
		const seals = ['E', 'B', 'A'].map((m) => fact('seal', m))
		const c = ctx(sealWithReleaseRuleSet, [...promises, fact('vote.commit', 'E'), ...seals])
		expect(liftStatus(c, 'E').phase).toBe('settled')
	})

	it('settled: a rule set with no ship signal settles the moment it decides', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')])
		expect(liftStatus(c, 'E').phase).toBe('settled')
	})

	it('settled: every tally reads an agreed value — the lift has ended, ship failed, nobody stalled (ladder majority abandon)', () => {
		const abandoned = [fact('convene', 'A', { key: 'high' }), ...['A', 'B'].map((m) => fact('abandon', m, { key: 'high' }))]
		// The payee's earlier commit vote survives as `outcome`, though nothing moved: `ship` says so.
		for (const [votes, outcome] of [[[], null], [[fact('vote.commit', 'E')], 'commit']] as const) {
			const c = ctx(escalationLadderRuleSet, [...promises, ...votes, ...abandoned], { abandonNeed: 2 })
			for (const m of ['E', 'B', 'A']) {
				expect(liftStatus(c, m)).toMatchObject({ phase: 'settled', outcome, ship: 'failed', canFinish: true })
				expect(attentionState(c, m)).toMatchObject({ needsAttention: false, reasons: [], settled: true })
			}
		}
	})
})

/* ── ship states ────────────────────────────────────────────────────────────────────────── */

describe('ship', () => {
	const committed = [...promises, fact('vote.commit', 'E')]
	const seals = ['E', 'B', 'A'].map((m) => fact('seal', m))

	it('safe: the declared ship condition holds', () => {
		const c = ctx(sealWithReleaseRuleSet, [...committed, ...seals])
		expect(liftStatus(c, 'E').ship).toBe('safe')
	})

	it('not-yet: ship declared but false while the outcome is commit (or still undecided)', () => {
		expect(liftStatus(ctx(sealWithReleaseRuleSet, committed), 'E').ship).toBe('not-yet')
		expect(liftStatus(ctx(sealWithReleaseRuleSet, promises), 'E').ship).toBe('not-yet')
	})

	it('failed: ship declared, outcome a decided non-commit', () => {
		const c = ctx(sealWithReleaseRuleSet, [...promises, fact('vote.void', 'E')])
		expect(liftStatus(c, 'E').ship).toBe('failed')
	})

	it("no ship declared: the payee reads the position-0 tally — a moves only the payee's own double vote could undo is safe", () => {
		const c = ctx(payeeDecidesRuleSet, committed)
		// t0's finality stays literal (E's double vote, then B's reverse, could still undo it); ship reads per payee.
		expect(tallyFinality(c, 't0')).toBe('final-unless-double')
		expect(liftStatus(c, 'E').ship).toBe('safe')
		// B is the giver on the payee's tally: same fallback reading.
		expect(liftStatus(c, 'B').ship).toBe('safe')
		// A is neither the payee nor on the payee's tally: no ship concern at all.
		expect(liftStatus(c, 'A').ship).toBe('n/a')
	})

	it('no ship declared: final-unless-double reads safe only when every undo needs a new double signature by the payee', () => {
		// After R's receipt, R's own expired re-licenses the reverse: the payee stays exposed to its referee.
		const referee = { referees: ['R'], nominator: { R: 'B' } }
		const timekept = ctx(payeeTimekeeperRefereeRuleSet, [...committed, fact('receipt', 'R')], { expiry: 1000 }, referee)
		expect(tallyFinality(timekept, 't0')).toBe('final-unless-double')
		expect(liftStatus(timekept, 'E').ship).toBe('not-yet')
		// An honest unwind (B's release of t1, then its reverse of t0) needs no double signature at all.
		const unwound = ctx(partitionUnwindRuleSet, committed)
		expect(tallyFinality(unwound, 't0')).toBe('final-unless-double')
		expect(liftStatus(unwound, 'E').ship).toBe('not-yet')
		// A payee already holding both votes has misbehaved: the reverse its proof licenses is open now.
		const doubled = ctx(payeeDecidesRuleSet, [...committed, fact('vote.void', 'E')])
		expect(liftStatus(doubled, 'E').ship).toBe('not-yet')
	})

	it('no ship declared: a final moves on the payee tally reads safe (ladder minus its ship, fully sealed)', () => {
		const noShipLadder: RuleSet = { ...escalationLadderRuleSet }
		delete noShipLadder.ship
		const c = ctx(noShipLadder, [...committed, ...seals], { abandonNeed: 2 })
		expect(tallyFinality(c, 't0')).toBe('final')
		expect(liftStatus(c, 'E').ship).toBe('safe')
	})

	it('no ship declared: a decided void reads failed for the payee', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.void', 'E')])
		expect(liftStatus(c, 'E').ship).toBe('failed')
	})
})

/* ── per-tally dispositions ─────────────────────────────────────────────────────────────── */

describe('tallies and dispositions', () => {
	it('lift-outcome catch-all, undecided: every effect pending; promised members read set-aside', () => {
		const s = liftStatus(ctx(payeeDecidesRuleSet, promises), 'B')
		expect(s.tallies.map((t) => t.tally)).toEqual(['t0', 't1']) // position-sorted
		expect(s.tallies.map((t) => t.role)).toEqual(['giver', 'receiver'])
		for (const t of s.tallies) {
			expect(t.effect).toBe('pending')
			expect(t.disposition).toBe('set-aside') // B promised: credit is reserved, never shown moved
		}
	})

	it('an undecided catch-all reading stays set aside until a positive rank rule releases it (ladder)', () => {
		const values = { abandonNeed: 2 }
		const read = (facts: FactSet) => liftStatus(ctx(escalationLadderRuleSet, facts, values), 'B').tallies.map((t) => [t.effect, t.disposition])
		expect(read(promises)).toEqual([['none', 'set-aside'], ['none', 'set-aside']])
		const majorityAbandon = [...promises, fact('convene', 'A', { key: 'high' }), ...['A', 'B'].map((m) => fact('abandon', m, { key: 'high' }))]
		expect(read(majorityAbandon)).toEqual([['none', 'cleared'], ['none', 'cleared']])
	})

	it('a member that has not promised reads pending, not set-aside', () => {
		const s = liftStatus(ctx(payeeDecidesRuleSet, [fact('promise', 'E'), fact('promise', 'B')]), 'A')
		expect(s.tallies).toHaveLength(1)
		expect(s.tallies[0]).toMatchObject({ tally: 't1', role: 'giver', disposition: 'pending' })
	})

	it('committed: moves reads uneven; voided: nothing moved reads cleared, uneven never appears', () => {
		const committed = liftStatus(ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')]), 'B')
		expect(committed.tallies.every((t) => t.disposition === 'uneven')).toBe(true)
		const voided = liftStatus(ctx(sealWithReleaseRuleSet, [...promises, fact('vote.void', 'E')]), 'B')
		expect(voided.tallies.every((t) => t.disposition === 'cleared')).toBe(true)
		expect(voided.tallies.some((t) => t.disposition === 'uneven')).toBe(false)
	})

	it('effect and finality are the evaluator read-outs, passed through unchanged', () => {
		const contexts = [
			ctx(escalationLadderRuleSet, [...promises, fact('vote.commit', 'E')], { abandonNeed: 2 }), // provisional
			ctx(
				escalationLadderRuleSet,
				[...promises, fact('vote.commit', 'E'), ...['E', 'B', 'A'].map((m) => fact('seal', m))],
				{ abandonNeed: 2 },
			), // agreed-final
		]
		for (const c of contexts) {
			for (const t of liftStatus(c, 'B').tallies) {
				expect(t.effect).toBe(tallyValue(c, t.tally).effect)
				expect(t.finality).toBe(tallyFinality(c, t.tally))
			}
		}
	})
})

/* ── actions: projection and the fact builder ───────────────────────────────────────────── */

describe('actions and toSignedFact', () => {
	const atRung = ctx(
		escalationLadderRuleSet,
		[...promises, fact('convene', 'A', { key: 'high' })],
		{ abandonNeed: 2 },
	)

	it('projects affordances with the prose pointer and the licence-key clause', () => {
		const actions = liftStatus(atRung, 'B').actions
		const abandon = actions.find((a) => a.kind === 'abandon' && a.binding === undefined) as LiftAction
		expect(abandon).toMatchObject({ key: 'high', human: true, clause: 'abandon', prose: escalationLadderRuleSet.prose })
		const abandonT0 = actions.find((a) => a.kind === 'abandon' && a.binding?.tally === 't0') as LiftAction
		expect(abandonT0).toMatchObject({ clause: 'abandon(e)', key: 'high', human: true })
		expect(abandonT0.binding).toEqual({ tally: 't0' })
		// A machine step projects too, non-human and routine.
		const seal = actions.find((a) => a.kind === 'seal')
		expect(seal).toBeUndefined() // not signable yet: seal requires decided(commit)
		// Only the payee's vote is read by a condition, so the vote projects for E, not B.
		expect(actions.some((a) => a.kind === 'vote.commit')).toBe(false)
		const vote = liftStatus(atRung, 'E').actions.find((a) => a.kind === 'vote.commit')
		expect(vote).toMatchObject({ key: 'routine', human: false, clause: 'vote.commit' })
	})

	it('actions omit inert and self-equivocating faces', () => {
		const offered = (c: LiftContext): string[][] =>
			['E', 'B', 'A'].map((m) => liftStatus(c, m).actions.map((a) => (a.binding?.tally ? `${a.kind}(${a.binding.tally})` : a.kind)))
		const committed = [...promises, fact('vote.commit', 'E')]
		// Payee decides, settled either way: no bare reverse, no non-payee vote, no refuse after a promise.
		expect(offered(ctx(payeeDecidesRuleSet, committed))).toEqual([[], [], []])
		expect(offered(ctx(payeeDecidesRuleSet, [...promises, fact('vote.void', 'E')]))).toEqual([[], [], []])
		// A double-voting payee: each giver keeps the recovery reverse on its own give, and nothing else.
		expect(offered(ctx(payeeDecidesRuleSet, [...committed, fact('vote.void', 'E')]))).toEqual([[], ['reverse(t0)'], ['reverse(t1)']])
		// Ladder, fully sealed: convene's own expects is false, so nobody is asked for anything and the
		// attention signal goes quiet.
		const values = { abandonNeed: 2 }
		const sealed = ctx(escalationLadderRuleSet, [...committed, ...['E', 'B', 'A'].map((m) => fact('seal', m))], values)
		expect(offered(sealed)).toEqual([[], [], []])
		expect(attentionState(sealed, 'B')).toMatchObject({ needsAttention: false, reasons: [], settled: true })
		// Ladder after the payee's cancel: not final (a later commit vote would flip it), so it stays
		// `decided` and everyone is still offered convene until a majority abandons (integration.md § 2).
		const cancelled = ctx(escalationLadderRuleSet, [...promises, fact('vote.void', 'E')], values)
		expect(offered(cancelled)).toEqual([['convene'], ['convene'], ['convene']])
		expect(liftStatus(cancelled, 'B')).toMatchObject({ phase: 'decided', outcome: 'void', ship: 'failed' })
		// Ladder after a lift-wide abandon majority: every tally reads an agreed none — no human step left.
		const abandoned = ['A', 'B'].map((m) => fact('abandon', m, { key: 'high' }))
		const majority = ctx(escalationLadderRuleSet, [...committed, fact('convene', 'A', { key: 'high' }), ...abandoned], values)
		for (const m of ['E', 'B', 'A']) {
			expect(liftStatus(majority, m).actions.filter((a) => a.human)).toEqual([])
		}
		// Repairable release: the giver whose own give committed is not offered a release; once released,
		// only the bound reassert — never the bare release / reverse / reassert faces.
		expect(offered(ctx(repairableReleaseRuleSet, committed))).toEqual([[], [], []])
		expect(offered(ctx(repairableReleaseRuleSet, [...committed, fact('release', 'B', { tally: 't1' })]))).toEqual([[], ['reassert(t1)'], []])
		// L2b's payer `confirm` is information-only — no condition reads it, apps do — so it stays offered.
		expect(offered(ctx(localLiftL2bRuleSet, committed))).toEqual([['release(t0)'], ['release(t1)'], ['confirm']])
	})

	it('toSignedFact carries kind, key class, binding and signer through unchanged', () => {
		const actions = liftStatus(atRung, 'B').actions
		const abandonT0 = actions.find((a) => a.kind === 'abandon' && a.binding?.tally === 't0') as LiftAction
		expect(toSignedFact(abandonT0, 'B')).toEqual({ kind: 'abandon', signer: 'B', key: 'high', tally: 't0' })
		const convene = actions.find((a) => a.kind === 'convene') as LiftAction
		// High-key action with no custody: the fact still carries key 'high'; the host's FactSigner
		// returning undefined is the host's business, not this builder's.
		expect(toSignedFact(convene, 'B').key).toBe('high')
		expect(toSignedFact(convene, 'B')).toEqual({ kind: 'convene', signer: 'B', key: 'high' })
	})

	it('toSignedFact also takes a raw Signable and keeps slot bindings and extends', () => {
		const chained: Signable = {
			kind: 'link',
			signer: 'B',
			key: 'routine',
			human: false,
			binding: { slot: 2 },
			extends: '["link","E",null,null,1,null]',
		}
		expect(toSignedFact(chained, 'B')).toEqual({
			kind: 'link',
			signer: 'B',
			key: 'routine',
			slot: 2,
			extends: '["link","E",null,null,1,null]',
		})
	})
})

/* ── roster, silence, referees, circular lifts, non-members ─────────────────────────────── */

describe('roster and members', () => {
	it('silent members: a member whose facts never merged reads heardFrom false', () => {
		// A's only facts were dropped as forgeries upstream — the set simply omits them.
		const c = ctx(payeeDecidesRuleSet, [fact('promise', 'E'), fact('promise', 'B')])
		const s = liftStatus(c, 'E')
		expect(s.silent).toEqual(['A'])
		expect(s.roster.find((r) => r.member === 'A')).toMatchObject({ heardFrom: false, seat: 2 })
		expect(s.roster.find((r) => r.member === 'E')).toMatchObject({
			roles: ['payee', 'participant'],
			seat: 0,
			heardFrom: true,
		})
	})

	it('a referee off the route: no seat, no tallies, ship n/a, vote-adjacent actions only', () => {
		const c = ctx(
			payeeTimekeeperRefereeRuleSet,
			[...promises, fact('vote.commit', 'E')],
			{ expiry: 1000 },
			{ referees: ['R'], nominator: { R: 'B' } },
		)
		const s = liftStatus(c, 'R')
		expect(s.tallies).toEqual([])
		expect(s.ship).toBe('n/a')
		const rRow = s.roster.find((r) => r.member === 'R')
		expect(rRow).toMatchObject({ roles: ['referee'], heardFrom: false })
		expect(rRow?.seat).toBeUndefined()
		// The payee's vote.commit is held, so the referee's receipt is on its frontier.
		expect(s.actions.some((a) => a.kind === 'receipt' && a.clause === 'receipt')).toBe(true)
	})

	it('circular lift: the origin member is payer AND payee, no roster double-counting, sane ship', () => {
		const t2: TallyRef = { id: 't2', giver: 'E', receiver: 'A', position: 2 }
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')], {}, {
			tallies: [T0, T1, t2],
			payer: 'E', // the circular origin: linkCount == participants
		})
		const s = liftStatus(c, 'E')
		expect(s.roster).toHaveLength(3)
		expect(new Set(s.roster.map((r) => r.member)).size).toBe(3)
		expect(s.roster.find((r) => r.member === 'E')).toMatchObject({
			roles: ['payer', 'payee', 'participant'],
			seat: 0,
		})
		// E sits on both ends: receiver of the payee tally, giver of the last link — two positions.
		expect(s.tallies.map((t) => ({ tally: t.tally, role: t.role }))).toEqual([
			{ tally: 't0', role: 'receiver' },
			{ tally: 't2', role: 'giver' },
		])
		expect(s.ship).toBe('safe') // the payee-tally fallback: moves, only E's own double vote could undo it
		expect(s.phase).toBe('settled')
	})

	it('a non-member gets a clean status and never throws', () => {
		const c = ctx(payeeDecidesRuleSet, promises)
		const s = liftStatus(c, 'Z')
		expect(s.tallies).toEqual([])
		expect(s.actions).toEqual([])
		expect(s.ship).toBe('n/a')
		expect(s.roster.some((r) => r.member === 'Z')).toBe(false)
		expect(attentionState(c, 'Z').needsAttention).toBe(false)
		// Under a rule set that declares a ship signal, the outsider still has no ship concern.
		const sealed = ctx(sealWithReleaseRuleSet, [...promises, fact('vote.commit', 'E'), ...['E', 'B', 'A'].map((m) => fact('seal', m))])
		expect(liftStatus(sealed, 'Z').ship).toBe('n/a')
	})
})

/* ── alarms and ties ────────────────────────────────────────────────────────────────────── */

describe('alarms and ties', () => {
	it('a double-voting payee: alarm surfaces, tie surfaces, phase still resolves', () => {
		const c = ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E'), fact('vote.void', 'E')])
		const s = liftStatus(c, 'B')
		expect(s.alarms.some((a) => a.kind === 'double-signer' && a.signers.includes('E'))).toBe(true)
		expect(s.tie).toBe(true)
		expect(s.outcome).toBe('commit') // held[0]: no order declared, alphabetical
		expect(s.phase).toBe('settled') // the outcome is non-null and no ship is declared
		// The alarm reaches every member's attention, whatever the phase or outcome.
		for (const m of ['E', 'B', 'A']) {
			const a = attentionState(c, m)
			expect(a.reasons).toContain('alarm')
			expect(a.needsAttention).toBe(true)
		}
	})
})

/* ── the attention signal ───────────────────────────────────────────────────────────────── */

describe('attention', () => {
	it('a rule set with no human steps is never stuck on a person: quiet from promised through settled', () => {
		const stages: FactSet[] = [promises, [...promises, fact('vote.commit', 'E')]]
		for (const facts of stages) {
			const c = ctx(payeeDecidesRuleSet, facts)
			for (const m of ['E', 'B', 'A']) {
				const a = attentionState(c, m)
				expect(a.needsAttention).toBe(false)
				expect(a.reasons).toEqual([])
			}
		}
		expect(attentionState(ctx(payeeDecidesRuleSet, [...promises, fact('vote.commit', 'E')]), 'E').settled).toBe(true)
	})

	it('at a human rung: the member with the step reads human-step; a bystander reads stalled, not needsAttention', () => {
		// Convened, and E abandoned — E's seal is now conflict-blocked, so the seal set (the ship
		// signal) is out of the machines' reach while the payee has not voted: outcome null, stuck.
		const c = ctx(
			escalationLadderRuleSet,
			[...promises, fact('convene', 'A', { key: 'high' }), fact('abandon', 'E', { key: 'high' })],
			{ abandonNeed: 2 },
			{ referees: ['R'] },
		)
		const forB = attentionState(c, 'B')
		expect(forB.needsAttention).toBe(true)
		expect(forB.reasons).toContain('human-step')
		// The referee has no human step of its own: the lift needs a person, but someone else.
		const forR = attentionState(c, 'R')
		expect(forR.needsAttention).toBe(false)
		expect(forR.reasons).toEqual(['stalled'])
		// Idempotent: a pure reading of the current frontier, same answer every time it is asked.
		expect(attentionState(c, 'B')).toEqual(forB)
	})

	it('attentionEvents: the three transitions, coincident clear+settle emits both with settled last', () => {
		expect(attentionEvents(att(false, false), att(true, false))).toEqual(['needs-attention'])
		expect(attentionEvents(att(true, false), att(false, false))).toEqual(['cleared'])
		expect(attentionEvents(att(false, false), att(false, true))).toEqual(['settled'])
		expect(attentionEvents(att(true, false), att(false, true))).toEqual(['cleared', 'settled'])
		expect(attentionEvents(att(false, true), att(false, true))).toEqual([])
		expect(attentionEvents(att(true, true), att(true, true))).toEqual([])
	})
})

/* ── convergence: a function of the fact set, not its order ─────────────────────────────── */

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

	it('liftStatus and attentionState are identical under any fact order', () => {
		const read = (f: FactSet): string => {
			const c = ctx(escalationLadderRuleSet, f, values)
			return JSON.stringify({ status: liftStatus(c, 'B'), attention: attentionState(c, 'B') })
		}
		const baseline = read(permutations[0])
		for (const p of permutations.slice(1)) {
			expect(read(p)).toBe(baseline)
		}
	})
})
