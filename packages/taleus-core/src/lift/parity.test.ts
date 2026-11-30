/**
 * "One settlement, both checkers agree." A single voter-set settlement record, built once with the lift
 * agent's own helpers, is checked TWO ways and must get the SAME verdict from each:
 *
 *   - **the agent, off-database** — `verifyVoterMajority` (a deciding majority of the record's voter set
 *     signed the face over tallynet's record digest) + `edgeInRecord` (this edge's leg is in the signed
 *     route with matching settlement terms); and
 *   - **the tally database** — the real `draft1` schema's `Ledger.LiftFinalize` / `LiftVoid.VoidMajority`,
 *     which RECOMPUTE the same majority from the finalize/void row's own columns.
 *
 * The row the database sees is produced by the agent's shared `buildEvidenceRow` (commit.ts) from the same
 * `VoterEvidence` the agent checkers read, so a happy path is accepted by BOTH and every tamper is rejected
 * by BOTH. The byte-parity between the agent's off-database digest/roots and the database's own
 * `digest()`/`set_commit()` is pinned separately by `digest-parity.test.ts`; this file trusts that parity
 * and proves the two gates reach the same decision on top of it. (The database-only tamper matrix lives in
 * `src/store/lift-settlement.test.ts`; this file is specifically the agent↔database agreement proof.)
 */

import type { ConsensusMethod } from 'tallynet'

import {
	buildEvidenceRow,
	buildPledgeRow,
	edgeInRecord,
	verifyVoterMajority,
	type OwnedEdge,
	type VoterEvidence,
} from './commit.js'
import { buildVoterEvidence, identity, InMemoryTally, voter, type EdgeInput, type Voter } from './test-harness.js'
import { digest, newKey, signText } from '../store/index.js'
import type { RowWrite } from '../store/strand.js'
import { TODAY, trading } from '../tally/test-harness.js'

/* ── fixture constants ───────────────────────────────────────────────────────────────────────────────── */

const EXPIRY = '2026-04-01' // >= TODAY ('2026-03-02'), per PendingLift.ExpiryValid
const LIFT_ID = 'lift:1'
const TX = 'tx-parity-aaaa'
const SC = 'sc-parity-aaaa'
const UNITS = 5000n
/** This edge's leg; LINK_OTHER is a sibling leg of the same route (different terms). */
const LINK_THIS = 'link-this'
const LINK_OTHER = 'link-other'
/** Strict-majority (1/2), default 'neither' equivocation — the ordinary lift method. */
const METHOD: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2 }
/** The pledged terms both checkers match this edge against (equal to legThis). */
const PLEDGED = { issuer: 'S' as const, units: UNITS, date: TODAY, expiry: EXPIRY }

/** The 2-leg route every record carries: legThis (this edge, S|5000) + legOther (sibling, F|900). */
function edgesFor(): EdgeInput[] {
	return [
		{ liftId: LIFT_ID, linkId: LINK_THIS, issuer: 'S', units: UNITS, date: TODAY, expiry: EXPIRY },
		{ liftId: 'lift:other', linkId: LINK_OTHER, issuer: 'F', units: 900n, date: TODAY, expiry: EXPIRY },
	]
}

/** Build a settled {@link VoterEvidence} whose members are `voters` and whose signatures are `votes`. */
function evidenceOf(voters: Voter[], votes: { voter: Voter; face: 'C' | 'NC' }[]): VoterEvidence {
	return buildVoterEvidence({ sessionCode: SC, transactionCode: TX, edges: edgesFor(), voters, votes, method: METHOD })
}

type Trading = Awaited<ReturnType<typeof trading>>

/** File the issuer-signed `PendingLift` for legThis (6-field pledge digest; RefereeKey is an inert anchor). */
async function filePledge(t: Trading): Promise<void> {
	await t.tally.propose([
		{
			table: 'PendingLift',
			row: {
				LiftId: LIFT_ID,
				RefereeKey: newKey().publicKey, // inert anchor column — in no digest, gates nothing
				Issuer: 'S',
				Units: 5000,
				Date: TODAY,
				Expiry: EXPIRY,
				SignerKey: t.jan.keys[0].publicKey,
				Signature: signText(t.jan.keys[0], digest(t.cid, LIFT_ID, 'S', 5000, TODAY, EXPIRY)),
			},
		},
	])
}

