import { cidOf, makeNonce, payeeDecidesRuleSet, recordDigest, type ConsensusMethod, type ParamValue } from 'tallynet'

import { verify } from '../crypto/index.js'
import { LiftJournalOriginatorState } from './agent.js'
import {
	applyResolution,
	buildPledgeRow,
	encodeWirePledge,
	LiftCommit,
	LiftParticipant,
	pledgeEdge,
	pledgeFromEvidence,
	rebuildEdgePhase,
	verifyVoterMajority,
	type EdgeSigner,
	type LiftRecord,
	type OwnedEdge,
	type PledgeAttachment,
	type RecordEdge,
	type VoterEvidence,
} from './commit.js'
import { defaultLiftRuleSetPolicy, LiftRuleSetPolicy } from './contract-policy.js'
import { fromText } from './digest.js'
import {
	buildVoterEvidence,
	identity,
	InMemoryLiftJournalStore,
	InMemoryTally,
	ScriptedConsensusEngine,
	voter,
	type EdgeInput,
	type Voter,
} from './test-harness.js'
import type { LiftPlan } from './terms.js'

const DATE = '2026-07-13'
const EXPIRY = '2026-07-20'
const SESSION = 's1'
const TX = 'tx1'
/** The settlement-anchor key a pledge binds (no longer a voting referee). The strand never checks it. */
const ANCHOR = 'anchor-key'
const noop = (): void => {}
/** The reference host policy: accepts the three published shortlist rule sets (incl. the fixture default). */
const POLICY = defaultLiftRuleSetPolicy()

/** A monotonic string clock for deterministic journal `Updated` timestamps. */
function clock(): () => string {
	let t = 0
	return () => `t${t++}`
}

interface EdgeSpec {
	liftId: string
	/** Real tally link id — the strand recomputes the record nonce from it (check (b)). */
	linkId: string
	cid: string
	issuer: 'S' | 'F'
	units: bigint
}

/** Build a route: one `InMemoryTally` per edge, the owned edges, the record, and the voter-evidence edge inputs. */
function buildRoute(specs: EdgeSpec[], opts: { voters?: Voter[]; signer?: EdgeSigner } = {}) {
	const voters = opts.voters ?? [voter()]
	const signer = opts.signer ?? identity().signer
	const strands = new Map<string, InMemoryTally>()
	const owned: OwnedEdge[] = []
	const recordEdges: RecordEdge[] = []
	const edgeInputs: EdgeInput[] = []
	for (const s of specs) {
		const tally = new InMemoryTally(s.cid, s.linkId)
		strands.set(s.liftId, tally)
		const nonce = makeNonce(SESSION, s.linkId)
		owned.push({ liftId: s.liftId, linkId: s.linkId, strand: tally, issuer: s.issuer, units: s.units, date: DATE, expiry: EXPIRY })
		recordEdges.push({ liftId: s.liftId, nonce, issuer: s.issuer, units: s.units.toString(), date: DATE, expiry: EXPIRY, salt: makeNonce(SESSION, `salt:${s.linkId}`) })
		edgeInputs.push({ liftId: s.liftId, linkId: s.linkId, issuer: s.issuer, units: s.units, date: DATE, expiry: EXPIRY })
	}
	const record: LiftRecord = { sessionCode: SESSION, transactionCode: TX, edges: recordEdges }
	return { voters, signer, strands, owned, record, edgeInputs }
}

/** A settled record: all `voters` sign the same face over the route's edges. */
function unanimous(
	edgeInputs: EdgeInput[],
	voters: Voter[],
	face: 'C' | 'NC',
	opts: { method?: ConsensusMethod; ruleSet?: string; ruleSetValues?: Record<string, ParamValue | ParamValue[]> } = {},
): VoterEvidence {
	return buildVoterEvidence({
		sessionCode: SESSION,
		transactionCode: TX,
		edges: edgeInputs,
		voters,
		votes: voters.map((v) => ({ voter: v, face })),
		...opts,
	})
}

