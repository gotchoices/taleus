/**
 * The fact-driven settlement node: the per-node machinery that lets ANY rule set settle a stuck lift
 * by exchanging **signed facts** instead of bare record signatures. A consensus-face fact
 * (`promise`/`refuse`/`vote.commit`/`vote.void`) maps 1:1 to a record signature via `consensusFace`
 * — it signs the byte-identical `recordDigest` preimage — so facts are a superset of the existing
 * P/NP/C/NC record model, and a lift migrated mid-flight verifies under both readers.
 *
 * This ticket (13.86) builds the **structural** half: ingest-verify-merge-push of
 * {@link FactDelivery}s, the pull responder/requester, the {@link LiftContext} builder, and the
 * CID→driver lookup with its clean refusal. The **behavioural** half — the advance loop that decides
 * when to sign, the timers, and the outcome → per-tally value → release mapping — is ticket 13.862;
 * those paths are stubbed here and throw `not-yet-wired`, while ingest/merge/push are fully live.
 *
 * Design rules (mirroring `../consensus/participant.ts`, whose plumbing this generalizes):
 *   - **Everything converges.** The stored state is a fact SET merged by {@link mergeProofFacts}
 *     (commutative/associative/idempotent); the node adds no order-dependent state beyond the
 *     documented per-(transaction, tally) release lock (ticket 13.862's, in the store).
 *   - **A forged fact is dropped, never stored** — verified via `chitProofAuthentic` on ingest, so a
 *     forgery can never shadow a genuine fact or stall the merge. A high-keyed fact whose signer has
 *     no resolvable high key is `high-key-unresolved`: dropped + traced, never a throw.
 *   - **No driver ≠ no relay.** A node with no driver for the lift's rule-set CID signs nothing and
 *     holds no value, but still verifies, merges and relays facts, so a peer that does hold the
 *     driver is never blocked (trace: `driver-missing`).
 *   - **Per-transaction serialization is the host's.** As with `TrxParticipant.update`, ingest reads,
 *     merges, then saves across `await` points: a host must serialize deliveries per
 *     `transactionCode` (the in-memory test harness is single-threaded and the `VirtualClock` runs
 *     callbacks to completion, so it serializes naturally).
 */