/** A `Ledger` finalize row whose evidence columns come from the agent's `buildEvidenceRow`. */
function finalizeRow(ev: VoterEvidence, linkId: string = LINK_THIS): RowWrite {
	return {
		table: 'Ledger',
		row: {
			Id: 'finalize:1',
			ContractNumber: 1,
			Issuer: 'S',
			Units: 5000,
			Date: TODAY,
			Kind: 'lift',
			LiftId: LIFT_ID,
			// Reference/Memo are declared NOT NULL; a lift finalize signs neither, so empty text stands in.
			Reference: '',
			Memo: '',
			...buildEvidenceRow(ev, { linkId }),
		},
	}
}

/** A `LiftVoid` row whose evidence columns come from the agent's `buildEvidenceRow`. */
function voidRow(ev: VoterEvidence, linkId: string = LINK_THIS): RowWrite {
	return { table: 'LiftVoid', row: { LiftId: LIFT_ID, ...buildEvidenceRow(ev, { linkId }) } }
}

/** The settled stock-perspective balance. */
async function settled(t: Trading): Promise<number | undefined> {
	const r = await t.tally.seesOne<{ Balance: number }>(t.jan, 'select Balance from App.SettledBalance')
	return r?.Balance
}

/** The lift Ledger rows (a finalize is `Kind='lift'`). */
function liftRows(t: Trading): Promise<{ Id: string }[]> {
	return t.tally.sees<{ Id: string }>(t.jan, "select Id from App.Ledger where Kind = 'lift'")
}

/* ── happy path: BOTH checkers accept the SAME evidence ──────────────────────────────────────────────── */

