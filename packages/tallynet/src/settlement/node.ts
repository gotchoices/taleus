/**
 * The fact-driven settlement node: the per-node machinery that lets ANY rule set settle a stuck lift
 * by exchanging **signed facts** instead of bare record signatures. A consensus-face fact
 * (`promise`/`refuse`/`vote.commit`/`vote.void`) maps 1:1 to a record signature via `consensusFace`
 * — it signs the byte-identical `recordDigest` preimage — so facts are a superset of the existing
 * P/NP/C/NC record model, and a lift migrated mid-flight verifies under both readers.
 *
 * Two halves, both live. The **structural** half: ingest-verify-merge-push of {@link FactDelivery}s,
 * the pull responder/requester, the {@link LiftContext} builder, and the CID→driver lookup with its
 * clean refusal. The **behavioural** half: the {@link SettlementNode.advance} loop that asks the
 * driver what to sign and gates each request (already held / human / authorisation + signer-side
 * `expects` clock / consensus-face resource gates), the driver deadline timers, the
 * outcome → per-tally value → release mapping (release-once + the late-veto lock), and the recovery
 * loop transplanted from `TrxParticipant` with records generalized to fact deliveries.
 *
 * Design rules (mirroring `../consensus/participant.ts`, whose plumbing this generalizes):
 *   - **Everything converges.** The stored state is a fact SET merged by {@link mergeProofFacts}
 *     (commutative/associative/idempotent); the node adds no order-dependent state beyond the
 *     documented per-(transaction, tally) release lock (ticket 13.862's, in the store).
 *   - **A forged fact is dropped, never stored** — a routine fact is verified via `chitProofAuthentic`
 *     against the member's topology key; a high fact is verified via `proofFactSelfAuthentic` against
 *     its OWN claimed `signerKey` (a bare high fact — no claimed key — is unverifiable and dropped,
 *     `high-key-unclaimed`).
 *   - **A person-signed (`key: high`) fact counts only once the signer's tally partner confirms it.**
 *     Only that partner holds the person keys the signer registered on their shared tally, so only it
 *     can tell a person key from any other: it asks the {@link PersonKeyCheck} port and, on yes, signs a
 *     routine `vouch` fact (`../ruleset/confirmation.js`) that diffuses like any routine fact. The raw
 *     high fact stays on the signer's and its partners' nodes — never pushed past a link partner, never
 *     served to a pull — and never counts anywhere; {@link liftContext} counts the confirmed statement
 *     (`countedFacts`). Admission only grows as facts arrive, so it cannot depend on arrival order.
 *   - **No driver ≠ no relay.** A node with no driver for the lift's rule-set CID signs nothing and
 *     holds no value, but still verifies, merges and relays facts, so a peer that does hold the
 *     driver is never blocked (trace: `driver-missing`).
 *   - **Per-transaction serialization is the node's.** Every step that reads a lift's stored state and
 *     then writes it, or calls the `resource` or `signer` ports — ingest, advance, abort, start's hold,
 *     each recovery tick's advance, whether a host call or one of the node's own timers — runs in a
 *     per-`transactionCode` lane (a promise chain), so two of them for one lift never interleave across
 *     a store `await` (a party's money held or released twice, a just-signed fact lost to a stale save).
 *     The lane never spans a transport call: pushes and pulls run outside it, so a slow peer never
 *     stalls the lift's other work and two nodes pushing to each other cannot deadlock.
 *   - **A disposed node is inert, and so is a stood-down lift.** After {@link SettlementNode.dispose} the
 *     node calls no port that acts (`resource`, `signer`, a store write, `updateFacts`, `fetchFacts`,
 *     `selfIn`) and arms no timer. After {@link SettlementNode.standDown} the same holds for that one lift,
 *     once the work already under way for it (a running lane step and the push it owes) has finished.
 */

