/**
 * The real {@link ConsensusEngine} (src/lift/commit.ts): a thin adapter over TallyNet's
 * {@link ConsensusNode}. It replaces the scripted {@link ScriptedConsensusEngine} double with a live
 * promise → commit → consensus run, mapping Taleus's {@link LiftPlan}/{@link LiftRecord} onto TallyNet's
 * `proceed` + settled {@link TrxRecord}, then back into the resolved {@link LiftRecord} the commit half's
 * `applyResolution` already consumes. The adapter:
 *
 *   1. looks up the TallyNet {@link Plan} the discovery adapter retained for this lift
 *      (`discoveryAdapter.tallynetPlanFor(liftId)` → {@link StashedDiscovery}),
 *   2. selects the one candidate whose path nonces match the `LiftPlan`'s edge nonces (the cross-adapter
 *      hand-off — WRINKLE 2 of src/lift/discovery-adapter.ts),
 *   3. drives `node.proceed({ plan, query, payload })` (minting the real transaction code), then an
 *      injected `settle` seam to quiescence, and reads the settled commit/void outcome back,
 *   4. produces the per-edge `edgeSignatures` the Taleus schema settles on via an injected
 *      {@link SingleReferee}, **gated by the real TallyNet outcome**, and returns the mapped
 *      {@link LiftRecord}.
 *
 * The `ConsensusEngine` port interface stays satisfiable by the scripted double, so `commit.test.ts`
 * stays green (its `resolve` just ignores the new optional `plan` arg).
 *
 * ── Three seams this slice embodies (each retired by a downstream ticket) ──────────────────────────
 *
 * SEAM 1 — the edge-signature bridge is test-scoped (tallynet-agent-voter-settlement replaces it).
 *   TallyNet's real consensus produces voter `C`/`NC` signatures over the record digest — NOT the
 *   per-edge Taleus settlement signatures `applyResolution` verifies against each strand's `cid`. So the
 *   real node drives the DECISION + liveness; THEN this adapter re-derives `record.edgeSignatures` +
 *   `recordSignature` via an injected {@link SingleReferee} (reference default: the originator's own
 *   agent), gated by the real outcome. The referee needs each edge's `cid` — supplied by an injected
 *   {@link TallynetConsensusAdapterDeps.cidFor}. The next ticket deletes this bridge and attaches real
 *   per-edge/voter signatures through the commit-attachment seam (`TrxParticipantResource.resolveAttachment`).
 *
 * SEAM 2 — the settlement driver is injected (`settle`), because a single node never settles itself.
 *   `node.proceed` returns the SEEDED record (our own `P` signed, pushes scheduled) — not the settled
 *   one. Settlement diffuses across peers (the in-memory `VirtualClock`, or a real transport). So the
 *   adapter blocks on an injected `settle(transactionCode)` until the outcome is non-pending, then reads
 *   `node.outcome`. In-memory: `settle = () => net.clock.runUntilIdle()`. The e2e ticket
 *   (`tallynet-lift-e2e-tests`) leans on this seam either way.
 *
 * SEAM 3 — who owns the value hold is unchanged this slice (the double-write trap).
 *   `LiftCommit.commit` already pledges every owned edge (`pledgeEdge`) BEFORE calling `resolve`, so the
 *   originator node's own `TrxParticipantResource.promise` must be a lightweight NO-OP hold this slice
 *   (the authoritative Taleus hold is the unchanged `LiftCommit` pledge) — otherwise a real hold would
 *   double-pledge the same `liftId`. The in-memory `cooperativeResource` is exactly this no-op shape.
 *   The voter-settlement ticket reworks who owns the hold.
 */

import { ConsensusNode, type Plan, type TrxRecord } from 'tallynet'

import type { ConsensusEngine, LiftRecord, Logger, RecordEdge } from './commit.js'
import { digest } from './digest.js'
import type { StashedDiscovery } from './discovery-adapter.js'
import type { WireTerms } from './lift-wire-terms.js'
import { SingleReferee, type RefereeEdge } from './referee.js'
import type { LiftPlan } from './terms.js'

/**
 * The opaque Taleus value that rides inside a TallyNet {@link TrxRecord} (its `payload`, covered by the
 * record digest). Every field is JSON / DAG-CBOR safe: {@link RecordEdge.units} is already a decimal
 * string, so a route whose units exceed `Number.MAX_SAFE_INTEGER` round-trips without precision loss. It
 * carries NEITHER `sessionCode`/`transactionCode` (they are `TrxRecord` top-level) NOR
 * `decision`/`recordSignature`/`edgeSignatures` (resolution-only, absent at mint).
 */
