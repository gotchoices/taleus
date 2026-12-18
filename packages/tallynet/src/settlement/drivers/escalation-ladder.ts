/**
 * The concrete settlement driver for the `seal-ladder` rule set (catalog `escalationLadderRuleSet`,
 * shortlist B — `../../ruleset/catalog.ts`): the sealed lift with the human escalation rungs above
 * it. **B = A + seal + the human rungs** — this driver composes {@link payeeDecidesDriver} (the
 * promise + payee-vote behaviour is A's, unchanged; A's `reverse(e)` proposer self-gates on
 * `authorisations` and this rule set declares no `reverse` fact, so the composition needs no
 * filtering) and layers on:
 *
 *   - **`seal` — routine, automatic.** Once the lift is decided committed, a participant that has
 *     not sealed (and has signed no `abandon` of either binding — the no-self-double-sign guard,
 *     since `conflicts` pairs `seal` with both abandons) proposes the routine `seal`. The complete
 *     `all(seal, participant)` is the rule set's **ship signal** (`ruleSet.ship`) — the host reads
 *     that; the driver never acts on ship itself.
 *   - **`convene`/`abandon`/`abandon(e)` — offered, never auto-fired.** Each rung is a
 *     `key: 'high', human: true` licence: the driver proposes it as a `SignRequest { human: true }`
 *     and the node NEVER auto-signs a human step — it surfaces it once (`human-step-offered`) and a
 *     person signs through the host's high-key custody. The driver's whole job is to offer the rung
 *     at the right time: each offer is gated on the evaluator actually authorising the fact
 *     ({@link reachable} — `authorisations` non-empty AND the licence's signer-side `expects`
 *     holding, since the node skips its own `expects` gate for human steps), so the node's offer
 *     dedup sees each rung at most meaningfully once and the advance fixpoint converges.
 *
 * The rungs are **untimed human licences** (`catalog/escalation-ladder.md`: "Each rung is a human
 * licence with no clock"): `timers()` is always `[]`. Liveness is "live iff people act" — the
 * driver never forces a rung, and a lift where fewer than `abandonNeed` participants ever abandon
 * stays provisional forever (the documented stays-locked profile, carried not fixed).
 */

import type { Driver, SignRequest } from '../driver.js'
import { authorisations, liftOutcome, type LiftContext } from '../../ruleset/evaluator.js'
import { expectsNotRuledOut } from '../../ruleset/readers.js'
import type { SignedFact } from '../../ruleset/facts.js'
import { hasBare, hasTally, payeeDecidesDriver, type PayeeDecidesOptions } from './payee-decides.js'

/**
 * Options for {@link escalationLadderDriver} — exactly A's: the one policy seam is still the
 * payee's commit/void decision; the seal is automatic and the rungs are a person's.
 */
export type EscalationLadderOptions<TTerms, TPayload> = PayeeDecidesOptions<TTerms, TPayload>

/**
 * Whether the rung fact is actually reachable for its signer right now: some licence authorises it
 * over the held facts AND that licence's signer-side `expects` (if any) holds. The node evaluates
 * `expects` only for the facts it auto-signs — a `human: true` request bypasses that gate entirely
 * (`../node.ts` surfaces it before `authorisedNow`) — so the driver owns the `expects` reading for
 * its offers. The ladder's only `expects` (`convene`'s `not(all(seal, participant))`) has no clock
 * ops, so the status projection's reading ({@link expectsNotRuledOut}) decides it fully — the node's
 * offers and the status read-out's `convene` agree by construction.
 */
// NOTE: a clock term reads unknown here, so a rung `expects` with `after`/`before` would be offered to
//   a person before its deadline. If a ladder variant ever gates a rung on time, evaluate the clock
//   against the driver view's `now` (as `../node.ts` `clockExpects` does) before offering.
function reachable(ctx: LiftContext, fact: SignedFact): boolean {
	return expectsNotRuledOut(ctx, fact, authorisations(ctx, fact))
}

