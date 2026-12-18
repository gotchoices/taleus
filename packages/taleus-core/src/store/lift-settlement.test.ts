import {
	canonicalEdgeLeaf,
	cidOf,
	equivocationRule,
	linksRoot,
	makeNonce,
	MemberTypes,
	payeeDecidesRuleSet,
	recordDigest,
	settlesUnder,
	valuesRoot,
	votersRoot,
	type ConsensusMethod,
	type DependentMember,
	type EdgeLeafTerms,
	type LinkLeaf,
} from 'tallynet'
import { setDisclose, type SaltedLeaf } from '@optimystic/quereus-plugin-crypto'

import { sign } from '../crypto/index.js'
import { toText } from '../lift/digest.js'
import { digest, newKey, signText, type KeyPairText } from './index.js'
import type { RowWrite } from './strand.js'
import { TODAY, trading } from '../tally/test-harness.js'

/**
 * The voter-majority settlement gate, end to end, against the real draft1 schema in a real Quereus
 * database. The schema no longer settles a lift on a single referee signature: `Ledger.LiftFinalize`
 * (commit, `C` face) and `LiftVoid.VoidMajority` (void, `NC` face) RECOMPUTE a strict-majority voter
 * tally from the finalize/void row's own columns -- the record digest the voters signed, who the voters
 * are, and that this edge's leg is one the voters signed -- and admit the row only if a majority of the
 * record's own voter set signed the deciding face.
 *
 * Every piece of settlement evidence here is built from TallyNet's PURE helpers (`votersRoot`,
 * `linksRoot`, `canonicalEdgeLeaf`, `recordDigest`, `makeNonce`) and the crypto plugin's `setDisclose`,
 * exactly as the lift agent would, then handed to the schema as row columns. The byte-parity between
 * those off-database helpers and the database's own `digest()`/`set_commit()` is pinned separately by
 * `src/lift/digest-parity.test.ts`; this file trusts that parity and proves the GATE on top of it:
 * a well-formed settlement is accepted, and every tampered one is rejected.
 *
 * NOTE: this is the first test that inserts a `Kind='lift'` Ledger row or a `LiftVoid` row, so it is the
 * first thing that forces Quereus to PLAN and EXECUTE the correlated `New.*` references inside those
 * constraints' factored `from (select ...)` subqueries. The happy path existing at all is the proof
 * that the factored form plans.
 */

/* ── fixture constants ─────────────────────────────────────────────────────────────────────────────── */

const EXPIRY = '2026-04-01' // >= TODAY ('2026-03-02'), per PendingLift.ExpiryValid
const LIFT_ID = 'lift:1'
const TX = 'tx-lift-aaaa'
const SC = 'sc-lift-aaaa'

/** Strict-majority (1/2), default 'neither' equivocation -- the ordinary lift method. */
const METHOD: ConsensusMethod = { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2 }

/* ── pure builders (mirror the lift agent) ──────────────────────────────────────────────────────────── */

/** One `V` member per voter key -- the topology shape `recordDigest` filters its voter set from. */
function membersOf(voterKeys: readonly string[]): DependentMember[] {
	return voterKeys.map(key => ({ types: [MemberTypes.voter], address: { key } }))
}

/** A salted-leaf set as `set_commit`/`set_disclose` read it (name=nonce, value=terms, per-link salt). */
function saltedLeaves(links: readonly LinkLeaf[]): SaltedLeaf[] {
	return links.map(l => ({ name: l.nonce, value: canonicalEdgeLeaf(l.terms), salt: l.salt }))
}

/** The array-form leaf the schema reads (`LinkLeaf`/`VoterLeaves` columns are `[name, value, salt]` arrays). */
function leafArray(link: LinkLeaf): [string, string, string] {
	return [link.nonce, canonicalEdgeLeaf(link.terms), link.salt]
}

