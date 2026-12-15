/**
 * The concrete settlement driver for the `repairable-release` rule set (catalog
 * `repairableReleaseRuleSet` — `../../ruleset/catalog.ts`): the leading mix under the REPAIR
 * ranking, where a late commit proof outranks an earlier release. PURE policy, like every
 * {@link Driver}: it reads only the evaluator read-outs and PROPOSES facts; the node signs, gates
 * and releases.
 *
 * **Composition.** It composes {@link payeeDecidesDriver} unchanged (our own `promise`, the payee's
 * `vote.commit`/`vote.void` through the injected policy, and the recovery `reverse(e)` — this rule
 * set declares the identical `reverse(e)` licence, so A's self-gating proposer fires exactly when
 * the double-signed-vote proof holds). On top it layers the timed release and its repair:
 *
 *   - **`release(e)` on the stepped deadline.** For each tally we receive on — except the payee's
 *     own (`position 0`): the licence's `requires position(e) > 0` bar is kept, so the driver never
 *     proposes it nor arms its timer — the driver proposes the routine `release(e)` on every
 *     advance and arms a `release:<nonce>` timer at `expiry + grace + step × position(e)`. The
 *     driver never reads the clock itself: the NODE evaluates the licence's whole `expects` (the
 *     `after(...)` deadline AND the seek-first clause "my own give carries a release / is void — or
 *     the deadline passed, and my give is not committed") against its clock before signing, so
 *     proposing early is harmless (a skip), and the armed timer re-runs `advance` at the deadline.
 *     The deadline is computed with the same exported {@link evalNumeric} the node's `after` fold
 *     uses, so driver and node agree to the millisecond by construction; missing `expiry`/`step`
 *     values make it `undefined` — no timer is armed and the node never signs (safe refusal).
 *   - **`reassert(e)` on a late commit proof.** For each tally we receive on, when the licence
 *     authorises it ({@link authorisations} non-empty — its `requires` embeds both
 *     `present(release(e))` and the full commit condition held by self) and we have not signed it,
 *     propose the routine `reassert(e)`. `reassert` ranks above `release` (and below `reverse`), so
 *     the tally's value revives at the evaluator read-out.
 *
 * ── The release-lock vs reassert interaction (both orderings are by design) ──────────────────────
 *
 * The node locks the first non-pending positive reading per tally first-writer-wins
 * (`../node.ts` `evaluateReleases` — the late-veto lock) and never un-releases. So a late commit
 * proof lands in one of two ways:
 *
 *   - **Pre-lock revive**: the commit proof is in hand before `evaluateReleases` first locks the
 *     released tally (the advance fixpoint runs the driver BEFORE the release evaluation, so a
 *     single delivery carrying release + proof signs `reassert` first). The first lock is then
 *     `moves` — the value revives cleanly, no conflict.
 *   - **Post-lock conflict**: the release already locked `none` (the pledge went back). The later
 *     `reassert` flips the evaluator reading to `moves`, which the node surfaces as exactly one
 *     `tally-release-conflict` trace and does NOT act on. That conflict is the observable of the
 *     "a released tally is never strictly final" property: the revival is real at the accounting
 *     level, but reclaiming the value needs the giver to re-lend — the documented one-unit-overlift
 *     flaw of the repair ranking, carried here, not fixed.
 */

import type { Driver, DriverTimer, SignRequest } from '../driver.js'
import { authorisations, evalNumeric, liftOutcome, tallyValue, type LiftContext } from '../../ruleset/evaluator.js'
import type { SignedFact } from '../../ruleset/facts.js'
import { app, param, sym, type Expr } from '../../ruleset/expr.js'
import { hasTally, payeeDecidesDriver, type PayeeDecidesOptions } from './payee-decides.js'

/**
 * Options for {@link repairableReleaseDriver} — exactly A's: the one policy seam is still the
 * payee's commit/void decision; release, reassert and reverse are all evidence-driven.
 */
export type RepairableReleaseOptions<TTerms, TPayload> = PayeeDecidesOptions<TTerms, TPayload>

