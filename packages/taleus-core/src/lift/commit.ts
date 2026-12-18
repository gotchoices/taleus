/**
 * The **commit half** of the lift agent (see docs/architecture.md § Tally settlement — voters sign
 * the record once, and the commit seam). It consumes the selected `LiftPlan` from discovery
 * (src/lift/agent.ts) and runs TallyNet's promise → commit → consensus flow, writing the pledge /
 * finalize / void rows the tally schema (schema/draft1.qsql) enforces:
 *
 *   - **Pledge** — for each edge THIS party owns, an issuer-signed `PendingLift` row. It reserves
 *     capacity (counted in `ReservedBalance` and `LiftLading`) but does not move the settled balance;
 *     it settles only when the lift's voters commit, or is released on void.
 *   - **Settle (commit)** — when a deciding majority of the record's voter set signed `C` over
 *     TallyNet's record digest, finalize the edge (moving the reserved delta into the settled
 *     balance). No per-edge referee signature is copied: the voter evidence IS the settlement proof.
 *   - **Settle (void)** — on a voter `NC` majority (an abort or a deadline void), write `LiftVoid`,
 *     releasing the reservation with no settled row.
 *
 * ── Voter-majority settlement (this is decision 2 of the bind-and-settle plan) ─────────────────
 * A lift settles on a strict majority of its **voter set** (`V` members), per the record's consensus
 * method + threshold (`ConsensusMethod`, default `distinct-voter` 1/2). Each strand settles its edge
 * by verifying, with NO per-edge signature:
 *   - **(a)** a deciding majority of the record's voter set signed `C` (commit) / `NC` (void) over
 *     TallyNet's record digest (`recordDigest`, the canonical framed preimage); {@link verifyVoterMajority};
 *   - **(b)** the record's `topology.links[nonce]` contains this edge (the strand recomputes its own
 *     nonce from `sessionCode` + its `linkId`) with matching settlement terms; {@link edgeInRecord};
 *   - **(c)** host policy accepts the record's `ruleSet` CID with its `ruleSetValues`
 *     (`LiftRuleSetPolicy.accepts`).
 *
 * ── Per-edge LiftId ───────────────────────────────────────────────────────────────────────────
 * NOTE: each route edge carries its OWN `LiftId` (the strand's `PendingLift.LiftId` PK). The whole
 * lift is correlated by the TallyNet `transactionCode` and the originator's `LiftJournal` row; the
 * per-edge pledge ids live only on the strands and in the record payload.
 *
 * ── Ports (TallyNet + Quereus are both injected) ──────────────────────────────────────────────
 * NOTE: there is no live Quereus runner yet, so — as discovery/transport do — the TallyNet consensus
 * and the per-edge strand are injected ports (`ConsensusEngine`, `EdgeStrand`). Production backs
 * `EdgeStrand` with Quereus writes against a tally strand and `ConsensusEngine` with TallyNet's
 * cluster consensus; tests back them with the in-memory, schema-emulating doubles in
 * src/lift/test-harness.ts.
 */

import { verify } from '../crypto/index.js'
import {
	canonicalEdgeLeaf,
	equivocationRule,
	makeNonce,
	MemberTypes,
	nobleHasher,
	recordDigest,
	setDisclose,
	settlesUnder,
	valuesRoot,
	votersRoot,
	type DependentMember,
	type LinkLeaf,
	type SaltedLeaf,
	type TrxRecord,
} from 'tallynet'

import { fromText, liftTermsDigest, toText, type LiftEdgeTerms } from './digest.js'
import type { JournalEdge, OriginatorState } from './agent.js'
import { defaultLiftRuleSetPolicy, type LiftRuleSetPolicy } from './contract-policy.js'
import { recordDisputeSafely, type DisputeRecorder } from './dispute.js'
import type { LiftPlan } from './terms.js'

/* ── Per-edge strand port (Quereus PendingLift / Ledger / LiftVoid) ──────────── */

/** An issuer-signed pledge row, as `PendingLift` (schema/draft1.qsql) stores it. */
export interface PledgeRow {
	liftId: string
	issuer: 'S' | 'F'
	units: bigint
	date: string
	expiry: string
	/** The issuing party's authorized `PartyKey` text. */
	signerKey: string
	/** Issuer signature (text) over `digest(Cid, LiftId, Issuer, Units, Date, Expiry)` (the pledge digest). */
	signature: string
}

/** Whether a lift's pledge/resolution rows exist on this strand — the idempotency + rebuild signal. */
export interface EdgeStatus {
	pledged: boolean
	finalized: boolean
	voided: boolean
}

/**
 * One tally strand as the commit half writes it. Backed in production by Quereus inserts/reads against
 * the strand's `PendingLift` / `Ledger` / `LiftVoid` tables; the strand's own schema constraints are
 * the authoritative gate (reserved credit, single finalize, finalize/void exclusion, balance chaining)
 * — this port never re-implements them, it surfaces the insert and reports what committed. A finalize
 * / void carries the settled voter evidence the strand verifies (checks (a)+(b)), NOT a referee signature.
 */