import type { Clock, TimerHandle } from '../clock.js'
import { webRandomSource, type RandomSource, type Verifier } from '../crypto.js'
import { noopTraceSink, safeTraceSink, type TraceBase, type TraceSink } from '../trace.js'
import { MemberTypes, type Address, type Plan, type UniQuery } from '../discovery/types.js'
import { recordDigest } from '../consensus/digest.js'
import {
	MIN_PROMISE_MARGIN_MS, RECOVERY_BASE_MS, RECOVERY_GIVEUP_MS, RECOVERY_MAX_MS, SKEW_GRACE_MS, type Logger,
} from '../consensus/participant.js'
import { consensusFace, type Signature, type TrxRecord } from '../consensus/types.js'
import { mintRecord } from '../consensus/mint.js'
import { generate } from '../session-code.js'
import type { OurLink, ResourceContext, TrxParticipantResource } from '../consensus/resource.js'
import { defaultSessionCodeValidators, type SessionCodeValidators } from '../discovery/participant.js'
import { chitProofAuthentic, proofFactSelfAuthentic, type KeyResolver, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import { factId, mergeFacts, signedUnbound, type KeyClass, type SignedFact } from '../ruleset/facts.js'
import { VOUCH_KIND, confirmationOf, countedFacts, wellPlacedStatement } from '../ruleset/confirmation.js'
import { authorisations, evalConditionBool, evalNumeric, liftOutcome, releasableReading, tallyValue, type EffectiveValue, type LiftContext, type TallyRef } from '../ruleset/evaluator.js'
import type { Expr } from '../ruleset/expr.js'
import type { RuleSetResolver } from '../ruleset/resolver.js'
import type { ParamValue } from '../ruleset/model.js'
import { validateValues } from '../ruleset/values.js'
import type { ConstraintRoute } from '../ruleset/eval.js'
import type { Driver, DriverView, SignRequest } from './driver.js'
import type { DriverRegistry } from './registry.js'
import { mergeProofFacts, sameProofFactSets, type SettlementStore } from './store.js'

/**
 * The wire/delivery unit: the facts a node holds for one lift, bound to the lift's immutable core.
 * The generalisation of "push the record": a push sends our full delivery, a pull requests by
 * `transactionCode` and merges the reply. DAG-CBOR round-trippable (plain data, omit-don't-undefine).
 */
export interface FactDelivery {
	liftRef: LiftRef
	/** The verified proof facts (`../ruleset/chit-proof.js` `ProofFact`: fact + sig + signerKey?). */
	facts: readonly ProofFact[]
}

/**
 * What {@link SettlementNode.start} needs to begin a chosen lift — the settlement counterpart of the
 * legacy `TrxParticipant.proceed`'s `ProceedArgs`.
 */
export interface StartArgs<TTerms, TPayload> {
	/** The ONE chosen discovery plan (the originator picks it; `discover` returns them best-first). */
	plan: Plan<TTerms, TPayload>
	/** The originator's query: supplies method, ruleSet, ruleSetValues, intents, and the sessionCode to REUSE. */
	query: UniQuery<TTerms>
	/** The opaque Taleus payload carried end-to-end (never covered by the record digest). Default: this node's configured `payload` (itself default `null`). */
	payload?: TPayload
	/** The Taleus-computed `set_commit` over route-leg settlement terms; default `''` (generic TallyNet originator). */
	linksRoot?: string
	/** Transaction-code TTL (ms); default `query.ttlMs ?? DEFAULT_START_TTL_MS`. */
	ttlMs?: number
}

/** What happened when the originator tried to withdraw a lift it started (`SettlementNode.abort`). */
export type AbortResult =
	| 'aborted' // we signed an effective withdrawal vote; the lift is heading to void
	| 'no-withdrawal' // the rule set gives the originator no autonomous way to withdraw after promising
	| 'already-decided' // the lift outcome is already settled (commit or void) — too late to abort
	| 'already-aborted' // our vote.void is already in the set but decided nothing (an inert vote; idempotent no-op)
	| 'not-originator' // we are not the payer/originator of this lift (or relay-only)
	| 'unknown' // we never saw this transaction

/** Transport port: send `delivery` to member `to` — the FactDelivery analogue of `UpdatePeerFunc`. */
export type UpdateFactsFunc = (delivery: FactDelivery, to: Address) => Promise<void>

/**
 * Transport port: ask `from` for its current delivery for `transactionCode`, or `undefined` if it
 * holds none — the FactDelivery analogue of `FetchRecordFunc`. The responder end is
 * {@link SettlementNode.serveFacts} (safe to serve anyone — every fact is self-authenticating); the
 * requester end is {@link SettlementNode.pullFacts}.
 */
export type FetchFactsFunc = (transactionCode: string, from: Address) => Promise<FactDelivery | undefined>

/**
 * The signer port — distinguishes the node's routine key from a person-held high key. Key custody
 * itself is the host's, not TallyNet's: a hardware signer, a keychain, or a person-held high key all
 * sit behind this seam.
 */
export interface FactSigner {
	/**
	 * Sign the correct preimage for `fact` under `keyClass` (the byte-identical selector is
	 * `proofFactPreimage`, `../ruleset/chit-proof.js`) and return the `ProofFact`, or `undefined`
	 * when we hold no such key (e.g. a high key we don't custody). The node then drops the step
	 * cleanly and holds no value — NEVER throws.
	 *
	 * A host custodying many per-lift keys selects WHICH member key to sign with from `fact.signer`
	 * (the per-lift identity the driver already set from `view.self`, which the node derives per lift
	 * via {@link SettlementNodeConfig.selfIn}) together with `keyClass`. There is no separate signer
	 * parameter — `fact.signer` already names the member position being signed for.
	 */
	sign(liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass): Promise<ProofFact | undefined>
}

/**
 * The person-key port — the host's answer to "is `key` a person key `member` registered on our shared
 * tally?" (`tally` is the link nonce the lift names it by). The node asks it only about a link
 * partner's high fact, and confirms the fact on `true` (see the class doc). TallyNet stores no key set
 * and publishes none: the keys stay on the tally, between its two partners. **Must never throw** — the
 * node treats a throw as a logged refusal.
 */
export interface PersonKeyCheck {
	isPersonKey(liftRef: LiftRef, tally: string, member: string, key: string): Promise<boolean>
}

/** Everything the settlement node is constructed with. Ports default where sensible; the rest is host-supplied. */
export interface SettlementNodeConfig<TTerms, TPayload> {
	/**
	 * Host port: which member is THIS node in the given lift? Returns the member's Address (its base64url
	 * key identifies it in `liftRef.topology.members`), or `undefined` when this node is not a member of
	 * the lift — then the node is relay-only (verifies, merges and forwards facts, but signs nothing and
	 * holds no value), exactly today's non-member path. Resolved once per lift operation, never cached
	 * across lifts, so one always-on node can act under a different member key in every lift it serves.
	 * The host MUST return a stable answer for a given lift's lifetime (it holds the per-lift lock — see
	 * `docs/integration.md` § 3), so re-resolving inside one operation is consistent.
	 */
	selfIn: (liftRef: LiftRef) => Promise<Address | undefined>
	/**
	 * This node's own stable id for traces and logs — its instrumentation identity, NOT its per-lift
	 * member key (which varies per lift via {@link SettlementNodeConfig.selfIn}). Used only for
	 * `traceBase.nodeId` and log context, so a relay-only node with no member key still has a trace id.
	 */
	nodeId: string
	/** Signs the facts a driver proposes (ticket 13.862 calls it; the port is fixed here). */
	signer: FactSigner
	/**
	 * Answers whether a link partner's high fact was signed with a person key the partner registered
	 * on our shared tally. Absent, every partner's high fact is refused (`person-key-unchecked`), so
	 * no person step of a neighbour ever confirms through this node.
	 */
	personKeys?: PersonKeyCheck
	/** Verifies every fact we merge. A malformed input is a failed check, never a throw. */
	verifier: Verifier
	/** Durable lift-core / fact-set / peer-delivery / per-tally-release store. */
	store: SettlementStore
	/** Host port: send a delivery to a peer over its transport. */
	updateFacts: UpdateFactsFunc
	/** Host port: pull a peer's current delivery for a `transactionCode`. Default: holds nothing. */
	fetchFacts?: FetchFactsFunc
	/** All wall-clock time and timers (the driver timers ticket 13.862 arms ride this). */
	clock: Clock
	/** Randomness for the transaction codes {@link SettlementNode.start} mints. Default: `webRandomSource`. */
	random?: RandomSource
	/** The CID→driver registry; a missing driver is the clean refusal (`./registry.ts`). */
	registry: DriverRegistry<TTerms, TPayload>
	/** Resolves a rule-set CID to its document — the `liftContext` builder needs the document itself. */
	resolver: RuleSetResolver
	/**
	 * This node's own `node`-scoped parameter values, merged over the record's signed
	 * `ruleSetValues` when building a `LiftContext` (node values are node-local, never signed).
	 */
	nodeParams?: Record<string, ParamValue | ParamValue[]>
	/** Optional trace sink; wrapped so a throw can never break the engine. Default: no-op. */
	trace?: TraceSink
	/** Optional logger for drops, refusals and push failures. Default: no-op. */
	log?: Logger
	/**
	 * The host's value-holding port: the consensus-face gates (`acceptsProposal`/`shouldPromise`/
	 * `promise`/`shouldCommit`) and the per-tally `release`. Absent, every gate defaults true and the
	 * `promise`/`release` hooks are no-ops (the cooperative default, as `testing/network.ts` uses).
	 */
	resource?: TrxParticipantResource<TTerms, TPayload>
	/**
	 * Our payload for the record the driver and resource hooks see. The record digest never binds the
	 * payload (facts sign the LiftRef-derived preimages), so the default `null` changes no signature.
	 */
	payload?: TPayload
	/** Session/transaction-code checks (expiry, deadline). Default wraps `session-code.ts`. */
	sessionCodes?: SessionCodeValidators
	/** Grace past expiry before the recovery loop first ticks. Default {@link SKEW_GRACE_MS}. */
	skewGraceMs?: number
	/** Minimum lift window left before we will promise. Default {@link MIN_PROMISE_MARGIN_MS}. */
	minPromiseMarginMs?: number
	/** First recovery backoff delay. Default {@link RECOVERY_BASE_MS}. */
	recoveryBaseMs?: number
	/** Recovery backoff ceiling. Default {@link RECOVERY_MAX_MS}. */
	recoveryMaxMs?: number
	/** How long past expiry recovery keeps polling before abandoning. Default {@link RECOVERY_GIVEUP_MS}. */
	recoveryGiveupMs?: number
	/**
	 * Whether the node runs its recovery loop: after the code expires, re-pull and re-push a lift that has not
	 * settled, with backoff, until the give-up. Default `true`, for a long-lived node whose transport can lose a
	 * delivery. A host whose medium is records keeps none: replication carries what was recorded, a node built
	 * per step would restart the backoff every step, and what ends a quiet lift is its rule set's deadlines
	 * (the driver's timers). `runStep` turns it off.
	 */
	recovery?: boolean
}

/**
 * Transaction-code lifetime {@link SettlementNode.start} mints when neither the args nor the query supply
 * one (10 min — the same value the legacy `TrxParticipant.proceed` uses as `DEFAULT_TTL`). A real caller
 * almost always passes `ttlMs`, so this default is rarely hit; it is well inside the session-code max-TTL
 * ceiling (`DEFAULT_MAX_TTL_MS = 3_600_000`), so the minted code is live against the clock.
 */
const DEFAULT_START_TTL_MS = 600_000

/** A push a lane step owes, sent once the lane is released: our delivery, and our member key to route it. */
interface PendingPush {
	delivery: FactDelivery
	selfKey: string | undefined
}

/** A recovery tick's laned outcome ({@link SettlementNode.onRecoveryTick}) and the push its advance owes. */
interface RecoveryStep {
	/** `dropped`: the lift was stood down, or the node disposed, before the step's turn came. */
	stage: 'settled' | 'settled-now' | 'open' | 'dropped'
	push?: PendingPush
}

/** A lift's lane steps in flight ({@link SettlementNode.lanedStep}) and the stand-downs waiting for none. */
interface InFlight {
	steps: number
	idle: (() => void)[]
}

/** A lane tail's handler for either settlement: the outcome reaches the caller, never the next step. */
function settledEither(): void {}

/** What {@link SettlementNode.start} and {@link SettlementNode.abort} throw once the node is disposed. */
function disposedError(): Error {
	return new Error('settlement node disposed')
}

/** What {@link SettlementNode.abort} throws on a lift stood down on this node instance. */
function stoodDownError(transactionCode: string): Error {
	return new Error(`settlement node stood down for lift ${transactionCode}`)
}

export class SettlementNode<TTerms, TPayload> {
	private readonly selfIn: (liftRef: LiftRef) => Promise<Address | undefined>
	private readonly nodeId: string
	private readonly signer: FactSigner
	private readonly personKeys: PersonKeyCheck | undefined
	private readonly verifier: Verifier
	private readonly store: SettlementStore
	private readonly updateFacts: UpdateFactsFunc
	private readonly fetchFacts: FetchFactsFunc
	private readonly clock: Clock
	private readonly random: RandomSource
	private readonly registry: DriverRegistry<TTerms, TPayload>
	private readonly resolver: RuleSetResolver
	private readonly nodeParams: Record<string, ParamValue | ParamValue[]>
	private readonly traceSink: TraceSink
	private readonly log: Logger
	private readonly resource: TrxParticipantResource<TTerms, TPayload> | undefined
	private readonly payload: TPayload
	private readonly sessionCodes: SessionCodeValidators
	private readonly skewGraceMs: number
	private readonly minPromiseMarginMs: number
	private readonly recoveryBaseMs: number
	private readonly recoveryMaxMs: number
	private readonly recoveryGiveupMs: number
	private readonly recovery: boolean
	/** `tx\u0000tag` → the armed driver-deadline timer handle. */
	private readonly driverTimers = new Map<string, TimerHandle>()
	private readonly recoveryTimers = new Map<string, TimerHandle>()
	private readonly recoveryBackoff = new Map<string, number>()
	private readonly recoveryAttempts = new Map<string, number>()
	/** `tx\u0000factId|key` human steps already surfaced — each is offered (traced) once. */
	private readonly offeredHumanSteps = new Set<string>()
	/** `tx\u0000tally\u0000current` late-veto conflicts already traced — alarm once per reading. */
	private readonly tracedConflicts = new Set<string>()
	/** `tx\u0000factId|key` facts whose permanent gate refusal is already logged ({@link logRefusalOnce}). */
	private readonly loggedRefusals = new Set<string>()
	// NOTE: offeredHumanSteps, tracedConflicts and loggedRefusals are process-memory dedup sets that only
	// grow — unlike the recovery maps, nothing clears them on settlement. Fine now (bounded by lifts × facts
	// over the process's life, and a settled lift's facts never change again); if an always-on node ever
	// services enough distinct lifts for this to show as heap growth, evict a lift's entries when it settles.
	/** `tx` → the tail of that lift's lane ({@link laned}); the entry is dropped when its tail is last. */
	private readonly lanes = new Map<string, Promise<void>>()
	/** `tx` → in-flight lane steps of that lift ({@link lanedStep}); the entry is dropped when none is left. */
	private readonly inFlight = new Map<string, InFlight>()
	/** `tx` → lifts stood down on this instance ({@link standDown}), each with whether its first drop is logged. */
	// NOTE: grows by one entry per lift handed away and is never pruned. Fine for a device's lifetime; if a
	// long-lived service hands many lifts away, drop an entry once its lift's code has expired.
	private readonly stoodDown = new Map<string, boolean>()
	private disposed = false
	/** Whether the first dropped-after-dispose step has been logged (once per node instance). */
	private loggedDisposed = false

	constructor(config: SettlementNodeConfig<TTerms, TPayload>) {
		this.selfIn = config.selfIn
		this.nodeId = config.nodeId
		this.signer = config.signer
		this.personKeys = config.personKeys
		this.verifier = config.verifier
		this.store = config.store
		this.updateFacts = config.updateFacts
		this.fetchFacts = config.fetchFacts ?? (() => Promise.resolve(undefined))
		this.clock = config.clock
		this.random = config.random ?? webRandomSource
		this.registry = config.registry
		this.resolver = config.resolver
		this.nodeParams = config.nodeParams ?? {}
		this.traceSink = safeTraceSink(config.trace ?? noopTraceSink)
		this.log = config.log ?? (() => {})
		this.resource = config.resource
		// Default null: the record digest never binds the payload, so hooks see a harmless placeholder.
		this.payload = config.payload ?? (null as unknown as TPayload)
		this.sessionCodes = config.sessionCodes ?? defaultSessionCodeValidators
		this.skewGraceMs = config.skewGraceMs ?? SKEW_GRACE_MS
		this.minPromiseMarginMs = config.minPromiseMarginMs ?? MIN_PROMISE_MARGIN_MS
		this.recoveryBaseMs = config.recoveryBaseMs ?? RECOVERY_BASE_MS
		this.recoveryMaxMs = config.recoveryMaxMs ?? RECOVERY_MAX_MS
		this.recoveryGiveupMs = config.recoveryGiveupMs ?? RECOVERY_GIVEUP_MS
		this.recovery = config.recovery ?? true
	}

	/* ── lifecycle: resume / standDown per lift, clean-shutdown dispose ─────────────────── */

	/**
	 * Two forms. **`resume()`** is the start-up duty: re-activate every lift the store holds, except a lift
	 * stood down on this instance ({@link standDown}) — a lift the host let go of comes back only by an
	 * explicit `resume(transactionCode)`. **`resume(transactionCode)`** takes up that one lift: it clears the
	 * lift's stand-down mark and runs the same advance for it alone — what a device that has just acquired a
	 * lift's lock calls, and how a node takes back a lift it stood down earlier. A lift not in the store is a
	 * no-op. A `resume(transactionCode)` while a `standDown` of the same lift is still awaiting is host misuse
	 * (the takeover recipe awaits `standDown` before releasing the lock); whichever call comes last wins.
	 *
	 * Why start-up needs it: timers live only in memory ({@link driverTimers}/{@link recoveryTimers}), so a
	 * process restart leaves every open lift's
	 * deadlines unarmed — a timed `release(e)` never fires and the recovery loop stays dead. The host
	 * calls this ONCE at start-up, after the ports are wired. Each lift's advance runs in that lift's lane,
	 * so a delivery dispatched to {@link ingest} while resume is still iterating queues behind (or ahead
	 * of) that lift's advance rather than racing it — the host owes no ordering between the two.
	 *
	 * It re-runs the advance loop for each stored lift with `progressed = true`, which is exactly what
	 * re-arms the driver timers and the recovery loop (`advance` ends in `armDriverTimers` +
	 * `updateRecoveryTimer`). No explicit "skip finished" filter is needed, because a finished lift
	 * advances to a clean no-op: the fixpoint signs nothing (all facts held), `evaluateReleases` hits the
	 * release lock and `continue`s every tally, a well-behaved driver's absolute deadlines have elapsed so
	 * `armDriverTimers` arms nothing, and `updateRecoveryTimer` sees `settled` and clears. A deadline that
	 * already passed during downtime is signed promptly by the advance loop itself (the
	 * `authorisedNow`/`clockExpects` gate signs an overdue `release(e)` at the clock's current `now`); a
	 * deadline still in the future is re-armed by `armDriverTimers` and fires later.
	 *
	 * The `progressed = true` matters only for a lift ALREADY past its expiry whose advance signs nothing
	 * (e.g. the recovery-liveness shape: an inbound-dropped node that can settle only by *pulling* a
	 * peer, which happens inside `onRecoveryTick`, not `advance`). `scheduleRecoveryTick`'s post-expiry
	 * storm guard arms nothing on a `progressed === false` advance — correct for a steady-state no-op
	 * advance, but on start-up we must re-establish the recovery loop exactly as a never-crashed node
	 * keeps it alive (every `onRecoveryTick` re-arm passes `true` for the same reason). A node that
	 * crashed inside the hour-wide post-expiry give-up window and resumed with `false` would leave a
	 * still-recoverable lift stuck forever. Idempotent regardless — a second `resume()` arms nothing twice
	 * (clear-then-set driver timers, the has-guarded recovery timer, first-writer-wins release lock,
	 * held-fact fixpoint skip). Does **not** catch store errors: a throwing store propagates out, as
	 * `ingest`/`advance` do (reliability is the host's). On a disposed node it does nothing.
	 */
	async resume(transactionCode?: string): Promise<void> {
		if (this.droppedDisposed()) {
			return
		}
		if (transactionCode !== undefined) {
			this.stoodDown.delete(transactionCode)
			await this.advance(transactionCode, true)
			return
		}
		for (const code of await this.store.listLifts()) {
			if (!this.stoodDown.has(code)) {
				await this.advance(code, true)
			}
		}
	}

	/**
	 * Stop acting on one lift — what a device calls before it releases that lift's lock to another device
	 * (`docs/integration.md` § 3). From this call on, for that lift only, the node is inert exactly as a
	 * disposed node is ({@link dispose}): no `resource` hook, `signer`, store write, `updateFacts`,
	 * `fetchFacts` or `selfIn` for it, and no timer armed for it; the timers already armed for it are
	 * cancelled now. {@link ingest}, {@link advance}, {@link pullFacts} and {@link onRecoveryTick} drop it
	 * silently (logged once per lift); {@link abort} throws `settlement node stood down for lift <tx>`; the
	 * read-only calls still answer. Every other lift is untouched.
	 *
	 * Resolves once the work already under way for the lift has finished: the lane step running when it
	 * was called, and the push that step owes. That push must go out — it may carry the last fact this
	 * device signed, and the next device's `resume(transactionCode)` pushes only what it signs itself. Steps
	 * still queued in the lane are dropped at their turn. Then forgets the lift's process-memory dedup
	 * entries, so a later `resume(transactionCode)` on this instance offers a still-pending human step once
	 * more, as a restarted node does.
	 *
	 * Idempotent. A lift not yet seen is still marked (a first delivery for it is then dropped); on a
	 * disposed node it resolves at once. A port the node calls for the lift — inside its lane, or
	 * `updateFacts` during the push a step owes — must not await it: it waits for that very work.
	 */
	async standDown(transactionCode: string): Promise<void> {
		if (this.disposed) {
			return
		}
		if (!this.stoodDown.has(transactionCode)) {
			this.stoodDown.set(transactionCode, false)
		}
		this.clearDriverTimers(transactionCode)
		this.clearRecoveryState(transactionCode)
		await this.workDone(transactionCode)
		// After the wait, so entries the running step added are forgotten too.
		this.forgetDedup(transactionCode)
	}

	/**
	 * The clean-shutdown counterpart: cancel every timer this node armed, drop the in-memory recovery
	 * bookkeeping, and make the node inert, so a host that stops a node cleanly under `realClock` (as
	 * opposed to a crash) leaves no armed timer holding the event loop open and no late reply acting.
	 *
	 * **Inert.** From this call on the node calls no port that acts — no `resource` hook, no `signer`, no
	 * store write, no `updateFacts`/`fetchFacts`, no `selfIn` — and arms no timer. A step waiting in a
	 * lift's lane is dropped when its turn comes; a pull or push in flight acts on nothing its reply
	 * brings. Transport- and timer-driven entry points ({@link ingest}, {@link advance},
	 * {@link pullFacts}, {@link onRecoveryTick}, {@link resume}) drop silently (logged once per node);
	 * the host actions that must not appear to succeed ({@link start}, {@link abort}) throw
	 * `settlement node disposed`. A step already running in a lane when `dispose` is called runs to its
	 * end: stopping between placing a hold and saving the fact that records it would let a successor
	 * over the same store hold again.
	 *
	 * NOTE: a real process restart never calls this — a crash just kills the process and its in-memory
	 * timers vanish. The settlement e2e harness, however, restarts a node WITHIN one process on one
	 * shared `VirtualClock`, where the "crashed" node's armed timers would otherwise still fire during the
	 * downtime and do the very work `resume` is meant to prove. `dispose()` is how the harness emulates
	 * the death: cancel the old node's timers, then let the clock advance across the deadline with nothing
	 * armed. The process-memory dedup sets ({@link offeredHumanSteps}/{@link tracedConflicts}/
	 * {@link loggedRefusals}) are deliberately left untouched: a disposed node is discarded, and a restarted
	 * node is a fresh instance with empty sets — correct, since a restarted process re-offers a still-pending
	 * human step once.
	 */
	// NOTE: a lane step already running finishes after dispose returns (see above). Fine while a host
	// hands the store to a successor only after a crash or a full stop; if a host ever starts a successor
	// over the same store while a step over a slow store may still be mid-flight, have dispose return the
	// lanes' tails so the host can await them first.
	dispose(): void {
		this.disposed = true
		for (const handle of this.driverTimers.values()) {
			this.clock.clearTimer(handle)
		}
		this.driverTimers.clear()
		for (const handle of this.recoveryTimers.values()) {
			this.clock.clearTimer(handle)
		}
		this.recoveryTimers.clear()
		this.recoveryBackoff.clear()
		this.recoveryAttempts.clear()
	}

	/* ── ingest / merge / push ──────────────────────────────────────────────────────────── */

	/**
	 * Ingest a delivery — built by us to start settling, or pushed by `from`. Verify each fact's
	 * authenticity (a forged fact is dropped, never stored), merge the survivors convergently into
	 * the store, and push the merged delivery to reachable peers. Returns our merged delivery.
	 *
	 * A delivery whose `liftRef` core differs from the stored one is dropped whole (`core-mismatch`,
	 * the byte-compare `TrxParticipant.coreEqual` uses): facts must bind to ONE immutable core.
	 *
	 * Verify, merge, save and the advance that follows run in the lift's lane; the push of the final
	 * (post-advance) set runs once, after the lane is released. On a disposed node, or for a stood-down
	 * lift, nothing is read or written: the delivery is dropped and the result is its own core with no facts.
	 *
	 * NOTE: the result carries raw high facts (ours and our partners'), which go only to link partners
	 * (`shareableFor`) and are never served (`serveFacts`); every current caller discards it. A transport
	 * that ever answers a push with it must filter it first, as `serveFacts` does.
	 */
	async ingest(delivery: FactDelivery, from?: Address): Promise<FactDelivery> {
		const transactionCode = delivery.liftRef.transactionCode
		const { result } = await this.lanedStep(transactionCode, () => this.ingestUnlocked(delivery, from), () => {
			this.dropped(transactionCode)
			return { result: { liftRef: delivery.liftRef, facts: [] } }
		})
		return result
	}

	/** {@link ingest}'s body, run inside the lift's lane: returns our merged delivery and the push owed for it. */
	private async ingestUnlocked(delivery: FactDelivery, from?: Address): Promise<{ result: FactDelivery; push?: PendingPush }> {
		const transactionCode = delivery.liftRef.transactionCode
		const storedRef = await this.store.getLiftRef(transactionCode)
		// The stored core is authoritative from first sight (as the participant's stored record is):
		// verify against it, and refuse a delivery claiming a different core for the same code.
		const liftRef = storedRef ?? delivery.liftRef
		if (storedRef && !coreEqual(storedRef, delivery.liftRef)) {
			this.traceSink({ ...this.traceBase(storedRef), type: 'fact-rejected', transactionCode, reason: 'core-mismatch' })
			this.log('tallynet settlement: core-mismatch delivery for transaction %s dropped', transactionCode)
			return { result: { liftRef, facts: await this.store.getFacts(transactionCode) } }
		}
		this.traceSink({ ...this.traceBase(liftRef), type: 'facts-received', transactionCode, ...(from ? { from: from.key } : {}), factCount: delivery.facts.length })

		// First sight of this lift: persist its core, and surface the clean no-driver refusal once —
		// we still verify, merge and relay below, we just will never sign or hold value for it.
		if (!storedRef) {
			await this.store.saveLiftRef(delivery.liftRef)
			if (this.registry.get(delivery.liftRef.ruleSet) === undefined) {
				this.traceSink({ ...this.traceBase(liftRef), type: 'driver-missing', transactionCode, ruleSet: delivery.liftRef.ruleSet })
				this.log('tallynet settlement: no driver for rule set %s on transaction %s — relaying only', delivery.liftRef.ruleSet, transactionCode)
			}
		}

		// Resolve our per-lift member identity once for this op (undefined = relay-only). advance below
		// re-resolves — a benign double-resolve, since the host answers stably for a lift's lifetime.
		const selfKey = (await this.selfIn(liftRef))?.key
		// Verify each incoming fact's authenticity in isolation (a singleton bundle per fact, so one
		// forgery drops only itself, never its honest neighbours). A routine fact — a partner's `vouch`
		// included — verifies against the member's topology key. A high fact is kept only on the
		// signer's own node and its link partners' (admitHigh), where the partner confirms it; it never
		// counts by itself (liftContext reads through countedFacts). Ordering within a delivery carries
		// no meaning: the only fact a check reads besides its own is our own confirmation, and signing
		// one twice yields the same fact.
		const prior = await this.store.getFacts(transactionCode)
		const verified: ProofFact[] = []
		// Kept apart from `verified`: the sender does not hold them until we push them back.
		const confirmations: ProofFact[] = []
		const resolveKey = this.keyResolver(liftRef)
		for (const pf of delivery.facts) {
			if (pf.fact.key === 'high') {
				const [kept, confirmation] = await this.admitHigh(liftRef, pf, selfKey, [...prior, ...confirmations], from)
				if (kept) verified.push(kept)
				if (confirmation) confirmations.push(confirmation)
				continue
			}
			const result = await chitProofAuthentic(this.verifier, liftRef, { chit: pf, proof: [] }, resolveKey)
			if (result.authentic) {
				verified.push(pf)
			} else {
				this.rejectFact(liftRef, result.reason!, result.signer)
			}
		}

		// Read-merge-save (the TrxStore split); then prime the per-peer skip for the sender — it
		// already holds what it sent, so an unchanged merge needs no echo back.
		const merged = mergeProofFacts(prior, [...verified, ...confirmations])
		if (selfKey !== undefined) {
			this.alarmUnbackedConfirmations(liftRef, selfKey, prior, verified, merged)
		}
		await this.store.saveFacts(transactionCode, merged)
		if (from) {
			await this.store.savePeerDelivery(transactionCode, from.key, { liftRef, facts: await this.receivedRecord(transactionCode, from.key, selfKey, verified) })
		}

		// Behavioural hook: a node that holds a driver for this rule set advances after every merge; a
		// driverless node is relay-only (no timers, no stake). `progressed` = this merge changed our set.
		// The advance's own push is not taken: the one push below carries whatever it signed.
		// NOTE: so relaying what we merged waits on our own advance (resource policy hooks, signer). Fine while
		// those hooks answer promptly; if a host's hook ever waits on a person, push `merged` before advancing.
		let ours: FactDelivery = { liftRef, facts: merged }
		if (this.registry.get(liftRef.ruleSet) !== undefined) {
			await this.advanceUnlocked(transactionCode, !sameProofFactSets(prior, merged))
			ours = { liftRef, facts: await this.store.getFacts(transactionCode) }
		}
		return { result: ours, push: { delivery: ours, selfKey } }
	}

	/**
	 * Admit one incoming high fact, returning what to store: the fact alone, the fact and our new
	 * confirmation of it, or nothing (rejected, traced and logged).
	 *
	 * - not self-authentic → rejected (`high-key-unclaimed`, `forged:`);
	 * - our own member's step → kept when it came from our own person (`from` absent); from a peer →
	 *   rejected (`high-own-from-peer`): no honest peer ever sends us our own raw high fact, and keeping
	 *   one would let any peer plant steps in our name that we re-push and our driver reads;
	 * - a link partner's step → kept with our `vouch` once the person-key port vouches for its key
	 *   ({@link confirmHigh}); kept alone when `held` already has our confirmation of it;
	 * - anyone else's, or any high fact at a relay-only node → rejected (`high-not-partner`): we could
	 *   not check its key, and holding it would only invite relaying it.
	 */
	private async admitHigh(
		liftRef: LiftRef,
		pf: ProofFact,
		selfKey: string | undefined,
		held: readonly ProofFact[],
		from: Address | undefined,
	): Promise<Admitted> {
		const auth = await proofFactSelfAuthentic(this.verifier, liftRef, pf)
		const { signer } = pf.fact
		if (!auth.authentic || pf.signerKey === undefined) {
			this.rejectFact(liftRef, auth.reason ?? `high-key-unclaimed:${signer}`, signer)
			return []
		}
		if (signer === selfKey) {
			if (from === undefined) {
				return [pf]
			}
			this.rejectFact(liftRef, `high-own-from-peer:${signer}`, signer)
			return []
		}
		const nonces = selfKey === undefined ? [] : linksJoining(liftRef, selfKey, signer)
		if (selfKey === undefined || nonces.length === 0) {
			this.rejectFact(liftRef, `high-not-partner:${signer}`, signer)
			return []
		}
		if (held.some((h) => confirmsAs(h.fact, selfKey, pf.fact))) {
			return [pf]
		}
		return this.confirmHigh(liftRef, pf, pf.signerKey, selfKey, nonces)
	}

	/**
	 * Ask the person-key port about a partner's high fact over each tally joining us (first yes wins),
	 * and on yes sign our routine `vouch` of it. Returns the raw fact with the confirmation, so the
	 * two land in one save — a crash leaves neither, and the member's next push re-delivers.
	 */
	private async confirmHigh(liftRef: LiftRef, pf: ProofFact, signerKey: string, selfKey: string, nonces: readonly string[]): Promise<Admitted> {
		const member = pf.fact.signer
		if (!this.personKeys) {
			this.rejectFact(liftRef, `person-key-unchecked:${member}`, member)
			return []
		}
		for (const nonce of nonces) {
			let registered: boolean
			try {
				registered = await this.personKeys.isPersonKey(liftRef, nonce, member, signerKey)
			} catch (error) {
				this.log('tallynet settlement: person-key check threw for %s on tally %s: %o', member, nonce, error)
				this.rejectFact(liftRef, `person-key-unchecked:${member}`, member)
				return []
			}
			if (registered) {
				return this.signConfirmation(liftRef, pf, selfKey, nonce)
			}
		}
		this.rejectFact(liftRef, `person-key-refused:${member}`, member)
		return []
	}

	private async signConfirmation(liftRef: LiftRef, pf: ProofFact, selfKey: string, nonce: string): Promise<Admitted> {
		const confirmation = confirmationOf(selfKey, nonce, pf.fact)
		const signed = await this.signer.sign(liftRef, confirmation, 'routine')
		if (!signed) {
			this.rejectFact(liftRef, `confirm-unsigned:${pf.fact.signer}`, pf.fact.signer)
			return []
		}
		this.traceSink({ ...this.traceBase(liftRef), type: 'fact-signed', transactionCode: liftRef.transactionCode, kind: VOUCH_KIND, keyClass: 'routine' })
		return [pf, signed]
	}

	/**
	 * Observational, never a drop: a partner newly confirmed a step in OUR member's name that we hold
	 * no raw high fact for. Either the raw fact is still on its way to us, or someone holding a key
	 * registered on our tally signed it without us — the person's cue to look.
	 */
	private alarmUnbackedConfirmations(
		liftRef: LiftRef,
		selfKey: string,
		prior: readonly ProofFact[],
		verified: readonly ProofFact[],
		merged: readonly ProofFact[],
	): void {
		const tallies = tallyRefsOf(liftRef)
		const priorIds = new Set(prior.map((pf) => `${factId(pf.fact)}|${pf.fact.key}`))
		const ownHigh = new Set(merged.filter((pf) => pf.fact.key === 'high' && pf.fact.signer === selfKey).map((pf) => factId(pf.fact)))
		for (const { fact } of verified) {
			const statement = fact.kind === VOUCH_KIND ? wellPlacedStatement(fact, tallies) : undefined
			if (!statement || statement.signer !== selfKey || ownHigh.has(factId(statement)) || priorIds.has(`${factId(fact)}|${fact.key}`)) {
				continue
			}
			this.traceSink({ ...this.traceBase(liftRef), type: 'confirmation-unbacked', transactionCode: liftRef.transactionCode, signer: fact.signer, member: selfKey })
			this.log('tallynet settlement: %s confirmed a %s step by %s that we never signed, on transaction %s', fact.signer, statement.kind, selfKey, liftRef.transactionCode)
		}
	}

	/**
	 * What we record `peer` as holding once it sent us `verified`: exactly that, plus our own raw high
	 * facts from the prior record. A link partner never echoes those back (push sends a partner only its
	 * own), so dropping them would make two partners that each hold one — or refuse each other's —
	 * re-push forever. Everything else is replaced, so a peer showing it lacks a routine fact we sent
	 * gets it again on our next push.
	 */
	private async receivedRecord(transactionCode: string, peer: string, selfKey: string | undefined, verified: readonly ProofFact[]): Promise<readonly ProofFact[]> {
		const last = selfKey === undefined ? undefined : await this.store.getPeerDelivery(transactionCode, peer)
		const unechoed = (last?.facts ?? []).filter((pf) => pf.fact.key === 'high' && pf.fact.signer === selfKey)
		return mergeProofFacts(unechoed, verified)
	}

	private rejectFact(liftRef: LiftRef, reason: string, signer: string | undefined): void {
		this.traceSink({ ...this.traceBase(liftRef), type: 'fact-rejected', transactionCode: liftRef.transactionCode, reason, ...(signer ? { signer } : {}) })
		this.log('tallynet settlement: fact rejected on transaction %s: %s', liftRef.transactionCode, reason)
	}

	/**
	 * Push `delivery` to reachable peers: members with a dialable `physical` address, plus the member
	 * at the other end of each of our links. A peer whose last-pushed (or last-received-from) fact
	 * set equals what we would push is skipped — unless `force` (the recovery loop's forced push,
	 * mirroring `TrxParticipant.pushToPeers`'s force). A peer gets every routine fact, and our own
	 * member's raw high facts only when it is one of our link partners ({@link shareableFor}). A failed
	 * push logs once and traces `ok: false`; it is not retried in-band (retry is the recovery loop's /
	 * the transport's concern).
	 */
	private async push(delivery: FactDelivery, selfKey: string | undefined, force = false): Promise<void> {
		const transactionCode = delivery.liftRef.transactionCode
		for (const peer of this.reachablePeers(delivery.liftRef, selfKey)) {
			// Disposal only: a push a lane step owes goes out in full after its lift is stood down (standDown waits for it).
			if (this.droppedDisposed()) {
				return
			}
			const shareable = shareableFor(delivery.liftRef, delivery.facts, selfKey, peer.key)
			const last = await this.store.getPeerDelivery(transactionCode, peer.key)
			// Both sides filtered alike: the peer's own raw high facts sit in what it sent us, but never in what we send it.
			if (!force && last && sameProofFactSets(shareableFor(delivery.liftRef, last.facts, selfKey, peer.key), shareable)) {
				continue // unchanged since our last exchange with this peer — suppress the re-push
			}
			// A fresh array per push (shareableFor filters into one): what we hand the transport/store must
			// never alias one a later merge replaces (the MemoryTrxStore peer-record NOTE). Facts are immutable.
			const snapshot: FactDelivery = { liftRef: delivery.liftRef, facts: shareable }
			try {
				await this.updateFacts(snapshot, peer)
				if (!this.disposed) {
					// A send that dispose overtook records nothing: a successor's re-push costs one extra delivery.
					await this.store.savePeerDelivery(transactionCode, peer.key, snapshot)
				}
				this.emitPushed(snapshot, peer.key, true)
			} catch (error) {
				this.log('tallynet settlement: push to %s failed on transaction %s: %o', peer.key, transactionCode, error)
				this.emitPushed(snapshot, peer.key, false)
			}
		}
	}

	/** Send a push a lane step owed, now that the lane is released (a lane never spans a transport call). */
	private async pushPending(pending: PendingPush | undefined): Promise<void> {
		if (pending) {
			await this.push(pending.delivery, pending.selfKey)
		}
	}

	/* ── the per-lift lane ──────────────────────────────────────────────────────────────── */

	/**
	 * Run `task` in `transactionCode`'s lane: after every earlier lane step for that lift has settled, and
	 * before any later one starts. A failed step does not stall later ones (the caller still gets its
	 * rejection). The inert check runs when the step's turn comes, not when it is queued, so a step queued
	 * before {@link dispose} or the lift's {@link standDown} and reached after it runs `ifInert` instead.
	 *
	 * Not re-entrant: a step that awaited another `laned` call for the same lift would wait on itself. So
	 * public entry points take the lane and call the private `…Unlocked` bodies, which never take it.
	 */
	private laned<T>(transactionCode: string, task: () => Promise<T>, ifInert: () => T): Promise<T> {
		const prior = this.lanes.get(transactionCode) ?? Promise.resolve()
		const result = prior.then(() => (this.inert(transactionCode) ? ifInert() : task()))
		const tail = result.then(settledEither, settledEither)
		this.lanes.set(transactionCode, tail)
		void tail.then(() => {
			if (this.lanes.get(transactionCode) === tail) {
				this.lanes.delete(transactionCode)
			}
		})
		return result
	}

	/**
	 * Run `task` in the lift's lane ({@link laned}), then `after` outside it — by default the push the step
	 * owes. The step counts as in flight for its lift from its lane turn until `after` has finished, which
	 * is what {@link standDown} waits on. Counting from the turn matters: `laned` settles its tail before
	 * this caller's continuation runs, so a stand-down that awaited only the tail could resolve before the
	 * owed push had even started.
	 */
	private async lanedStep<T extends { push?: PendingPush }>(
		transactionCode: string,
		task: () => Promise<T>,
		ifInert: () => T,
		after: (outcome: T) => Promise<void> = (outcome) => this.pushPending(outcome.push),
	): Promise<T> {
		let counted = false
		try {
			const outcome = await this.laned(transactionCode, () => {
				counted = true
				this.beginWork(transactionCode)
				return task()
			}, ifInert)
			await after(outcome)
			return outcome
		} finally {
			if (counted) {
				this.endWork(transactionCode)
			}
		}
	}

	private beginWork(transactionCode: string): void {
		const work = this.inFlight.get(transactionCode)
		if (work) {
			work.steps++
		} else {
			this.inFlight.set(transactionCode, { steps: 1, idle: [] })
		}
	}

	private endWork(transactionCode: string): void {
		const work = this.inFlight.get(transactionCode)
		if (!work || --work.steps > 0) {
			return
		}
		this.inFlight.delete(transactionCode)
		for (const resolve of work.idle) {
			resolve()
		}
	}

	/** Settles once no lane step of the lift is in flight (at once when none is). */
	private workDone(transactionCode: string): Promise<void> {
		const work = this.inFlight.get(transactionCode)
		return work ? new Promise((resolve) => { work.idle.push(resolve) }) : Promise.resolve()
	}

	/** Whether this node no longer acts on the lift: disposed, or the lift stood down on this instance. */
	private inert(transactionCode: string): boolean {
		return this.disposed || this.stoodDown.has(transactionCode)
	}

	/** {@link inert}, logging the first drop once per node when disposed, else once per stood-down lift. */
	private dropped(transactionCode: string): boolean {
		if (this.droppedDisposed()) {
			return true
		}
		const logged = this.stoodDown.get(transactionCode)
		if (logged === undefined) {
			return false
		}
		if (!logged) {
			this.stoodDown.set(transactionCode, true)
			this.log('tallynet settlement: node %s stood down for transaction %s — dropping its work for it', this.nodeId, transactionCode)
		}
		return true
	}

	/** What a host action that must not appear to succeed throws on a lift this node no longer acts on. */
	private inertError(transactionCode: string): Error {
		return this.disposed ? disposedError() : stoodDownError(transactionCode)
	}

	/** True when this node is disposed — logging the first such drop once per node instance. */
	private droppedDisposed(): boolean {
		if (!this.disposed) {
			return false
		}
		if (!this.loggedDisposed) {
			this.loggedDisposed = true
			this.log('tallynet settlement: node %s is disposed — dropping its remaining work', this.nodeId)
		}
		return true
	}

	/* ── originate: begin a chosen lift ───────────────────────────────────────────────────── */

	/**
	 * Begin a chosen lift as its originator: mint the lift's transaction code, fold the one chosen
	 * {@link Plan} into the lift core via {@link mintRecord}, run the route-aware value check, sign OUR
	 * first `promise`, reserve our own money through the resource hold gate, and seed + push through
	 * {@link ingest}. Returns the lift core ({@link LiftRef}).
	 *
	 * The settlement counterpart of the legacy `TrxParticipant.proceed`: the originator flow is
	 * discover → choose plan → `start`. Where `proceed` folded the plan and signed our `P` through the
	 * legacy `update`, `start` signs our `promise` fact **explicitly** (the direct, test-faithful
	 * counterpart of the hand-built `signFact(..,'promise',..)` seed the settlement suites used) and seeds
	 * it through the existing `ingest` path, so save/merge/push/advance are never re-implemented. The
	 * driver re-proposing our `promise` on the ensuing `advance` is skipped (already held).
	 *
	 * **The originator's money is reserved exactly as every other party's.** A lift holds every party's
	 * value for the pending window (MyCHIPs' *pending chit*; Taleus's `PendingLift` pledge), the payer's
	 * included — on a payment-out the originator's hold IS the money leaving. So `start` runs its own
	 * promise through the identical {@link consensusGatePasses} gate (`acceptsProposal` → `shouldPromise` →
	 * `promise`) every other party's promise passes in {@link advance}, and `release` later balances a prior
	 * `promise` for the originator too. The gate is routed here, before any store write, rather than left to
	 * `advance` (which skips the already-held promise), so a refusing gate still stores nothing.
	 *
	 * **Nothing is stored or signed on any refusal.** Every refusal throws a clear `Error` BEFORE the
	 * first `store` write: an unsettleable plan (propagated from `mintRecord`), no driver for the rule set,
	 * an unresolvable rule-set document, a route-aware value violation, this node not being a member of the
	 * lift, no routine signing key for our member, or the resource gate refusing our own promise (its hold
	 * then holds nothing). The value gate runs BEFORE the sign, so a deferred route constraint (e.g. the
	 * escalation ladder's `2 × abandonNeed > size(participant)`) can never be skipped by the originator.
	 * A disposed node throws `settlement node disposed`, holding and storing nothing.
	 */
	async start(args: StartArgs<TTerms, TPayload>): Promise<LiftRef> {
		if (this.disposed) {
			throw disposedError()
		}
		// NOTE: unlike the legacy `TrxParticipant.proceed`, which clamps the minted code to a per-node
		// `maxTtlMs`, `start` mints at exactly `ttlMs` (the settlement-node config has no such ceiling). Fine
		// for an originator minting its own code; if an always-on node ever needs a cap on what it will begin,
		// add a `maxTtlMs` to the config and clamp here (`Math.min(ttlMs, maxTtlMs)`).
		const ttlMs = args.ttlMs ?? args.query.ttlMs ?? DEFAULT_START_TTL_MS
		const transactionCode = generate(ttlMs, { now: this.clock.now(), random: this.random })
		const payload = args.payload ?? this.payload
		const record = mintRecord({ plan: args.plan, query: args.query, payload, transactionCode, linksRoot: args.linksRoot })
		const liftRef = coreOf(record)

		if (this.registry.get(liftRef.ruleSet) === undefined) {
			throw new Error(`start: no driver for rule set ${liftRef.ruleSet} — an originator must be able to settle the lift it begins`)
		}
		const ruleSet = this.resolver.resolve(liftRef.ruleSet)
		if (!ruleSet) {
			throw new Error(`start: rule set ${liftRef.ruleSet} does not resolve — it cannot be value-checked`)
		}
		const violations = validateValues(ruleSet, { cid: liftRef.ruleSet, values: liftRef.ruleSetValues }, constraintRouteFrom(liftRef))
		if (violations.length > 0) {
			const detail = violations.map((v) => (v.param ? `${v.param}: ${v.reason}` : v.reason)).join('; ')
			throw new Error(`start: rule-set values are illegal for the chosen route: ${detail}`)
		}
		const self = await this.selfIn(liftRef)
		if (self === undefined) {
			throw new Error('start: this node is not a member of the lift it is starting')
		}
		// NOTE: `self` is assumed to be the route origin / payer (mintRecord puts the origin first, so the
		// originator is always the payer). `start` does not assert `self.key === payer`; a non-origin node
		// calling `start` is a caller misuse that would seed a non-payer's promise. Add the assertion here if
		// a defensive guard against that misuse is ever wanted.
		const promiseFact: SignedFact = { kind: 'promise', signer: self.key, key: 'routine' }
		// Sign BEFORE the hold gate. Signing has no side effects (nothing is stored), so a missing routine
		// key throws here with no value ever held; only a fully-signed promise reaches the gate.
		const pf = await this.signer.sign(liftRef, promiseFact, 'routine')
		if (!pf) {
			throw new Error(`start: no routine key to sign the originator's promise for member ${self.key}`)
		}
		// Reserve the originator's own money — its "pending chit" hold — through the SAME resource gate
		// every other party's promise passes in `advance` (`acceptsProposal` → `shouldPromise` → `promise`).
		// A lift reserves every party's money, the payer's included: on a payment-out the originator's hold
		// IS the money leaving. Running the gate here, before any store write, keeps `release` balancing a
		// prior `promise` for every party (the originator no exception), while preserving start's refusal
		// contract — a refusing gate (or a throwing hold) holds nothing, and we throw with nothing signed
		// into the store and nothing seeded. The driver re-proposing this promise on the ensuing `advance`
		// is skipped as already held, so the hold is placed exactly once. The hold and the seeding ingest
		// share one lane step, so a dispose that lands while we signed drops both: nothing held.
		await this.lanedStep(transactionCode, async () => {
			const gatePassed = await this.consensusGatePasses(liftRef, self.key, this.clock.now(), record, { fact: promiseFact, keyClass: 'routine', human: false })
			if (!gatePassed) {
				throw new Error(`start: the resource gate refused the originator's own promise for member ${self.key} — nothing held, nothing stored`)
			}
			// NOTE: the hold is placed above, the fact persisted by `ingestUnlocked` below. If it throws, the
			// originator holds value for a lift that never persisted (no stored fact → no later `release` to
			// unwind it). Symmetric with `advance`, which also holds (in the gate) before it saves the fact; a
			// host tracking its own holds should reconcile against the store. If ingest ever gains a failure
			// mode short of a process-fatal throw, release the hold here on an ingest throw.
			this.traceSink({ ...this.traceBase(liftRef), type: 'fact-signed', transactionCode, kind: promiseFact.kind, keyClass: 'routine' })
			return { push: (await this.ingestUnlocked({ liftRef, facts: [pf] })).push }
		}, () => {
			throw this.inertError(transactionCode)
		})
		return liftRef
	}

	/* ── abort: withdraw a lift we started ────────────────────────────────────────────────── */

	/**
	 * Originator action: withdraw a lift WE started, where the rule set licenses it. Every refusal is a
	 * returned {@link AbortResult}, never a throw; a rejection from a host port it awaits (`selfIn`, the
	 * store, the signer) does propagate to the caller.
	 *
	 * **The rule chosen.** Unlike the legacy `TrxParticipant.abort` — which withdraws by signing `NP`
	 * (refuse) while the originator has *not yet promised* — the settlement originator has already signed
	 * its `promise` at {@link SettlementNode.start}, so a later `NP` (refuse, the opposite face of the same
	 * record digest preimage) would equivocate. The withdrawal must therefore come through the rule set's
	 * own machinery: the payer signs a `vote.void` fact. That vote is only *effective* where the rule set
	 * makes the payer a void decider. Across the three shortlisted driver-backed rule sets (payee-decides,
	 * escalation-ladder, repairable-release) every void condition is `any(vote.void, payee)`, so the payer's
	 * `vote.void` decides **only on a circular / self-pay lift** (payer === payee, the originator being the
	 * sole voter). On a linear payment-out lift (payer !== payee) the payer is not the void decider: its
	 * `vote.void` would be an authentic-but-inert fact, so `abort` refuses rather than pollute the set.
	 *
	 * **The effectiveness gate is the evaluator, not `payer === payee`.** We do not hard-code "self-pay"
	 * (that would bake payee-decides semantics into the node). Instead we form the payer's `vote.void`,
	 * build a throwaway hypothetical context equal to the current one but with that fact added, and read
	 * {@link liftOutcome} on it: if adding our vote would void the lift, the payer is an effective void
	 * decider and we proceed; otherwise we return `'no-withdrawal'` and sign nothing. This generalises past
	 * the three shortlisted sets — a rule set with a different withdrawal vocabulary would express
	 * withdrawal through its own driver (a future extension, not this method).
	 *
	 * **Honest limitation.** For a linear payment-out lift under the three shortlisted rule sets there is
	 * **no** autonomous originator withdrawal after promising — by design (the payee is the decider; the
	 * originator's recourse is the rule set's deadline void, human rungs, or waiting). `'no-withdrawal'` is
	 * the correct, faithful answer there, not a gap.
	 *
	 * Idempotent and convergent: an effective `abort` decides the lift, so a second `abort` after it
	 * returns `'already-decided'` and signs nothing (the originator never carries two signatures for one
	 * fact identity). `'already-aborted'` is reachable only when the set already holds our `vote.void`
	 * but it decided nothing — an inert vote, which `abort` itself never signs.
	 *
	 * Runs in the lift's lane, pushing after it. A disposed node throws `settlement node disposed`; a lift
	 * stood down on this node throws `settlement node stood down for lift <tx>`.
	 */
	async abort(transactionCode: string): Promise<AbortResult> {
		const { result } = await this.lanedStep(transactionCode, () => this.abortUnlocked(transactionCode), () => {
			throw this.inertError(transactionCode)
		})
		return result
	}

	/** {@link abort}'s body, run inside the lift's lane: the result and, when it signed, the push owed. */
	private async abortUnlocked(transactionCode: string): Promise<{ result: AbortResult; push?: PendingPush }> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return { result: 'unknown' }
		}
		const ctx = await this.liftContext(transactionCode)
		if (!ctx) {
			// NOTE: 'unknown' here conflates "never saw it" with "saw it but its rule-set CID does not
			// resolve" (liftContext → undefined). Unreachable for an originated lift (start throws on an
			// unresolvable rule set); only a relay-only node could hit it. Split the result if a caller ever
			// needs to tell the two apart.
			return { result: 'unknown' }
		}
		const self = await this.selfIn(liftRef)
		if (self === undefined || self.key !== ctx.payer) {
			return { result: 'not-originator' }
		}
		if (liftOutcome(ctx) !== null) {
			return { result: 'already-decided' }
		}
		const voteVoid: SignedFact = { kind: 'vote.void', signer: ctx.payer, key: 'routine' }
		const voteVoidId = `${factId(voteVoid)}|${voteVoid.key}`
		if (ctx.facts.some((f) => `${factId(f)}|${f.key}` === voteVoidId)) {
			return { result: 'already-aborted' } // our withdrawal vote is already in the set — idempotent no-op
		}
		// Effectiveness: would adding OUR vote.void actually void the lift under THIS rule set? Read a
		// throwaway hypothetical ctx (no store write), so this pure read can never race the merge below.
		const hypothetical: LiftContext = { ...ctx, facts: mergeFacts([...ctx.facts, voteVoid], []) }
		if (liftOutcome(hypothetical) !== 'void') {
			return { result: 'no-withdrawal' } // the payer is not an effective void decider (e.g. a linear lift under A/B/C)
		}
		const pf = await this.signer.sign(liftRef, voteVoid, 'routine')
		if (!pf) {
			return { result: 'no-withdrawal' } // no routine key to sign the withdrawal — nothing stored
		}
		// Merge through the normal path: ingest merges, advances, and lets the void outcome drive the
		// per-tally releases (each of the originator's tallies releases as a failure); abort then pushes.
		const { push } = await this.ingestUnlocked({ liftRef, facts: [pf] })
		return { result: 'aborted', push }
	}

	/* ── pull (record availability for facts) ───────────────────────────────────────────── */

	/**
	 * The pull responder: our current routine facts for `transactionCode`, or `undefined` if we never
	 * saw it. Safe to serve anyone — every fact is self-authenticating (signature over a lift-bound
	 * preimage), so serving discloses only what the lift's members already published to the route. Raw
	 * high facts are never served: the requester is unauthenticated, and a raw high fact goes only to
	 * the signer's link partners.
	 *
	 * NOTE: a partner that only ever pulls (its inbound pushes dropped) never sees its neighbour's raw
	 * high fact, so that step never confirms until a push gets through; if that ever matters, carry an
	 * authenticated requester and serve a partner its neighbour's own raw facts.
	 */
	async serveFacts(transactionCode: string): Promise<FactDelivery | undefined> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return undefined
		}
		const facts = await this.store.getFacts(transactionCode)
		return { liftRef, facts: facts.filter((pf) => pf.fact.key !== 'high') }
	}

	/**
	 * The pull requester: fetch each reachable peer's delivery for `transactionCode` and ingest the
	 * replies (each reply is verified + merged exactly like a push). A no-op when we never saw the
	 * lift (we would not know its peers) or when the host supplied no {@link FetchFactsFunc}.
	 *
	 * Each fetch is awaited outside the lift's lane; only the ingest of its reply takes the lane. A
	 * disposed node (or a stood-down lift) fetches nothing more, and a reply that lands after `dispose` (or
	 * the lift's `standDown`) is dropped by `ingest`.
	 */
	async pullFacts(transactionCode: string): Promise<void> {
		if (this.dropped(transactionCode)) {
			return
		}
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef || this.dropped(transactionCode)) {
			return
		}
		const selfKey = (await this.selfIn(liftRef))?.key
		for (const peer of this.reachablePeers(liftRef, selfKey)) {
			if (this.dropped(transactionCode)) {
				return
			}
			let reply: FactDelivery | undefined
			try {
				reply = await this.fetchFacts(transactionCode, peer)
			} catch (error) {
				this.log('tallynet settlement: pull from %s failed on transaction %s: %o', peer.key, transactionCode, error)
				this.traceSink({ ...this.traceBase(liftRef), type: 'facts-pulled', transactionCode, from: peer.key, ok: false })
				continue
			}
			this.traceSink({ ...this.traceBase(liftRef), type: 'facts-pulled', transactionCode, from: peer.key, ok: reply !== undefined })
			if (reply) {
				await this.ingest(reply, peer)
			}
		}
	}

	/* ── the LiftContext builder ────────────────────────────────────────────────────────── */

	/**
	 * Build the evaluator's {@link LiftContext} for `transactionCode` from the stored lift core and
	 * fact set — the one mapping from the record's topology to the rule language's route model.
	 * Returns `undefined` (never throws) when the lift was never seen or its rule-set CID does not
	 * resolve to a document (which usually coincides with the no-driver refusal).
	 *
	 * The mapping (fixed by `mintRecord`'s construction — members in route order origin-first, link
	 * `i` running `participants[i] → participants[(i+1) % n]`):
	 *   - member identifiers ARE the base64url topology keys (facts' `signer` must be the key);
	 *   - one {@link TallyRef} per link: `id` = the link's nonce, `position` = `linkCount − 1 − i`
	 *     (0 = the tally whose receiver is the payee; positions rise toward the payer);
	 *   - `payer` = the route's origin (the originator is the payer); `payee` = its end, or the
	 *     origin again on a circular lift (`linkCount === participants`);
	 *   - `participants` = the payee-first signing order (index = the `slot(i)` signing slot);
	 *   - `referees` = the voters that are not participants; `nominator` maps each referee to the
	 *     member whose `dependsOn` names it (both omitted when empty);
	 *   - `params` = the signed `ruleSetValues` overlaid with this node's own `nodeParams`
	 *     (node-scoped values are node-local, never signed);
	 *   - `facts` = the stored facts' `SignedFact` projection read through `countedFacts`: no raw high
	 *     fact, no `vouch` fact, and each well-placed confirmation's statement in its place (see the
	 *     body comment).
	 */
	async liftContext(transactionCode: string): Promise<LiftContext | undefined> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return undefined
		}
		const ruleSet = this.resolver.resolve(liftRef.ruleSet)
		if (!ruleSet) {
			return undefined
		}
		const members = liftRef.topology.members
		const routeOrder = participantOrder(liftRef)
		const n = routeOrder.length
		if (n === 0) {
			return undefined // not a settleable lift (mintRecord never produces one)
		}
		const circular = Object.keys(liftRef.topology.links).length === n
		const tallies = tallyRefsOf(liftRef)
		const payer = routeOrder[0]
		const payee = circular ? routeOrder[0] : routeOrder[n - 1]
		const participants = circular ? [routeOrder[0], ...routeOrder.slice(1).reverse()] : [...routeOrder].reverse()
		const referees = members
			.filter((m) => m.types.includes(MemberTypes.voter) && !m.types.includes(MemberTypes.participant))
			.map((m) => m.address.key)
		const nominator: Record<string, string> = {}
		for (const refKey of referees) {
			const nominating = members.find((m) => (m.dependsOn ?? []).some((address) => address.key === refKey))
			if (nominating) {
				nominator[refKey] = nominating.address.key
			}
		}
		// THE single chokepoint deciding which stored facts count (the evaluator, status readings and
		// driverView all build from this context): countedFacts drops every raw high fact and counts a
		// high step only through its signer's tally partner's well-placed `vouch`. Pure in the stored
		// set and the route, so two nodes holding the same facts always count the same ones, and
		// monotone, so no later fact un-counts an earlier one. The evaluator's own keyClassLicensed
		// filter is independent and composes.
		const stored = await this.store.getFacts(transactionCode)
		return {
			ruleSet,
			facts: countedFacts(stored.map((pf) => pf.fact), tallies),
			tallies,
			payer,
			payee,
			participants,
			...(referees.length > 0 ? { referees } : {}),
			...(Object.keys(nominator).length > 0 ? { nominator } : {}),
			params: { cid: liftRef.ruleSet, values: { ...liftRef.ruleSetValues, ...this.nodeParams } },
		}
	}

	/* ── driver selection ───────────────────────────────────────────────────────────────── */

	/** The driver for `ruleSetCid`, or `undefined` — the clean refusal (see `./registry.ts`). */
	driverFor(ruleSetCid: string): Driver<TTerms, TPayload> | undefined {
		return this.registry.get(ruleSetCid)
	}

	/* ── the advance loop (the behavioural half) ────────────────────────────────────────── */

	/**
	 * Run the driver's advance/sign/timer loop for `transactionCode`: ask the rule set's driver what
	 * WE should sign now, gate each request (already held / `human` / authorisation + signer-side
	 * `expects` clock / consensus-face resource gates), sign and merge the survivors, push if the set
	 * changed, map outcome → per-tally value → release, arm the driver's deadline timers, and keep
	 * the recovery loop armed. **Never throws** on a missing lift or driver — the clean refusal is a
	 * plain return (a driverless node relays only).
	 *
	 * `progressed` is the caller's "the facts changed just before this call" hint (ingest passes
	 * whether its merge changed our set); it feeds the recovery storm guard exactly as
	 * `TrxParticipant.update`'s `progressed` does.
	 *
	 * Runs in the lift's lane (a driver timer and a host nudge for one lift never interleave), pushing
	 * what it signed after the lane is released. A no-op on a disposed node or a stood-down lift.
	 */
	async advance(transactionCode: string, progressed = false): Promise<void> {
		await this.lanedStep(transactionCode, async () => ({ push: await this.advanceUnlocked(transactionCode, progressed) }), () => {
			this.dropped(transactionCode)
			return {}
		})
	}

	/** {@link advance}'s body, run inside the lift's lane: returns the push owed when it signed anything. */
	private async advanceUnlocked(transactionCode: string, progressed = false): Promise<PendingPush | undefined> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return undefined
		}
		const driver = this.registry.get(liftRef.ruleSet)
		if (!driver) {
			return undefined // driver-missing was traced at first sight (ingest); nothing behavioural to do
		}
		const selfKey = (await this.selfIn(liftRef))?.key
		if (selfKey === undefined) {
			// We hold the driver but are NOT a member of THIS lift. ingest already verified and merged the
			// facts (and pushes them); as a non-member we sign nothing, hold no value (no own links to
			// release), and arm no driver/recovery timers — exactly the relay-only path, even holding a driver.
			return undefined
		}
		let changed = false
		// Fixpoint: re-run the driver until it proposes nothing we can sign. The cap is defensive — a
		// sloppy driver re-proposing held facts must not spin (the already-held skip makes a clean
		// driver converge in ≤ facts+1 passes).
		for (let pass = 0; pass < 25; pass++) {
			const view = await this.driverView(transactionCode, selfKey)
			if (!view) {
				break
			}
			const held = new Set(view.ctx.facts.map((f) => `${factId(f)}|${f.key}`))
			let signedAny = false
			for (const request of driver.advance(view)) {
				const requestId = `${factId(request.fact)}|${request.fact.key}`
				if (held.has(requestId)) {
					continue
				}
				if (request.human) {
					// NEVER auto-signed, even when we custody a matching key (the driver.ts contract):
					// surface the step to a person, once per (transaction, fact identity).
					const offerKey = `${transactionCode}\u0000${requestId}`
					if (!this.offeredHumanSteps.has(offerKey)) {
						this.offeredHumanSteps.add(offerKey)
						const { kind, tally, arc, slot } = request.fact
						this.traceSink({
							...this.traceBase(liftRef),
							type: 'human-step-offered',
							transactionCode,
							kind,
							...(tally !== undefined && { tally }),
							...(arc !== undefined && { arc: [...arc] }),
							...(slot !== undefined && { slot }),
						})
					}
					continue
				}
				if (!this.authorisedNow(view, request) || !(await this.consensusGatePasses(view.liftRef, view.self, view.now, view.record, request))) {
					continue
				}
				const pf = await this.signer.sign(view.liftRef, request.fact, request.keyClass)
				if (!pf) {
					this.log('tallynet settlement: no %s key to sign %s on transaction %s — dropped', request.keyClass, request.fact.kind, transactionCode)
					continue
				}
				await this.store.saveFacts(transactionCode, mergeProofFacts(await this.store.getFacts(transactionCode), [pf]))
				this.traceSink({ ...this.traceBase(liftRef), type: 'fact-signed', transactionCode, kind: request.fact.kind, keyClass: request.keyClass })
				held.add(requestId)
				signedAny = true
				changed = true
			}
			if (!signedAny) {
				break
			}
		}
		const push: PendingPush | undefined = changed ? { delivery: { liftRef, facts: await this.store.getFacts(transactionCode) }, selfKey } : undefined
		await this.evaluateReleases(transactionCode, liftRef, selfKey)
		await this.armDriverTimers(transactionCode, driver, selfKey)
		await this.updateRecoveryTimer(liftRef, progressed || changed, selfKey)
		return push
	}

	/**
	 * Everything one driver run reads: the evaluator context, the lift core, our key, one clock
	 * reading, and the record synthesized from the core + the consensus-face facts (`consensusFace`
	 * projects `promise`/`refuse`/`vote.commit`/`vote.void` back onto P/NP/C/NC `Signature`s — the
	 * bytes are identical by the cutover guarantee, so the record is REAL, not a mock).
	 */
	private async driverView(transactionCode: string, selfKey: string): Promise<DriverView<TTerms, TPayload> | undefined> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return undefined
		}
		const ctx = await this.liftContext(transactionCode)
		if (!ctx) {
			return undefined
		}
		const stored = await this.store.getFacts(transactionCode)
		const ownHigh = stored.filter((pf) => pf.fact.key === 'high' && pf.fact.signer === selfKey).map((pf) => pf.fact)
		const record = await this.recordFor(transactionCode, liftRef)
		return { ctx, liftRef, self: selfKey, now: this.clock.now(), record, ownHigh }
	}

	private async recordFor(transactionCode: string, liftRef: LiftRef): Promise<TrxRecord<TTerms, TPayload>> {
		const promises: Signature[] = []
		const commits: Signature[] = []
		for (const pf of await this.store.getFacts(transactionCode)) {
			const face = consensusFace(pf.fact.kind)
			if (face === 'P' || face === 'NP') {
				promises.push({ type: face, address: pf.fact.signer, value: pf.sig })
			} else if (face === 'C' || face === 'NC') {
				commits.push({ type: face, address: pf.fact.signer, value: pf.sig })
			}
		}
		return { ...liftRef, payload: this.payload, promises, commits } as TrxRecord<TTerms, TPayload>
	}

	/**
	 * The authorisation + signer-side clock gate: the fact must be authorised at all, and at least one
	 * authorising licence's `expects` must be absent or satisfied at `view.now`. The evaluator never
	 * evaluates `expects` (no validator has the signer's clock — `../ruleset/evaluator.ts`), so the
	 * node, which does have `now`, owns every time comparison via {@link clockExpects}; an `expects`
	 * not yet reached is a skip, and the driver's own timer re-runs us at the deadline.
	 */
	private authorisedNow(view: DriverView<TTerms, TPayload>, request: SignRequest): boolean {
		const auths = authorisations(view.ctx, request.fact)
		if (auths.length === 0) {
			this.log('tallynet settlement: driver proposed unauthorised fact %s on transaction %s — skipped', request.fact.kind, view.liftRef.transactionCode)
			return false
		}
		// NOTE: the deadline binding surface is `{ e, self }` only. `arc`/slot are the licence
		// validator's bindings (`evaluator.ts` `singleLicenceValid` binds `arc`/`i` from the fact) and
		// are never available signer-side, so a deadline (`expects`) clause that references `arc`/slot is
		// unevaluable — `numericValue` → `undefined` → the node refuses by construction, never signs.
		// Do not thread `arc`/slot here: that is out of scope and would change production behaviour.
		// Covered by the arc/slot safe-refusal test in `node.test.ts`.
		const bind = {
			...(request.fact.tally !== undefined ? { e: request.fact.tally } : {}),
			self: request.fact.signer,
		}
		return auths.some((auth) => auth.licence?.expects === undefined || this.clockExpects(view.ctx, auth.licence.expects, bind, view.now))
	}

	/**
	 * The signer-side `expects` evaluator. `evalConditionBool` reads the clock ops `after`/`before` as
	 * `none` (false) because validators have no clock — the NODE owns time, so this walks the Expr AST
	 * structurally, evaluating the clock ops against `now` and delegating every non-clock subtree back
	 * to the evaluator. An unevaluable deadline never signs (safe refusal).
	 */
	private clockExpects(ctx: LiftContext, expr: Expr, bind: { e?: string; self?: string }, now: number): boolean {
		if (expr.k === 'app') {
			switch (expr.op) {
				case 'and':
					return expr.args.every((arg) => this.clockExpects(ctx, arg, bind, now))
				case 'or':
					return expr.args.some((arg) => this.clockExpects(ctx, arg, bind, now))
				case 'not':
					if (expr.args.length === 1) {
						return !this.clockExpects(ctx, expr.args[0], bind, now)
					}
					break
				case 'after': {
					const at = expr.args.length === 1 ? this.numericValue(ctx, expr.args[0], bind) : undefined
					return at !== undefined && now >= at
				}
				case 'before': {
					const at = expr.args.length === 1 ? this.numericValue(ctx, expr.args[0], bind) : undefined
					return at !== undefined && now < at
				}
			}
		}
		return evalConditionBool(ctx, expr, bind)
	}

	/**
	 * A deadline expression's plain-number value: the evaluator's full numeric fold
	 * ({@link evalNumeric}) — int literals, params (value, else declared default) and arithmetic
	 * including `×` and tally accessors such as `position(e)`, resolved through `bind`. Anything
	 * unevaluable is `undefined` — the caller never signs (safe refusal).
	 */
	private numericValue(ctx: LiftContext, expr: Expr, bind?: { e?: string; self?: string }): number | undefined {
		return evalNumeric(ctx, expr, bind)
	}

	/**
	 * The resource gates for a consensus-face fact, mirroring `TrxParticipant.promiseDecision` /
	 * `castCommit`. `refuse`/`vote.void` are never gated — a refusal holds nothing. A refusing gate
	 * only SKIPS the fact (we sign nothing): the driver proposes the `refuse`/`vote.void` itself if
	 * its rule set wants an explicit refusal. A chit/lift fact (no consensus face) passes untouched;
	 * a non-member never casts a consensus face.
	 *
	 * Takes the gate's inputs directly (lift core, our member key, the clock reading, the record) rather
	 * than a full {@link DriverView}, because it never reads the evaluator `ctx` — this is what lets
	 * {@link SettlementNode.start} run the originator's own promise through the identical hold BEFORE any
	 * fact is stored (there is no stored context yet). {@link advance} passes the fields off its view.
	 */
	private async consensusGatePasses(
		liftRef: LiftRef,
		self: string,
		now: number,
		record: TrxRecord<TTerms, TPayload>,
		request: SignRequest,
	): Promise<boolean> {
		const face = consensusFace(request.fact.kind)
		if (face === null) {
			return true
		}
		const member = liftRef.topology.members.find((m) => m.address.key === self)
		if (!member) {
			return false
		}
		if (face === 'NP' || face === 'NC') {
			return true
		}
		if (this.anyCodeExpired(liftRef, now)) {
			this.logRefusalOnce(liftRef, request, 'the lift code has expired')
			return false
		}
		const ctx: ResourceContext<TTerms, TPayload> = { member, ...this.ourLinks(liftRef, self), record }
		if (face === 'P') {
			const expiry = this.safeExpiry(liftRef.transactionCode)
			if (expiry === undefined || expiry - now < this.minPromiseMarginMs) {
				this.logRefusalOnce(liftRef, request, `under ${this.minPromiseMarginMs} ms left before the code expires`)
				return false
			}
			if (await this.anyReleaseLocked(liftRef.transactionCode, ctx)) {
				// A locked tally never releases again, so a hold placed now would never be balanced.
				// NOTE: the shipped drivers lock a tally only once the lift is decided or on rank rungs that
				// need this member's own facts, so this never stalls a live promise; if a rule set's positive
				// rank rule ever locks a tally before its member promises, that member can no longer promise.
				this.log('tallynet settlement: promise skipped on transaction %s — a tally of ours is already released', liftRef.transactionCode)
				return false
			}
			try {
				if (!((await this.resource?.acceptsProposal?.(ctx)) ?? true) || !((await this.resource?.shouldPromise?.(ctx)) ?? true)) {
					return false
				}
			} catch (error) {
				this.log('tallynet settlement: promise gate threw on transaction %s: %o', liftRef.transactionCode, error)
				return false
			}
			try {
				// NOTE: in the `advance` caller the hold runs BEFORE signer.sign confirms a signature. Fine —
				// a consensus-face promise signs with the node's routine key, which a member always custodies,
				// so the sign cannot return undefined there. (`start` inverts this safely: it signs the
				// originator's promise first, so a missing routine key throws before the hold is ever placed.)
				// If a rule set ever demands `key: 'high'` on the promise licence ITSELF, the `advance` path's
				// hold could land yet the fact never sign, re-hold every advance, and never be released
				// (`evaluateReleases` releases only a signed promise's hold); then make `advance` sign first and
				// hold only on success, as `start` already does.
				await this.resource?.promise(ctx) // only after the gates — a declined promise holds nothing
			} catch (error) {
				this.log('tallynet settlement: promise hook refused on transaction %s: %o', liftRef.transactionCode, error)
				return false
			}
			return true
		}
		// face === 'C' — the voter gate
		try {
			return (await this.resource?.shouldCommit?.(ctx)) ?? true
		} catch (error) {
			this.log('tallynet settlement: commit gate threw on transaction %s: %o', liftRef.transactionCode, error)
			return false
		}
	}

	/** Whether any of our links in `ctx` already carries a locked release decision. */
	private async anyReleaseLocked(transactionCode: string, ctx: ResourceContext<TTerms, TPayload>): Promise<boolean> {
		for (const link of [...ctx.inLinks, ...ctx.outLinks]) {
			if ((await this.store.getReleaseDecision(transactionCode, link.nonce)) !== undefined) {
				return true
			}
		}
		return false
	}

	/* ── outcome → per-tally value → release ────────────────────────────────────────────── */

	/**
	 * Map each of our tallies' current {@link tallyValue} onto the store's per-tally release:
	 * `pending` waits; anything else calls the host's `release` (success = `moves`) and locks the
	 * decision first-writer-wins. A release-hook throw is logged and retried on the next advance —
	 * NOT rethrown (unlike `TrxParticipant.releaseOnce`), because advance runs inside ingest and
	 * timer callbacks. A fact arriving after the lock (the late veto) can never flip the stored
	 * decision; a disagreeing fresh reading is traced as `tally-release-conflict` (the
	 * contradiction-detected spirit: surfaced, the remedy is host policy).
	 *
	 * **An undecided lift never releases the rank catch-all.** A rule set whose catch-all is a
	 * non-pending value (the escalation ladder's and the local lifts' `else → none`) would otherwise
	 * lock every tally to that default on the very first fact, long before anything happened. A
	 * reading is releasable only when a positive (`if`) rank rule selected it — signed facts made it
	 * hold (the ladder's agreed rungs, a local lift's `present(release)`) — or the lift outcome is
	 * decided (non-null), which is when a catch-all like `lift-outcome` genuinely reads. This
	 * distinguishes final from provisional only; it takes no position on how two final readings rank
	 * against each other.
	 *
	 * **Only a hold is released.** The host's `release` runs only when our own `promise` is in the
	 * stored set: the hold always precedes signing it (and a stored fact survives a takeover), so a
	 * member whose promise gate refused — it holds nothing — gets no `release`. Its tallies still lock,
	 * so recovery sees the lift settled; {@link consensusGatePasses} then refuses any later promise on a
	 * locked tally, so a hold can never land where no release will follow.
	 */
	private async evaluateReleases(transactionCode: string, liftRef: LiftRef, selfKey: string): Promise<void> {
		const ctx = await this.liftContext(transactionCode)
		if (!ctx) {
			return
		}
		const member = liftRef.topology.members.find((m) => m.address.key === selfKey)
		const undecided = liftOutcome(ctx) === null // constant across the loop — read once
		const holding = signedUnbound(ctx.facts, 'promise', selfKey)
		for (const [nonce, link] of Object.entries(liftRef.topology.links)) {
			if (link.source !== selfKey && link.target !== selfKey) {
				continue
			}
			const stored = await this.store.getReleaseDecision(transactionCode, nonce)
			const read = tallyValue(ctx, nonce)
			const effect = read.effect
			if (stored !== undefined) {
				// The late-veto lock: never recompute for action. Surface a disagreeing fresh reading once.
				const conflictKey = `${transactionCode}\u0000${nonce}\u0000${effect}`
				if (effect !== 'pending' && effect !== stored && !this.tracedConflicts.has(conflictKey)) {
					this.tracedConflicts.add(conflictKey)
					this.traceSink({ ...this.traceBase(liftRef), type: 'tally-release-conflict', transactionCode, tally: nonce, stored, current: effect })
				}
				continue
			}
			if (!releasableReading(ctx, read, undecided)) {
				continue
			}
			const released = read.effect // narrowed: never `pending`
			const success = released === 'moves'
			if (this.resource && member && holding) {
				// A per-tally-NARROWED ResourceContext: only this tally's link rides in/out, so the host
				// knows which tally is releasing (the per-tally generalisation of the port's contract).
				const ourLink: OurLink<TTerms> = { nonce, source: link.source, target: link.target, intents: link.intents as Record<string, TTerms> }
				const releaseCtx: ResourceContext<TTerms, TPayload> & { success: boolean } = {
					member,
					inLinks: link.target === selfKey ? [ourLink] : [],
					outLinks: link.source === selfKey ? [ourLink] : [],
					record: await this.recordFor(transactionCode, liftRef),
					success,
				}
				try {
					await this.resource.release(releaseCtx)
				} catch (error) {
					this.log('tallynet settlement: release hook failed on transaction %s tally %s (will retry): %o', transactionCode, nonce, error)
					continue // flag NOT set — the next advance retries (releaseOnce's flag-after-release order)
				}
			}
			await this.store.setReleased(transactionCode, nonce, released)
			this.traceSink({ ...this.traceBase(liftRef), type: 'tally-released', transactionCode, tally: nonce, effect: released, success })
		}
	}

	/**
	 * A tally's release state: the locked store decision when released, else the current evaluator
	 * reading (`pending` for an unseen lift) — the `decision ?? recompute` shape of
	 * `TrxParticipant.ourOutcome`.
	 */
	async releaseState(transactionCode: string, tally: string): Promise<{ released: boolean; effect: EffectiveValue }> {
		const stored = await this.store.getReleaseDecision(transactionCode, tally)
		if (stored !== undefined) {
			return { released: true, effect: stored }
		}
		const ctx = await this.liftContext(transactionCode)
		return { released: false, effect: ctx ? tallyValue(ctx, tally).effect : 'pending' }
	}

	/** The lift's outcome: `null` while undecided, `undefined` when we never saw it / cannot evaluate it. */
	async outcome(transactionCode: string): Promise<string | null | undefined> {
		const ctx = await this.liftContext(transactionCode)
		return ctx ? liftOutcome(ctx) : undefined
	}

	/**
	 * Terminal for recovery: outcome decided AND every one of our tallies locked (no context = nothing to do).
	 * NOTE: a lift fully released on agreed rank rungs with the outcome still null (the escalation
	 * ladder's majority abandon) never satisfies this, so its recovery loop polls to the give-up ceiling
	 * before going quiet — bounded and harmless now; if that idle polling ever matters, also treat an
	 * ended lift (`everyTallyAgreed`, the status read-out's `settled`) with every own tally locked as settled.
	 */
	private async settled(transactionCode: string, selfKey: string): Promise<boolean> {
		const ctx = await this.liftContext(transactionCode)
		if (!ctx) {
			return true
		}
		if (liftOutcome(ctx) === null) {
			return false
		}
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return true
		}
		for (const [nonce, link] of Object.entries(liftRef.topology.links)) {
			if (link.source !== selfKey && link.target !== selfKey) {
				continue
			}
			if ((await this.store.getReleaseDecision(transactionCode, nonce)) === undefined) {
				return false
			}
		}
		return true
	}

	/* ── driver timers + the recovery loop ──────────────────────────────────────────────── */

	/**
	 * Arm the driver's absolute deadlines, keyed `tx\0tag`. A deadline already elapsed is skipped AND
	 * its live handle cleared — the advance run that just finished already acted on it, and re-arming
	 * a past timer would busy-loop a virtual clock. A future deadline re-arms (clear-then-set).
	 */
	private async armDriverTimers(transactionCode: string, driver: Driver<TTerms, TPayload>, selfKey: string): Promise<void> {
		const view = await this.driverView(transactionCode, selfKey)
		if (!view || this.inert(transactionCode)) {
			return // a step running when dispose or standDown landed finishes, but arms nothing they already cleared
		}
		// NOTE: driver timers are not cleared on settlement (unlike the recovery maps) — they simply drain
		// because a well-behaved driver returns ABSOLUTE deadlines that eventually elapse (an elapsed tag is
		// skipped, never re-armed, below). A driver that instead returned an always-future tag would keep a
		// settled lift waking forever. The driver.ts contract forbids that; if a concrete driver is ever
		// found to roll a deadline, short-circuit arming once `settled(transactionCode)` holds.
		for (const timer of driver.timers(view)) {
			const key = `${transactionCode}\u0000${timer.tag}`
			const existing = this.driverTimers.get(key)
			if (existing !== undefined) {
				this.clock.clearTimer(existing)
				this.driverTimers.delete(key)
			}
			if (timer.atMs <= view.now) {
				continue
			}
			const handle = this.clock.setTimer(async () => {
				this.driverTimers.delete(key) // delete first: a re-entrant advance may re-arm this tag
				try {
					await this.advance(transactionCode)
				} catch (error) {
					this.log('tallynet settlement: driver timer %s failed on transaction %s: %o', timer.tag, transactionCode, error)
				}
			}, timer.atMs - view.now)
			this.driverTimers.set(key, handle)
		}
	}

	/**
	 * Keep the recovery loop armed for a lift we are a member of and hold a driver for — the
	 * `TrxParticipant.updateRecoveryTimer`→`onRecoveryTick` machinery with records generalized to
	 * fact deliveries. Settled (or driverless / non-member) clears all recovery state.
	 */
	private async updateRecoveryTimer(liftRef: LiftRef, progressed: boolean, selfKey: string | undefined): Promise<void> {
		const transactionCode = liftRef.transactionCode
		if (selfKey === undefined || !liftRef.topology.members.some((m) => m.address.key === selfKey)) {
			return
		}
		if (this.registry.get(liftRef.ruleSet) === undefined || (await this.settled(transactionCode, selfKey))) {
			this.clearRecoveryState(transactionCode)
			return
		}
		this.scheduleRecoveryTick(liftRef, progressed)
	}

	private scheduleRecoveryTick(liftRef: LiftRef, progressed: boolean): void {
		const transactionCode = liftRef.transactionCode
		if (!this.recovery || this.recoveryTimers.has(transactionCode)) {
			return // a live timer is kept — scheduling is idempotent
		}
		const expiry = this.safeExpiry(transactionCode)
		if (expiry === undefined) {
			return // malformed code: no deadline to recover toward
		}
		const now = this.clock.now()
		if (now < expiry) {
			this.armRecoveryTimer(transactionCode, expiry + this.skewGraceMs - now)
			return
		}
		if (!progressed) {
			return // post-expiry storm guard: only a tick that changed something re-arms
		}
		this.armRecoveryTimer(transactionCode, this.recoveryBackoff.get(transactionCode) ?? this.recoveryBaseMs)
	}

	private armRecoveryTimer(transactionCode: string, delayMs: number): void {
		if (this.inert(transactionCode)) {
			return
		}
		const handle = this.clock.setTimer(async () => {
			this.recoveryTimers.delete(transactionCode) // delete first: the tick itself re-arms
			try {
				await this.onRecoveryTick(transactionCode)
			} catch (error) {
				this.log('tallynet settlement: recovery tick failed on transaction %s: %o', transactionCode, error)
			}
		}, Math.max(0, delayMs))
		this.recoveryTimers.set(transactionCode, handle)
	}

	/**
	 * One recovery tick (public so a host or test can drive it directly): reload → pull → advance →
	 * forced push, clearing when settled and abandoning past the give-up ceiling. `advance` runs
	 * BEFORE the give-up check — load-bearing: a first post-expiry tick already past the ceiling must
	 * still cast its deadline fact before the loop goes quiet.
	 *
	 * Only the settled-check → advance → settled-check segment takes the lift's lane; the pull before it
	 * and the forced push after it are transport calls and run outside. A tick on a disposed node or a
	 * stood-down lift — or one that `dispose` or `standDown` lands in the middle of — stops at its next step
	 * and re-arms nothing.
	 */
	async onRecoveryTick(transactionCode: string): Promise<void> {
		if (this.dropped(transactionCode)) {
			return
		}
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			this.clearRecoveryState(transactionCode)
			return
		}
		if (this.dropped(transactionCode)) {
			return
		}
		const selfKey = (await this.selfIn(liftRef))?.key
		if (selfKey === undefined || !liftRef.topology.members.some((m) => m.address.key === selfKey)) {
			this.clearRecoveryState(transactionCode)
			return
		}
		const startFacts = await this.store.getFacts(transactionCode)
		await this.pullFacts(transactionCode)
		await this.lanedStep<RecoveryStep>(
			transactionCode,
			() => this.recoveryAdvance(transactionCode, selfKey),
			() => {
				this.dropped(transactionCode)
				return { stage: 'dropped' }
			},
			(step) => this.afterRecoveryAdvance(liftRef, selfKey, startFacts, step),
		)
	}

	/**
	 * The recovery tick's half after the lane: clear when settled, abandon past the give-up ceiling, else
	 * force a push and re-arm with backoff. When the lift was stood down (or the node disposed) while the
	 * tick's advance ran, only the push that advance owes goes out, unforced as on the give-up path: a forced
	 * push would be new work, and nothing re-arms.
	 */
	private async afterRecoveryAdvance(liftRef: LiftRef, selfKey: string, startFacts: readonly ProofFact[], { stage, push }: RecoveryStep): Promise<void> {
		const transactionCode = liftRef.transactionCode
		if (stage === 'dropped' || this.dropped(transactionCode)) {
			await this.pushPending(push)
			return
		}
		if (stage === 'settled') {
			this.clearRecoveryState(transactionCode)
			return
		}
		if (stage === 'settled-now') {
			await this.push({ liftRef, facts: await this.store.getFacts(transactionCode) }, selfKey, true)
			this.clearRecoveryState(transactionCode)
			return
		}
		const expiry = this.safeExpiry(transactionCode)
		if (expiry !== undefined && this.clock.now() > expiry + this.recoveryGiveupMs) {
			this.traceSink({ ...this.traceBase(liftRef), type: 'recovery-abandoned', transactionCode })
			this.clearRecoveryState(transactionCode)
			await this.pushPending(push) // what this last advance signed still goes out, unforced
			return
		}
		await this.push({ liftRef, facts: await this.store.getFacts(transactionCode) }, selfKey, true)
		if (this.dropped(transactionCode)) {
			return
		}
		const changed = !sameProofFactSets(startFacts, await this.store.getFacts(transactionCode))
		const attempt = (this.recoveryAttempts.get(transactionCode) ?? 0) + 1
		this.recoveryAttempts.set(transactionCode, attempt)
		this.traceSink({ ...this.traceBase(liftRef), type: 'recovery-tick', transactionCode, attempt, changed })
		const previous = this.recoveryBackoff.get(transactionCode) ?? this.recoveryBaseMs
		this.recoveryBackoff.set(transactionCode, changed ? this.recoveryBaseMs : Math.min(previous * 2, this.recoveryMaxMs))
		this.clearRecoveryTimer(transactionCode)
		this.scheduleRecoveryTick(liftRef, true)
	}

	/**
	 * The recovery tick's laned segment: already settled → nothing to do; else advance, and report
	 * whether that settled it, with the push the advance owes. The tick's forced push supersedes that
	 * push, except on the give-up path, which ends the tick before forcing one.
	 */
	private async recoveryAdvance(transactionCode: string, selfKey: string): Promise<RecoveryStep> {
		if (await this.settled(transactionCode, selfKey)) {
			return { stage: 'settled' }
		}
		const push = await this.advanceUnlocked(transactionCode)
		return { stage: (await this.settled(transactionCode, selfKey)) ? 'settled-now' : 'open', push }
	}

	/**
	 * Log a consensus-gate refusal that time can never lift (an expired code, a code inside the promise
	 * margin) once per (transaction, fact): the driver re-proposes the fact on every advance — each
	 * recovery tick and inbound delivery until give-up — and one line says all there is to say.
	 */
	private logRefusalOnce(liftRef: LiftRef, request: SignRequest, why: string): void {
		const key = `${liftRef.transactionCode}\u0000${factId(request.fact)}|${request.fact.key}`
		if (this.loggedRefusals.has(key)) {
			return
		}
		this.loggedRefusals.add(key)
		this.log('tallynet settlement: %s skipped on transaction %s — %s', request.fact.kind, liftRef.transactionCode, why)
	}

	private safeExpiry(code: string): number | undefined {
		try {
			return this.sessionCodes.expiresAt(code)
		} catch {
			return undefined
		}
	}

	private anyCodeExpired(liftRef: LiftRef, now: number): boolean {
		try {
			return this.sessionCodes.isExpired(liftRef.transactionCode, now) || this.sessionCodes.isExpired(liftRef.sessionCode, now)
		} catch {
			return true // a malformed code can never prove itself unexpired
		}
	}

	private clearRecoveryTimer(transactionCode: string): void {
		const handle = this.recoveryTimers.get(transactionCode)
		if (handle !== undefined) {
			this.clock.clearTimer(handle)
			this.recoveryTimers.delete(transactionCode)
		}
	}

	private clearRecoveryState(transactionCode: string): void {
		this.clearRecoveryTimer(transactionCode)
		this.recoveryBackoff.delete(transactionCode)
		this.recoveryAttempts.delete(transactionCode)
	}

	/** Cancel every driver-deadline timer armed for one lift (keys `tx\0tag`). */
	private clearDriverTimers(transactionCode: string): void {
		const prefix = `${transactionCode}\u0000`
		for (const [key, handle] of this.driverTimers) {
			if (key.startsWith(prefix)) {
				this.clock.clearTimer(handle)
				this.driverTimers.delete(key)
			}
		}
	}

	/** Drop one lift's entries (keys `tx\0…`) from the process-memory dedup sets. */
	private forgetDedup(transactionCode: string): void {
		const prefix = `${transactionCode}\u0000`
		for (const seen of [this.offeredHumanSteps, this.tracedConflicts, this.loggedRefusals]) {
			for (const key of seen) {
				if (key.startsWith(prefix)) {
					seen.delete(key)
				}
			}
		}
	}

	/** Our own links split by direction, sorted by nonce — `TrxParticipant.ourLinks` over the LiftRef. `linkId` stays absent: settlement holds no nonce→linkId map. */
	private ourLinks(liftRef: LiftRef, selfKey: string): { inLinks: OurLink<TTerms>[]; outLinks: OurLink<TTerms>[] } {
		const inLinks: OurLink<TTerms>[] = []
		const outLinks: OurLink<TTerms>[] = []
		const entries = Object.entries(liftRef.topology.links).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		for (const [nonce, link] of entries) {
			if (link.target === selfKey) {
				inLinks.push({ nonce, source: link.source, target: link.target, intents: link.intents as Record<string, TTerms> })
			}
			if (link.source === selfKey) {
				outLinks.push({ nonce, source: link.source, target: link.target, intents: link.intents as Record<string, TTerms> })
			}
		}
		return { inLinks, outLinks }
	}

	/* ── membership / plumbing ──────────────────────────────────────────────────────────── */

	/**
	 * The key a fact's signer must verify against — `routine` only: the member's own topology key
	 * (member identifiers ARE keys, so a non-member resolves to nothing and its fact is dropped). A
	 * `high` key resolves to nothing here, whatever key the fact claims: the partner's check runs in
	 * `admitHigh` through the asynchronous {@link PersonKeyCheck}, and every reader counts the partner's
	 * confirmation instead.
	 */
	private keyResolver(liftRef: LiftRef): KeyResolver {
		return (member, keyClass) => {
			if (keyClass === 'high') {
				return undefined
			}
			const entry = liftRef.topology.members.find((m) => m.address.key === member)
			return entry?.address.key
		}
	}

	/** Reachable peers: every member with a `physical` address, plus the far end of each of our links. */
	private reachablePeers(liftRef: LiftRef, selfKey: string | undefined): Address[] {
		const members = liftRef.topology.members
		const byKey = new Map<string, Address>()
		for (const member of members) {
			if (member.address.key !== selfKey && member.physical) {
				byKey.set(member.address.key, member.address)
			}
		}
		for (const link of Object.values(liftRef.topology.links)) {
			if (link.source !== selfKey && link.target !== selfKey) {
				continue
			}
			const otherKey = link.source === selfKey ? link.target : link.source
			if (otherKey === selfKey) {
				continue
			}
			const member = members.find((m) => m.address.key === otherKey)
			if (member) {
				byKey.set(otherKey, member.address)
			}
		}
		return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
	}

	private emitPushed(delivery: FactDelivery, to: string, ok: boolean): void {
		this.traceSink({
			...this.traceBase(delivery.liftRef),
			type: 'facts-pushed',
			transactionCode: delivery.liftRef.transactionCode,
			to,
			factCount: delivery.facts.length,
			ok,
		})
	}

	private traceBase(liftRef: LiftRef): TraceBase {
		return { time: this.clock.now(), nodeId: this.nodeId, sessionCode: liftRef.sessionCode }
	}
}

