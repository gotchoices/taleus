/**
 * The durable settlement state: per transaction, the immutable lift core ({@link LiftRef}), the set
 * of **verified** {@link ProofFact}s this node holds, the last {@link FactDelivery} pushed to each
 * peer (the push skip-test), and the per-**(transaction, tally)** release flag + finalized effect.
 * Mirrors `../consensus/store.ts` — a serialisable interface plus an in-memory reference
 * implementation — so a host can back it with real persistence (Quereus, SQL, …). It persists only
 * JSON/DAG-CBOR-round-trippable data: no promises, functions, or class instances; optional fields
 * are omitted, never set to `undefined`.
 *
 * What it deliberately does **not** hold:
 *   - **The verify/merge/push logic.** That is the node's (`./node.ts`); the store is pure
 *     persistence. The node merges (via {@link mergeProofFacts}) before saving — the same
 *     read-merge-save split `TrxStore` uses.
 *   - **Loggers / trace sinks.** Those are the node's injected ports, never the store's.
 *   - **Equivocation proof + contradiction side state.** The consensus-face facts (`promise` /
 *     `refuse` / `vote.commit` / `vote.void`) already live in the fact set — BOTH faces of a double
 *     signer survive the merge (distinct `factId`s), so the evidence needs no side store here. The
 *     readers that turn them into alarms/locks are ticket 13.862's; if that ticket needs retained
 *     side state beyond the fact set, it adds it there.
 *
 * The release flag is **per (transaction, tally)**, not per transaction as `TrxStore`'s was: a
 * circular lift puts one member on several tallies, and each tally's value releases independently
 * (`docs/lift-rules.md` § Rank). The recorded effect is the finalized {@link EffectiveValue} (minus
 * `'pending'` — a pending tally is not released); first writer wins, so a later-arriving fact can
 * never flip what the node already acted on (the late-veto lock, read by ticket 13.862).
 */

import { canonicalFactJson, factId } from '../ruleset/facts.js'
import type { LiftRef, ProofFact } from '../ruleset/chit-proof.js'
import type { FactDelivery } from './node.js'

/** The finalized per-tally release effect: `EffectiveValue` minus `'pending'` (pending never releases). */
export type ReleaseEffect = 'moves' | 'none' | 'void'

/**
 * The durable store a settlement node reads and writes, keyed by `transactionCode`. A host backs it
 * with its real persistence; {@link MemorySettlementStore} is the reference in-memory implementation.
 */
export interface SettlementStore {
	/** The immutable lift core stored for `transactionCode`, or undefined if none seen yet. */
	getLiftRef(transactionCode: string): Promise<LiftRef | undefined>
	/** Persist `liftRef` as the lift core (under its own `transactionCode`). First sight only — the node never overwrites it. */
	saveLiftRef(liftRef: LiftRef): Promise<void>
	/** The verified proof facts held for `transactionCode` (`[]` if none). Always a merged (normalized) array. */
	getFacts(transactionCode: string): Promise<readonly ProofFact[]>
	/** Persist the merged fact array for `transactionCode`. The node merges before saving (read-merge-save). */
	saveFacts(transactionCode: string, facts: readonly ProofFact[]): Promise<void>
	/** The last delivery we successfully pushed to `address` (the reachability skip test). */
	getPeerDelivery(transactionCode: string, address: string): Promise<FactDelivery | undefined>
	/** Record the delivery we just pushed to `address`, so an unchanged re-push can be skipped. */
	savePeerDelivery(transactionCode: string, address: string, delivery: FactDelivery): Promise<void>
	/** Whether `tally`'s value on `transactionCode` has been released — the per-tally release-once flag. */
	isReleased(transactionCode: string, tally: string): Promise<boolean>
	/**
	 * Mark `tally`'s value on `transactionCode` released with its finalized `effect`, idempotent across
	 * restarts (**first writer wins** — a release is terminal, so a later fact cannot re-classify an
	 * outcome the node already acted on; the per-tally generalisation of `TrxStore.setReleased`).
	 */
	setReleased(transactionCode: string, tally: string, effect: ReleaseEffect): Promise<void>
	/** The finalized effect stored for `(transactionCode, tally)`, or `undefined` when not released. */
	getReleaseDecision(transactionCode: string, tally: string): Promise<ReleaseEffect | undefined>
	/**
	 * Every transactionCode for which a lift core is stored — open or settled. The node's resume()
	 * iterates these; "finished" is the node's own terminal check (the private `settled()`), not the
	 * store's, because the store cannot evaluate the rule set or know which tallies this node holds.
	 */
	listLifts(): Promise<readonly string[]>
}