export interface EdgeStrand {
	/** The tally CID (`TallyCore.Cid`) — the per-strand value every digest on this edge binds. */
	readonly cid: string
	/** This edge's real tally link id — the strand recomputes its own per-session nonce from it (check (b)). */
	readonly linkId: string
	/** Insert the `PendingLift` pledge (schema gates it against reserved credit). */
	pledge(row: PledgeRow): Promise<void>
	/** Finalize this edge from the settled voter evidence (verifies the commit majority + that this edge is in the route). */
	finalize(liftId: string, evidence: VoterEvidence): Promise<void>
	/** Void this edge from the settled voter evidence (verifies the void majority + that this edge is in the route). */
	void(liftId: string, evidence: VoterEvidence): Promise<void>
	/** Read pledge/finalize/void existence for a lift (idempotent ingest + crash-restart rebuild). */
	status(liftId: string): Promise<EdgeStatus>
}

/** The issuer's signing seam: its authorized key text + a signer over a digest (keychain-backed in prod). */
export interface EdgeSigner {
	signerKey: string
	sign(digest: Uint8Array): Uint8Array
}

/* ── The TallyNet transaction record (Taleus payload; opaque to TallyNet) ───────── */

/** One edge in the transaction record. Carries NO `cid` — that stays private to each strand. */
export interface RecordEdge {
	/** Per-edge pledge id (this edge's `PendingLift.LiftId`). */
	liftId: string
	/** Anonymized tally id (graph privacy): `makeNonce(sessionCode, linkId)`. */
	nonce: string
	issuer: 'S' | 'F'
	/** Decimal-encoded units (JSON/DAG-CBOR safe). */
	units: string
	date: string
	expiry: string
	/**
	 * Per-leg salt (≥128 bits, base64url) that lets this edge's owning strand later disclose its own
	 * `linksRoot` leaf. Minted by the originator (the consensus adapter in production, a deterministic
	 * value in fixtures), carried on the record, and folded into `linksRoot` alongside the settlement
	 * terms. Ignored by {@link edgeInRecord}, which matches on nonce + issuer/units/date/expiry.
	 *
	 * NOTE: must be CANONICAL base64url — `linksRoot` (commitments.ts `setCommit`) base64url-DECODES each
	 * leaf salt, so a non-base64url string (e.g. `salt-${linkId}`) THROWS. The adapter mints a valid salt
	 * for any absent/empty one; set this from `randomBytes(..,'base64url')` or `makeNonce(...)`, never a
	 * plain label. (An empty `''` is the "not yet salted — the adapter will mint" sentinel.)
	 */
	salt: string
}

/**
 * The settled TallyNet voter record a strand verifies to finalize/void its edge (checks (a)+(b)). It is
 * the real tallynet {@link TrxRecord} carrying the Taleus edge payload — the voter `C`/`NC` signatures in
 * `commits`, the promise set, the topology, the method, and the rule set CID + parameter values. Aliased
 * structurally (not re-imported from the consensus adapter) so `commit.ts` stays dependency-light; the
 * adapter's `TrxRecord<WireTerms, TrxPayload>` widens to it for free.
 */
export type VoterEvidence = TrxRecord<unknown, { edges: RecordEdge[] }>

/**
 * The Taleus payload that rides inside a TallyNet record. Correlation fields plus the unresolved edge
 * list; `decision`/`evidence` are absent until the lift's voters settle it.
 */
export interface LiftRecord {
	sessionCode: string
	transactionCode: string
	edges: RecordEdge[]
	/** Settled outcome — absent until resolved. */
	decision?: 'commit' | 'void'
	/** The settled voter record (checks (a)+(b)+(c) read from it) — absent until resolved. */
	evidence?: VoterEvidence
}

/* ── An edge this party owns (pledges + settles) ─────────────────────────────── */

/** A route edge this party holds: the strand to write, its real link id, plus this edge's pledge terms. */
export interface OwnedEdge {
	liftId: string
	/** Real tally link id (from `RouteEdge.linkId`) — the owner recomputes the record nonce from it (check (b)). */
	linkId: string
	strand: EdgeStrand
	issuer: 'S' | 'F'
	units: bigint
	date: string
	expiry: string
}

/** Build the schema `LiftEdgeTerms` for an owned edge from its strand cid + pledge fields. */
function ownedTerms(edge: OwnedEdge): LiftEdgeTerms {
	return {
		cid: edge.strand.cid,
		liftId: edge.liftId,
		issuer: edge.issuer,
		units: edge.units,
		date: edge.date,
		expiry: edge.expiry,
	}
}

/* ── Pledge ──────────────────────────────────────────────────────────────────── */

