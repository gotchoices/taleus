/**
 * The real {@link ConsensusEngine} (src/lift/commit.ts): a thin adapter over TallyNet's
 * {@link ConsensusNode}. It drives a live promise → commit → consensus run, mapping Taleus's
 * {@link LiftPlan}/{@link LiftRecord} onto TallyNet's `proceed` + settled {@link TrxRecord}, then back
 * into the resolved {@link LiftRecord} the commit half's `applyResolution` consumes. The adapter:
 *
 *   1. looks up the TallyNet {@link Plan} the discovery adapter retained for this lift
 *      (`discoveryAdapter.tallynetPlanFor(liftId)` → {@link StashedDiscovery}),
 *   2. selects the one candidate whose path nonces match the `LiftPlan`'s edge nonces (the cross-adapter
 *      hand-off — WRINKLE 2 of src/lift/discovery-adapter.ts),
 *   3. drives `node.proceed({ plan, query, payload })` (minting the real transaction code), then an
 *      injected `settle` seam to quiescence, and reads the settled commit/void outcome back,
 *   4. returns the settled {@link TrxRecord} itself as the **voter evidence** — the record's voter
 *      `C`/`NC` signatures ARE the Taleus settlement proof (`applyResolution` verifies the voter majority
 *      over the record digest + that each owned edge is in the voter-signed route).
 *
 * ── Two seams this slice still embodies (each retired by a downstream ticket) ──────────────────────
 *
 * SEAM 1 (RETIRED — tallynet-agent-voter-settlement) — the edge-signature bridge is gone. The adapter no
 *   longer re-derives per-edge referee signatures via an injected `SingleReferee`; the real node already
 *   produces voter `C`/`NC` signatures over the record digest, which are the settlement proof. The adapter
 *   reads the settled record back with `node.serveRecord(transactionCode)` and returns it as evidence.
 *
 * SEAM 2 — the settlement driver is injected (`settle`), because a single node never settles itself.
 *   `node.proceed` returns the SEEDED record (our own `P` signed, pushes scheduled) — not the settled
 *   one. Settlement diffuses across peers (the in-memory `VirtualClock`, or a real transport). So the
 *   adapter blocks on an injected `settle(transactionCode)` until the outcome is non-pending, then reads
 *   `node.outcome` + `node.serveRecord`. In-memory: `settle = () => net.clock.runUntilIdle()`.
 *
 * SEAM 3 — who owns the value hold is unchanged (the double-write trap). `LiftCommit.commit` already
 *   pledges every owned edge (`pledgeEdge`) BEFORE calling `resolve`, so the originator node's own
 *   `TrxParticipantResource.promise` is a lightweight NO-OP hold (the authoritative Taleus hold is the
 *   unchanged `LiftCommit` pledge) — otherwise a real hold would double-pledge the same `liftId`.
 */

import { randomBytes } from '@optimystic/quereus-plugin-crypto'
import { ConsensusNode, linksRoot, type Plan, type TrxRecord } from 'tallynet'

import type { ConsensusEngine, LiftRecord, Logger, RecordEdge } from './commit.js'
import type { StashedDiscovery } from './discovery-adapter.js'
import type { WireTerms } from './lift-wire-terms.js'
import type { LiftPlan } from './terms.js'

/**
 * The opaque Taleus value that rides inside a TallyNet {@link TrxRecord} (its `payload`, covered by the
 * record digest). Every field is JSON / DAG-CBOR safe: {@link RecordEdge.units} is already a decimal
 * string, so a route whose units exceed `Number.MAX_SAFE_INTEGER` round-trips without precision loss. It
 * carries NEITHER `sessionCode`/`transactionCode` (they are `TrxRecord` top-level) NOR `decision`/`evidence`
 * (resolution-only, absent at mint).
 */
export interface TrxPayload {
	/** The route's per-edge pledge terms (`units` decimal-string-encoded), correlated by nonce. */
	edges: RecordEdge[]
}

