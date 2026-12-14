/**
 * Tests for {@link VoterPolicy} — the per-node voter-set policy — on three levels:
 *
 *   1. **Pure logic**: {@link VoterPolicy.refusesVoterSet} and the five seams over hand-built fixtures.
 *   2. **Discovery wiring**: the policy's `acceptsQuery` / `negotiatePlan` / `scorePlan` driven through a
 *      real {@link TallynetDiscoveryAdapter} over the `tallynet/testing` {@link InMemoryNetwork}, mirroring
 *      `discovery-adapter.test.ts`'s `buildAdapter` (O is the adapter node, M/P are harness nodes).
 *   3. **Consensus wiring**: the policy's `resource()` injected through the harness `resourceFor`, proving
 *      a refused voter set signs `NP` and the lift voids with nothing ever held (the case moved here from
 *      `tallynet-agent-voter-settlement`).
 */

import {
	cidOf,
	DEFAULT_CONSENSUS_METHOD,
	defaultScorePlan,
	generate,
	MemberTypes,
	MemoryParticipantStore,
	nobleHasher,
	payeeDecidesRuleSet,
	type DependentMember,
	type ParamValue,
	type FindAddressFunc,
	type FindResult,
	type Plan,
	type QueryPeerFunc,
	type ResourceContext,
	type Signer,
	type TrxParticipantResource,
	type TrxRecord,
	type UniQuery,
	type Verifier,
} from 'tallynet'
import { InMemoryNetwork, SeededRandom, VirtualClock, type NetworkGraph } from 'tallynet/testing'

import { generateKeyPair, sign, verify } from '../crypto/index.js'
import { LiftRuleSetPolicy } from './contract-policy.js'
import { makeNegotiateCallbacks, type LiftQuery } from './discovery.js'
import { TallynetDiscoveryAdapter } from './discovery-adapter.js'
import { encodeLiftTerms, encodeQueryTerms, type WireLiftTerms, type WireTerms } from './lift-wire-terms.js'
import { defaultVoterPolicy, VoterPolicy } from './voter-policy.js'

const PART = MemberTypes.participant
const VOTER = MemberTypes.voter

/* ── fixtures for the pure-logic tests ──────────────────────────────────────────────────────────── */

function member(types: Array<'P' | 'V'>, key: string): DependentMember {
	return { types, address: { key } }
}

/** The rule-set pair the default policy accepts (tallynet's zero-config originator default). */
const DEFAULT_RULE_SET = cidOf(payeeDecidesRuleSet)

/** A minimal `TrxRecord` carrying only what the policy reads: `topology.members` and the rule-set pair. */
function record(
	members: DependentMember[],
	ruleSet: string = DEFAULT_RULE_SET,
	ruleSetValues: Record<string, ParamValue | ParamValue[]> = {},
): TrxRecord<WireTerms, unknown> {
	return {
		transactionCode: 'tx',
		sessionCode: 's',
		payload: undefined,
		topology: { members, links: {} },
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet,
		ruleSetValues,
		linksRoot: '', // no Taleus settlement payload at this layer (the signed-core sentinel)
		promises: [],
		commits: [],
	}
}

function ctx(
	members: DependentMember[],
	ruleSet?: string,
	ruleSetValues?: Record<string, ParamValue | ParamValue[]>,
): ResourceContext<WireTerms, unknown> {
	return { member: members[0], inLinks: [], outLinks: [], record: record(members, ruleSet, ruleSetValues) }
}

function plan(members: DependentMember[]): Plan<WireTerms, unknown> {
	return { members, path: [] }
}

function query(
	ruleSet: string = DEFAULT_RULE_SET,
	ruleSetValues: Record<string, ParamValue | ParamValue[]> = {},
): UniQuery<WireTerms> {
	return {
		target: { address: { key: 'T' } },
		sessionCode: 's',
		intents: {},
		maxDepth: 8,
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet,
		ruleSetValues,
	}
}

