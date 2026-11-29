/**
 * In-memory test doubles for the lift module. Discovery half: a scripted
 * `DiscoveryEngine`, an in-memory `LiftJournalStore`, a stub `TermSource`, and candidate
 * builders. Commit half: a schema-EMULATING `InMemoryTally` (`EdgeStrand`), voter-set
 * builders that produce a settled `TrxRecord` (voter evidence) with a real voter majority,
 * a scripted `ConsensusEngine`, and key/identity builders. No TallyNet node, no strand, no
 * portfolio — enough to exercise the accumulator, term population, route selection, journal
 * correlation, the sleeping-edge / concurrency paths, and the whole pledge → commit → void
 * settlement contract in-process.
 *
 * Excluded from the production build (see tsconfig.build.json `src/**\/test-harness.ts`).
 */

import {
	DEFAULT_CONSENSUS_METHOD,
	makeNonce,
	MemberTypes,
	nobleHasher,
	recordDigest,
	type ConsensusMethod,
	type DependentMember,
	type Signature,
	type TrxLink,
} from 'tallynet'

import { generateKeyPair, sign } from '../crypto/index.js'
import type {
	DiscoveryEngine,
	LiftJournalRow,
	LiftJournalStore,
} from './agent.js'
import type { CandidateEdge, CandidateRoute, LiftQuery, NegotiateCallbacks, RouteMathEdge } from './discovery.js'
import { publicKeyText, toText } from './digest.js'
import {
	edgeInRecord,
	verifyVoterMajority,
	type ConsensusEngine,
	type EdgeSigner,
	type EdgeStatus,
	type EdgeStrand,
	type LiftRecord,
	type PledgeRow,
	type RecordEdge,
	type VoterEvidence,
} from './commit.js'
import type { EdgeDenomination, EdgeLading, LiftPlan, RateQuote, TermSource } from './terms.js'

/** A candidate route the scripted engine will offer; `sleeping` models a non-responding hop. */
export interface RouteSpec {
	edges: CandidateEdge[]
	/** When true, TallyNet's time budget would skip this route — the engine omits it (not an error). */
	sleeping?: boolean
}

/**
 * A `DiscoveryEngine` that returns a fixed set of candidate routes, running each
 * through the real negotiate callbacks so accumulation/pruning is exercised end to
 * end. Sleeping routes are dropped (skipped that round), never failing the round.
 */
export class ScriptedDiscoveryEngine implements DiscoveryEngine {
	constructor(private readonly specs: RouteSpec[]) {}

	discover(query: LiftQuery, callbacks: NegotiateCallbacks): Promise<CandidateRoute[]> {
		const live = this.specs.filter((s) => !s.sleeping)
		return Promise.resolve(live.map((s) => callbacks.negotiatePlan(s.edges, query)))
	}
}

/** An append-only in-memory `LiftJournal`, latest-revision-wins `current`. */
export class InMemoryLiftJournalStore implements LiftJournalStore {
	readonly rows: LiftJournalRow[] = []

	append(row: LiftJournalRow): Promise<void> {
		this.rows.push(row)
		return Promise.resolve()
	}

	current(liftId: string): Promise<LiftJournalRow | null> {
		const rows = this.rows.filter((r) => r.liftId === liftId)
		if (rows.length === 0) {
			return Promise.resolve(null)
		}
		return Promise.resolve(rows.reduce((a, b) => (b.revision > a.revision ? b : a)))
	}
}

/** A `TermSource` backed by plain maps. Quote keys are `From|To`; the date is ignored (validity pre-baked). */
export class StubTermSource implements TermSource {
	constructor(
		private readonly denoms: Record<string, EdgeDenomination>,
		private readonly ladings: Record<string, EdgeLading>,
		private readonly quotes: Record<string, RateQuote | null>,
	) {}

	denomination(linkId: string): EdgeDenomination {
		const d = this.denoms[linkId]
		if (!d) {
			throw new Error(`StubTermSource: no denomination for ${linkId}`)
		}
		return d
	}