/**
 * Build the issuer-signed `PendingLift` pledge row for one owned edge (the row {@link pledgeEdge} writes).
 * The issuer signs the lift-terms (pledge) digest with its own authorized key. The frozen, inert
 * `PendingLift.RefereeKey` column is NOT carried here (it is in no digest); a production strand writes
 * null or an anchor into it when it maps this row onto the Quereus insert. Shared by the local pledge
 * path and the deadbeat-finalise carrier below.
 */
export function buildPledgeRow(edge: OwnedEdge, signer: EdgeSigner): PledgeRow {
	return {
		liftId: edge.liftId,
		issuer: edge.issuer,
		units: edge.units,
		date: edge.date,
		expiry: edge.expiry,
		signerKey: signer.signerKey,
		signature: toText(signer.sign(liftTermsDigest(ownedTerms(edge)))),
	}
}

/**
 * Write the issuer-signed `PendingLift` pledge for one owned edge. A pledge insert that fails throws,
 * which the caller treats as a failed promise, never a stranded pledge.
 */
export async function pledgeEdge(edge: OwnedEdge, signer: EdgeSigner): Promise<void> {
	await edge.strand.pledge(buildPledgeRow(edge, signer))
}

/* ── Deadbeat-finalise pledge carrier (principle 3: "promised means resolvable") ──────────── */

/**
 * The issuer-signed pledge as it rides a phase-1 promise `Signature.attachment` (docs/design.md § Record
 * availability, principle 3), DAG-CBOR-safe. A node issuing more than one edge carries one pledge per edge.
 * TallyNet never inspects it — the promise set drops each `attachment` before hashing (tallynet's
 * `consensus/digest.ts`), so carrying a pledge changes no digest and is never signed.
 */
export interface PledgeAttachment {
	kind: 'taleus-pledge'
	pledges: WirePledge[]
}

/** One pledge inside a {@link PledgeAttachment}: a {@link PledgeRow} with `units` decimal-encoded for the wire. */
export interface WirePledge extends Omit<PledgeRow, 'units'> {
	units: string
}

/** Encode an issuer-signed pledge for the promise-attachment carrier (`units` → decimal string, DAG-CBOR-safe). */
export function encodeWirePledge(row: PledgeRow): WirePledge {
	return { ...row, units: row.units.toString() }
}

/** The pledges carried on one promise, ignoring any non-Taleus attachment. */
function pledgesFromAttachment(attachment: unknown): WirePledge[] {
	if (typeof attachment !== 'object' || attachment === null) {
		return []
	}
	const a = attachment as { kind?: unknown; pledges?: unknown }
	if (a.kind !== 'taleus-pledge' || !Array.isArray(a.pledges)) {
		return []
	}
	return a.pledges.filter(isWirePledge)
}

/** Structural guard for one {@link WirePledge} (a hostile peer could stamp any shape on a promise attachment). */
function isWirePledge(x: unknown): x is WirePledge {
	if (typeof x !== 'object' || x === null) {
		return false
	}
	const p = x as Record<string, unknown>
	return (
		typeof p.liftId === 'string' &&
		(p.issuer === 'S' || p.issuer === 'F') &&
		typeof p.units === 'string' &&
		typeof p.date === 'string' &&
		typeof p.expiry === 'string' &&
		typeof p.signerKey === 'string' &&
		typeof p.signature === 'string'
	)
}

/**
 * The issuer-signed pledge for `liftId` carried on any promise in the evidence, reconstructed into a
 * strand-ready {@link PledgeRow} (`units` back to bigint). Undefined when no promise carries it — a partner
 * holding no pledge cannot write one (a LIVENESS gap, never a wrong settle: the pledge, not the finalise,
 * is what a silent debtor withholds). The pledge's own issuer signature is the strand's authority to write
 * it; this function copies, it does not mint.
 */
export function pledgeFromEvidence(ev: VoterEvidence, liftId: string): PledgeRow | undefined {
	for (const promise of ev.promises) {
		for (const wire of pledgesFromAttachment(promise.attachment)) {
			if (wire.liftId === liftId) {
				return { ...wire, units: BigInt(wire.units) }
			}
		}
	}
	return undefined
}

/* ── Voter-majority verification (the shared core of ingest + the strand) ──────── */

/**
 * Check (a): a deciding majority of the record's voter set signed `decision` over TallyNet's record
 * digest. Counts distinct voters (`V` members) whose `C` (commit) / `NC` (void) signature in
 * `evidence.commits` verifies against the record digest, EXCLUDES equivocators under the `'neither'`
 * rule (a voter with both faces counts in neither tally; its weight stays in the total), and applies
 * the method's strict-majority + threshold rule via {@link settlesUnder} — the SAME helper tallynet's
 * `getRecordState` uses, so the tie math can never drift between the two layers.
 *
 * **Legacy settlement model.** This mirrors tallynet's retired single hard-coded voter-majority
 * classifier (its `TrxParticipant.getRecordState`): settlement in tallynet now runs through the
 * fact-driven settlement node + CID-selected driver, with the outcome read from the generic evaluator
 * (`liftOutcome`/`tallyValue`, re-checking each chit with `chitProofAuthentic`/`chitProofSufficient`).
 * This voter-majority path stays the engine's current, still-supported check until the engine and the
 * schema migrate onto those read-outs — the migration is written up in tallynet's
 * `docs/integration.md` § What the engine must build (settlement runs through the evaluator, in the
 * engine — never the schema).
 */