/** Minimal `LiftPlan` for the driver (it reads only `liftId`, `edges`, `referee.key`). */
function makePlan(liftId: string, edges: Array<{ nonce: string; denom: string; units: bigint }>): LiftPlan {
	return {
		liftId,
		sessionCode: SESSION,
		kind: 'circular',
		edges: edges.map((e) => ({ nonce: e.nonce, denom: e.denom, divisor: 1, units: e.units })),
		referee: { key: ANCHOR },
		source: { denom: 'CHIP', divisor: 1, units: 0n, feeRatioPpm: 0 },
	}
}

/**
 * Alter a signature's final character. In base64url that character may touch only padding bits, leaving
 * the decoded bytes identical — a canonical decoder (and `verify`) then refuses the altered text; either
 * way the signature is no longer counted.
 */
function tamper(signature: string): string {
	return signature.slice(0, -1) + (signature.slice(-1) === 'f' ? 'e' : 'f')
}

async function pledgeAll(owned: OwnedEdge[], signer: EdgeSigner): Promise<void> {
	for (const e of owned) {
		await pledgeEdge(e, signer)
	}
}

describe('full-route commit', () => {
	it('settles every edge; settled balance moves by the ceiled units per edge (both signs)', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([
			{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }, // receiver: +300
			{ liftId: 'L2', linkId: 'lk-2', cid: 'cid-2', issuer: 'S', units: 1500n }, // releaser: −1500
		])
		await pledgeAll(owned, signer)
		// Open pledges reserve capacity (settled still 0).
		expect(strands.get('L1')!.reservedBalance()).toBe(300n)
		expect(strands.get('L1')!.settledBalance()).toBe(0n)

		const ev = unanimous(edgeInputs, voters, 'C')
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)

		expect(result.decision).toBe('commit')
		expect(result.edges.map((e) => e.applied)).toEqual(['finalized', 'finalized'])
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
		expect(strands.get('L2')!.settledBalance()).toBe(-1500n)
		// Finalize moves reserved→settled with no double-count: reserved == settled once the pledge closes.
		expect(strands.get('L1')!.reservedBalance()).toBe(300n)
		expect(strands.get('L1')!.finalizedLedger).toEqual([{ liftId: 'L1', delta: 300n, balance: 300n }])
	})
})

describe('full-route void', () => {
	it('releases every edge with zero settled movement', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([
			{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n },
			{ liftId: 'L2', linkId: 'lk-2', cid: 'cid-2', issuer: 'F', units: 1500n },
		])
		await pledgeAll(owned, signer)

		const ev = unanimous(edgeInputs, voters, 'NC')
		const result = await applyResolution({ ...record, decision: 'void', evidence: ev }, owned, new Map(), POLICY, noop)

		expect(result.edges.map((e) => e.applied)).toEqual(['voided', 'voided'])
		for (const liftId of ['L1', 'L2']) {
			expect(strands.get(liftId)!.settledBalance()).toBe(0n)
			expect(strands.get(liftId)!.reservedBalance()).toBe(0n) // reservation released
			expect(strands.get(liftId)!.finalizedLedger).toHaveLength(0)
		}
	})
})

describe('mutual exclusion & replay', () => {
	it('rejects a second finalize (idempotent skip on re-ingest; strand rejects a direct double-finalize)', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer)
		const ev = unanimous(edgeInputs, voters, 'C')

		await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		// Re-ingest with a fresh seen-map: strand.status reports finalized → idempotent no-op, no double delta.
		const again = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(again.edges[0].applied).toBe('skipped-idempotent')
		expect(strands.get('L1')!.finalizedLedger).toHaveLength(1)
		// A direct second finalize on the strand is rejected outright.
		await expect(strands.get('L1')!.finalize('L1', ev)).rejects.toThrow(/single-finalize/)
	})

	it('commit evidence cannot void an edge (a commit majority is not a void majority)', async () => {
		const { voters, signer, strands, owned, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer)
		const commitEv = unanimous(edgeInputs, voters, 'C')
		// The voters signed `C`, not `NC`, so a void majority does not verify.
		await expect(strands.get('L1')!.void('L1', commitEv)).rejects.toThrow(/RefereeVoidValid/)
	})

	it('a finalize after a void is rejected (whole route stays voided)', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer)
		const voidEv = unanimous(edgeInputs, voters, 'NC')
		await applyResolution({ ...record, decision: 'void', evidence: voidEv }, owned, new Map(), POLICY, noop)
		const commitEv = unanimous(edgeInputs, voters, 'C')
		await expect(strands.get('L1')!.finalize('L1', commitEv)).rejects.toThrow(/NotVoided/)
	})
})