/** What {@link SettlementNode} keeps of one incoming high fact: nothing, the fact, or the fact and our confirmation of it. */
type Admitted = [] | [kept: ProofFact] | [kept: ProofFact, confirmation: ProofFact]

/** The nonces of every link in `liftRef` joining members `a` and `b`, sorted — their shared tallies on this route. */
function linksJoining(liftRef: LiftRef, a: string, b: string): string[] {
	return Object.entries(liftRef.topology.links)
		.filter(([, link]) => (link.source === a && link.target === b) || (link.source === b && link.target === a))
		.map(([nonce]) => nonce)
		.sort()
}

/** Whether `fact` is `confirmer`'s confirmation of `statement` (same statement identity, `names` aside). */
function confirmsAs(fact: SignedFact, confirmer: string, statement: SignedFact): boolean {
	return fact.kind === VOUCH_KIND && fact.signer === confirmer && fact.confirms !== undefined
		&& fact.confirms.key === 'high' && factId(fact.confirms) === factId(statement)
}

/**
 * What we may send `peer` out of `facts`: every routine fact, plus our own member's raw high facts when
 * `peer` is one of our link partners — the only party that can confirm them. A raw high fact is never
 * relayed: past the partner it could only be checked by someone who holds no key to check it against.
 */
function shareableFor(liftRef: LiftRef, facts: readonly ProofFact[], selfKey: string | undefined, peer: string): ProofFact[] {
	const partner = selfKey !== undefined && linksJoining(liftRef, selfKey, peer).length > 0
	return facts.filter((pf) => pf.fact.key !== 'high' || (partner && pf.fact.signer === selfKey))
}