export function verifyVoterMajority(ev: VoterEvidence, decision: 'commit' | 'void', log: Logger = () => {}): boolean {
	const voters = ev.topology.members.filter((m) => m.types.includes(MemberTypes.voter))
	if (voters.length === 0) {
		log('voter settlement: empty voter set on transaction %s — refusing to settle', ev.transactionCode)
		return false
	}
	const face: 'C' | 'NC' = decision === 'commit' ? 'C' : 'NC'
	const deciding = verifiedVoterKeys(ev, face, voters)
	if (equivocationRule(ev.method) === 'neither') {
		// A voter that also signed the opposite face is an equivocator — count it in neither tally (its
		// weight stays in totalWeight). Mirrors tallynet's getRecordState exactly.
		// NOTE: under the non-default 'first-vote' rule we do NOT de-dup here — we rely on tallynet's merge
		// having already kept one face per voter in the served record (getRecordState's invariant). If a
		// first-vote record ever reaches this path with both faces for a voter (only a forged/unmerged one
		// could), its first-vote winner is unrecoverable from a static record; the default 'neither' is safe.
		for (const key of verifiedVoterKeys(ev, face === 'C' ? 'NC' : 'C', voters)) {
			deciding.delete(key)
		}
	}
	return settlesUnder(ev.method, deciding.size, voters.length)
}

/** The distinct voter keys whose `type` signature verifies against the record digest. */
function verifiedVoterKeys(ev: VoterEvidence, type: 'C' | 'NC', voters: readonly DependentMember[]): Set<string> {
	// Post record-digest-cutover every face binds the SAME immutable core (votersRoot + linksRoot +
	// codes/method/contract), differing only by `kind` — no promise set, no injected hasher (see tallynet's
	// consensus/digest.ts). A `C` and an `NC` are distinct signed bytes only because `kind` differs.
	const preimage = recordDigest(type, ev)
	const voterKeys = new Set(voters.map((m) => m.address.key))
	const counted = new Set<string>()
	for (const sig of ev.commits) {
		if (sig.type !== type || counted.has(sig.address) || !voterKeys.has(sig.address)) {
			continue
		}
		try {
			if (verify(fromText(sig.address), preimage, fromText(sig.value))) {
				counted.add(sig.address)
			}
		} catch {
			// A non-canonical base64url key/value cannot verify — a failed check, not a throw.
		}
	}
	return counted
}

/**
 * Check (b): this edge is genuinely in the voter-signed route, with matching settlement terms. The strand
 * recomputes its own per-session nonce from `linkId`, confirms the record's topology carries that nonce
 * (the edge is in the route the voters signed), and matches the payload `RecordEdge` for it against the
 * pledged issuer/units/date/expiry. NOTE the privacy layering: `topology.links[nonce].intents` carries
 * the discovery wire terms, while the *settlement* terms live in the record payload, correlated by nonce.
 */
export function edgeInRecord(
	ev: VoterEvidence,
	linkId: string,
	pledged: { issuer: 'S' | 'F'; units: bigint; date: string; expiry: string },
): boolean {
	const nonce = makeNonce(ev.sessionCode, linkId, nobleHasher)
	if (ev.topology.links[nonce] === undefined) {
		return false
	}
	const edge = ev.payload.edges.find((x) => x.nonce === nonce)
	return (
		edge !== undefined &&
		edge.issuer === pledged.issuer &&
		edge.units === pledged.units.toString() &&
		edge.date === pledged.date &&
		edge.expiry === pledged.expiry
	)
}

/**
 * Build the `Ledger` finalize / `LiftVoid` settlement-evidence columns a strand writes from a resolved
 * record — the shared builder the voter-set parity test and a future production {@link EdgeStrand} use, so
 * the agent emits exactly the row shape `Ledger.LiftFinalize` / `LiftVoid.VoidMajority` recompute (checks
 * (c)+(d)+(e) in schema/draft1.qsql). Mirrors `src/store/lift-settlement.test.ts`'s hand-built evidence.
 *
 * NOTE: this builds ONLY the record-evidence columns (the voter set, the two roots, this edge's disclosed
 * leg leaf, the other legs' hidden digests, and the voter signatures). It does NOT build the inert
 * `PendingLift.RefereeKey` column — that is in no digest; the strand writes null (or an anchor) there when
 * it maps a pledge row.
 *
 * @param ev   the resolved voter record (checks (a) voter-majority + (b) edge-in-record already passed).
 * @param edge this owning strand's real link id (→ the per-session nonce that selects its disclosed leg).
 */