/** A normal lift: two self-voting `[P,V]` participants and one plain `[P]` relay — no referees. */
const NORMAL = [member([PART, VOTER], 'A'), member([PART], 'B'), member([PART, VOTER], 'C')]
/** NORMAL plus one unrecognised `[V]`-only referee — a "stacked" set under the default policy. */
const STACKED = [...NORMAL, member([VOTER], 'R')]
/** Only plain `[P]` relays — a "thin" set: no voter at all. */
const THIN = [member([PART], 'A'), member([PART], 'B')]

describe('VoterPolicy.refusesVoterSet', () => {
	it('accepts a normal self-voting set and refuses one stacked with an unrecognised referee', () => {
		const policy = defaultVoterPolicy()
		expect(policy.refusesVoterSet(NORMAL)).toBe(false)
		expect(policy.refusesVoterSet(STACKED)).toBe(true)
	})

	it('accepts a stacked set once the referee is recognised', () => {
		const policy = new VoterPolicy({ recognizedVoters: ['R'] })
		expect(policy.refusesVoterSet(STACKED)).toBe(false)
	})

	it('obscureTolerance raises how many unrecognised referees are tolerated', () => {
		const twoReferees = [...NORMAL, member([VOTER], 'R1'), member([VOTER], 'R2')]
		expect(new VoterPolicy({ obscureTolerance: 1 }).refusesVoterSet(twoReferees)).toBe(true) // 2 > 1
		expect(new VoterPolicy({ obscureTolerance: 2 }).refusesVoterSet(twoReferees)).toBe(false) // 2 <= 2
	})

	it('refuses a thin set below minVoters (default floor is one voter)', () => {
		expect(defaultVoterPolicy().refusesVoterSet(THIN)).toBe(true) // zero voters < 1
		expect(new VoterPolicy({ minVoters: 0 }).refusesVoterSet(THIN)).toBe(false) // a zero-voter floor accepts it
	})

	it('minVoters:2 refuses a lone-voter set but accepts a two-voter set', () => {
		const oneVoter = [member([PART, VOTER], 'A'), member([PART], 'B')]
		expect(new VoterPolicy({ minVoters: 2 }).refusesVoterSet(oneVoter)).toBe(true)
		expect(new VoterPolicy({ minVoters: 2 }).refusesVoterSet(NORMAL)).toBe(false) // NORMAL has 2 voters (A, C)
	})
})