/**
 * The route's tallies as the evaluator reads them: each link by nonce, its giver and receiver, and its
 * position (0 = the payee's own tally).
 */
function tallyRefsOf(liftRef: LiftRef): TallyRef[] {
	const routeOrder = participantOrder(liftRef)
	const linkEntries = Object.entries(liftRef.topology.links)
	return linkEntries
		.map(([nonce, link]) => ({
			id: nonce,
			giver: link.source,
			receiver: link.target,
			position: linkEntries.length - 1 - routeOrder.indexOf(link.source),
		}))
		.sort((a, b) => a.position - b.position)
}

/** The participants' keys in route order, payer first. */
function participantOrder(liftRef: LiftRef): string[] {
	return liftRef.topology.members.filter((m) => m.types.includes(MemberTypes.participant)).map((m) => m.address.key)
}

/**
 * Whether two lift cores are the same immutable, signed core — exactly `TrxParticipant.coreEqual`:
 * `recordDigest` over face `'P'` covers the codes, method, voter set, rule set + values and
 * `linksRoot` (and a `LiftRef` is the exact `Pick` it takes), so equal cores hash equal.
 *
 * NOTE: the 'P' digest binds the VOTER set (votersRoot) and the settlement terms (linksRoot), but NOT
 * the participant array directly, so two deliveries could be core-equal yet carry different
 * participants. In production linksRoot binds the route legs' members (the Taleus layer computes it
 * over them), and each node is stored-ref-authoritative from first sight, so the first-seen topology
 * wins and later variants are never read — the `liftContext` builder can diverge between nodes ONLY on
 * a lift minted with `linksRoot === ''` (a generic TallyNet originator with no Taleus payload) AND
 * honest nodes first-seeing different participant arrays. If a design ever runs real lifts with an
 * empty linksRoot, bind the participant array into the core (or linksRoot) rather than relying on this.
 */