describe('concurrent pledges', () => {
	it('two pledges on one edge both land, reserving their sum (no credit gate)', async () => {
		const signer = identity().signer
		const tally = new InMemoryTally('cid-x', 'lk-x')
		const e1: OwnedEdge = { liftId: 'La', linkId: 'lk-x', strand: tally, issuer: 'F', units: 300n, date: DATE, expiry: EXPIRY }
		const e2: OwnedEdge = { liftId: 'Lb', linkId: 'lk-x', strand: tally, issuer: 'F', units: 300n, date: DATE, expiry: EXPIRY }

		await pledgeEdge(e1, signer)
		await pledgeEdge(e2, signer)
		expect(tally.reservedBalance()).toBe(600n)
		expect(tally.settledBalance()).toBe(0n)
	})
})

describe('originator driver', () => {
	it('pledges → commits → settles, journaling pending → committed', async () => {
		const id = identity()
		const { voters, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { signer: id.signer })
		const ev = unanimous(edgeInputs, voters, 'C')
		const store = new InMemoryLiftJournalStore()
		const state = new LiftJournalOriginatorState(store, clock())
		const driver = new LiftCommit({ engine: new ScriptedConsensusEngine('commit', ev), state, signer: id.signer })

		const plan = makePlan('WL1', [{ nonce: 'n-L1', denom: 'CHIP', units: 300n }])
		const outcome = await driver.commit(plan, record, owned)

		expect(outcome.committed).toBe(true)
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
		expect(store.rows.map((r) => r.state)).toEqual(['pending', 'committed'])
	})

	it('a not-fully-promised route pre-promise-voids without stranding a pledge', async () => {
		const id = identity()
		const { voters, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { signer: id.signer })
		const ev = unanimous(edgeInputs, voters, 'NC')
		const store = new InMemoryLiftJournalStore()
		const state = new LiftJournalOriginatorState(store, clock())
		// The consensus returns a void (models a route that failed to fully promise).
		const driver = new LiftCommit({ engine: new ScriptedConsensusEngine('void', ev), state, signer: id.signer })

		const plan = makePlan('WL1', [{ nonce: 'n-L1', denom: 'CHIP', units: 300n }])
		const outcome = await driver.commit(plan, record, owned)

		expect(outcome.committed).toBe(false)
		expect(outcome.committed === false && outcome.reason).toBe('voided')
		// The pledge was written then RELEASED — no stranded reservation, no settled movement.
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
		expect(strands.get('L1')!.reservedBalance()).toBe(0n)
		expect(store.rows.map((r) => r.state)).toEqual(['pending', 'aborted'])
	})

	it('routes a timeout void to the timedout journal state', async () => {
		const id = identity()
		const { voters, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { signer: id.signer })
		const ev = unanimous(edgeInputs, voters, 'NC')
		const store = new InMemoryLiftJournalStore()
		const state = new LiftJournalOriginatorState(store, clock())
		const driver = new LiftCommit({
			engine: new ScriptedConsensusEngine('void', ev),
			state,
			signer: id.signer,
			timedOut: () => true,
		})
		const plan = makePlan('WL1', [{ nonce: 'n-L1', denom: 'CHIP', units: 300n }])
		const outcome = await driver.commit(plan, record, owned)
		expect(outcome.committed === false && outcome.reason).toBe('timedout')
		expect(store.rows.map((r) => r.state)).toEqual(['pending', 'timedout'])
	})
})