/** Everything the consensus adapter is constructed with (session-scoped, per originator node). */
export interface TallynetConsensusAdapterDeps {
	/**
	 * The originator's OWN consensus node. In-memory tests pull it from the harness
	 * (`net.consensusNode(name)`); production builds it from the same deps `InMemoryNetwork.buildConsensusNode`
	 * uses, with a no-op hold (SEAM 3). Its `TPayload` is {@link TrxPayload}, matching the stashed plan's.
	 *
	 * NOTE: no production `ConsensusNode` builder exists in taleus-core yet (only the `tallynet/testing`
	 * harness builds one). When that builder is created, its `resource` is `VoterPolicy.resource(noOpHold)`
	 * (`src/lift/voter-policy.ts`) — the host voter-set gate that signs `NP` on a refused set. That is the
	 * one voter-policy seam still unwired in production; the discovery half is wired on the adapter
	 * (`discovery-adapter.ts` hooks + `scorePlan`), and the resource is proven by injecting it through the
	 * harness `resourceFor` (`voter-policy.test.ts`).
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
	private readonly log: Logger

	constructor(deps: TallynetConsensusAdapterDeps) {
		this.node = deps.node
		this.planLookup = deps.planLookup
		this.settle = deps.settle
		this.log = deps.log ?? ((): void => {})
	}

	/**
	 * Run the real promise → commit → consensus flow for one route and return the resolved
	 * {@link LiftRecord} `applyResolution` consumes. `plan` is REQUIRED for the real adapter (the
	 * `LiftRecord` carries no `liftId`, and its `transactionCode` is a placeholder — `proceed` mints the
	 * real one); the scripted double ignores it. The adapter: looks up the retained TallyNet plan by
	 * `plan.liftId`, selects the candidate whose path nonces match `plan.edges`, drives `proceed` + `settle`,
	 * reads the outcome, and returns the settled voter record as evidence.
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

		// Mint a per-edge random salt (≥128 bits, canonical base64url) for any edge that does not already carry
		// one (absent or empty), then compute the record's `linksRoot` (the set commitment over the legs'
		// settlement terms, each salted). `linksRoot` base64url-DECODES each leaf salt, so a missing/empty salt
		// must be replaced — never passed through. The salted payload travels end-to-end, so the owning strand
		// later holds its leaf's salt to disclose it against the voter-signed root (Approach A — TallyNet binds
		// `linksRoot` opaquely).
		const payload: TrxPayload = {
			edges: record.edges.map((edge) => ({ ...edge, salt: edge.salt ? edge.salt : (randomBytes(128, 'base64url') as string) })),
		}
		const root = linksRoot(
			payload.edges.map((e) => ({ nonce: e.nonce, terms: { issuer: e.issuer, units: e.units, date: e.date, expiry: e.expiry }, salt: e.salt })),
		)
		const minted = await this.proceed(tallynetPlan, stash.query.sessionCode, payload, root, stash)
		const transactionCode = minted.transactionCode

		await this.settle(transactionCode)
		const outcome = await this.node.outcome(transactionCode)
		const decision = this.decisionFor(outcome, transactionCode)

		const evidence = await this.node.serveRecord(transactionCode)
		if (evidence === undefined) {
			throw new Error(`TallynetConsensusAdapter: no settled record for transaction ${transactionCode} after settle (the node holds no record to prove the voter majority)`)
		}
		return {
			...record,
			transactionCode, // the REAL minted code, not the input placeholder (applyResolution keys off per-edge liftId)
			decision,
			evidence, // the settled voter record — the C/NC signatures over its digest ARE the settlement proof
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
		linksRootValue: string,
		stash: StashedDiscovery<TrxPayload>,
	): Promise<TrxRecord<WireTerms, TrxPayload>> {
		if (sessionCode !== stash.sessionCode) {
			// Defensive: the stash's query.sessionCode IS the minted code the node's nonce map is keyed by.
			this.log('tallynet consensus adapter: stash query/session code mismatch for session %s', stash.sessionCode)
		}
		try {
			return await this.node.proceed({ plan, query: stash.query, payload, linksRoot: linksRootValue })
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
}

/** Whether two nonce sequences are equal element-for-element, in order. */
function nonceSeqEqual(a: readonly string[], b: readonly string[]): boolean {
	if (a.length !== b.length) {
		return false
	}
	return a.every((nonce, index) => nonce === b[index])
}
