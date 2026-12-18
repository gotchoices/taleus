import type { TraceEvent } from 'tallynet'
import { headEvent, narrate, type NarrationContext } from './narration.js'

// Member keys m0..m2 resolve to route entities; mX does NOT resolve (an off-route / unknown key).
const MEMBERS: Record<string, number> = { m0: 0, m1: 1, m2: 2 }
const DEGREES: Record<number, number> = { 12: 3 }

const ctx: NarrationContext = {
	payer: 0,
	recipient: 6,
	resolveMember: (key) => MEMBERS[key],
	degreeOf: (entity) => DEGREES[entity],
}
/** The same context without `degreeOf`, to assert the "its N partners" clause is dropped. */
const ctxNoDegree: NarrationContext = { payer: 0, recipient: 6, resolveMember: (key) => MEMBERS[key] }

/** Shorthand for a discovery event (its `nodeId` is the entity id as a string). */
function discovery(partial: Omit<Extract<TraceEvent, { type: 'query-sent' }>, 'sessionCode'>): TraceEvent {
	return { sessionCode: 'S1', ...partial }
}

describe('narrate — discovery events (ids from nodeId)', () => {
	it('query-sent names the asker, its partner count, and the depth', () => {
		const event = discovery({ time: 1, nodeId: '12', type: 'query-sent', nonce: 'n', depth: 2, round: 1 })
		expect(narrate(event, ctx)).toBe('Entity 12 asks its 3 partners for a path (2 hops from the payer).')
	})

	it('query-sent drops the "its N partners" clause when degreeOf is absent', () => {
		const event = discovery({ time: 1, nodeId: '12', type: 'query-sent', nonce: 'n', depth: 2, round: 1 })
		expect(narrate(event, ctxNoDegree)).toBe('Entity 12 asks for a path (2 hops from the payer).')
	})

	it('query-received describes the inbound request', () => {
		const event: TraceEvent = { time: 2, nodeId: '7', sessionCode: 'S1', type: 'query-received', nonce: 'n', depth: 1, round: 1 }
		expect(narrate(event, ctx)).toBe('Entity 7 receives a request to find a path (1 hop from the payer).')
	})

	it('candidate-pruned maps each prune reason to plain words', () => {
		const prune = (reason: Extract<TraceEvent, { type: 'candidate-pruned' }>['reason']): string =>
			narrate({ time: 3, nodeId: '5', sessionCode: 'S1', type: 'candidate-pruned', nonce: 'n', reason }, ctx)
		expect(prune('cycle')).toBe('Entity 5 drops a loop back on itself.')
		expect(prune('failed')).toBe('Entity 5 drops a path that led nowhere.')
		expect(prune('timed-out')).toBe('Entity 5 drops a partner that did not answer in time.')
		expect(prune('max-depth')).toBe('Entity 5 drops a path that would run too long.')
		expect(prune('expired')).toBe('Entity 5 drops a path whose session ran out of time.')
		expect(prune('no-reentrance')).toBe('Entity 5 drops a partner that offered no way back.')
	})

	it('plan-returned and plan-found read in plain words', () => {
		expect(narrate({ time: 4, nodeId: '8', sessionCode: 'S1', type: 'plan-returned', nonce: 'n' }, ctx)).toBe(
			'Entity 8 passes a found path back toward the payer.',
		)
		expect(narrate({ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] }, ctx)).toBe('The payer has a path to entity 6.')
	})

	it('round events read in plain words', () => {
		expect(narrate({ time: 1, nodeId: '0', sessionCode: 'S1', type: 'round-started', round: 2, budgetMs: 50 }, ctx)).toBe(
			'The search starts round 2.',
		)
		expect(narrate({ time: 1, nodeId: '0', sessionCode: 'S1', type: 'round-budget-expired', round: 2 }, ctx)).toBe(
			'Round 2 runs out of time; the search moves on.',
		)
		expect(narrate({ time: 1, nodeId: '0', sessionCode: 'S1', type: 'late-answer-folded', nonce: 'n', round: 3 }, ctx)).toBe(
			'A late answer folds into round 3.',
		)
	})
})