export function buildEvidenceRow(ev: VoterEvidence, edge: { linkId: string }): Record<string, unknown> {
	const voterKeys = ev.topology.members
		.filter((m) => m.types.includes(MemberTypes.voter))
		.map((m) => m.address.key)
	const nonce = makeNonce(ev.sessionCode, edge.linkId, nobleHasher)
	const links: LinkLeaf[] = ev.payload.edges.map((e) => ({
		nonce: e.nonce,
		terms: { issuer: e.issuer, units: e.units, date: e.date, expiry: e.expiry },
		salt: e.salt,
	}))
	const salted: SaltedLeaf[] = links.map((l) => ({ name: l.nonce, value: canonicalEdgeLeaf(l.terms), salt: l.salt }))
	const self = links.find((l) => l.nonce === nonce)
	if (self === undefined) {
		// edgeInRecord gates this edge into the record first; a missing leg here is a caller bug, not bad data.
		throw new Error(`buildEvidenceRow: edge ${edge.linkId} (nonce ${nonce}) is not a leg of record ${ev.transactionCode}`)
	}
	const faces = ev.commits
		.filter((s) => s.type === 'C' || s.type === 'NC')
		.map((s) => ({ a: s.address, s: s.value, f: s.type }))
	return {
		TransactionCode: ev.transactionCode,
		SessionCode: ev.sessionCode,
		Weighting: ev.method.weighting,
		ThresholdNum: ev.method.thresholdNum,
		ThresholdDen: ev.method.thresholdDen,
		Equivocation: equivocationRule(ev.method),
		RuleSet: ev.ruleSet,
		ValuesRoot: valuesRoot(ev.ruleSetValues),
		VotersRoot: votersRoot(voterKeys),
		VoterLeaves: JSON.stringify(voterKeys.map((k) => [k, k, k])),
		LinksRoot: ev.linksRoot,
		LinkLeaf: JSON.stringify([[self.nonce, canonicalEdgeLeaf(self.terms), self.salt]]),
		HiddenLinks: JSON.stringify([...setDisclose(salted, [nonce]).hidden]),
		Signatures: JSON.stringify(faces),
	}
}

/* ── Settlement (the reusable core of ingest + the driver) ───────────────────── */

/** How one owned edge resolved when a record was applied. */
export type EdgeApplied =
	| 'finalized'
	| 'voided'
	| 'skipped-idempotent' // already finalized/voided the same way — a re-delivered record no-ops
	| 'skipped-unverified' // the record's voter majority did not verify — never acted on (the real safety boundary)
	| 'skipped-rule-set' // host policy refused the record's ruleSet CID / ruleSetValues (check (c))
	| 'skipped-no-edge' // this edge is not in the voter-signed route, or its settlement terms mismatch (check (b))
	| 'skipped-contradiction' // a verified commit+void contradiction was already seen for this LiftId (voter equivocation across deliveries)
	| 'skipped-error' // the strand rejected the settle write (e.g. a racing resolution) — see `error`

export interface EdgeOutcome {
	liftId: string
	applied: EdgeApplied
	error?: string
}

export interface SettleResult {
	decision: 'commit' | 'void'
	edges: EdgeOutcome[]
}

/** Structured logger; caught errors and voter contradictions are reported here, never swallowed. */
export type Logger = (message: string, ...args: unknown[]) => void

/**
 * Apply a resolved record to the owned edges it names. The heart of both the originator driver and the
 * inbound participant. The record-level checks (a) voter majority and (c) host policy are computed ONCE;
 * then each owned edge runs the per-edge check (b) + idempotency + write. A record from the transport
 * gate is NOT trusted on its own — a `C`-relayed or forged record arrives ungated, and an unverified
 * voter majority never settles any edge.
 */
export async function applyResolution(
	record: LiftRecord,
	owned: OwnedEdge[],
	seenDecisions: Map<string, 'commit' | 'void'>,
	policy: LiftRuleSetPolicy,
	log: Logger,
): Promise<SettleResult> {
	if (record.decision === undefined || record.evidence === undefined) {
		throw new Error(`applyResolution: record ${record.transactionCode} is not resolved (no decision/evidence)`)
	}
	const decision = record.decision
	const ev = record.evidence
	// (a) voter majority and (c) host policy are record-level — compute each once, not per edge.
	const majorityOk = verifyVoterMajority(ev, decision, log)
	const ruleSetOk = policy.accepts(ev.ruleSet, ev.ruleSetValues).accepted
	const edges: EdgeOutcome[] = []
	for (const edge of owned) {
		edges.push(await applyToEdge(ev, decision, majorityOk, ruleSetOk, edge, seenDecisions, log))
	}
	return { decision, edges }
}

