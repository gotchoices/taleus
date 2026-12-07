/**
 * The **real entity's shared tally record**: a schema-emulating, in-memory `EdgeStrand` the real
 * (`taleus-core`-backed) entity books a committed lift into, one per tally. A tally is ONE shared record both
 * partners read and write (see `ledger.ts`'s `BalanceState` for the fast entity's plainer equivalent, and
 * docs/design.md § The entity interface). Where the fast entity decrements a balance directly, the real entity
 * must run `taleus-core`'s real finalize/void gates — so this reproduces the tally schema's lift gates
 * (schema/draft1.qsql) in memory and verifies settlement through the exported `verifyVoterMajority` (check (a):
 * a deciding voter majority signed the record digest) + `edgeInRecord` (check (b): this edge is a leg of the
 * voter-signed route).
 *
 * `taleus-core` exports NO production shared-record implementation — its only one, `InMemoryTally`, is
 * test-harness-only (build-excluded, not exported) — so tallysim brings its own, modelled line-for-line on it.
 *
 * ── Microtask-only (the virtual-clock contract) ────────────────────────────────────────────────────────────
 * Every async method settles within MICROTASKS (`Promise.resolve()` / a rejected promise) — no macrotask, no
 * real I/O. A real `await` on I/O here would risk draining the simulator's virtual clock (see
 * `tallynet-virtual-clock-macrotask-guard`). This is also why the simulator does NOT run a Quereus DB per tally:
 * genuine async I/O would break the clock, and a DB per tally is far too heavy for a large simulated network.
 *
 * NOTE: the AUTHORITATIVE lift gate is Quereus (the tally sApp schema); this strand is agent-layer BEHAVIOURAL
 * parity while no live Quereus lift-runner exists. If a live runner ever lands in taleus-core, swap this strand
 * for a thin adapter over it (the same tripwire `InMemoryTally`'s class doc carries).
 *
 * ── Settled-history retention (tallysim-only, on top of the gates) ─────────────────────────────────────────
 * Unlike `InMemoryTally` (which keeps everything — it lives for one short test), this strand supports the
 * SIMULATOR's long-run retention policy: the year-long trading run never re-reads a settled lift, so
 * {@link RealStrand.pruneSettled} lets the driver drop a finalized/voided pledge once its lift has fully
 * booked, and the inspection ledger rows are kept only on explicit opt-in (`retainLedger`) while
 * {@link RealStrand.ledgerLength} keeps the row COUNT (the chit-ref sequence) always. The behavioural gates
 * (single-finalize, void-after-finalize, PK collision, settled-balance sum) are untouched — pruning a settled
 * pledge can never change them for a live lift, because every lift's per-tally liftId is unique.
 */