/** A high-keyed, human rung offer (`convene`/`abandon`/`abandon(e)`): surfaced to a person, never auto-signed. */
function offerRung(kind: string, signer: string, tally?: string): SignRequest {
	return {
		fact: { kind, signer, key: 'high', ...(tally !== undefined ? { tally } : {}) },
		keyClass: 'high',
		human: true,
	}
}

/**
 * Build a {@link Driver} for `escalationLadderRuleSet`. Register it under
 * `cidOf(escalationLadderRuleSet)`.
 *
 * `advance` returns A's proposals (promise + payee vote; A's `reverse(e)` can never fire here —
 * the rule set declares no `reverse`), then for a participating `self`: the routine `seal` once the
 * lift is decided committed (unless self has sealed or signed any `abandon` — a self-double-sign is
 * never proposed), and the three human rung offers — `convene` while the seal is incomplete,
 * `abandon` once a `convene` is present, and `abandon(e)` per tally self partners on — each gated
 * on {@link reachable}. A sealed self is still offered `convene` (sealing conflicts only with the
 * abandons; a sealed participant may legitimately convene over someone else's stall) but never an
 * abandon. `timers` is always `[]` — every rung is untimed.
 */
export function escalationLadderDriver<TTerms = unknown, TPayload = unknown>(
	opts: EscalationLadderOptions<TTerms, TPayload> = {},
): Driver<TTerms, TPayload> {
	const base = payeeDecidesDriver<TTerms, TPayload>(opts)
	return {
		advance: (view) => {
			const { ctx, self } = view
			const reqs: SignRequest[] = [...base.advance(view)]
			if (!ctx.participants.includes(self)) {
				return reqs
			}
			// Both bindings on purpose: `conflicts` pairs `seal` with bare `abandon` AND `abandon(e)`,
			// so any abandon of ours forecloses the seal (and a seal forecloses our abandons). `ownHigh`
			// too: our person's abandon still awaiting its partner's confirmation is already signed.
			const selfAbandoned = [...ctx.facts, ...view.ownHigh].some((f) => f.kind === 'abandon' && f.signer === self)
			const selfSealed = hasBare(ctx, 'seal', self)

			// Seal — routine, automatic once decided committed. The no-self-double-sign guard is
			// selfAbandoned, NOT decided(commit) un-holding: abandons never un-decide a commit.
			if (liftOutcome(ctx) === 'commit' && !selfSealed && !selfAbandoned) {
				const seal: SignedFact = { kind: 'seal', signer: self, key: 'routine' }
				if (authorisations(ctx, seal).length > 0) {
					reqs.push({ fact: seal, keyClass: 'routine', human: false })
				}
			}

			// Convene — offered while all have promised and the seal is incomplete (the licence's
			// requires/expects carry both gates; reachable() reads them for the human offer).
			if (!hasBare(ctx, 'convene', self)) {
				const convene = offerRung('convene', self)
				if (reachable(ctx, convene.fact)) {
					reqs.push(convene)
				}
			}

			// Abandon (bare, the roll-call vote) — offered once a convene is present; never to a sealed self.
			if (!selfSealed && !hasBare(ctx, 'abandon', self)) {
				const abandon = offerRung('abandon', self)
				if (reachable(ctx, abandon.fact)) {
					reqs.push(abandon)
				}
			}

			// Abandon(e) (the bilateral void) — per tally self partners on, once a convene is present.
			if (!selfSealed) {
				for (const tally of ctx.tallies) {
					if ((tally.giver !== self && tally.receiver !== self) || hasTally(ctx, 'abandon', self, tally.id)) {
						continue
					}
					const abandonE = offerRung('abandon', self, tally.id)
					if (reachable(ctx, abandonE.fact)) {
						reqs.push(abandonE)
					}
				}
			}

			return reqs
		},
		timers: () => [],
	}
}