	lading(linkId: string, receiverSid: string): EdgeLading {
		const l = this.ladings[`${linkId}|${receiverSid}`]
		if (!l) {
			throw new Error(`StubTermSource: no lading for ${linkId}|${receiverSid}`)
		}
		return l
	}

	quote(fromDenom: string, toDenom: string, _date: string): RateQuote | null {
		return this.quotes[`${fromDenom}|${toDenom}`] ?? null
	}
}

/** Build a `RouteMathEdge` for a lift-capable hop. */
export function liftMathEdge(
	denom: string,
	divisor: number,
	capacity: { free: bigint; rewarded?: bigint; reward?: number; clutch?: number },
	convertQuote?: RateQuote | null,
): RouteMathEdge {
	return {
		denom,
		divisor,
		freeUnits: capacity.free,
		rewardedUnits: capacity.rewarded ?? 0n,
		reward: capacity.reward ?? 0,
		clutch: capacity.clutch ?? 0,
		convertQuote,
	}
}

/** Wrap a math edge as a candidate edge with identity. */
export function candidateEdge(nonce: string, math: RouteMathEdge, owned?: { linkId: string; issuer: 'S' | 'F' }): CandidateEdge {
	return { nonce, math, linkId: owned?.linkId, issuer: owned?.issuer }
}

/** A directional quote helper. */
export function rate(fromDenom: string, toDenom: string, rateNum: bigint, rateDen: bigint): RateQuote {
	return { fromDenom, toDenom, rateNum, rateDen }
}

/* ── Commit half: keys / signers ─────────────────────────────────────────────── */

/** A generated identity: the raw secret key, its schema text public key, and an `EdgeSigner`. */
export interface Identity {
	publicKeyText: string
	signer: EdgeSigner
	secretKey: Uint8Array
}

/** Generate an ed25519 identity whose `EdgeSigner` signs a digest with its secret key. */
export function identity(): Identity {
	const kp = generateKeyPair()
	const text = publicKeyText(kp.publicKey)
	return {
		publicKeyText: text,
		secretKey: kp.secretKey,
		signer: { signerKey: text, sign: (d) => sign(kp.secretKey, d) },
	}
}

/* ── Commit half: voter-set builders ─────────────────────────────────────────── */

/** A generated voter identity: its schema text key and the raw secret key it casts `C`/`NC` with. */
export interface Voter {
	key: string
	secretKey: Uint8Array
}

/** Generate a voter identity (an ed25519 key pair surfaced as a voter). */
export function voter(): Voter {
	const kp = generateKeyPair()
	return { key: publicKeyText(kp.publicKey), secretKey: kp.secretKey }
}

/** One edge of a hand-built voter record: its pledge id, real link id (→ nonce), and settlement terms. */
export interface EdgeInput {
	liftId: string
	linkId: string
	issuer: 'S' | 'F'
	units: bigint
	date: string
	expiry: string
}

/**
 * Hand-build a settled {@link VoterEvidence} (a real tallynet `TrxRecord`): the voters as `V` members,
 * the route links keyed by nonce, the payload edges, and the signed `commits`. Each vote signs
 * TallyNet's `recordDigest` (the same preimage + hasher the real consensus signs), so
 * `verifyVoterMajority` reproduces the exact bytes. The simplest voter-side driver for the pure
 * `commit.test.ts` unit tests — the adapter-level test drives a real node instead.
 */