/** Apply one edge: majority (a) → policy (c) → edge-in-record (b) → contradiction guard → idempotency → write. */
async function applyToEdge(
	ev: VoterEvidence,
	decision: 'commit' | 'void',
	majorityOk: boolean,
	ruleSetOk: boolean,
	edge: OwnedEdge,
	seenDecisions: Map<string, 'commit' | 'void'>,
	log: Logger,
): Promise<EdgeOutcome> {
	// (a) The voter majority is the real safety boundary: a `C`-relayed or forged record never settles.
	if (!majorityOk) {
		log('rejected record %s: voter %s majority did not verify — never settling LiftId %s', ev.transactionCode, decision, edge.liftId)
		return { liftId: edge.liftId, applied: 'skipped-unverified' }
	}
	// (c) Host policy must accept the rule-set CID + values (an unknown CID or illegal values both refuse).
	if (!ruleSetOk) {
		log('rejected record %s: host policy refuses rule set %s — not settling LiftId %s', ev.transactionCode, ev.ruleSet, edge.liftId)
		return { liftId: edge.liftId, applied: 'skipped-rule-set' }
	}

	// (b) This edge must be in the voter-signed route with matching settlement terms. Checked BEFORE the
	// contradiction guard so a record that does not actually carry this edge never writes a seenDecisions
	// baseline for it — otherwise a verified-but-edge-absent record could poison the baseline and make a
	// later genuine opposite settlement for the same LiftId look like voter equivocation.
	if (!edgeInRecord(ev, edge.linkId, edge)) {
		return { liftId: edge.liftId, applied: 'skipped-no-edge' }
	}

	// Voter-equivocation guard across deliveries: only a VERIFIED, rule-set-ok decision for an edge genuinely
	// in this record becomes the baseline, so a forged or rule-set-refused opposite record can never be
	// mistaken for a contradiction. Within-record equivocation is already excluded in verifyVoterMajority
	// (→ one decision or no majority); a cross-delivery commit-then-void for one LiftId (possible only when
	// voters equivocated) is caught here.
	const prior = seenDecisions.get(edge.liftId)
	if (prior !== undefined && prior !== decision) {
		log('CONTRADICTION: voters settled both %s and %s for LiftId %s (voter equivocation across deliveries)', prior, decision, edge.liftId)
		return { liftId: edge.liftId, applied: 'skipped-contradiction' }
	}
	seenDecisions.set(edge.liftId, decision)

	// Idempotent ingest: the transport's push-wake retry can re-deliver a record, so a strand already
	// resolved the same way is a no-op. status() is the authoritative check (the schema also rejects a
	// second finalize / a finalize-after-void).
	const status = await edge.strand.status(edge.liftId)
	if ((decision === 'commit' && status.finalized) || (decision === 'void' && status.voided)) {
		return { liftId: edge.liftId, applied: 'skipped-idempotent' }
	}

	try {
		if (decision === 'commit') {
			// Deadbeat finalise (principle 3): a Sereus tally is one shared strand either partner may finalise.
			// If the issuing partner went silent before writing its own PendingLift row, write it here from the
			// issuer's OWN signed pledge, which rode its phase-1 promise (ev.promises[i].attachment). Gated on
			// !status.pledged; a strand already pledged (incl. the returning issuer's own write) PK-collides →
			// caught below as skipped-error. Commit only — a void of a never-reserved strand has nothing to release.
			// NOTE: void of a never-pledged strand is unchanged (skipped-error); the deadbeat path materialises a
			// pledge only to finalise it. Revisit if void-of-unreserved ever needs a no-op.
			if (!status.pledged) {
				// Only write a carried pledge we can actually finalise: its terms must match THIS voter-signed
				// record edge — the same `edgeInRecord` check `finalize` makes. A byzantine issuer could sign a
				// pledge over terms (e.g. inflated units) that differ from the record it promised in; writing that
				// unmatchable pledge would strand an open reservation on the shared strand once `finalize` rejects
				// it (harm contained to a direct partner, principle 5, but needless). Guarding here keeps the write
				// consistent with the finalise: a mismatch writes nothing and falls through to a clean
				// skipped-error (finalize: no PendingLift).
				const carried = pledgeFromEvidence(ev, edge.liftId)
				if (carried !== undefined && edgeInRecord(ev, edge.linkId, carried)) {
					await edge.strand.pledge(carried)
				}
			}
			await edge.strand.finalize(edge.liftId, ev)
			return { liftId: edge.liftId, applied: 'finalized' }
		}
		await edge.strand.void(edge.liftId, ev)
		return { liftId: edge.liftId, applied: 'voided' }
	} catch (err) {
		// The schema rejected the write (e.g. a racing void already committed). Surface, don't eat. Its own
		// `skipped-error` outcome, so observers do not miscount strand races as unverified or contradictions.
		const message = err instanceof Error ? err.message : String(err)
		log('strand rejected %s for LiftId %s on tally %s: %s', decision, edge.liftId, edge.strand.cid, message)
		return { liftId: edge.liftId, applied: 'skipped-error', error: message }
	}
}

