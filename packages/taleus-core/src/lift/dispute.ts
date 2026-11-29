/**
 * The **dispute file**: per lift (per credit payment), the signed evidence a user keeps so it can
 * independently re-verify what happened and present it in a dispute (docs/design.md principle 5 —
 * *Containment*: "Each node keeps the evidence it holds — equivocation proofs, promises left
 * unhonoured — as a dispute file"). For one settled lift it freezes:
 *
 *   - the settled **record** — the real tallynet {@link VoterEvidence} ({@link TrxRecord}) with its
 *     immutable core, the promise set, the voter votes, the topology and the method;
 *   - the **promises** (`record.promises`) and the **votes** (`record.commits`, the `C`/`NC` set),
 *     surfaced explicitly so a reader need not reach into the record;
 *   - any **equivocation proofs** — both faces a voter signed when it voted both ways, retained by
 *     TallyNet in its durable proof store (docs/design.md § *Equivocation proof kept*); and
 *   - whether a settled-outcome **contradiction** was observed (we voided while a neighbour committed,
 *     or vice versa).
 *
 * ── What this module is NOT ─────────────────────────────────────────────────────────────────────
 * This STORES and SURFACES the evidence; it does not implement dispute *policy*. What a party *does*
 * with a contradiction — stay voided and join a correcting lift, or build a compensating reversal — is
 * host policy owned by `feat-tallynet-hostile-peers` / `feat-lift-healing` (design.md § *Equivocation
 * proof kept*). It also changes nothing about tallynet's proof retention: tallynet already keeps both
 * faces (`participant.ts` `retainEquivocationProof`); this module only READS that through the three
 * async {@link DisputeProofSource} methods.
 *
 * ── Snapshot at resolve time ────────────────────────────────────────────────────────────────────
 * The equivocation set is tallynet side state (the proof store), not part of the signed record. We
 * read the three node methods ONCE, when the lift resolves, and freeze the result into the dispute
 * record alongside the {@link TrxRecord} ({@link buildDisputeEvidence}). The stored dispute file is
 * then self-contained — a reader re-verifies it with no live node, and it reflects the proof the node
 * held at settlement. (The alternative — holding a live node reference and reading through on demand —
 * couples the file to a running node and to later-arriving proof, and is not used.)
 *
 * ── Key ─────────────────────────────────────────────────────────────────────────────────────────
 * A dispute spans the WHOLE lift, so the natural key is the tallynet `transactionCode` — the id that
 * correlates every edge, promise, vote and proof of one lift (the agent indexes owned *edges* by
 * `liftId`, but those are per-edge; the proof store itself is keyed by `transactionCode`).
 */

import type { Signature } from 'tallynet'

import type { VoterEvidence } from './commit.js'
import type { Logger } from './commit.js'

/** Both signed faces one equivocating voter left behind (its `C` and its `NC`), retained by TallyNet as proof. */
export interface EquivocationProof {
	/** The equivocating voter's authorized key (base64url) — matches `Signature.address` on each face. */
	signerKey: string
	/** The retained faces for this signer (both faces when it equivocated; the two different-type signatures). */
	faces: Signature[]
}

/**
 * The per-lift signed evidence a user keeps to prove, in a dispute, what happened. Read-only after it is
 * stored — every field is signed, immutable material. `promises`/`commits` are copies surfaced from the
 * record for convenience; `record` carries the same signatures in context (so a reader can recompute the
 * digest), and `equivocationProofs`/`contradicted` are the snapshot of TallyNet's side proof state at
 * resolve time.
 */
export interface DisputeEvidence {
	/** The whole-lift key — the tallynet `transactionCode` (`record.transactionCode`). */
	transactionCode: string
	/** The settled voter record: immutable core + promises + commits + topology + method. */
	record: VoterEvidence
	/** = `record.promises` (surfaced explicitly for readers). */
	promises: Signature[]
	/** = `record.commits` (the `C`/`NC` votes). */
	commits: Signature[]
	/** Both faces per equivocator (empty on a clean lift). */
	equivocationProofs: EquivocationProof[]
	/** True when a settled-outcome contradiction was observed on this transaction. */
	contradicted: boolean
}