describe('VoterPolicy seams (pure)', () => {
	it('acceptsProposal: accepts a normal set, refuses a stacked one, refuses an unrecognised rule set or illegal values', () => {
		const policy = defaultVoterPolicy()
		expect(policy.acceptsProposal(ctx(NORMAL))).toBe(true) // default rule set + empty values
		expect(policy.acceptsProposal(ctx(STACKED))).toBe(false)
		expect(policy.acceptsProposal(ctx(NORMAL, 'some-unknown-cid'))).toBe(false)
		// Illegal values for an accepted rule set refuse too (payee-decides declares no params).
		expect(policy.acceptsProposal(ctx(NORMAL, DEFAULT_RULE_SET, { bogus: 1 }))).toBe(false)
	})

	it('acceptsQuery: accepts the default rule set, refuses one it does not recognise or illegal values', () => {
		const policy = defaultVoterPolicy()
		expect(policy.acceptsQuery(query())).toBe(true)
		expect(policy.acceptsQuery(query('some-unknown-cid'))).toBe(false)
		expect(policy.acceptsQuery(query(DEFAULT_RULE_SET, { bogus: 1 }))).toBe(false)
	})

	it('shouldCommit defaults to true', () => {
		expect(defaultVoterPolicy().shouldCommit()).toBe(true)
	})

	it('scorePlan: defers to defaultScorePlan for an accepted plan and drops a refused one with -Infinity', () => {
		const policy = defaultVoterPolicy()
		const lean = plan(NORMAL)
		expect(policy.scorePlan(lean, query())).toBe(defaultScorePlan(lean, query()))
		expect(policy.scorePlan(plan(STACKED), query())).toBe(Number.NEGATIVE_INFINITY)
		expect(policy.scorePlan(plan(THIN), query())).toBe(Number.NEGATIVE_INFINITY)
	})

	it('negotiatePlan: passes a lean plan through, drops a refused one, and folds nominees', () => {
		expect(defaultVoterPolicy().negotiatePlan(plan(NORMAL))).toEqual(plan(NORMAL))
		expect(defaultVoterPolicy().negotiatePlan(plan(STACKED))).toBeUndefined()

		const nominee = member([VOTER], 'well-known')
		const nominating = new VoterPolicy({ nominate: [nominee] })
		const folded = nominating.negotiatePlan(plan(NORMAL))
		expect(folded?.members).toContainEqual(nominee)
		expect(folded?.members).toHaveLength(NORMAL.length + 1)
	})

	it('resource(): layers the policy gates onto a base holder, keeping its promise/release', () => {
		let promised = 0
		let released = 0
		const base: TrxParticipantResource<WireTerms, unknown> = {
			promise: () => {
				promised++
			},
			release: () => {
				released++
			},
		}
		const resource = defaultVoterPolicy().resource(base)
		expect(resource.acceptsProposal?.(ctx(NORMAL))).toBe(true)
		expect(resource.acceptsProposal?.(ctx(STACKED))).toBe(false)
		expect(resource.shouldCommit?.(ctx(NORMAL))).toBe(true)
		void resource.promise(ctx(NORMAL))
		void resource.release({ ...ctx(NORMAL), success: true })
		expect([promised, released]).toEqual([1, 1])
	})
})

/* ── discovery wiring: the policy driven through a real TallynetDiscoveryAdapter ─────────────────── */

const CHIP = 'CHIP'
const DIVISOR = 1000

function wireLift(free: bigint): WireLiftTerms {
	return encodeLiftTerms({ intent: 'L', denom: CHIP, divisor: DIVISOR, freeUnits: free, rewardedUnits: 0n, reward: 0, clutch: 0 })
}

function liftQuery(overrides: Partial<LiftQuery> = {}): LiftQuery {
	return {
		liftId: 'L1',
		sessionCode: 'corr-1',
		kind: 'payment',
		amount: 1500n,
		payeeDenom: CHIP,
		payeeDivisor: DIVISOR,
		date: '2026-11-29',
		payeeKey: 'P',
		...overrides,
	}
}

/** Build the adapter (O) over a wired O → M → P line, passing the policy's discovery seams as deps. */
function buildAdapter(deps: {
	acceptsQuery?: (q: UniQuery<WireTerms>) => boolean
	negotiatePlan?: (p: Plan<WireTerms, unknown>) => Plan<WireTerms, unknown> | undefined
	scorePlan?: (p: Plan<WireTerms, unknown>, q: UniQuery<WireTerms>) => number
} = {}): { adapter: TallynetDiscoveryAdapter; clock: VirtualClock } {
	const clock = new VirtualClock()
	const net = new InMemoryNetwork<WireTerms, unknown>({
		graph: {
			nodes: ['O', 'M', 'P'],
			links: [
				{ id: 'om', node1: 'O', node2: 'M', intents: { L: wireLift(10_000n) } },
				{ id: 'mp', node1: 'M', node2: 'P', intents: { L: wireLift(10_000n) } },
			],
		},
		clock,
		baseSeed: 1,
	})
	const omTerms = wireLift(10_000n)
	const findAddress: FindAddressFunc<WireTerms, unknown> = (q) =>
		Promise.resolve<FindResult<WireTerms, unknown>>({
			self: { member: { types: [PART], address: { key: 'O' } } },
			selfIsMatch: q.target.address.key === 'O',
			candidates: [{ id: 'om', intents: { L: omTerms } }],
		})
	const queryPeer: QueryPeerFunc<WireTerms, unknown> = (request, linkId) => net.deliver('O', request, linkId)

	const adapter = new TallynetDiscoveryAdapter({
		nodeId: 'O',
		store: new MemoryParticipantStore<WireTerms, unknown>(),
		clock,
		random: new SeededRandom(2),
		hasher: nobleHasher,
		findAddress,
		queryPeer,
		selfKey: 'O',
		...(deps.acceptsQuery ? { acceptsQuery: deps.acceptsQuery } : {}),
		...(deps.negotiatePlan ? { negotiatePlan: deps.negotiatePlan } : {}),
		...(deps.scorePlan ? { scorePlan: deps.scorePlan } : {}),
	})
	return { adapter, clock }
}

