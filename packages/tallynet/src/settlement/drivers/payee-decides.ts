/**
 * The concrete settlement driver for the `payee-decides` rule set (catalog `payeeDecidesRuleSet`, A4 +
 * A3's unwind — `../../ruleset/catalog.ts`). PURE policy, like every {@link Driver}: it reads only the
 * evaluator read-outs over the view and PROPOSES facts; the node signs, gates and releases. It never
 * throws and arms no timers (the rule set carries no clock — `params: {}`).
 *
 * The one decision this rule set turns on is the payee's: once every participant has promised, the
 * payee's `vote.commit` commits the lift; a `vote.void` cancels it. That decision is injected as a pure
 * {@link PayeeVote} policy so a host can supply its own (the e2e reference driver's `PayeeStrategy` is
 * the same seam). The measured base ("candidate A") has NO autonomous cancel: the default policy only
 * ever commits-when-all-promised or waits, so a silent/withholding payee stalls everyone — the
 * documented known flaw, carried not fixed. A host that wants an explicit cancel supplies a `payeeVote`
 * returning `'void'`.
 *
 * Three proposals, off the evaluator read-outs, never the clock:
 *   - **promise** — our own, if we are a participant and have not promised. The node's
 *     `shouldPromise`/`promise` resource gates decide whether the value hold happens; a refusing gate
 *     just skips (the lift stalls), which is correct for this base.
 *   - **the payee vote** — the decider. Only when we are the payee and have voted neither way, we
 *     consult {@link PayeeVote} and propose `vote.commit`/`vote.void`. The node gates a `vote.commit`
 *     through `resource.shouldCommit`; `vote.void` is never gated (it holds nothing).
 *   - **recovery `reverse(e)`** — for each tally we give on, when the evaluator authorises a reverse
 *     (the payee provably double-signed the vote pair) and we have not already reversed it. `reverse`
 *     outranks the committed value, so a reversed tally reads `none`.
 */

import type { Driver, DriverView, SignRequest } from '../driver.js'
import { authorisations, type LiftContext } from '../../ruleset/evaluator.js'
import type { SignedFact } from '../../ruleset/facts.js'

/** The payee's decision for one advance: commit the lift, void it, or wait for more facts. */
export type PayeeVote = 'commit' | 'void' | 'wait'

/** Options for {@link payeeDecidesDriver}. */
export interface PayeeDecidesOptions<TTerms, TPayload> {
	/**
	 * The payee's decision policy — a PURE function of the view (no clock, no IO, no node state), so
	 * `advance` stays pure. Default: commit once every participant has promised, else wait. The default
	 * NEVER returns `'void'` (base A has no autonomous cancel path — the documented stall).
	 */
	payeeVote?: (view: DriverView<TTerms, TPayload>) => PayeeVote
}

/**
 * Whether `signer` has signed a BARE (unbound) fact of `kind` — the consensus-face facts are all
 * bare. Ignores `key` deliberately: a driver asking "have I already taken this step" must not
 * re-propose over a differently-keyed copy. Shared with the drivers that compose on this one
 * (`./escalation-ladder.ts`).
 */
export function hasBare(ctx: LiftContext, kind: string, signer: string): boolean {
	return ctx.facts.some(
		(f) => f.kind === kind && f.signer === signer && f.tally === undefined && f.arc === undefined && f.slot === undefined,
	)
}

/** Whether `signer` has signed `kind` bound to tally `tally`. Ignores `key` (see {@link hasBare}). */
export function hasTally(ctx: LiftContext, kind: string, signer: string, tally: string): boolean {
	return ctx.facts.some((f) => f.kind === kind && f.signer === signer && f.tally === tally)
}

/** A routine, non-human SignRequest for a bare consensus-face fact (`promise`/`vote.commit`/`vote.void`). */
function proposeBare(kind: string, signer: string): SignRequest {
	return { fact: { kind, signer, key: 'routine' }, keyClass: 'routine', human: false }
}

/** The default payee policy: commit once all participants promised, else wait. Never voids. */
function commitWhenAllPromised<TTerms, TPayload>(view: DriverView<TTerms, TPayload>): PayeeVote {
	return view.ctx.participants.every((p) => hasBare(view.ctx, 'promise', p)) ? 'commit' : 'wait'
}

/**
 * Build a {@link Driver} for `payeeDecidesRuleSet`. Register it under `cidOf(payeeDecidesRuleSet)`.
 *
 * `advance` proposes, in order: our own `promise` (if we are a participant and have not promised); the
 * payee's `vote.commit`/`vote.void` (only if `self` is the payee and has voted neither, per the injected
 * policy); and, for each tally we give on, a `reverse(e)` when the evaluator confirms the recovery proof
 * (`authorisations` non-empty — the payee double-signed the vote pair) and we have not already reversed
 * it. `timers` is always `[]`.
 */
export function payeeDecidesDriver<TTerms = unknown, TPayload = unknown>(
	opts: PayeeDecidesOptions<TTerms, TPayload> = {},
): Driver<TTerms, TPayload> {
	const payeeVote = opts.payeeVote ?? commitWhenAllPromised
	return {
		advance: (view) => {
			const { ctx, self } = view
			const reqs: SignRequest[] = []

			// Promise: a participant that has not yet promised. The node's shouldPromise/promise gates
			// decide whether the value hold happens; a refusing gate just skips (the lift stalls).
			if (ctx.participants.includes(self) && !hasBare(ctx, 'promise', self)) {
				reqs.push(proposeBare('promise', self))
			}

			// The payee vote — the decider. Only when we are the payee and have voted neither way.
			if (self === ctx.payee && !hasBare(ctx, 'vote.commit', self) && !hasBare(ctx, 'vote.void', self)) {
				const decision = payeeVote(view)
				if (decision === 'commit') {
					reqs.push(proposeBare('vote.commit', self)) // node gates via resource.shouldCommit
				} else if (decision === 'void') {
					reqs.push(proposeBare('vote.void', self)) // never gated — holds nothing
				}
			}

			// Recovery reverse(e): for each tally we give on, if the evaluator authorises a reverse (the
			// payee provably double-signed the vote pair) and we have not already reversed it.
			for (const tally of ctx.tallies) {
				if (tally.giver !== self || hasTally(ctx, 'reverse', self, tally.id)) {
					continue
				}
				const reverseFact: SignedFact = { kind: 'reverse', signer: self, key: 'routine', tally: tally.id }
				if (authorisations(ctx, reverseFact).length > 0) {
					reqs.push({ fact: reverseFact, keyClass: 'routine', human: false })
				}
			}

			return reqs
		},
		timers: () => [],
	}
}