export interface TrxPayload {
	/** The agreed referee's public key text — every edge signature verifies against THIS. */
	refereeKey: string
	/** The route's per-edge pledge terms (`units` decimal-string-encoded). */
	edges: RecordEdge[]
}

/** Everything the consensus adapter is constructed with (session-scoped, per originator node). */
export interface TallynetConsensusAdapterDeps {
	/**
	 * The originator's OWN consensus node. In-memory tests pull it from the harness
	 * (`net.consensusNode(name)`); production builds it from the same deps `InMemoryNetwork.buildConsensusNode`
	 * uses, with a no-op hold (SEAM 3). Its `TPayload` is {@link TrxPayload}, matching the stashed plan's.
	 */
	node: ConsensusNode<WireTerms, TrxPayload>
	/**
	 * The retained TallyNet hand-off for a `liftId`, backed by the discovery adapter's
	 * `tallynetPlanFor(liftId)`. Passed as a function (not the whole adapter) to keep the coupling minimal.
	 */
	planLookup: (liftId: string) => StashedDiscovery<TrxPayload> | undefined
	/**
	 * Block until `transactionCode`'s outcome is non-pending (SEAM 2). In-memory:
	 * `() => net.clock.runUntilIdle()`; production awaits real network settlement.
	 */
	settle: (transactionCode: string) => Promise<void>
	/**
	 * The edge-signature bridge (SEAM 1). Reference default: the originator's own agent. Produces the
	 * per-edge `edgeSignatures` gated on the real outcome.
	 */
	referee: SingleReferee
	/**
	 * Each edge's tally `cid`, which the referee bridge needs to reconstruct the per-edge settlement
	 * digest. The originator legitimately knows its OWN edges' cids; for a test, the test supplies the map
	 * (exactly as `buildRoute` / `ScriptedConsensusEngine` do). Retired with SEAM 1.
	 */
	cidFor: (liftId: string) => string
	/** Structured logger for the deferred timeout-vs-void case; never swallows. Default: no-op. */
	log?: Logger
}

/**
 * A {@link ConsensusEngine} over a TallyNet {@link ConsensusNode}. Construct one per originator node,
 * session-scoped; `resolve` is called once per lift by {@link LiftCommit.commit}.
 */
export class TallynetConsensusAdapter implements ConsensusEngine {
	private readonly node: ConsensusNode<WireTerms, TrxPayload>
	private readonly planLookup: (liftId: string) => StashedDiscovery<TrxPayload> | undefined
	private readonly settle: (transactionCode: string) => Promise<void>
	private readonly referee: SingleReferee
	private readonly cidFor: (liftId: string) => string
	private readonly log: Logger

	constructor(deps: TallynetConsensusAdapterDeps) {
		this.node = deps.node
		this.planLookup = deps.planLookup
		this.settle = deps.settle
		this.referee = deps.referee
		this.cidFor = deps.cidFor
		this.log = deps.log ?? ((): void => {})
	}

	/**
	 * Run the real promise → commit → consensus flow for one route and return the resolved
	 * {@link LiftRecord} `applyResolution` consumes. `plan` is REQUIRED for the real adapter (the
	 * `LiftRecord` carries no `liftId`, and its `transactionCode` is a placeholder — `proceed` mints the
	 * real one); the scripted double ignores it. The adapter: looks up the retained TallyNet plan by
	 * `plan.liftId`, selects the candidate whose path nonces match `plan.edges`, drives `proceed` + `settle`,
	 * reads the outcome, and bridges the per-edge `edgeSignatures` gated on it.
	 */
	async resolve(record: LiftRecord, plan?: LiftPlan): Promise<LiftRecord> {
		if (plan === undefined) {
			throw new Error('TallynetConsensusAdapter.resolve: the real consensus engine needs the LiftPlan (the LiftRecord carries no liftId)')
		}
		const stash = this.planLookup(plan.liftId)
		if (stash === undefined) {
			throw new Error(`TallynetConsensusAdapter: no retained TallyNet plan for lift ${plan.liftId} (discovery did not run, or its stash expired)`)
		}
		const tallynetPlan = this.selectPlan(stash, plan)

		const payload: TrxPayload = { refereeKey: record.refereeKey, edges: record.edges }
		const minted = await this.proceed(tallynetPlan, stash.query.sessionCode, payload, stash)
		const transactionCode = minted.transactionCode

		await this.settle(transactionCode)
		const outcome = await this.node.outcome(transactionCode)

		const decision = this.decisionFor(outcome, transactionCode)
		const resolution = this.bridgeSignatures(record, decision, minted)
		return {
			...record,
			transactionCode, // the REAL minted code, not the input placeholder (observability — applyResolution keys off per-edge liftId)
			decision: resolution.decision,
			recordSignature: resolution.recordSignature,
			edgeSignatures: resolution.edgeSignatures,
		}
	}