/**
 * Whether this resolution is a genuine, settled outcome for an owned edge worth freezing as a dispute
 * file. A `skipped-unverified` edge is the forged / `C`-relayed case whose voter majority did NOT verify
 * (the real safety boundary in {@link applyToEdge}) — it must NEVER be kept, because the dispute store is
 * keyed by `transactionCode` and an unverifiable record would clobber a genuine one. `skipped-rule-set`
 * (we refused the rule set) and `skipped-no-edge` (the verified record does not carry our edge) did not
 * settle for us. What remains is kept: a fresh `finalized`/`voided`, an already-settled `skipped-idempotent`
 * (e.g. a partner finalised the shared strand first), and a verified cross-delivery `skipped-contradiction`
 * — the equivocation case the dispute file most exists to capture.
 */
function keepsDisputeFile(result: SettleResult): boolean {
	return result.edges.some(
		(e) =>
			e.applied === 'finalized' ||
			e.applied === 'voided' ||
			e.applied === 'skipped-idempotent' ||
			e.applied === 'skipped-contradiction',
	)
}

/* ── Inbound participant (registered with the TallyNet transport) ─────────────── */

/**
 * The `RecordParticipant` the `/tallynet/1.0.0` transport dispatches inbound records to. Owns the
 * party's in-flight owned edges (indexed by LiftId), verifies + idempotently settles each inbound
 * resolved record against the voter majority, and detects voter equivocation across deliveries.
 * Registered once via `transport.registerParticipant(participant.ingest)`.
 */
export class LiftParticipant {
	private readonly owned = new Map<string, OwnedEdge>()
	private readonly seenDecisions = new Map<string, 'commit' | 'void'>()
	private readonly log: Logger
	private readonly policy: LiftRuleSetPolicy
	/** Optional dispute-file recorder (principle 5). When wired, keeps a per-lift dispute file at resolve time. */
	private readonly dispute?: DisputeRecorder

	constructor(log: Logger = () => {}, policy: LiftRuleSetPolicy = defaultLiftRuleSetPolicy(), dispute?: DisputeRecorder) {
		this.log = log
		this.policy = policy
		this.dispute = dispute
	}

	/** Register an owned edge (this party's pledge on one strand) so inbound records can settle it. */
	register(edge: OwnedEdge): void {
		this.owned.set(edge.liftId, edge)
	}

	/** Drop an owned edge once its lift has fully resolved, so the index does not grow unbounded. */
	forget(liftId: string): void {
		this.owned.delete(liftId)
	}

	/**
	 * Ingest one inbound resolved record: settle every owned edge it names. Idempotent and
	 * voter-majority-verified per {@link applyResolution}. Records naming no owned edge (relayed past us)
	 * are a no-op. Bound as an arrow so it can be passed directly as the transport's `RecordParticipant`.
	 */
	ingest = async (record: LiftRecord): Promise<SettleResult> => {
		const touched = record.edges.map((e) => this.owned.get(e.liftId)).filter((e): e is OwnedEdge => e !== undefined)
		const result = await applyResolution(record, touched, this.seenDecisions, this.policy, this.log)
		// Dispute file (principle 5): keep the signed evidence for a lift this party actually settles. A record
		// relayed past us (no owned edge) or one whose voter majority did not verify (forged / `C`-relayed) is
		// NOT ours to keep — see {@link keepsDisputeFile}; storing an unverifiable record would clobber a genuine
		// dispute file by `transactionCode`. Snapshot AFTER settling, so a proof-store hiccup never changes the
		// settlement already applied above.
		if (this.dispute !== undefined && record.evidence !== undefined && keepsDisputeFile(result)) {
			await recordDisputeSafely(this.dispute, record.evidence, this.log)
		}
		return result
	}
}

/* ── Originator driver ───────────────────────────────────────────────────────── */

/**
 * TallyNet's cluster consensus over one record, injected. Production wraps TallyNet's promise → commit →
 * consensus state machine; it returns the RESOLVED record — a `commit` or a `void` (including a
 * pre-promise void when not every participant promised in time) — carrying the settled voter evidence.
 */
export interface ConsensusEngine {
	/**
	 * Resolve a record to the RESOLVED `LiftRecord` (its `decision` + settled voter `evidence`). `plan` is
	 * OPTIONAL in the port so the scripted double (and `commit.test.ts`, which calls `resolve(record)`
	 * directly) stay green; the REAL `TallynetConsensusAdapter` needs it (the `LiftRecord` carries no
	 * `liftId`, and its `transactionCode` is a placeholder the engine replaces when it mints the real one),
	 * and {@link LiftCommit.commit} always passes it.
	 */
	resolve(record: LiftRecord, plan?: LiftPlan): Promise<LiftRecord>
}

export type CommitOutcome =
	| { committed: true; result: SettleResult }
	| { committed: false; reason: 'voided' | 'timedout'; result: SettleResult }