/** The opaque leaf digests of every leg EXCEPT the disclosed one -- the `HiddenLinks` column. */
function hiddenFor(links: readonly LinkLeaf[], discloseNonce: string): string[] {
	return [...setDisclose(saltedLeaves(links), [discloseNonce]).hidden]
}

/* ── the record a sample's voters sign over, and its signatures ──────────────────────────────────────── */

interface Fixture {
	tally: Awaited<ReturnType<typeof trading>>['tally']
	jan: Awaited<ReturnType<typeof trading>>['jan']
	sam: Awaited<ReturnType<typeof trading>>['sam']
	voters: KeyPairText[]
	voterKeys: string[]
	links: LinkLeaf[]
	legThis: LinkLeaf
	legOther: LinkLeaf
	record: Parameters<typeof recordDigest>[1]
	/** A voter signature `{a,s,f}` over the record for `face`; `over` can sign a DIFFERENT face's bytes (garbage). */
	sig: (voter: KeyPairText, face: 'C' | 'NC', signBytesOf?: 'C' | 'NC') => { a: string; s: string; f: string }
	finalize: (over?: Record<string, unknown>) => RowWrite
	voidRow: (over?: Record<string, unknown>) => RowWrite
}

/**
 * A fresh open tally with an 'S'-issued pledge filed (Units 5000, dated TODAY), a 3-voter set, and a
 * 2-leg route (this edge + one other). Returns builders for a finalize row and a void row whose defaults
 * are the happy path, so a tamper test overrides exactly the column it attacks.
 */
async function setup(): Promise<Fixture> {
	const t = await trading()
	const { jan, sam, tally, cid } = t

	// Three voters, and the record they will sign.
	const voters = [newKey(), newKey(), newKey()]
	const voterKeys = voters.map(v => v.publicKey)

	// A 2-leg route: legThis is this tally's edge (matches the pledge terms), legOther is a sibling leg
	// in the same route (different terms) -- needed to prove the in-route/terms-mismatch distinction.
	const terms = (issuer: 'S' | 'F', units: string): EdgeLeafTerms => ({ issuer, units, date: TODAY, expiry: EXPIRY })
	const legThis: LinkLeaf = { nonce: makeNonce(SC, 'link-this'), terms: terms('S', '5000'), salt: toText(new Uint8Array(16).fill(7)) }
	const legOther: LinkLeaf = { nonce: makeNonce(SC, 'link-other'), terms: terms('F', '900'), salt: toText(new Uint8Array(16).fill(9)) }
	const links = [legThis, legOther]

	const record = {
		transactionCode: TX,
		sessionCode: SC,
		topology: { members: membersOf(voterKeys), links: {} },
		method: METHOD,
		ruleSet: cidOf(payeeDecidesRuleSet),
		ruleSetValues: {},
		linksRoot: linksRoot(links),
	}

	// File the issuer-signed pledge (6-field pledge digest; RefereeKey is an inert anchor column).
	await tally.propose([
		{
			table: 'PendingLift',
			row: {
				LiftId: LIFT_ID,
				RefereeKey: newKey().publicKey,
				Issuer: 'S',
				Units: 5000,
				Date: TODAY,
				Expiry: EXPIRY,
				SignerKey: jan.keys[0].publicKey,
				Signature: signText(jan.keys[0], digest(cid, LIFT_ID, 'S', 5000, TODAY, EXPIRY)),
			},
		},
	])

	const sig = (voter: KeyPairText, face: 'C' | 'NC', signBytesOf: 'C' | 'NC' = face) => ({
		a: voter.publicKey,
		s: toText(sign(voter.secretKey, recordDigest(signBytesOf, record))),
		f: face,
	})

	// The evidence columns shared by a finalize and a void (only the deciding face differs).
	const evidence = {
		TransactionCode: TX,
		SessionCode: SC,
		Weighting: METHOD.weighting,
		ThresholdNum: METHOD.thresholdNum,
		ThresholdDen: METHOD.thresholdDen,
		Equivocation: equivocationRule(METHOD),
		RuleSet: record.ruleSet, // the CID the voters signed; KindColumnsConsistent forces NOT NULL on a lift row
		ValuesRoot: valuesRoot(record.ruleSetValues), // disclosed root (empty map = a real root, no '' sentinel)
		VotersRoot: votersRoot(voterKeys),
		VoterLeaves: JSON.stringify(voterKeys.map(k => [k, k, k])),
		LinksRoot: linksRoot(links),
		LinkLeaf: JSON.stringify([leafArray(legThis)]),
		HiddenLinks: JSON.stringify(hiddenFor(links, legThis.nonce)),
	}

	const finalize = (over: Record<string, unknown> = {}): RowWrite => ({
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
			...evidence,
			Signatures: JSON.stringify([sig(voters[0], 'C'), sig(voters[1], 'C'), sig(voters[2], 'C')]),
			...over,
		},
	})

	const voidRow = (over: Record<string, unknown> = {}): RowWrite => ({
		table: 'LiftVoid',
		row: {
			LiftId: LIFT_ID,
			...evidence,
			Signatures: JSON.stringify([sig(voters[0], 'NC'), sig(voters[1], 'NC'), sig(voters[2], 'NC')]),
			...over,
		},
	})

	return { tally, jan, sam, voters, voterKeys, links, legThis, legOther, record, sig, finalize, voidRow }
}