	/**
	 * Select the stashed TallyNet {@link Plan} whose path nonce sequence equals the `LiftPlan`'s edge nonce
	 * sequence (order-aligned — both adapters preserve path order). The `LiftRecord`/`LiftPlan` carries no
	 * `CandidateRoute`, so the match is by NONCE, not by reference (D2 of the ticket).
	 */
	private selectPlan(stash: StashedDiscovery<TrxPayload>, plan: LiftPlan): Plan<WireTerms, TrxPayload> {
		const want = plan.edges.map((edge) => edge.nonce)
		const match = stash.candidates.find((entry) => nonceSeqEqual(entry.plan.path.map((link) => link.nonce), want))
		if (match === undefined) {
			throw new Error(`TallynetConsensusAdapter: no stashed candidate's path matches the selected route's nonces for lift ${plan.liftId}`)
		}
		return match.plan
	}

	/**
	 * Mint + seed the record via `node.proceed`, driving the search from the STASH's `query` (which carries
	 * the real minted session code and method) — never from `plan.sessionCode`, the unused correlation id
	 * (WRINKLE 1 hand-off). A payload TallyNet cannot canonically encode (a raw `bigint`, a `Date`) throws
	 * out of `proceed` → `update`'s `CoreEncodable` rule; surface it as a clear adapter-level error.
	 */
	private async proceed(
		plan: Plan<WireTerms, TrxPayload>,
		sessionCode: string,
		payload: TrxPayload,
		stash: StashedDiscovery<TrxPayload>,
	): Promise<TrxRecord<WireTerms, TrxPayload>> {
		if (sessionCode !== stash.sessionCode) {
			// Defensive: the stash's query.sessionCode IS the minted code the node's nonce map is keyed by.
			this.log('tallynet consensus adapter: stash query/session code mismatch for session %s', stash.sessionCode)
		}
		try {
			return await this.node.proceed({ plan, query: stash.query, payload })
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error)
			throw new Error(`TallynetConsensusAdapter: proceed failed (payload not canonically encodable, or an invalid plan): ${message}`, { cause: error })
		}
	}

	/**
	 * Map the settled TallyNet outcome to a Taleus decision. A still-`pending` outcome after `settle` is a
	 * genuine stall (a dropped push, no voter majority reached); this slice maps it to a `void` and logs it.
	 * Distinguishing a timeout void from a plain void (so `LiftCommit`'s `timedOut` seam can route it to the
	 * `timedout` journal state) is deferred to `tallynet-lift-e2e-tests`.
	 */
	private decisionFor(outcome: 'commit' | 'void' | 'pending', transactionCode: string): 'commit' | 'void' {
		if (outcome === 'pending') {
			this.log('tallynet consensus adapter: transaction %s still pending after settle — mapping to void (timeout-vs-void deferred to tallynet-lift-e2e-tests)', transactionCode)
			return 'void'
		}
		return outcome
	}

	/**
	 * The edge-signature bridge (SEAM 1): produce the per-edge `edgeSignatures` + the record (liveness)
	 * signature the Taleus schema settles on, via the injected {@link SingleReferee}, GATED on the real
	 * TallyNet outcome. Each `record.edges[]` maps to a {@link RefereeEdge} with its own tally `cid`. The
	 * TallyNet record-commit preimage is unbound on the Taleus side this slice, so any deterministic digest
	 * serves the referee's liveness signature (the per-edge digests are the settlement proof) — derive it
	 * from the settled record's own codes.
	 */
	private bridgeSignatures(record: LiftRecord, decision: 'commit' | 'void', minted: { transactionCode: string; sessionCode: string }) {
		const edges: RefereeEdge[] = record.edges.map((edge) => ({
			cid: this.cidFor(edge.liftId),
			liftId: edge.liftId,
			refereeKey: record.refereeKey,
			issuer: edge.issuer,
			units: BigInt(edge.units),
			date: edge.date,
			expiry: edge.expiry,
		}))
		const recordDigest = digest([minted.transactionCode, minted.sessionCode])
		return decision === 'commit' ? this.referee.commit(recordDigest, edges) : this.referee.void(recordDigest, edges)
	}
}

/** Whether two nonce sequences are equal element-for-element, in order. */
function nonceSeqEqual(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) {
		return false
	}
	return a.every((nonce, index) => nonce === b[index])
}