async function runDiscover(adapter: TallynetDiscoveryAdapter, clock: VirtualClock, q: LiftQuery) {
	const resultP = adapter.discover(q, makeNegotiateCallbacks())
	await clock.runUntilIdle()
	return resultP
}

describe('VoterPolicy wired into TallynetDiscoveryAdapter', () => {
	it('control: a route survives when the policy accepts (no voter floor)', async () => {
		const permissive = new VoterPolicy({ minVoters: 0 })
		const { adapter, clock } = buildAdapter({ scorePlan: (p, q) => permissive.scorePlan(p, q) })
		const candidates = await runDiscover(adapter, clock, liftQuery({ liftId: 'L-ok' }))
		expect(candidates).toHaveLength(1)
	})

	it('acceptsQuery refusal drops every route through the node (no candidates)', async () => {
		// A policy accepting NO rule set refuses every query up front at O.
		const refusing = new VoterPolicy({ ruleSets: new LiftRuleSetPolicy({ accepted: [] }) })
		const { adapter, clock } = buildAdapter({ acceptsQuery: (q) => refusing.acceptsQuery(q) })
		await expect(runDiscover(adapter, clock, liftQuery({ liftId: 'L-aq' }))).resolves.toEqual([])
	})

	it('negotiatePlan drops a plan whose voter set the policy refuses (thin → undefined)', async () => {
		// The O→M→P line carries no voters, so the default policy refuses it on the return trip.
		const { adapter, clock } = buildAdapter({ negotiatePlan: (p) => defaultVoterPolicy().negotiatePlan(p) })
		await expect(runDiscover(adapter, clock, liftQuery({ liftId: 'L-np' }))).resolves.toEqual([])
	})

	it('scorePlan drops a plan whose voter set the policy refuses (thin → -Infinity)', async () => {
		const { adapter, clock } = buildAdapter({ scorePlan: (p, q) => defaultVoterPolicy().scorePlan(p, q) })
		await expect(runDiscover(adapter, clock, liftQuery({ liftId: 'L-sp' }))).resolves.toEqual([])
	})

	it('a nominated voter is folded into the discovered plan members', async () => {
		const nominee = member([VOTER], 'well-known-referee')
		// minVoters:0 keeps the lean line acceptable so the plan survives to be folded.
		const nominating = new VoterPolicy({ minVoters: 0, nominate: [nominee] })
		const { adapter, clock } = buildAdapter({ negotiatePlan: (p) => nominating.negotiatePlan(p) })
		const candidates = await runDiscover(adapter, clock, liftQuery({ liftId: 'L-nom' }))

		expect(candidates).toHaveLength(1)
		const stash = adapter.tallynetPlanFor('L-nom')
		expect(stash?.candidates[0].plan.members).toContainEqual(nominee)
	})
})

/* ── consensus wiring: the policy's resource injected through the harness resourceFor ────────────── */

const WIRE: WireTerms = encodeQueryTerms(CHIP, 1, 100n)