import type { Clock } from '../clock.js'
import type { Verifier } from '../crypto.js'
import { noopTraceSink, safeTraceSink, type TraceBase, type TraceSink } from '../trace.js'
import { MemberTypes, type Address } from '../discovery/types.js'
import { recordDigest } from '../consensus/digest.js'
import type { Logger } from '../consensus/participant.js'
import { chitProofAuthentic, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import { mergeFacts, type KeyClass, type SignedFact } from '../ruleset/facts.js'
import type { LiftContext, TallyRef } from '../ruleset/evaluator.js'
import type { RuleSetResolver } from '../ruleset/resolver.js'
import type { ParamValue } from '../ruleset/model.js'
import type { Driver } from './driver.js'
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
 * The signer port — distinguishes the node's routine key from a high key a promise names. Key
 * custody itself is the host's, not TallyNet's: a hardware signer, a keychain, or a person-held
 * high key all sit behind this seam.
 */
export interface FactSigner {
	/**
	 * Sign the correct preimage for `fact` under `keyClass` (the byte-identical selector is
	 * `proofFactPreimage`, `../ruleset/chit-proof.js`) and return the `ProofFact`, or `undefined`
	 * when we hold no such key (e.g. a high key we don't custody). The node then drops the step
	 * cleanly and holds no value — NEVER throws.
	 */
	sign(liftRef: LiftRef, fact: SignedFact, keyClass: KeyClass): Promise<ProofFact | undefined>
}

/** Everything the settlement node is constructed with. Ports default where sensible; the rest is host-supplied. */
export interface SettlementNodeConfig<TTerms, TPayload> {
	/** Our own party: the base64url key that identifies our member in `topology.members`. */
	self: Address
	/** Signs the facts a driver proposes (ticket 13.862 calls it; the port is fixed here). */
	signer: FactSigner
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
	/** The CID→driver registry; a missing driver is the clean refusal (`./registry.ts`). */
	registry: DriverRegistry<TTerms, TPayload>
	/** Resolves a rule-set CID to its document — the `liftContext` builder needs the document itself. */
	resolver: RuleSetResolver
	/**
	 * This node's own `node`-scoped parameter values, merged over the record's signed
	 * `ruleSetValues` when building a `LiftContext` (node values are node-local, never signed).
	 */
	nodeParams?: Record<string, ParamValue | ParamValue[]>
	/**
	 * Resolve a member's HIGH key: the key that member's *promise named*. The promise→high binding is
	 * the engine's to build (`docs/integration.md` § What the engine must build); until then the
	 * default resolves nothing, so a high-keyed fact is `high-key-unresolved` — dropped + traced.
	 */
	resolveHighKey?: (member: string) => string | undefined
	/** Optional trace sink; wrapped so a throw can never break the engine. Default: no-op. */
	trace?: TraceSink
	/** Optional logger for drops, refusals and push failures. Default: no-op. */
	log?: Logger
}

export class SettlementNode<TTerms, TPayload> {
	private readonly self: Address
	private readonly signer: FactSigner
	private readonly verifier: Verifier
	private readonly store: SettlementStore
	private readonly updateFacts: UpdateFactsFunc
	private readonly fetchFacts: FetchFactsFunc
	private readonly clock: Clock
	private readonly registry: DriverRegistry<TTerms, TPayload>
	private readonly resolver: RuleSetResolver
	private readonly nodeParams: Record<string, ParamValue | ParamValue[]>
	private readonly resolveHighKey: (member: string) => string | undefined
	private readonly traceSink: TraceSink
	private readonly log: Logger

	constructor(config: SettlementNodeConfig<TTerms, TPayload>) {
		this.self = config.self
		this.signer = config.signer
		this.verifier = config.verifier
		this.store = config.store
		this.updateFacts = config.updateFacts
		this.fetchFacts = config.fetchFacts ?? (() => Promise.resolve(undefined))
		this.clock = config.clock
		this.registry = config.registry
		this.resolver = config.resolver
		this.nodeParams = config.nodeParams ?? {}
		this.resolveHighKey = config.resolveHighKey ?? (() => undefined)
		this.traceSink = safeTraceSink(config.trace ?? noopTraceSink)
		this.log = config.log ?? (() => {})
	}

	/* ── ingest / merge / push ──────────────────────────────────────────────────────────── */

	/**
	 * Ingest a delivery — built by us to start settling, or pushed by `from`. Verify each fact's
	 * authenticity (a forged fact is dropped, never stored), merge the survivors convergently into
	 * the store, and push the merged delivery to reachable peers. Returns our merged delivery.
	 *
	 * A delivery whose `liftRef` core differs from the stored one is dropped whole (`core-mismatch`,
	 * the byte-compare `TrxParticipant.coreEqual` uses): facts must bind to ONE immutable core.
	 */
	async ingest(delivery: FactDelivery, from?: Address): Promise<FactDelivery> {
		const transactionCode = delivery.liftRef.transactionCode
		const storedRef = await this.store.getLiftRef(transactionCode)
		// The stored core is authoritative from first sight (as the participant's stored record is):
		// verify against it, and refuse a delivery claiming a different core for the same code.
		const liftRef = storedRef ?? delivery.liftRef
		if (storedRef && !coreEqual(storedRef, delivery.liftRef)) {
			this.traceSink({ ...this.traceBase(storedRef), type: 'fact-rejected', transactionCode, reason: 'core-mismatch' })
			this.log('tallynet settlement: core-mismatch delivery for transaction %s dropped', transactionCode)
			return { liftRef, facts: await this.store.getFacts(transactionCode) }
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

		// Verify each incoming fact's authenticity in isolation (a singleton bundle per fact, so one
		// forgery drops only itself, never its honest neighbours).
		const resolveKey = this.keyResolver(liftRef)
		const verified: ProofFact[] = []
		for (const pf of delivery.facts) {
			const result = await chitProofAuthentic(this.verifier, liftRef, { chit: pf, proof: [] }, resolveKey)
			if (result.authentic) {
				verified.push(pf)
			} else {
				this.traceSink({ ...this.traceBase(liftRef), type: 'fact-rejected', transactionCode, reason: result.reason!, ...(result.signer ? { signer: result.signer } : {}) })
				this.log('tallynet settlement: fact rejected on transaction %s: %s', transactionCode, result.reason)
			}
		}

		// Read-merge-save (the TrxStore split); then prime the per-peer skip for the sender — it
		// already holds what it sent, so an unchanged merge needs no echo back.
		const prior = await this.store.getFacts(transactionCode)
		const merged = mergeProofFacts(prior, verified)
		await this.store.saveFacts(transactionCode, merged)
		if (from) {
			await this.store.savePeerDelivery(transactionCode, from.key, { liftRef, facts: mergeProofFacts(verified, []) })
		}

		const ours: FactDelivery = { liftRef, facts: merged }
		await this.push(ours)
		return ours
	}

	/**
	 * Push `delivery` to reachable peers: members with a dialable `physical` address, plus the member
	 * at the other end of each of our links. A peer whose last-pushed (or last-received-from) fact
	 * set equals what we would push is skipped. A failed push logs once and traces `ok: false`; it is
	 * not retried in-band (retry is ticket 13.862's recovery loop / the transport's concern).
	 */
	private async push(delivery: FactDelivery): Promise<void> {
		const transactionCode = delivery.liftRef.transactionCode
		for (const peer of this.reachablePeers(delivery.liftRef)) {
			const last = await this.store.getPeerDelivery(transactionCode, peer.key)
			if (last && sameProofFactSets(last.facts, delivery.facts)) {
				continue // unchanged since our last exchange with this peer — suppress the re-push
			}
			// Snapshot per push: the merged array we hand the transport/store must never alias one a
			// later merge replaces (the MemoryTrxStore peer-record NOTE). Facts themselves are immutable.
			const snapshot: FactDelivery = { liftRef: delivery.liftRef, facts: [...delivery.facts] }
			try {
				await this.updateFacts(snapshot, peer)
				await this.store.savePeerDelivery(transactionCode, peer.key, snapshot)
				this.emitPushed(snapshot, peer.key, true)
			} catch (error) {
				this.log('tallynet settlement: push to %s failed on transaction %s: %o', peer.key, transactionCode, error)
				this.emitPushed(snapshot, peer.key, false)
			}
		}
	}

	/* ── pull (record availability for facts) ───────────────────────────────────────────── */

	/**
	 * The pull responder: our current delivery for `transactionCode`, or `undefined` if we never saw
	 * it. Safe to serve anyone — every fact is self-authenticating (signature over a lift-bound
	 * preimage), so serving discloses only what the lift's members already published to the route.
	 */
	async serveFacts(transactionCode: string): Promise<FactDelivery | undefined> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return undefined
		}
		return { liftRef, facts: await this.store.getFacts(transactionCode) }
	}

	/**
	 * The pull requester: fetch each reachable peer's delivery for `transactionCode` and ingest the
	 * replies (each reply is verified + merged exactly like a push). A no-op when we never saw the
	 * lift (we would not know its peers) or when the host supplied no {@link FetchFactsFunc}.
	 */
	async pullFacts(transactionCode: string): Promise<void> {
		const liftRef = await this.store.getLiftRef(transactionCode)
		if (!liftRef) {
			return
		}
		for (const peer of this.reachablePeers(liftRef)) {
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
	 *   - `facts` = the stored facts' `SignedFact` projection, canonicalized via `mergeFacts`.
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
		const routeOrder = members.filter((m) => m.types.includes(MemberTypes.participant)).map((m) => m.address.key)
		const n = routeOrder.length
		if (n === 0) {
			return undefined // not a settleable lift (mintRecord never produces one)
		}
		const linkEntries = Object.entries(liftRef.topology.links)
		const circular = linkEntries.length === n
		const tallies: TallyRef[] = linkEntries
			.map(([nonce, link]) => ({
				id: nonce,
				giver: link.source,
				receiver: link.target,
				position: linkEntries.length - 1 - routeOrder.indexOf(link.source),
			}))
			.sort((a, b) => a.position - b.position)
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
		const stored = await this.store.getFacts(transactionCode)
		return {
			ruleSet,
			facts: mergeFacts(stored.map((pf) => pf.fact), []),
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

	/* ── the advance loop (ticket 13.862 — not wired here) ──────────────────────────────── */

	// TODO(13.862): the behavioural half — run the driver's `advance` over a DriverView, sign its
	// SignRequests via the FactSigner (surfacing `human: true` steps to a person, never auto-signing),
	// arm `timers` via the Clock, and map liftOutcome/tallyValue onto the store's per-tally release
	// (effect 'moves' → success, 'none'/'void' → failure, 'pending' → wait; release-once + the
	// late-veto lock). ONLY these paths throw; ingest/merge/push/pull above are fully live.

	/** TODO(13.862): run the driver's advance/sign/timer loop for `transactionCode`. */
	advance(_transactionCode: string): Promise<void> {
		void this.signer // the port is fixed at construction; 13.862's loop is its first caller
		throw new Error('SettlementNode.advance: not-yet-wired (ticket 13.862)')
	}

	/** TODO(13.862): read a tally's release state (the per-tally release mapping). */
	releaseState(_transactionCode: string, _tally: string): Promise<never> {
		throw new Error('SettlementNode.releaseState: not-yet-wired (ticket 13.862)')
	}

	/* ── membership / plumbing ──────────────────────────────────────────────────────────── */

	/**
	 * The key a fact's signer must verify against: `routine` → the member's own topology key (member
	 * identifiers ARE keys, so a non-member resolves to nothing and its fact is dropped); `high` →
	 * the injected {@link SettlementNodeConfig.resolveHighKey} port (default: unresolved).
	 */
	private keyResolver(liftRef: LiftRef): (member: string, keyClass: KeyClass) => string | undefined {
		return (member, keyClass) => {
			if (keyClass === 'high') {
				return this.resolveHighKey(member)
			}
			const entry = liftRef.topology.members.find((m) => m.address.key === member)
			return entry?.address.key
		}
	}

	/** Reachable peers: every member with a `physical` address, plus the far end of each of our links. */
	private reachablePeers(liftRef: LiftRef): Address[] {
		const members = liftRef.topology.members
		const byKey = new Map<string, Address>()
		for (const member of members) {
			if (member.address.key !== this.self.key && member.physical) {
				byKey.set(member.address.key, member.address)
			}
		}
		for (const link of Object.values(liftRef.topology.links)) {
			if (link.source !== this.self.key && link.target !== this.self.key) {
				continue
			}
			const otherKey = link.source === this.self.key ? link.target : link.source
			if (otherKey === this.self.key) {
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
		return { time: this.clock.now(), nodeId: this.self.key, sessionCode: liftRef.sessionCode }
	}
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