describe('voter-set settlement parity: the agent checkers and the tally database agree', () => {
	it('finalize — a 3-voter unanimous C is accepted by the agent AND the schema', async () => {
		const voters = [voter(), voter(), voter()]
		const ev = evidenceOf(voters, voters.map((v) => ({ voter: v, face: 'C' as const })))

		// Agent, off-database.
		expect(verifyVoterMajority(ev, 'commit')).toBe(true)
		expect(edgeInRecord(ev, LINK_THIS, PLEDGED)).toBe(true)

		// Database — the SAME evidence, as the agent's own row builder emits it.
		const t = await trading()
		await filePledge(t)
		await t.tally.propose([finalizeRow(ev)])
		await expect(liftRows(t)).resolves.toEqual([{ Id: 'finalize:1' }])
		await expect(settled(t)).resolves.toBe(-5000) // stock-issued → −Units
		await expect(t.tally.sees(t.jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
	})

	it('void — a 3-voter unanimous NC is accepted by the agent AND the schema', async () => {
		const voters = [voter(), voter(), voter()]
		const ev = evidenceOf(voters, voters.map((v) => ({ voter: v, face: 'NC' as const })))

		expect(verifyVoterMajority(ev, 'void')).toBe(true)
		expect(edgeInRecord(ev, LINK_THIS, PLEDGED)).toBe(true)

		const t = await trading()
		await filePledge(t)
		await t.tally.propose([voidRow(ev)])
		await expect(t.tally.sees(t.jan, 'select LiftId from App.LiftVoid')).resolves.toEqual([{ LiftId: LIFT_ID }])
		await expect(liftRows(t)).resolves.toEqual([])
		await expect(t.tally.sees(t.jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
	})

	/* ── tamper: BOTH checkers reject the SAME (tampered) evidence ──────────────────────────────────── */

	it('wrong voter — one member C + one outsider C is rejected by both (outsider never counts)', async () => {
		const voters = [voter(), voter(), voter()]
		const outsider = voter()
		const ev = evidenceOf(voters, [{ voter: voters[0], face: 'C' }, { voter: outsider, face: 'C' }])

		expect(verifyVoterMajority(ev, 'commit')).toBe(false) // only voters[0] is a member → 1 of 3

		const t = await trading()
		await filePledge(t)
		expect(await t.tally.refuses([finalizeRow(ev)])).toBeTruthy() // outsider not in VoterLeaves → 1 of 3
		await expect(liftRows(t)).resolves.toEqual([])
	})

	it('sub-threshold — only 1 of 3 C is rejected by both', async () => {
		const voters = [voter(), voter(), voter()]
		const ev = evidenceOf(voters, [{ voter: voters[0], face: 'C' }])

		expect(verifyVoterMajority(ev, 'commit')).toBe(false)

		const t = await trading()
		await filePledge(t)
		expect(await t.tally.refuses([finalizeRow(ev)])).toBeTruthy()
		await expect(liftRows(t)).resolves.toEqual([])
	})

	it('swapped leaf — disclosing the sibling leg (wrong terms) is rejected by both', async () => {
		const voters = [voter(), voter(), voter()]
		const ev = evidenceOf(voters, voters.map((v) => ({ voter: v, face: 'C' as const })))

		// The voter majority is valid, but legOther's terms (F|900) are NOT this pledge's (S|5000).
		expect(verifyVoterMajority(ev, 'commit')).toBe(true)
		expect(edgeInRecord(ev, LINK_OTHER, PLEDGED)).toBe(false)

		const t = await trading()
		await filePledge(t)
		// Derive the row disclosing legOther → schema's LinkLeaf terms != the pledge's → refuse.
		expect(await t.tally.refuses([finalizeRow(ev, LINK_OTHER)])).toBeTruthy()
		await expect(liftRows(t)).resolves.toEqual([])
	})

	it('swapped voter set — strangers as members, real voters as signers, rejected by both', async () => {
		const strangers = [voter(), voter(), voter()]
		const real = [voter(), voter(), voter()]
		// Members are the strangers; the signatures are the real voters (who are not members).
		const ev = buildVoterEvidence({
			sessionCode: SC,
			transactionCode: TX,
			edges: edgesFor(),
			voters: strangers,
			votes: real.map((v) => ({ voter: v, face: 'C' as const })),
			method: METHOD,
		})

		expect(verifyVoterMajority(ev, 'commit')).toBe(false) // signers are not members → 0 counted

		const t = await trading()
		await filePledge(t)
		expect(await t.tally.refuses([finalizeRow(ev)])).toBeTruthy() // real voters not in VoterLeaves → 0 of 3
		await expect(liftRows(t)).resolves.toEqual([])
	})

	it('finalize-after-void — the evidence is VALID; the gate is the prior void on the strand', async () => {
		// Unlike the cases above, the commit evidence here passes BOTH checkers. Finalize is blocked by
		// strand STATE (a void already settled this lift), not by the evidence — so the schema's NotVoided
		// clause and the strand double's NotVoided guard are the gate, not verifyVoterMajority/edgeInRecord.
		const voters = [voter(), voter(), voter()]
		const commitEv = evidenceOf(voters, voters.map((v) => ({ voter: v, face: 'C' as const })))
		const voidEv = evidenceOf(voters, voters.map((v) => ({ voter: v, face: 'NC' as const })))

		expect(verifyVoterMajority(commitEv, 'commit')).toBe(true)
		expect(edgeInRecord(commitEv, LINK_THIS, PLEDGED)).toBe(true)

		// Database: void first, then the (valid) finalize is refused by LiftFinalize's NotVoided clause.
		const t = await trading()
		await filePledge(t)
		await t.tally.propose([voidRow(voidEv)])
		expect(await t.tally.refuses([finalizeRow(commitEv)])).toBeTruthy()
		await expect(liftRows(t)).resolves.toEqual([])

		// Strand double: the same valid commit evidence is refused after a void (NotVoided), never settles twice.
		const strand = new InMemoryTally(t.cid, LINK_THIS)
		const owned: OwnedEdge = { liftId: LIFT_ID, linkId: LINK_THIS, strand, issuer: 'S', units: UNITS, date: TODAY, expiry: EXPIRY }
		await strand.pledge(buildPledgeRow(owned, identity().signer))
		await strand.void(LIFT_ID, voidEv)
		await expect(strand.finalize(LIFT_ID, commitEv)).rejects.toThrow(/NotVoided/)
	})
})