function coreEqual(a: LiftRef, b: LiftRef): boolean {
	return bytesEqual(recordDigest('P', a), recordDigest('P', b))
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) {
		return false
	}
	for (let index = 0; index < a.length; index++) {
		if (a[index] !== b[index]) {
			return false
		}
	}
	return true
}

/** Project the immutable {@link LiftRef} core from a freshly minted {@link TrxRecord} — the 7 signed fields, dropping `payload`/`promises`/`commits` (which never ride the stored core). */
function coreOf<TTerms, TPayload>(record: TrxRecord<TTerms, TPayload>): LiftRef {
	return {
		transactionCode: record.transactionCode,
		sessionCode: record.sessionCode,
		topology: record.topology,
		method: record.method,
		ruleSet: record.ruleSet,
		ruleSetValues: record.ruleSetValues,
		linksRoot: record.linksRoot,
	}
}

/**
 * The {@link ConstraintRoute} for a minted lift core: `routeLength` = the link count, `roleSizes` = the
 * participant count under role `participant` (members whose `types` include {@link MemberTypes.participant},
 * exactly as `mintRecord`/`liftContext` derive it). This re-runs the route-dependent value constraints that
 * acceptance deferred (`position(e)`, `routeLength`, `size(participant)`) now that the route is known.
 */
function constraintRouteFrom(liftRef: LiftRef): ConstraintRoute {
	const participantCount = liftRef.topology.members.filter((m) => m.types.includes(MemberTypes.participant)).length
	return { routeLength: Object.keys(liftRef.topology.links).length, roleSizes: { participant: participantCount } }
}