describe('inbound participant', () => {
	it('settles owned edges and is idempotent across a re-delivered record', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([
			{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n },
			{ liftId: 'L2', linkId: 'lk-2', cid: 'cid-2', issuer: 'F', units: 1500n },
		])
		await pledgeAll(owned, signer)
		const participant = new LiftParticipant()
		owned.forEach((e) => participant.register(e))

		const resolved: LiftRecord = { ...record, decision: 'commit', evidence: unanimous(edgeInputs, voters, 'C') }
		const first = await participant.ingest(resolved)
		expect(first.edges.map((e) => e.applied)).toEqual(['finalized', 'finalized'])

		const second = await participant.ingest(resolved) // push-wake retry re-delivers the same record
		expect(second.edges.every((e) => e.applied === 'skipped-idempotent')).toBe(true)
		expect(strands.get('L1')!.finalizedLedger).toHaveLength(1) // applied exactly once
	})

	it('ignores a record that names no owned edge (relayed past us)', async () => {
		const { voters, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		const participant = new LiftParticipant() // registers nothing
		const result = await participant.ingest({ ...record, decision: 'commit', evidence: unanimous(edgeInputs, voters, 'C') })
		expect(result.edges).toHaveLength(0)
	})
})

describe('safety: verify before acting', () => {
	it('never finalizes on an unverifiable voter majority', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer)
		const ev = unanimous(edgeInputs, voters, 'C')
		// Tamper every commit signature so no voter verifies → no majority at all.
		const forged: VoterEvidence = { ...ev, commits: ev.commits.map((c) => ({ ...c, value: tamper(c.value) })) }

		const logs: string[] = []
		const result = await applyResolution({ ...record, decision: 'commit', evidence: forged }, owned, new Map(), POLICY, (m) => logs.push(m))
		expect(result.edges[0].applied).toBe('skipped-unverified')
		expect(strands.get('L1')!.settledBalance()).toBe(0n) // never settled
		expect(logs.some((m) => m.includes('did not verify'))).toBe(true)
	})

	it('does NOT blame voters for a forged contradicting void (verify precedes the contradiction guard)', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer)
		const seen = new Map<string, 'commit' | 'void'>()
		const logs: string[] = []
		const log = (m: string): number => logs.push(m)

		await applyResolution({ ...record, decision: 'commit', evidence: unanimous(edgeInputs, voters, 'C') }, owned, seen, POLICY, log)
		// A void record whose voter signatures are TAMPERED (a forgery, not a real voter majority).
		const voidEv = unanimous(edgeInputs, voters, 'NC')
		const forged: VoterEvidence = { ...voidEv, commits: voidEv.commits.map((c) => ({ ...c, value: tamper(c.value) })) }
		const result = await applyResolution({ ...record, decision: 'void', evidence: forged }, owned, seen, POLICY, log)

		// Rejected as unverifiable — NOT recorded as voter equivocation.
		expect(result.edges[0].applied).toBe('skipped-unverified')
		expect(logs.some((m) => m.includes('CONTRADICTION'))).toBe(false)
		expect(strands.get('L1')!.settledBalance()).toBe(300n) // commit stands, void ignored
	})

	it('does not poison the contradiction baseline for an edge absent from the record (edge-in-record precedes the guard)', async () => {
		const voters = [voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const seen = new Map<string, 'commit' | 'void'>()
		const logs: string[] = []
		const log = (m: string): number => logs.push(m)

		// A verified-majority commit record that does NOT carry L1's edge (empty payload/topology) → skipped-no-edge.
		const absent = buildVoterEvidence({ sessionCode: SESSION, transactionCode: TX, edges: [], voters, votes: voters.map((v) => ({ voter: v, face: 'C' as const })) })
		const first = await applyResolution({ ...record, decision: 'commit', evidence: absent }, owned, seen, POLICY, log)
		expect(first.edges[0].applied).toBe('skipped-no-edge')

		// A genuine void majority for L1 arriving later must still void it — the absent-edge record left NO baseline.
		const result = await applyResolution({ ...record, decision: 'void', evidence: unanimous(edgeInputs, voters, 'NC') }, owned, seen, POLICY, log)
		expect(result.edges[0].applied).toBe('voided')
		expect(logs.some((m) => m.includes('CONTRADICTION'))).toBe(false)
		expect(strands.get('L1')!.reservedBalance()).toBe(0n) // reservation released
	})

	it('detects and logs voter equivocation across deliveries (commit then void for one LiftId)', async () => {
		const { voters, signer, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer)
		const seen = new Map<string, 'commit' | 'void'>()
		const logs: string[] = []
		const log = (m: string): number => logs.push(m)

		await applyResolution({ ...record, decision: 'commit', evidence: unanimous(edgeInputs, voters, 'C') }, owned, seen, POLICY, log)
		// A genuine void majority arriving later for the same LiftId — only possible if the voters equivocated.
		const result = await applyResolution({ ...record, decision: 'void', evidence: unanimous(edgeInputs, voters, 'NC') }, owned, seen, POLICY, log)

		expect(result.edges[0].applied).toBe('skipped-contradiction')
		expect(logs.some((m) => m.includes('CONTRADICTION'))).toBe(true)
	})
})