/** Everything the originator driver needs, injected. */
export interface LiftCommitDeps {
	engine: ConsensusEngine
	state: OriginatorState
	signer: EdgeSigner
	log?: Logger
	/** Host lift rule-set acceptance policy (check (c)). Default: the reference node's shortlist-accepting policy. */
	policy?: LiftRuleSetPolicy
	/** Whether the consensus returned a plain void vs a timeout void (for the journal state). */
	timedOut?: (record: LiftRecord) => boolean
	/** Optional dispute-file recorder (principle 5). When wired, keeps a per-lift dispute file at resolve time. */
	dispute?: DisputeRecorder
}

/**
 * The originator's commit driver: pledge the owned edges of a selected `LiftPlan`, run consensus, and
 * settle. Ends at "route committed" or "route voided" — the mirror of the discovery half's `LiftAgent`.
 */
export class LiftCommit {
	private readonly engine: ConsensusEngine
	private readonly state: OriginatorState
	private readonly signer: EdgeSigner
	private readonly log: Logger
	private readonly policy: LiftRuleSetPolicy
	private readonly timedOut: (record: LiftRecord) => boolean
	private readonly dispute?: DisputeRecorder
	private readonly seenDecisions = new Map<string, 'commit' | 'void'>()

	constructor(deps: LiftCommitDeps) {
		this.engine = deps.engine
		this.state = deps.state
		this.signer = deps.signer
		this.log = deps.log ?? ((): void => {})
		this.policy = deps.policy ?? defaultLiftRuleSetPolicy()
		this.timedOut = deps.timedOut ?? ((): boolean => false)
		this.dispute = deps.dispute
	}

	/**
	 * Pledge → consensus → settle for one plan. `owned` are the edges this party holds (each with its
	 * strand + per-edge LiftId + linkId). `record` is the TallyNet transaction record for the whole route.
	 * The journal still records the plan's settlement-anchor key (`plan.referee.key`), an inert anchor;
	 * the pledge digest no longer binds it. Journals `pending`, then `committed` or `aborted`/`timedout`.
	 */
	async commit(plan: LiftPlan, record: LiftRecord, owned: OwnedEdge[]): Promise<CommitOutcome> {
		// Pledge every owned edge BEFORE consensus — a route that cannot be fully pledged is abandoned,
		// never left with a stranded reservation (the pre-promise-void invariant on the local side).
		for (const edge of owned) {
			await pledgeEdge(edge, this.signer)
		}
		await this.state.record(plan.liftId, 'pending', journalEdgesOf(plan), plan.referee.key)

		const resolved = await this.engine.resolve(record, plan)
		const result = await applyResolution(resolved, owned, this.seenDecisions, this.policy, this.log)

		// Dispute file (principle 5): keep the signed evidence for the lift we originated — commit OR void, both
		// are settled outcomes a user may need to prove, so long as the resolution actually settled an owned edge
		// (see {@link keepsDisputeFile}; an unverifiable resolution is never frozen). Snapshot AFTER settling, so
		// a proof-store hiccup never changes the settlement already applied above.
		if (this.dispute !== undefined && resolved.evidence !== undefined && keepsDisputeFile(result)) {
			await recordDisputeSafely(this.dispute, resolved.evidence, this.log)
		}

		if (result.decision === 'commit') {
			await this.state.record(plan.liftId, 'committed', journalEdgesOf(plan), plan.referee.key)
			return { committed: true, result }
		}
		const reason = this.timedOut(resolved) ? 'timedout' : 'voided'
		await this.state.record(plan.liftId, reason === 'timedout' ? 'timedout' : 'aborted', journalEdgesOf(plan), plan.referee.key)
		return { committed: false, reason, result }
	}
}

/** Project a plan's edges onto the journal `Edges` JSON (units → decimal; direction by position). */
function journalEdgesOf(plan: LiftPlan): JournalEdge[] {
	const last = plan.edges.length - 1
	return plan.edges.map((e, i) => ({
		strandId: e.linkId ?? e.nonce,
		denom: e.denom,
		units: e.units.toString(),
		direction: i === 0 ? 'source' : i === last ? 'payee' : 'relay',
	}))
}

/* ── Crash / restart rebuild ─────────────────────────────────────────────────── */

/**
 * Rebuild an owned edge's in-flight phase from the STRAND, not the journal. The authoritative per-edge
 * state is `PendingLift`/`Ledger`/`LiftVoid` (the journal is reconstructible bookkeeping), so on restart
 * the agent reads `status()` to decide whether an edge still needs settling.
 */
export async function rebuildEdgePhase(edge: OwnedEdge): Promise<'unpledged' | 'pending' | 'finalized' | 'voided'> {
	const status = await edge.strand.status(edge.liftId)
	if (status.finalized) {
		return 'finalized'
	}
	if (status.voided) {
		return 'voided'
	}
	if (status.pledged) {
		return 'pending'
	}
	return 'unpledged'
}