/**
 * The async equivocation surface a settled consensus node exposes. A tallynet `ConsensusNode` satisfies
 * this structurally (its `equivocators` / `equivocationProof` / `contradicts` are these exact methods), so
 * production passes the node itself; a unit test passes a stub. The three reads are the authoritative
 * equivocation state — it lives in the proof store on the node, never in the signed record.
 */
export interface DisputeProofSource {
	/** Every signer key that retained equivocation proof on `transactionCode`. */
	equivocators(transactionCode: string): Promise<string[]>
	/** The retained faces for `signerKey` on `transactionCode` (both faces when that signer equivocated). */
	equivocationProof(transactionCode: string, signerKey: string): Promise<Signature[]>
	/** Whether a settled-outcome contradiction has been observed on `transactionCode`. */
	contradicts(transactionCode: string): Promise<boolean>
}

/** A per-lift store of dispute evidence, keyed by `transactionCode`. The stored evidence is immutable. */
export interface DisputeStore {
	/** Store the dispute file for one lift (idempotent — a re-resolve overwrites with the same signed material). */
	put(evidence: DisputeEvidence): Promise<void>
	/** Read the dispute file for `transactionCode`, or undefined when none was kept. */
	get(transactionCode: string): Promise<DisputeEvidence | undefined>
}

/**
 * Snapshot the dispute evidence for one resolved record: freeze its signed material plus the node's
 * equivocation proofs, read ONCE at resolve time (the snapshot-at-resolve decision — see the module doc).
 * `promises`/`commits` are shallow-copied so a later mutation of the record's arrays cannot bleed into a
 * stored dispute file.
 */
export async function buildDisputeEvidence(record: VoterEvidence, source: DisputeProofSource): Promise<DisputeEvidence> {
	const transactionCode = record.transactionCode
	const signerKeys = await source.equivocators(transactionCode)
	const equivocationProofs: EquivocationProof[] = []
	for (const signerKey of signerKeys) {
		equivocationProofs.push({ signerKey, faces: await source.equivocationProof(transactionCode, signerKey) })
	}
	const contradicted = await source.contradicts(transactionCode)
	return {
		transactionCode,
		record,
		promises: [...record.promises],
		commits: [...record.commits],
		equivocationProofs,
		contradicted,
	}
}

/** An in-memory {@link DisputeStore} (one map). Production backs it with durable storage; the evidence is immutable. */
export class InMemoryDisputeStore implements DisputeStore {
	private readonly byTx = new Map<string, DisputeEvidence>()

	put(evidence: DisputeEvidence): Promise<void> {
		this.byTx.set(evidence.transactionCode, evidence)
		return Promise.resolve()
	}

	get(transactionCode: string): Promise<DisputeEvidence | undefined> {
		return Promise.resolve(this.byTx.get(transactionCode))
	}
}

/**
 * The thin collaborator the resolve path invokes to keep the dispute file: snapshot the resolved record's
 * evidence (reading the node's proof state once) and store it. Bundling the {@link DisputeStore} and the
 * {@link DisputeProofSource} here keeps the commit half (src/lift/commit.ts) decoupled from a live node — it
 * holds a `DisputeRecorder`, not a `ConsensusNode`, and a host that wires no recorder keeps the old behaviour.
 */
export class DisputeRecorder {
	constructor(
		private readonly store: DisputeStore,
		private readonly source: DisputeProofSource,
	) {}

	/**
	 * Snapshot + store the dispute file for one resolved record, returning what was stored. Caller invokes this
	 * AFTER settlement, so it never gates a settle; a proof-store read that throws is surfaced to the caller
	 * (which logs and continues — the lift has already settled).
	 */
	async record(record: VoterEvidence): Promise<DisputeEvidence> {
		const evidence = await buildDisputeEvidence(record, this.source)
		await this.store.put(evidence)
		return evidence
	}
}

/**
 * Record a dispute file for a resolved record without ever failing the caller: a proof-store read or store
 * write that throws is logged, not propagated (the lift has already settled, so dispute-file bookkeeping must
 * not change settlement behaviour). Used at the resolve-path wiring sites (`LiftCommit.commit`,
 * `LiftParticipant.ingest`).
 */
export async function recordDisputeSafely(recorder: DisputeRecorder, record: VoterEvidence, log: Logger): Promise<void> {
	try {
		await recorder.record(record)
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err)
		log('dispute file: failed to record evidence for transaction %s: %s', record.transactionCode, message)
	}
}