describe('narrate — consensus events (ids from resolveMember)', () => {
	it('record-pushed names sender, recipient, and the promise count it carries', () => {
		const event: TraceEvent = {
			time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX', to: 'm1', promiseCount: 3, commitCount: 0, ok: true,
		}
		expect(narrate(event, ctx)).toBe('Entity 0 sends its signed promise to entity 1 (3 promises).')
	})

	it('record-pulled and record-received read in plain words', () => {
		expect(
			narrate({ time: 11, nodeId: 'm2', sessionCode: 'S1', type: 'record-pulled', transactionCode: 'TX', from: 'm0', ok: true }, ctx),
		).toBe('Entity 2 fetches the record from entity 0.')
		expect(
			narrate({ time: 12, nodeId: 'm1', sessionCode: 'S1', type: 'record-received', transactionCode: 'TX', from: 'm0', promiseCount: 1, commitCount: 0 }, ctx),
		).toBe('Entity 1 receives a signed record (1 promise).')
	})

	it('promise-signed distinguishes a promise (P) from a refusal (NP)', () => {
		expect(narrate({ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX', signatureType: 'P' }, ctx)).toBe(
			'Entity 2 promises its part.',
		)
		expect(narrate({ time: 14, nodeId: 'm2', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX', signatureType: 'NP' }, ctx)).toBe(
			'Entity 2 refuses to promise.',
		)
	})

	it('voter-vote states the vote with no fabricated fraction', () => {
		expect(narrate({ time: 20, nodeId: 'm2', sessionCode: 'S1', type: 'voter-vote', transactionCode: 'TX', decision: 'C' }, ctx)).toBe(
			'Voter 2 votes commit.',
		)
		expect(narrate({ time: 20, nodeId: 'm1', sessionCode: 'S1', type: 'voter-vote', transactionCode: 'TX', decision: 'NC' }, ctx)).toBe(
			'Voter 1 votes no-commit.',
		)
	})

	it('settled reads the final outcome as a plain sentence', () => {
		expect(narrate({ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX', decision: 'commit' }, ctx)).toBe(
			'Committed: every tally on the path is settled.',
		)
		expect(narrate({ time: 40, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX', decision: 'void' }, ctx)).toBe(
			'Voided: the payment is called off and the holds are released.',
		)
	})

	it('the remaining consensus kinds each get a one-liner', () => {
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'signature-rejected', transactionCode: 'TX', reason: 'forged' }, ctx)).toBe(
			'Entity 0 rejects a signature (forged).',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'resources-released', transactionCode: 'TX', success: true }, ctx)).toBe(
			'Entity 0 releases the credit it was holding.',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'equivocation-proof-kept', transactionCode: 'TX', signer: 'm1' }, ctx)).toBe(
			'Entity 0 keeps proof that entity 1 signed both ways.',
		)
		expect(
			narrate({ time: 1, nodeId: 'm1', sessionCode: 'S1', type: 'contradiction-detected', transactionCode: 'TX', ourOutcome: 'commit', peerOutcome: 'void' }, ctx),
		).toBe('Entity 1 spots a conflict: it saw commit but a peer saw void.')
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'deadline-reached', transactionCode: 'TX', acted: true }, ctx)).toBe(
			'Entity 0 reaches the deadline and acts.',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'deadline-reached', transactionCode: 'TX', acted: false }, ctx)).toBe(
			'Entity 0 reaches the deadline with nothing left to do.',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'recovery-tick', transactionCode: 'TX', attempt: 2, changed: false }, ctx)).toBe(
			'Entity 0 tries again to recover the outcome (attempt 2).',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'recovery-abandoned', transactionCode: 'TX' }, ctx)).toBe(
			'Entity 0 gives up trying to recover the outcome.',
		)
	})

	it('narrates the settlement fact-delivery and behavioural events', () => {
		expect(
			narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'facts-pushed', transactionCode: 'TX', to: 'm1', factCount: 2, ok: true }, ctx),
		).toBe('Entity 0 sends its signed facts to entity 1 (2 facts).')
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'facts-pulled', transactionCode: 'TX', from: 'm1', ok: true }, ctx)).toBe(
			'Entity 0 fetches facts from entity 1.',
		)
		expect(narrate({ time: 1, nodeId: 'm1', sessionCode: 'S1', type: 'facts-received', transactionCode: 'TX', from: 'm0', factCount: 1 }, ctx)).toBe(
			'Entity 1 receives signed facts (1 fact).',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'fact-rejected', transactionCode: 'TX', reason: 'bad-signature' }, ctx)).toBe(
			'Entity 0 rejects a fact (bad-signature).',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'driver-missing', transactionCode: 'TX', ruleSet: 'chip-v1' }, ctx)).toBe(
			'Entity 0 has no driver for the chip-v1 rule set.',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'fact-signed', transactionCode: 'TX', kind: 'settle', keyClass: 'routine' }, ctx)).toBe(
			'Entity 0 signs a settle fact.',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'fact-signed', transactionCode: 'TX', kind: 'settle', keyClass: 'high' }, ctx)).toBe(
			'Entity 0 signs a settle fact with a high-value key.',
		)
		expect(narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'human-step-offered', transactionCode: 'TX', kind: 'approval' }, ctx)).toBe(
			'Entity 0 waits for a person to handle the approval step.',
		)
		expect(
			narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'tally-released', transactionCode: 'TX', tally: 'T1', effect: 'moves', success: true }, ctx),
		).toBe('Entity 0 releases a tally: its value moves.')
		expect(
			narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'tally-released', transactionCode: 'TX', tally: 'T1', effect: 'none', success: true }, ctx),
		).toBe('Entity 0 releases a tally: nothing moves.')
		expect(
			narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'tally-released', transactionCode: 'TX', tally: 'T1', effect: 'void', success: true }, ctx),
		).toBe('Entity 0 releases a tally: the change is undone.')
		expect(
			narrate(
				{ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'tally-release-conflict', transactionCode: 'TX', tally: 'T1', stored: 'moves', current: 'void' },
				ctx,
			),
		).toBe('Entity 0 finds a tally release conflict: it stored moves but now sees void.')
		expect(
			narrate({ time: 1, nodeId: 'm0', sessionCode: 'S1', type: 'confirmation-unbacked', transactionCode: 'TX', signer: 'm1', member: 'm0' }, ctx),
		).toBe('Entity 0 sees entity 1 confirm a person-signed step in its name that it never signed.')
	})

	it('falls back gracefully when a member key does not resolve (never throws, never leaks the key)', () => {
		expect(narrate({ time: 14, nodeId: 'mX', sessionCode: 'S1', type: 'promise-signed', transactionCode: 'TX', signatureType: 'P' }, ctx)).toBe(
			'A partner promises its part.',
		)
		// A record pushed to an unknown recipient gets the lower-case mid-sentence fallback.
		expect(
			narrate({ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'record-pushed', transactionCode: 'TX', to: 'mX', promiseCount: 1, commitCount: 0, ok: true }, ctx),
		).toBe('Entity 0 sends its signed promise to a partner (1 promise).')
		// An off-route referee voter (unresolved key) still reads as a sentence.
		expect(narrate({ time: 20, nodeId: 'mX', sessionCode: 'S1', type: 'voter-vote', transactionCode: 'TX', decision: 'C' }, ctx)).toBe(
			'A voter votes commit.',
		)
	})
})

describe('headEvent', () => {
	const events: TraceEvent[] = [
		{ time: 1, nodeId: '0', sessionCode: 'S1', type: 'query-sent', nonce: 'n', depth: 1, round: 1 },
		{ time: 5, nodeId: '2', sessionCode: 'S1', type: 'plan-found', path: [], terms: [] },
		{ time: 5, nodeId: '1', sessionCode: 'S1', type: 'plan-returned', nonce: 'n' },
		{ time: 10, nodeId: 'm0', sessionCode: 'S1', type: 'settled', transactionCode: 'TX', decision: 'commit' },
	]

	it('returns undefined before any event has happened', () => {
		expect(headEvent(events, 0)).toBeUndefined()
	})

	it('returns the latest event at or before the time', () => {
		expect(headEvent(events, 1)?.type).toBe('query-sent')
		expect(headEvent(events, 9)?.type).toBe('plan-returned') // the later of the two time-5 events wins
		expect(headEvent(events, 100)?.type).toBe('settled')
	})
})