describe('voter-majority settlement', () => {
	it('a voter set of one settles on that single C (a majority of one)', async () => {
		const voters = [voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const result = await applyResolution({ ...record, decision: 'commit', evidence: unanimous(edgeInputs, voters, 'C') }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('finalized')
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
	})

	it('a voter set of two never settles on a 1C/1NC tie (neither a strict majority nor the threshold)', async () => {
		const voters = [voter(), voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const tie = buildVoterEvidence({
			sessionCode: SESSION, transactionCode: TX, edges: edgeInputs, voters,
			votes: [{ voter: voters[0], face: 'C' }, { voter: voters[1], face: 'NC' }],
		})
		// The record claims commit, but 1 of 2 is not a majority → no strand finalizes.
		const result = await applyResolution({ ...record, decision: 'commit', evidence: tie }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('skipped-unverified')
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
		// The void face is also 1 of 2 → no void settles either. The tie voids only at the deadline.
		expect(verifyVoterMajority(tie, 'void')).toBe(false)
	})

	it('a voter set of three settles on a 2/3 C majority with the third voter silent', async () => {
		const voters = [voter(), voter(), voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const ev = buildVoterEvidence({
			sessionCode: SESSION, transactionCode: TX, edges: edgeInputs, voters,
			votes: [{ voter: voters[0], face: 'C' }, { voter: voters[1], face: 'C' }], // voters[2] silent
		})
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('finalized')
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
	})

	it('an equivocating voter counts in neither tally (its C does not make a majority)', async () => {
		const voters = [voter(), voter(), voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		// voters[0] C; voters[2] signs BOTH C and NC (equivocator); voters[1] silent. Under 'neither' the
		// equivocator is excluded → only 1 real C of 3 → no majority (the SAME outcome tallynet reaches).
		const ev = buildVoterEvidence({
			sessionCode: SESSION, transactionCode: TX, edges: edgeInputs, voters,
			votes: [{ voter: voters[0], face: 'C' }, { voter: voters[2], face: 'C' }, { voter: voters[2], face: 'NC' }],
		})
		expect(verifyVoterMajority(ev, 'commit')).toBe(false)
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('skipped-unverified')
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
	})

	it('a voter C verifies over the record digest — a different preimage than the issuer pledge digest', () => {
		const voters = [voter()]
		const { edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		const ev = unanimous(edgeInputs, voters, 'C')
		const sig = ev.commits[0]
		// The commit verifies over TallyNet's record digest…
		expect(verify(fromText(sig.address), recordDigest('C', ev), fromText(sig.value))).toBe(true)
		// …and NOT over the distinct void preimage, so a commit can never be replayed as a void.
		expect(verify(fromText(sig.address), recordDigest('NC', ev), fromText(sig.value))).toBe(false)
	})
})

describe('lift rule-set host policy (check c)', () => {
	it('refuses a rule set outside the node\'s accepted set (skipped-rule-set), cleanly, never a throw', async () => {
		const voters = [voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const ev = unanimous(edgeInputs, voters, 'C') // the fixture default rule set…
		const strict = new LiftRuleSetPolicy({ accepted: [] }) // …which a nothing-accepting node refuses
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), strict, noop)
		expect(result.edges[0].applied).toBe('skipped-rule-set')
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
	})

	it('refuses an unknown CID the reference policy does not list (skipped-rule-set)', async () => {
		const voters = [voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const ev = unanimous(edgeInputs, voters, 'C', { ruleSet: 'some-other-cid' })
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('skipped-rule-set')
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
	})

	it('refuses illegal values for an accepted rule set (skipped-rule-set)', async () => {
		const voters = [voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		// payee-decides declares no params, so any entry is an unknown parameter → values illegal.
		const ev = unanimous(edgeInputs, voters, 'C', { ruleSet: cidOf(payeeDecidesRuleSet), ruleSetValues: { bogus: 1 } })
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('skipped-rule-set')
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
	})

	it('accepts a shortlist rule-set CID with legal values (finalizes)', async () => {
		const voters = [voter()]
		const { signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }], { voters })
		await pledgeAll(owned, signer)
		const ev = unanimous(edgeInputs, voters, 'C', { ruleSet: cidOf(payeeDecidesRuleSet), ruleSetValues: {} })
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('finalized')
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
	})
})

describe('crash/restart rebuild', () => {
	it('reads the authoritative phase from the strand, not the journal', async () => {
		const { voters, signer, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		expect(await rebuildEdgePhase(owned[0])).toBe('unpledged')
		await pledgeAll(owned, signer)
		expect(await rebuildEdgePhase(owned[0])).toBe('pending')
		await applyResolution({ ...record, decision: 'commit', evidence: unanimous(edgeInputs, voters, 'C') }, owned, new Map(), POLICY, noop)
		expect(await rebuildEdgePhase(owned[0])).toBe('finalized')
	})
})

/**
 * Deadbeat finalise (docs/design.md principle 3, "promised means resolvable"): a Sereus tally is ONE shared
 * strand either partner may finalise. If the issuing partner goes silent after promising — before writing its
 * own `PendingLift` row — the cooperating partner writes the issuer's pledge from the evidence (it rode the
 * silent partner's phase-1 promise `attachment`) and finalises the shared strand. These unit tests drive that
 * path with scripted evidence (the real-consensus acceptance run is in `deadbeat.test.ts`).
 */
describe('deadbeat finalise — pledge carried on a promise', () => {
	/** The issuer-signed pledge for an owned edge, encoded as it rides a phase-1 promise `attachment`. */
	function carriedPledge(edge: OwnedEdge, signer: EdgeSigner): PledgeAttachment {
		return { kind: 'taleus-pledge', pledges: [encodeWirePledge(buildPledgeRow(edge, signer))] }
	}

	/** A settled commit record carrying the issuer's pledge on one promise face (stamped before the votes sign). */
	function evidenceCarrying(edgeInputs: EdgeInput[], voters: Voter[], owned: OwnedEdge, signer: EdgeSigner): VoterEvidence {
		return buildVoterEvidence({
			sessionCode: SESSION,
			transactionCode: TX,
			edges: edgeInputs,
			voters,
			votes: voters.map((v) => ({ voter: v, face: 'C' as const })),
			promiseAttachments: [{ key: 'issuer-key', attachment: carriedPledge(owned, signer) }],
		})
	}

	it('pledgeFromEvidence reconstructs the carried pledge (units back to bigint) and rejects non-matches', () => {
		const { voters, signer, owned, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		const ev = evidenceCarrying(edgeInputs, voters, owned[0], signer)
		const found = pledgeFromEvidence(ev, 'L1')
		expect(found).toBeDefined()
		expect(found!.liftId).toBe('L1')
		expect(found!.units).toBe(300n) // decimal-string → bigint
		expect(typeof found!.units).toBe('bigint')
		expect(pledgeFromEvidence(ev, 'L-nope')).toBeUndefined() // non-matching liftId
	})

	it('pledgeFromEvidence ignores a plain promise and a foreign (non-Taleus) attachment', () => {
		const { voters, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		// A record whose promises carry no attachment at all.
		const plain = unanimous(edgeInputs, voters, 'C')
		expect(pledgeFromEvidence(plain, 'L1')).toBeUndefined()
		// A promise carrying some other host's attachment shape → not a Taleus pledge.
		const foreign = buildVoterEvidence({
			sessionCode: SESSION,
			transactionCode: TX,
			edges: edgeInputs,
			voters,
			votes: voters.map((v) => ({ voter: v, face: 'C' as const })),
			promiseAttachments: [{ key: 'issuer-key', attachment: { kind: 'other-host', pledges: [] } }],
		})
		expect(pledgeFromEvidence(foreign, 'L1')).toBeUndefined()
	})

	it('a partner writes the issuer pledge carried on a promise, then finalises an un-pledged strand in one call', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		// The silent issuer never wrote its own PendingLift → the shared strand is un-pledged here.
		expect(await strands.get('L1')!.status('L1')).toEqual({ pledged: false, finalized: false, voided: false })

		const ev = evidenceCarrying(edgeInputs, voters, owned[0], signer)
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)

		expect(result.edges[0].applied).toBe('finalized')
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
		expect(await strands.get('L1')!.status('L1')).toEqual({ pledged: true, finalized: true, voided: false })
	})

	it('the returning debtor re-applying the record is idempotent (no double settlement)', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		const ev = evidenceCarrying(edgeInputs, voters, owned[0], signer)
		await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)

		// The debtor comes back online and re-ingests the same settled record (fresh seen-map): a no-op.
		const again = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(again.edges[0].applied).toBe('skipped-idempotent')
		expect(strands.get('L1')!.finalizedLedger).toHaveLength(1)
		// A direct re-pledge of the same row PK-collides; a direct second finalize is single-finalize.
		await expect(strands.get('L1')!.pledge(buildPledgeRow(owned[0], signer))).rejects.toThrow(/PK collision/)
		await expect(strands.get('L1')!.finalize('L1', ev)).rejects.toThrow(/single-finalize/)
	})

	it('an un-pledged strand with NO carried pledge is a liveness gap: skipped-error, never a throw', async () => {
		const { voters, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		const ev = unanimous(edgeInputs, voters, 'C') // no promise carries a pledge
		const logs: string[] = []
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, (m) => logs.push(m))
		expect(result.edges[0].applied).toBe('skipped-error') // finalize throws "no PendingLift"; caught, not thrown out
		expect(result.edges[0].error).toMatch(/no PendingLift/)
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
	})

	it('a carried pledge whose terms mismatch the record edge is not written — clean skipped-error, no stranded reservation', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		// A byzantine issuer carries a pledge for L1 signed over INFLATED units (999 ≠ the record edge's 300).
		const mismatched: OwnedEdge = { ...owned[0], units: 999n }
		const ev = buildVoterEvidence({
			sessionCode: SESSION,
			transactionCode: TX,
			edges: edgeInputs,
			voters,
			votes: voters.map((v) => ({ voter: v, face: 'C' as const })),
			promiseAttachments: [{ key: 'issuer-key', attachment: carriedPledge(mismatched, signer) }],
		})
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		// The fold refuses to write a pledge finalize could not honour → no PendingLift → skipped-error, nothing stranded.
		expect(result.edges[0].applied).toBe('skipped-error')
		expect(result.edges[0].error).toMatch(/no PendingLift/)
		expect(strands.get('L1')!.reservedBalance()).toBe(0n)
		expect(strands.get('L1')!.settledBalance()).toBe(0n)
	})

	it('a pre-pledged strand still finalises — the ensure-pledged fold is a no-op (never PK-collides)', async () => {
		const { voters, signer, strands, owned, record, edgeInputs } = buildRoute([{ liftId: 'L1', linkId: 'lk-1', cid: 'cid-1', issuer: 'F', units: 300n }])
		await pledgeAll(owned, signer) // the issuer wrote its OWN pledge locally
		// The evidence ALSO carries the pledge; the fold must NOT fire (status.pledged already true) or it would collide.
		const ev = evidenceCarrying(edgeInputs, voters, owned[0], signer)
		const result = await applyResolution({ ...record, decision: 'commit', evidence: ev }, owned, new Map(), POLICY, noop)
		expect(result.edges[0].applied).toBe('finalized')
		expect(strands.get('L1')!.settledBalance()).toBe(300n)
	})
})