export function buildVoterEvidence(o: {
	sessionCode: string
	transactionCode: string
	edges: EdgeInput[]
	voters: Voter[]
	votes: { voter: Voter; face: 'C' | 'NC' }[]
	method?: ConsensusMethod
	liftContract?: string
	/**
	 * Promise-phase faces carrying their opaque `attachment` (e.g. Taleus's per-edge pledge the deadbeat-finalise
	 * path reads via `pledgeFromEvidence`). Each entry becomes one `P` signature. The simplest way to script a
	 * carried pledge for the commit unit tests, mirroring what a real `castPromise` + `resolveAttachment` produces.
	 */
	promiseAttachments?: Array<{ key: string; attachment: unknown }>
}): VoterEvidence {
	const members: DependentMember[] = o.voters.map((v) => ({ types: [MemberTypes.voter], address: { key: v.key } }))
	const links: Record<string, TrxLink<unknown>> = {}
	const edges: RecordEdge[] = []
	for (const e of o.edges) {
		const nonce = makeNonce(o.sessionCode, e.linkId)
		links[nonce] = { source: '', target: '', intents: {} }
		edges.push({ liftId: e.liftId, nonce, issuer: e.issuer, units: e.units.toString(), date: e.date, expiry: e.expiry })
	}
	const core: VoterEvidence = {
		transactionCode: o.transactionCode,
		sessionCode: o.sessionCode,
		payload: { edges },
		topology: { members, links },
		method: o.method ?? DEFAULT_CONSENSUS_METHOD,
		// Stamp the pledge-carrying promises BEFORE signing the votes: a commit (`C`) binds the promise SET
		// (`canonicalPromiseSet` keeps each promise's `{type,address,value}`, dropping only the `attachment`),
		// so a promise present at verify time but absent when the voters signed would change the `C` digest and
		// break `verifyVoterMajority`. The `value` is a stable placeholder — a promise signature is never
		// verified here (only the voter commits are), so its bytes need only match between sign and verify.
		promises: (o.promiseAttachments ?? []).map(
			({ key, attachment }): Signature => ({ type: 'P', address: key, value: `promise:${key}`, attachment }),
		),
		commits: [] as Signature[],
		...(o.liftContract !== undefined ? { liftContract: o.liftContract } : {}),
	}
	// commits are NOT part of the record digest preimage, so signing over `core` (commits still empty) is
	// correct. A commit (`C`) binds the promise set; a void (`NC`) binds the immutable core alone.
	core.commits = o.votes.map(({ voter: v, face }) => ({
		type: face,
		address: v.key,
		value: toText(sign(v.secretKey, recordDigest(face, core, face === 'C' ? core.promises : undefined, nobleHasher))),
	}))
	return core
}

/* ── Commit half: a schema-emulating in-memory tally strand ──────────────────── */

/** A rejected-insert promise (a schema constraint rejecting the write). */
function fail(message: string): Promise<never> {
	return Promise.reject(new Error(message))
}

/** Stored pledge + resolution state for one lift on one tally. */
interface StoredPledge {
	row: PledgeRow
	finalized: boolean
	voided: boolean
}

/**
 * One tally strand's lift state, reproducing the schema's lift gates in-memory
 * (schema/draft1.qsql): single-finalize + finalize-after-void exclusion (`Ledger.LiftFinalize`), void-after-
 * finalize exclusion (`LiftVoid.NotFinalized`), PK collision, and the settled balance (`SettledBalance`, a
 * sum). The referee-signature checks are replaced by the **voter-majority** verification over the record
 * digest (check (a)) plus the this-edge-is-in-the-route check (check (b)). The AUTHORITATIVE gate is
 * Quereus; this is agent-layer behavioral parity while no runner exists. Re-run these flows against a
 * runner when one lands.
 */
export class InMemoryTally implements EdgeStrand {
	private readonly pledges = new Map<string, StoredPledge>()
	/** Settled, stock-perspective balance (BalanceCorrect: Issuer='F' → +Units, 'S' → −Units). */
	private settled: bigint
	/** Append-only settled finalize deltas, for inspection (mirrors `Ledger` `Kind='lift'` rows). */
	readonly finalizedLedger: Array<{ liftId: string; delta: bigint; balance: bigint }> = []

	constructor(
		readonly cid: string,
		readonly linkId: string,
		initialSettled = 0n,
	) {
		this.settled = initialSettled
	}

	/** Signed delta a pledge contributes, stock-perspective. */
	private static delta(row: Pick<PledgeRow, 'issuer' | 'units'>): bigint {
		return row.issuer === 'F' ? row.units : -row.units
	}