import {
	edgeInRecord,
	verifyVoterMajority,
	type EdgeStatus,
	type EdgeStrand,
	type PledgeRow,
	type VoterEvidence,
} from 'taleus-core'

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
 * One tally strand's lift state, reproducing the schema's lift gates in-memory (schema/draft1.qsql):
 * single-finalize + finalize-after-void exclusion (`Ledger.LiftFinalize`), void-after-finalize exclusion
 * (`LiftVoid.NotFinalized`), PK collision, and the settled balance (`SettledBalance`, a sum). The
 * referee-signature checks are replaced by the **voter-majority** verification over the record digest (check
 * (a)) plus the this-edge-is-in-the-route check (check (b)).
 *
 * NOTE: the AUTHORITATIVE gate is Quereus (the tally sApp schema); this is agent-layer behavioural parity
 * while no live Quereus lift-runner exists. If a live runner ever lands in taleus-core, swap this strand for a
 * thin adapter over it. (Same tripwire `InMemoryTally`'s class doc carries.)
 */
export class RealStrand implements EdgeStrand {
	private readonly pledges = new Map<string, StoredPledge>()
	/** Settled, stock-perspective balance (BalanceCorrect: Issuer='F' → +Units, 'S' → −Units). */
	private settled: bigint
	/** Count of every ledger row ever appended (finalizes + chits) — the always-kept chit-ref sequence. */
	private ledgerCount = 0
	/**
	 * Settled ledger rows (mirrors `Ledger` rows), retained ONLY under the `retainLedger` opt-in — an
	 * inspection aid for tests. Production paths read nothing but the count ({@link ledgerLength}), so the
	 * long trading run leaves this `undefined` and retains no per-row history.
	 */
	readonly finalizedLedger?: Array<{ liftId: string; delta: bigint; balance: bigint }>

	constructor(
		readonly cid: string,
		readonly linkId: string,
		initialSettled = 0n,
		retainLedger = false,
	) {
		this.settled = initialSettled
		if (retainLedger) {
			this.finalizedLedger = []
		}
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
				reserved += RealStrand.delta(p.row)
			}
		}
		return reserved
	}

	/** Settled (authoritative signed) balance, stock-perspective. */
	settledBalance(): bigint {
		return this.settled
	}

	/** How many ledger rows (finalizes + chits) this strand has ever appended — the chit-ref sequence number. */
	ledgerLength(): number {
		return this.ledgerCount
	}

	/** Append one ledger row: always counted; the row itself is retained only under the `retainLedger` opt-in. */
	private appendLedger(liftId: string, delta: bigint): void {
		this.ledgerCount++
		this.finalizedLedger?.push({ liftId, delta, balance: this.settled })
	}

	/**
	 * Drop the pledge for `liftId` iff it is SETTLED (finalized or voided) — the simulator's per-lift
	 * retention hook (see the class doc). An open pledge is never dropped (it is what `reservedBalance`
	 * sums), and an unknown liftId is a no-op. After pruning, `status(liftId)` reports un-pledged — so the
	 * caller must be past every idempotent re-apply of that lift (the trading driver books each lift exactly
	 * once, then prunes).
	 */
	pruneSettled(liftId: string): void {
		const p = this.pledges.get(liftId)
		if (p && (p.finalized || p.voided)) {
			this.pledges.delete(liftId)
		}
	}

	// Mutators return a REJECTED promise on a rejected insert (never a synchronous throw — a Promise-returning
	// method must not throw before it returns), faithful to a real async Quereus insert failing. `fail()` keeps
	// the guard bodies terse.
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
		if (!verifyVoterMajority(evidence, 'commit')) {
			return fail(`LiftFinalize: voter commit majority does not verify for LiftId ${liftId}`)
		}
		if (!edgeInRecord(evidence, this.linkId, p.row)) {
			return fail(`LiftFinalize: edge not in the voter-signed record for LiftId ${liftId}`)
		}
		p.finalized = true
		this.settled += RealStrand.delta(p.row)
		this.appendLedger(liftId, RealStrand.delta(p.row))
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

	/**
	 * Apply a **direct chit** — a direct pledge outside any lift, which the schema accepts when duly signed by
	 * its issuer with none of the lift gates (`docs/trading-variables.md` § Policy, not a gate; architecture.md
	 * § Ledger Operation). The trading tier's call-due settles and clearing relay margins book through this (via
	 * `TallyStore.settle`). The signature machinery is out of scope for the sim's observer-applied settle, so
	 * this moves the settled balance by the stock-perspective `delta` and logs a ledger row (`ref` as its id) —
	 * the in-memory mirror of a `Ledger Kind='chit'` insert. Synchronous: no gate consults async state.
	 */
	chit(ref: string, delta: bigint): void {
		this.settled += delta
		this.appendLedger(ref, delta)
	}

	status(liftId: string): Promise<EdgeStatus> {
		const p = this.pledges.get(liftId)
		return Promise.resolve({ pledged: p !== undefined, finalized: p?.finalized ?? false, voided: p?.voided ?? false })
	}
}
