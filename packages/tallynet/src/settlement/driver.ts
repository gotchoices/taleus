/**
 * The per-rule-set **driver** contract: the one seam a concrete settlement design plugs into the
 * fact-driven settlement node (`./node.ts`). A driver is PURE policy — given a view of the lift (the
 * evaluator's {@link LiftContext} built from the facts this node holds, plus the raw record for
 * topology/link access), it answers two questions:
 *
 *   1. {@link Driver.advance} — which fact(s) should WE sign now? It proposes; it **never signs** —
 *      the node holds the {@link FactSigner} and appends the result. Returning `[]` means "wait".
 *   2. {@link Driver.timers} — which absolute deadlines should re-run `advance` when they pass? The
 *      node arms them through its injected {@link Clock}; the driver never touches a clock itself.
 *
 * Both are synchronous, pure functions of the view and **never throw**: a rule set the driver cannot
 * evaluate yields `[]` (sign nothing, arm nothing), never an exception — the no-driver/unevaluable
 * path must leave the node relaying facts, not crashing (the clean-refusal rule, `./registry.ts`).
 *
 * The node→driver wiring (running `advance`, signing, arming timers, mapping outcome/value to
 * release) is ticket 13.862; the concrete A/B/C drivers are the sibling plan ticket 13.861. This
 * file is deliberately types-only so those tickets add behaviour without touching the contract.
 */

import type { TrxRecord } from '../consensus/types.js'
import type { LiftContext } from '../ruleset/evaluator.js'
import type { KeyClass, SignedFact } from '../ruleset/facts.js'
import type { LiftRef } from '../ruleset/chit-proof.js'

/**
 * One fact a driver proposes WE sign. The node — never the driver — signs it (via its injected
 * `FactSigner`, `./node.ts`) and merges the resulting `ProofFact` into its store.
 *
 * - `fact` — the kind + bindings to sign; `fact.key` is the key class the authorising licence needs
 *   (and equals `keyClass` — carried separately so the signer port reads it without digging).
 * - `keyClass` — `'routine'` (the node's everyday key) or `'high'` (a key the person custodies apart
 *   from the always-on node). A high key the node does not hold is a clean drop, never a throw. The
 *   host picks WHICH member key to sign with from `fact.signer` + `keyClass` (`fact.signer` already
 *   carries the per-lift identity the driver set from `view.self`); there is no separate signer arg.
 * - `human` — an offer-to-a-person step (a `convene`/`abandon` whose licence demands a human): the
 *   node must surface it to a person and **never auto-sign it**.
 */
export interface SignRequest {
	fact: SignedFact
	keyClass: KeyClass
	human: boolean
}

/**
 * A deadline-driven re-run request: the node arms a timer via its {@link Clock} and re-runs
 * {@link Driver.advance} when it fires. `atMs` is **absolute** `Clock.now()` milliseconds (not a
 * delay), so a driver computes it from the view's `now` plus its rule set's own deadline parameters;
 * `tag` names the deadline for tracing/idempotence (re-proposing the same tag re-arms, not doubles).
 */
export interface DriverTimer {
	tag: string
	atMs: number
}

/**
 * Everything a driver reads: the evaluator context built from the record + our held facts (the
 * node's `liftContext` builder), the immutable lift core, our own member key, the clock reading the
 * node took, and the raw record for topology/link access the ctx abstracts away.
 */
export interface DriverView<TTerms, TPayload> {
	ctx: LiftContext
	liftRef: LiftRef
	/**
	 * Our member key for THIS lift (the base64url topology key — member identifiers in `ctx` ARE these
	 * keys). The node resolves it per lift via its `selfIn(liftRef)` port, so one node can present a
	 * different `self` in every lift it serves; it stays a `string` because a view is only ever built
	 * for a member (a non-member node is relay-only and never reaches the driver).
	 */
	self: string
	/** The node's `clock.now()` at the moment the view was built. */
	now: number
	record: TrxRecord<TTerms, TPayload>
	/**
	 * Every person-signed (`key: 'high'`) fact our own person has signed in this lift, confirmed or not.
	 * `ctx.facts` counts such a step only once our tally partner confirms it, so a no-self-double-sign
	 * guard must read these too: signing a fact that conflicts with a step our person already took
	 * would make us a double-signer the moment the confirmation lands.
	 */
	ownHigh: readonly SignedFact[]
}

/**
 * A settlement driver for ONE rule set (selected by the lift's `ruleSet` CID through a
 * {@link DriverRegistry}). Drivers consume the evaluator's read-outs (`liftOutcome`, `tallyValue`,
 * `licenceValid`, …) — they never reimplement settlement logic.
 */
export interface Driver<TTerms, TPayload> {
	/**
	 * Pure. The fact(s) WE should sign now, or `[]` when waiting. NEVER signs — the node signs.
	 * NEVER throws: an unevaluable rule set yields `[]`. A `human: true` step the node cannot
	 * auto-sign is surfaced to a person, not signed.
	 */
	advance(view: DriverView<TTerms, TPayload>): readonly SignRequest[]
	/** Deadline-driven timers to arm; the node arms them via `Clock` and re-runs `advance` on fire. */
	timers(view: DriverView<TTerms, TPayload>): readonly DriverTimer[]
}