	/** Reserved balance = settled + every OPEN pledge's delta (finalized deltas are already in settled). */
	reservedBalance(): bigint {
		let reserved = this.settled
		for (const p of this.pledges.values()) {
			if (!p.finalized && !p.voided) {
				reserved += InMemoryTally.delta(p.row)
			}
		}
		return reserved
	}

	/** Settled (authoritative signed) balance, stock-perspective. */
	settledBalance(): bigint {
		return this.settled
	}

	// Mutators return a REJECTED promise on a rejected insert (never a synchronous throw — a
	// Promise-returning method must not throw before it returns), faithful to a real async Quereus insert
	// failing. `fail()` keeps the guard bodies terse.
	pledge(row: PledgeRow): Promise<void> {
		if (this.pledges.has(row.liftId)) {
			return fail(`PendingLift PK collision: duplicate LiftId ${row.liftId}`)
		}
		this.pledges.set(row.liftId, { row, finalized: false, voided: false })
		return Promise.resolve()
	}

	finalize(liftId: string, evidence: VoterEvidence): Promise<void> {
		const p = this.pledges.get(liftId)
		if (!p) {
			return fail(`LiftFinalize: no PendingLift for LiftId ${liftId}`)
		}
		if (p.voided) {
			return fail(`LiftFinalize.NotVoided: LiftId ${liftId} already voided`)
		}
		if (p.finalized) {
			return fail(`LiftFinalize single-finalize: LiftId ${liftId} already finalized`)
		}
		// NOTE: re-verifies the voter set per strand; fine at lift scale (a handful of voters, 1-2 owned
		// edges). If voter sets grow, cache verification per (record, signature).
		if (!verifyVoterMajority(evidence, 'commit')) {
			return fail(`LiftFinalize: voter commit majority does not verify for LiftId ${liftId}`)
		}
		if (!edgeInRecord(evidence, this.linkId, p.row)) {
			return fail(`LiftFinalize: edge not in the voter-signed record for LiftId ${liftId}`)
		}
		p.finalized = true
		this.settled += InMemoryTally.delta(p.row)
		this.finalizedLedger.push({ liftId, delta: InMemoryTally.delta(p.row), balance: this.settled })
		return Promise.resolve()
	}

	void(liftId: string, evidence: VoterEvidence): Promise<void> {
		const p = this.pledges.get(liftId)
		if (!p) {
			return fail(`LiftVoid.PendingExists: no PendingLift for LiftId ${liftId}`)
		}
		if (p.finalized) {
			return fail(`LiftVoid.NotFinalized: LiftId ${liftId} already finalized`)
		}
		if (p.voided) {
			return fail(`LiftVoid PK collision: LiftId ${liftId} already voided`)
		}
		if (!verifyVoterMajority(evidence, 'void')) {
			return fail(`LiftVoid.RefereeVoidValid: voter void majority does not verify for LiftId ${liftId}`)
		}
		if (!edgeInRecord(evidence, this.linkId, p.row)) {
			return fail(`LiftVoid: edge not in the voter-signed record for LiftId ${liftId}`)
		}
		p.voided = true
		return Promise.resolve()
	}

	status(liftId: string): Promise<EdgeStatus> {
		const p = this.pledges.get(liftId)
		return Promise.resolve({ pledged: p !== undefined, finalized: p?.finalized ?? false, voided: p?.voided ?? false })
	}
}

/* ── Commit half: scripted consensus ─────────────────────────────────────────── */

/**
 * A `ConsensusEngine` that resolves a record deterministically to a fixed decision plus a prebuilt
 * voter record (its `commits` carry a real voter majority's `C`/`NC` signatures). The evidence must be
 * keyed to the same `sessionCode` + edge `linkId`s the owned edges use, so each strand's check (b)
 * matches. A `void` models both an explicit abort and a pre-promise void.
 */
export class ScriptedConsensusEngine implements ConsensusEngine {
	constructor(
		private readonly decision: 'commit' | 'void',
		private readonly evidence: VoterEvidence,
	) {}

	resolve(record: LiftRecord, _plan?: LiftPlan): Promise<LiftRecord> {
		return Promise.resolve({ ...record, decision: this.decision, evidence: this.evidence })
	}
}