/** A—B—C, two tally links; C is the sole voter — a set with ONE voter. */
const ABC_GRAPH: NetworkGraph<WireTerms> = {
	nodes: ['A', 'B', 'C'],
	links: [
		{ id: 'ab', node1: 'A', node2: 'B', intents: { L: WIRE } },
		{ id: 'bc', node1: 'B', node2: 'C', intents: { L: WIRE } },
	],
}

const VERIFIER: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return verify(publicKey, digest, signature)
		} catch {
			return false
		}
	},
}

function signerFactory(): (name: string) => Signer {
	const signers = new Map<string, Signer>()
	return (name) => {
		let signer = signers.get(name)
		if (!signer) {
			const kp = generateKeyPair()
			signer = { publicKey: kp.publicKey, sign: (digest) => sign(kp.secretKey, digest) }
			signers.set(name, signer)
		}
		return signer
	}
}

describe('VoterPolicy.resource wired into a real ConsensusNode', () => {
	it('refuses a lone-voter set (minVoters:2) at promise time: the lift voids and nothing is ever held', async () => {
		// Every node runs a policy demanding two voters; the A—B—C set has one (C), so each node's
		// acceptsProposal signs NP before `promise` is ever reached — the lift voids with no value held.
		const policy = new VoterPolicy({ minVoters: 2 })
		let promiseCalls = 0
		const resourceFor = (): TrxParticipantResource<WireTerms, unknown> => {
			const base: TrxParticipantResource<WireTerms, unknown> = {
				promise: () => {
					promiseCalls++
				},
				release: () => {},
			}
			return policy.resource(base)
		}
		const net = new InMemoryNetwork<WireTerms, unknown>({
			graph: ABC_GRAPH,
			clock: new VirtualClock(),
			baseSeed: 1,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor,
		})

		const now = net.clock.now()
		const sessionCode = generate(600_000, { now, random: new SeededRandom(7) })
		const transactionCode = generate(600_000, { now, random: new SeededRandom(8) })
		const { record: liftRecord } = net.buildLift({
			members: [
				{ name: 'A', roles: [PART], physical: true },
				{ name: 'B', roles: [PART], physical: true },
				{ name: 'C', roles: [PART, VOTER], physical: true },
			],
			route: ['A', 'B', 'C'],
			payload: { amount: '100' },
			sessionCode,
			transactionCode,
		})

		await net.consensusNode('A').start(liftRecord)
		await net.clock.runUntilIdle()

		expect(await net.consensusNode('A').outcome(transactionCode)).toBe('void')
		expect(promiseCalls).toBe(0) // acceptsProposal refused before any hold
		expect(net.deliveryErrors).toEqual([])
	})

	it('control: a policy that accepts the set lets the same lift commit', async () => {
		// Default policy (minVoters:1) accepts the one-voter A—B—C set, so it settles to commit.
		const policy = defaultVoterPolicy()
		const resourceFor = (): TrxParticipantResource<WireTerms, unknown> =>
			policy.resource({ promise: () => {}, release: () => {} })
		const net = new InMemoryNetwork<WireTerms, unknown>({
			graph: ABC_GRAPH,
			clock: new VirtualClock(),
			baseSeed: 1,
			signerFor: signerFactory(),
			verifier: VERIFIER,
			resourceFor,
		})

		const now = net.clock.now()
		const sessionCode = generate(600_000, { now, random: new SeededRandom(7) })
		const transactionCode = generate(600_000, { now, random: new SeededRandom(8) })
		const { record: liftRecord } = net.buildLift({
			members: [
				{ name: 'A', roles: [PART], physical: true },
				{ name: 'B', roles: [PART], physical: true },
				{ name: 'C', roles: [PART, VOTER], physical: true },
			],
			route: ['A', 'B', 'C'],
			payload: { amount: '100' },
			sessionCode,
			transactionCode,
		})

		await net.consensusNode('A').start(liftRecord)
		await net.clock.runUntilIdle()

		expect(await net.consensusNode('A').outcome(transactionCode)).toBe('commit')
		expect(net.deliveryErrors).toEqual([])
	})
})