/**
 * Merge two verified-{@link ProofFact} sets into one — the `ProofFact` analogue of `mergeFacts`, and
 * the settlement node's convergence primitive. De-duplicates on the SAME key `mergeFacts` uses
 * (`factId(fact) + '|' + fact.key`); on a residual collision — same identity and key class, but a
 * different `names`, signature, or claimed key — it keeps the entry with the lexicographically least
 * tuple `(canonicalFactJson(fact), sig, signerKey ?? '')`, and sorts the output by that tuple. The
 * merge is therefore **commutative, associative and idempotent by construction**, and — because the
 * tuple's first component is `mergeFacts`'s own collision/sort serialisation — it provably agrees
 * with `mergeFacts` on the `SignedFact` projection: two nodes exchanging deliveries in any order end
 * with byte-identical `ProofFact` arrays whose fact projection is exactly `mergeFacts` of the parts.
 *
 * (Two genuine signatures for one identity + key class can differ only under a non-deterministic
 * signature scheme; the tuple order picks one deterministically either way — and both bytes remain
 * valid, so dropping one loses no authenticity.)
 */
export function mergeProofFacts(a: readonly ProofFact[], b: readonly ProofFact[]): readonly ProofFact[] {
	const byKey = new Map<string, { pf: ProofFact; tuple: string }>()
	for (const pf of [...a, ...b]) {
		const key = `${factId(pf.fact)}|${pf.fact.key}`
		const tuple = proofFactTuple(pf)
		const prev = byKey.get(key)
		if (!prev || tuple < prev.tuple) {
			byKey.set(key, { pf, tuple })
		}
	}
	return [...byKey.values()]
		.sort((x, y) => (x.tuple < y.tuple ? -1 : x.tuple > y.tuple ? 1 : 0))
		.map((entry) => entry.pf)
}

/**
 * The total order {@link mergeProofFacts} sorts and tie-breaks by. NUL-joined rather than
 * `JSON.stringify([...])` so component order IS string order (every component is NUL-free:
 * canonical JSON, and base64url signature/key).
 */
function proofFactTuple(pf: ProofFact): string {
	return `${canonicalFactJson(pf.fact)}\u0000${pf.sig}\u0000${pf.signerKey ?? ''}`
}

/** Whether two merged (normalized) `ProofFact` arrays hold the same facts — the push skip test. */
export function sameProofFactSets(a: readonly ProofFact[], b: readonly ProofFact[]): boolean {
	if (a.length !== b.length) {
		return false
	}
	for (let index = 0; index < a.length; index++) {
		if (proofFactTuple(a[index]) !== proofFactTuple(b[index])) {
			return false
		}
	}
	return true
}

/**
 * Reference in-memory {@link SettlementStore} for tests and the simulator. Holds the objects the
 * node hands it by reference; the node's contract is that those objects are already serialisable
 * (plain, DAG-CBOR-round-trippable) and that it never mutates a saved object in place (it saves a
 * distinct merged array per save and a distinct delivery snapshot per push — the same discipline
 * `MemoryTrxStore`'s peer-record NOTE demands).
 */
export class MemorySettlementStore implements SettlementStore {
	private readonly liftRefs = new Map<string, LiftRef>()
	private readonly facts = new Map<string, readonly ProofFact[]>()
	private readonly peerDeliveries = new Map<string, FactDelivery>()
	/** `tx\u0000tally` → the finalized release effect; presence IS the per-tally release-once flag. */
	private readonly released = new Map<string, ReleaseEffect>()

	getLiftRef(transactionCode: string): Promise<LiftRef | undefined> {
		return Promise.resolve(this.liftRefs.get(transactionCode))
	}

	saveLiftRef(liftRef: LiftRef): Promise<void> {
		this.liftRefs.set(liftRef.transactionCode, liftRef)
		return Promise.resolve()
	}

	getFacts(transactionCode: string): Promise<readonly ProofFact[]> {
		return Promise.resolve(this.facts.get(transactionCode) ?? [])
	}

	saveFacts(transactionCode: string, facts: readonly ProofFact[]): Promise<void> {
		this.facts.set(transactionCode, facts)
		return Promise.resolve()
	}

	getPeerDelivery(transactionCode: string, address: string): Promise<FactDelivery | undefined> {
		return Promise.resolve(this.peerDeliveries.get(pairKey(transactionCode, address)))
	}

	savePeerDelivery(transactionCode: string, address: string, delivery: FactDelivery): Promise<void> {
		this.peerDeliveries.set(pairKey(transactionCode, address), delivery)
		return Promise.resolve()
	}

	isReleased(transactionCode: string, tally: string): Promise<boolean> {
		return Promise.resolve(this.released.has(pairKey(transactionCode, tally)))
	}

	setReleased(transactionCode: string, tally: string, effect: ReleaseEffect): Promise<void> {
		// First writer wins: a release is terminal, so never overwrite the recorded effect.
		const key = pairKey(transactionCode, tally)
		if (!this.released.has(key)) {
			this.released.set(key, effect)
		}
		return Promise.resolve()
	}

	getReleaseDecision(transactionCode: string, tally: string): Promise<ReleaseEffect | undefined> {
		return Promise.resolve(this.released.get(pairKey(transactionCode, tally)))
	}

	listLifts(): Promise<readonly string[]> {
		return Promise.resolve([...this.liftRefs.keys()])
	}
}

/**
 * The composite key for per-peer and per-tally maps. A NUL byte separates the transaction code from
 * the second component so no pair can collide with another (codes, addresses and tally nonces are
 * base64url, hence NUL-free).
 */
function pairKey(transactionCode: string, second: string): string {
	return `${transactionCode}\u0000${second}`
}