/** The settled stock-perspective balance both replicas agree on. */
async function settled(f: Fixture): Promise<number | undefined> {
	const r = await f.tally.seesOne<{ Balance: number }>(f.jan, 'select Balance from App.SettledBalance')
	return r?.Balance
}

/** The lift Ledger rows (a finalize is `Kind='lift'`). */
function liftRows(f: Fixture): Promise<{ Id: string }[]> {
	return f.tally.sees<{ Id: string }>(f.jan, "select Id from App.Ledger where Kind = 'lift'")
}

/* ── finalize: the commit (`C`) majority ────────────────────────────────────────────────────────────── */

describe('lift finalize -- voter-commit majority', () => {
	it('accepts a well-formed finalize: 3 voters all sign C, strict-majority threshold', async () => {
		const f = await setup()
		await f.tally.propose([f.finalize()])

		// The pledge settled: a Kind='lift' row landed, the stock-perspective balance moved by -5000
		// (stock-issued), and the pledge is no longer an open reservation.
		await expect(liftRows(f)).resolves.toEqual([{ Id: 'finalize:1' }])
		await expect(settled(f)).resolves.toBe(-5000)
		await expect(f.tally.sees(f.jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
	})

	it('rejects a sub-threshold finalize: only 1 of 3 voters signs C', async () => {
		const f = await setup()
		expect(await f.tally.refuses([f.finalize({ Signatures: JSON.stringify([f.sig(f.voters[0], 'C')]) })])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
	})

	it('does not count a C signature from a non-member key (a lone member is sub-majority)', async () => {
		const f = await setup()
		const outsider = newKey()
		// One genuine voter + one outsider, both C. Only the member counts -> 1 of 3 -> rejected.
		const sigs = JSON.stringify([f.sig(f.voters[0], 'C'), f.sig(outsider, 'C')])
		expect(await f.tally.refuses([f.finalize({ Signatures: sigs })])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
	})

	it('cannot reach majority by stuffing the list with non-member C votes', async () => {
		const f = await setup()
		const [o1, o2, o3] = [newKey(), newKey(), newKey()]
		// One member C, padded with three outsider C votes: still 1 of 3 members -> rejected.
		const sigs = JSON.stringify([f.sig(f.voters[0], 'C'), f.sig(o1, 'C'), f.sig(o2, 'C'), f.sig(o3, 'C')])
		expect(await f.tally.refuses([f.finalize({ Signatures: sigs })])).toBeTruthy()
	})

	it('collapses duplicate signatures from one voter to a single distinct vote', async () => {
		const f = await setup()
		// The same voter, three times. `count(distinct ... '$.a')` collapses them -> 1 of 3 -> rejected.
		const sigs = JSON.stringify([f.sig(f.voters[0], 'C'), f.sig(f.voters[0], 'C'), f.sig(f.voters[0], 'C')])
		expect(await f.tally.refuses([f.finalize({ Signatures: sigs })])).toBeTruthy()
	})

	it('rejects a swapped voter set: VoterLeaves no longer reconstructs the signed VotersRoot', async () => {
		const f = await setup()
		// Keep VotersRoot (what the voters signed) but swap VoterLeaves to a fresh set:
		// set_verify(VotersRoot, VoterLeaves, '[]') is false, and the real voters are no longer members.
		const strangers = [newKey().publicKey, newKey().publicKey, newKey().publicKey]
		const leaves = JSON.stringify(strangers.map(k => [k, k, k]))
		expect(await f.tally.refuses([f.finalize({ VoterLeaves: leaves })])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
	})

	it("rejects a leg leaf that is not in the voter-signed route (set_verify fails)", async () => {
		const f = await setup()
		// Same terms as this edge (so the terms check would pass) but a salt not in LinksRoot, so the
		// leaf's digest is not one the committed set contains -> set_verify(LinksRoot, ...) is false.
		const forged: [string, string, string] = [f.legThis.nonce, canonicalEdgeLeaf(f.legThis.terms), toText(new Uint8Array(16).fill(99))]
		expect(await f.tally.refuses([f.finalize({ LinkLeaf: JSON.stringify([forged]) })])).toBeTruthy()
	})

	it('rejects a leg that is genuinely in the route but whose terms differ from the pledge', async () => {
		const f = await setup()
		// Disclose legOther -- a real member of LinksRoot, so set_verify passes -- but its terms are
		// 'F|900|...', not the pledge's 'S|5000|...', so the disclosed-terms == pledge-terms check fails.
		const sibling = JSON.stringify([leafArray(f.legOther)])
		const hidden = JSON.stringify(hiddenFor(f.links, f.legOther.nonce))
		expect(await f.tally.refuses([f.finalize({ LinkLeaf: sibling, HiddenLinks: hidden })])).toBeTruthy()
	})

	it("excludes an equivocator under 'neither': a verifying C+NC voter counts in neither tally", async () => {
		const f = await setup()
		// v0 is a verifying equivocator (C and NC both verify), v1 signs C. Without exclusion that is
		// 2 of 3 -> majority; under 'neither' v0 drops out -> 1 of 3 -> rejected.
		const sigs = JSON.stringify([
			f.sig(f.voters[0], 'C'),
			f.sig(f.voters[0], 'NC'),
			f.sig(f.voters[1], 'C'),
		])
		expect(await f.tally.refuses([f.finalize({ Signatures: sigs })])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
	})

	it('still counts a voter whose opposite-face NC signature does not verify (garbage NC is not equivocation)', async () => {
		const f = await setup()
		// Same shape as the equivocator case, but v0's NC is garbage (signs the C bytes, labelled NC), so
		// it does not verify as an NC. v0 is NOT excluded -> v0 + v1 = 2 of 3 -> majority -> accepted.
		const sigs = JSON.stringify([
			f.sig(f.voters[0], 'C'),
			f.sig(f.voters[0], 'NC', 'C'), // garbage NC: bytes are the C preimage
			f.sig(f.voters[1], 'C'),
		])
		await f.tally.propose([f.finalize({ Signatures: sigs })])
		await expect(liftRows(f)).resolves.toEqual([{ Id: 'finalize:1' }])
	})

	it('rejects a finalize after the lift has been voided (NotVoided)', async () => {
		const f = await setup()
		await f.tally.propose([f.voidRow()])
		expect(await f.tally.refuses([f.finalize()])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
	})

	it('rejects a finalize whose settled Units differ from the pledge (no over-settlement)', async () => {
		const f = await setup()
		// A full voter-C majority, but the finalize row claims 9999 where the pledge reserved 5000. Clause
		// (b) (`New.Units = pledge.Units`) is what the settled delta is taken from, so an inflated finalize
		// must be refused or a party could settle more than was ever pledged on this edge. The disclosed leg
		// still reads 'S|5000|...', so only (b) rejects -- the voter majority and route proofs all pass.
		expect(await f.tally.refuses([f.finalize({ Units: 9999 })])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
		await expect(settled(f)).resolves.toBe(0)
	})

	it('rejects a finalize naming a lift with no pledge (the load-bearing exists guard)', async () => {
		const f = await setup()
		// No PendingLift exists for 'lift:ghost'. Without LiftFinalize's leading `exists` guard every
		// `PendingLift.*` sub-select is NULL and the whole CHECK is NULL -> ACCEPT (a Quereus CHECK passes on
		// NULL); the guard forces a definite FALSE. A well-formed finalize pointed at a non-existent lift must
		// still be refused and settle nothing.
		expect(await f.tally.refuses([f.finalize({ LiftId: 'lift:ghost' })])).toBeTruthy()
		await expect(liftRows(f)).resolves.toEqual([])
		await expect(settled(f)).resolves.toBe(0)
	})
})

/* ── void: the void (`NC`) majority ─────────────────────────────────────────────────────────────────── */

describe('lift void -- voter-void majority', () => {
	it('accepts a well-formed void: 3 voters all sign NC, strict-majority threshold', async () => {
		const f = await setup()
		await f.tally.propose([f.voidRow()])

		// The pledge is voided: no settled Ledger row, and the pledge drops out of the open set.
		await expect(f.tally.sees(f.jan, 'select LiftId from App.LiftVoid')).resolves.toEqual([{ LiftId: LIFT_ID }])
		await expect(liftRows(f)).resolves.toEqual([])
		await expect(f.tally.sees(f.jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
	})

	it('rejects a sub-threshold void: only 1 of 3 voters signs NC', async () => {
		const f = await setup()
		expect(await f.tally.refuses([f.voidRow({ Signatures: JSON.stringify([f.sig(f.voters[0], 'NC')]) })])).toBeTruthy()
		await expect(f.tally.sees(f.jan, 'select LiftId from App.LiftVoid')).resolves.toEqual([])
	})

	it('rejects a void after the lift has been finalized (NotFinalized)', async () => {
		const f = await setup()
		await f.tally.propose([f.finalize()])
		expect(await f.tally.refuses([f.voidRow()])).toBeTruthy()
		await expect(f.tally.sees(f.jan, 'select LiftId from App.LiftVoid')).resolves.toEqual([])
	})
})

/* ── the settlement math this gate recomputes (a guard, not the gate) ───────────────────────────────── */

// NOTE: every schema-level case here runs the DEFAULT method -- 'neither' equivocation, 1/2 threshold.
// The non-default 'first-vote' rule and non-1/2 thresholds (e.g. 2/3) flow through the SAME inline
// comparison and the SAME `New.Equivocation`-bound digest, so they are covered abstractly (settlesUnder
// below + digest-parity.test.ts's 2/3 sample) but not driven end to end through LiftFinalize/VoidMajority.
// If a non-default method is ever made reachable by default, add a schema-level case at that method.
describe('settlesUnder (the math the schema inlines)', () => {
	it('matches the strict-majority + threshold rule the schema reconstructs', () => {
		// 2 of 3 settles under 1/2; 1 of 3 does not. Pinned so the schema's inline `Cnt*2 > Tot and
		// Cnt*ThresholdDen >= ThresholdNum*Tot` and tallynet's helper cannot silently drift apart.
		expect(settlesUnder(METHOD, 2, 3)).toBe(true)
		expect(settlesUnder(METHOD, 1, 3)).toBe(false)
	})
})