/**
 * `expiry + grace + step × position(e)` — the per-position release deadline, structurally identical
 * to the rule set's `release(e).expects` deadline (`../../ruleset/examples.ts` builds the same shape
 * for the licence; it is not exported, so it is rebuilt here). Evaluated with {@link evalNumeric}
 * under `bind {e}`, exactly as the node folds the licence's `after(...)` argument.
 */
const RELEASE_DEADLINE: Expr = app(
	'+',
	app('+', param('expiry'), param('grace')),
	app('×', param('step'), app('position', sym('e'))),
)

/**
 * Whether the tally's current rank reading comes from a positive (`if`) rule — a reverse, reassert,
 * release or committed value actually held, as opposed to the `else → none` catch-all (this rule
 * set's read-out is NEVER `pending`, so the catch-all is the only "still open" shape). Mirrors the
 * node's own final-reading gate in `evaluateReleases`.
 */
function positivelyRead(ctx: LiftContext, tally: string): boolean {
	const read = tallyValue(ctx, tally)
	return read.ruleIndex >= 0 && 'if' in ctx.ruleSet.rank[read.ruleIndex]
}

/**
 * Build a {@link Driver} for `repairableReleaseRuleSet`. Register it under
 * `cidOf(repairableReleaseRuleSet)`.
 *
 * `advance` returns A's proposals (promise + payee vote + recovery `reverse(e)`), then for each
 * tally we receive on: the routine `reassert(e)` when the licence authorises it (a release is
 * present and we hold the full commit proof) and we have not signed it; and the routine
 * `release(e)` while the tally is still open — `position(e) > 0` (the payee-self-release bar), no
 * positive rank rule has read it (no release/reverse/reassert held, not committed) and the lift is
 * undecided (a decided-void lift settles through the catch-all; proposing a release there would be
 * signable noise). The node's `expects` gate owns the clock — the driver proposes unconditionally.
 *
 * `timers` arms one `release:<nonce>` deadline per such open tally, and stops returning it the
 * moment the tally is positively read or the lift decided (the node's arming contract: absolute,
 * elapsing deadlines only, never rolled forward). An unevaluable deadline (missing params) arms
 * nothing.
 */
export function repairableReleaseDriver<TTerms = unknown, TPayload = unknown>(
	opts: RepairableReleaseOptions<TTerms, TPayload> = {},
): Driver<TTerms, TPayload> {
	const base = payeeDecidesDriver<TTerms, TPayload>(opts)
	return {
		advance: (view) => {
			const { ctx, self } = view
			const reqs: SignRequest[] = [...base.advance(view)]
			const undecided = liftOutcome(ctx) === null
			for (const tally of ctx.tallies) {
				if (tally.receiver !== self) {
					continue
				}
				// Reassert — the repair. The licence's requires embeds present(release(e)) AND the full
				// commit condition held by self, so authorisations() is the whole gate.
				if (!hasTally(ctx, 'reassert', self, tally.id)) {
					const reassert: SignedFact = { kind: 'reassert', signer: self, key: 'routine', tally: tally.id }
					if (authorisations(ctx, reassert).length > 0) {
						reqs.push({ fact: reassert, keyClass: 'routine', human: false })
					}
				}
				// Release — proposed while the tally is open; the node's expects gate (deadline +
				// seek-first) decides when it actually signs.
				if (tally.position > 0 && undecided && !positivelyRead(ctx, tally.id)) {
					reqs.push({ fact: { kind: 'release', signer: self, key: 'routine', tally: tally.id }, keyClass: 'routine', human: false })
				}
			}
			return reqs
		},
		timers: (view) => {
			const { ctx, self } = view
			if (liftOutcome(ctx) !== null) {
				return []
			}
			const out: DriverTimer[] = []
			for (const tally of ctx.tallies) {
				if (tally.receiver !== self || tally.position <= 0 || positivelyRead(ctx, tally.id)) {
					continue
				}
				const atMs = evalNumeric(ctx, RELEASE_DEADLINE, { e: tally.id })
				if (atMs !== undefined) {
					out.push({ tag: `release:${tally.id}`, atMs })
				}
			}
			return out
		},
	}
}
