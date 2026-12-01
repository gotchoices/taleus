/**
 * The real entity's timeout + hostile-actor scenarios, each driven through the REAL accounting engine and read
 * through the shared tally store's live balances — the containment counterpart to the metric-level sweeps. Where
 * `consensus-timeout.test.ts` drives the deadline/stall scenarios on the FAST entity and reads the model's
 * `network.tallies[].balance` (which the fast void/pending path never moves), and `consensus-runner.test.ts`
 * asserts only AGGREGATE bad-actor metrics, this file re-runs the runnable subset on the real `taleus-core`
 * finalize path and pins **principle 5** directly on the store: *a bad actor hurts itself and perhaps its direct
 * partners, never a remote party.* The crux assertion is the real-store balances — on a void/pending nothing
 * books, so every balance stays at its setup value (no settled value moved anywhere); on a contained commit the
 * harm is a strict payer→payee flow with every interior relay netting zero.
 *
 * ── The booking/money model (what moves value, and what does not) ─────────────────────────────────────────────
 * `runLiftForOutcome` drives the lift and returns a `LiftResult`; it moves NO money. Value moves only on commit via
 * `bookCommittedLift`, which finalises each hop onto the real entity's `TallyStore`. The store's live balances are
 * read via `store.record(tally).balance` — the model's `network.tallies[].balance` is NOT the real store (it stays
 * at setup). So on a void/pending every store balance stays 0, and that IS the containment proof (nothing settled).
 *
 * ── Why the deadline/stall scenarios discover on a SECOND sim ─────────────────────────────────────────────────
 * A tallysim condition (a dropped/slow link) governs BOTH discovery and the lift, and the drop a deadline-void /
 * dead-voter needs would also make discovery find no route — so there would be no lift to void. The fix (shared
 * with `consensus-timeout.test.ts`): run discovery on a FAST sim (empty conditions) to mint a real `QueryOutcome`,
 * then drive the lift on a SECOND sim built over the SAME network WITH the drop. `reconstructRoute` recomputes the
 * route from `outcome.sessionCode` + the network's deterministic link ids (and both sims share the fixed base code
 * seed, so node `q.from` mints the same session code in each), so a fast-sim outcome drives a slow-sim lift
 * byte-identically. `opts.discoverConditions` turns this two-sim path on.
 *
 * ── Why no equivocation scenario is forced through the real store ─────────────────────────────────────────────
 * The real store is only ever booked from an HONEST voter-majority record (`bookCommittedLift` reads each committed
 * endpoint's served record, whose commit set is the voter majority), so an equivocating MINORITY cannot move it —
 * the equivocator is excluded and the honest majority settles. The one attack the protocol cannot MASK, a voter
 * *majority* that equivocates, is the documented boundary: the inconsistent settlement is DETECTED (a contradiction
 * surfaces), not hidden. Both live, hand-driven, at the engine level in `hostile-scenarios.test.ts` — they need a
 * mid-drive partition that `runLiftForOutcome` / `bookCommittedLift` cannot express — and 9.4 does not re-create
 * that protocol-defence suite. The sweep-level fast↔real metric cross-check is ticket 9.5's job, not this file's.
 */

import type { TraceEvent } from 'tallynet'
import { MAX_PENDING_COMMITS_PER_VOTER } from 'tallynet'
import { FORMAT_VERSION, cloneNetwork, type Network, type Tally } from '../model.js'
import { bookCommittedLift } from './consensus-runner.js'
import { runLiftForOutcome, type LiftResult, type RunLiftOptions } from './consensus-harness.js'
import type { BookingReport } from './consensus-metrics.js'
import { realEntity } from './real-entity.js'
import type { TallyStore } from './entity.js'
import { buildSimNetwork, runQuery, type ConsensusConfig, type QueryOutcome, type QuerySpec, type SimNetwork } from './harness.js'
import { entityName } from './naming.js'
import type { ConditionsSpec } from './conditions.js'
import { forgeFace, junkCommits } from './hostile-records.js'
import { makeSimResources } from './consensus-resource.js'

/** The fixed consensus seed every scenario shares (deterministic keys; see `identity.ts`). Mirrors the siblings. */
const IDENTITY_SEED = 7
/** The lift lifetime for the deadline-void scenario (ms) → the code expiry. Mirrors `consensus-timeout.test.ts`. */
const DEADLINE_TTL_MS = 80_000
/** A large recovery ceiling so the deadline-void loop ticks to settlement instead of abandoning. */
const DEADLINE_RECOVERY_GIVEUP_MS = 600_000
/** A small recovery ceiling so the dead-voter loop abandons quickly (no virtual hour of backoff ticks). */
const STUCK_RECOVERY_GIVEUP_MS = 60_000

/** Build a bare Network from a tally list (balances all finite; meta is a test stub). */
function network(entityCount: number, tallies: Tally[]): Network {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A line `0 — 1 — … — (n-1)`, one tally per consecutive pair, symmetric credit limits. */
function line(n: number, limit = 1000): Network {
	const tallies: Tally[] = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/** A node's net credit position from a store's live balances: `Σ(stock-side b) − Σ(foil-side b)`. */
function storeNetPosition(net: Network, balances: number[], entity: number): number {
	let pos = 0
	net.tallies.forEach((tally, index) => {
		if (tally.stock === entity) {
			pos += balances[index]
		}
		if (tally.foil === entity) {
			pos -= balances[index]
		}
	})
	return pos
}

/** Every tally's store balance stays within `[-foilCreditLimit, stockCreditLimit]`. */
function withinBounds(net: Network, balances: number[]): boolean {
	return net.tallies.every((tally, i) => balances[i] >= -tally.foilCreditLimit && balances[i] <= tally.stockCreditLimit)
}

/** Tuning for one real-entity lift run (modelled on `real-entity.test.ts`'s `runFaultEntity`). */
interface RealLiftOpts {
	/** Who self-votes (folded into the plan at discovery). Default: the originator (`id === q.from`). */
	selfVoter?: (id: number) => boolean
	/** Extra consensus wiring — `refuseRelayFor` / `resourceFor` / `recoveryGiveupMs` ride here. */
	consensusExtra?: Partial<ConsensusConfig>
	/** Conditions for the LIFT sim (a dropped/slow link). Default: empty (no degradation). */
	liftConditions?: ConditionsSpec
	/** When set, discover on a SEPARATE fast sim with these conditions (the two-sim deadline/stall pattern). */
	discoverConditions?: ConditionsSpec
	/** Give the origin + voters a contact point so a stranded member can pull the settled record. Default false. */
	contactPoints?: boolean
	/** Members excluded from the completion denominator (non-relayers/silent). Default none. */
	nonCooperating?: number[]
	/** The lift lifetime → deadline; omitted ⇒ the harness default. */
	ttlMs?: number
}

/** What one real-entity lift run produced: the sim/net/store for post-hoc queries, the result, report, and balances. */
interface RealLiftRun {
	sim: SimNetwork
	net: Network
	store: TallyStore
	/** The settled lift (`undefined` when discovery found no plan). */
	result: LiftResult | undefined
	/** The booking report (`undefined` for a non-commit, which books nothing). */
	report: BookingReport | undefined
	/** The final per-tally store balances (read back from the shared strands). */
	balances: number[]
	events: TraceEvent[]
}

/**
 * Drive ONE lift over a fresh clone of `baseNet` through the REAL entity: build the pledge-carrying population,
 * discover (on the lift sim, or a separate fast sim when `discoverConditions` is set), drive the lift to
 * settlement, and — on commit — book it onto the real store. Returns enough to assert the outcome and the
 * real-store containment (principle 5).
 */
async function runRealLift(baseNet: Network, q: QuerySpec, opts: RealLiftOpts = {}): Promise<RealLiftRun> {
	const net = cloneNetwork(baseNet)
	const events: TraceEvent[] = []
	const consensus: ConsensusConfig = {
		identitySeed: IDENTITY_SEED,
		selfVotesFor: opts.selfVoter ?? ((id) => id === q.from),
		...opts.consensusExtra,
	}
	const liftPop = realEntity.instantiate({ network: net, consensus })
	const liftSim = buildSimNetwork(
		net,
		opts.liftConditions ?? {},
		0,
		liftPop.hooks,
		liftPop.consensusPorts,
		(e) => events.push(e),
		undefined,
		consensus.recoveryGiveupMs,
	)

	// Discovery: on a separate fast sim when the lift conditions would dwarf discovery's budget (the two-sim
	// deadline/stall pattern), else straight on the lift sim. Both sims share the fixed base code seed, so node
	// `q.from` mints the same session code in each — the fast outcome drives the slow lift byte-identically.
	let outcome: QueryOutcome
	if (opts.discoverConditions !== undefined) {
		const discoverPop = realEntity.instantiate({ network: net, consensus })
		const discoverSim = buildSimNetwork(net, opts.discoverConditions, 0, discoverPop.hooks, discoverPop.consensusPorts, () => {})
		outcome = await runQuery(discoverSim, q)
	} else {
		outcome = await runQuery(liftSim, q)
	}

	const liftOptions: RunLiftOptions = {
		contactPoints: opts.contactPoints ?? false,
		nonCooperating: opts.nonCooperating ?? [],
		...(opts.ttlMs !== undefined ? { ttlMs: opts.ttlMs } : {}),
		...(liftPop.buildPayload ? { buildPayload: liftPop.buildPayload } : {}),
	}
	const result = await runLiftForOutcome(liftSim, net, outcome, q, liftOptions)
	let report: BookingReport | undefined
	if (result?.outcome === 'commit') {
		report = await bookCommittedLift(liftSim, net, liftPop.store, result)
	}
	const balances = net.tallies.map((_, t) => liftPop.store.record(t).balance)
	return { sim: liftSim, net, store: liftPop.store, result, report, balances, events }
}

/**
 * The dropped-push stalled-recovery run, shared by the timeout and the bad-actor framings: `line(5)` pay 0 → 4
 * with node 2 an interior non-relayer and contact points on, so the stranded members (3, 4) pull the settled
 * record and commit on the protocol's own recovery loop. (Mirror of `consensus-timeout.test.ts`'s
 * `runDroppedPushRecovers`, but booking the REAL store.)
 */
function droppedPushRecovers(): Promise<RealLiftRun> {
	return runRealLift(
		line(5),
		{ from: 0, to: 4, amount: 5, depth: 5 },
		{ selfVoter: (id) => id === 0, consensusExtra: { refuseRelayFor: (id) => id === 2 }, contactPoints: true, nonCooperating: [2] },
	)
}

describe('real entity — timeout scenarios resolve without moving the real store (principle 5)', () => {
	it('deadline-void: an incomplete set with a reachable voter voids, and no store balance moves', async () => {
		// line(2), pay 0 → 1: the lift link drops so node 1 never promises; node 0 (the reachable sole voter) votes
		// NC at its own deadline → void. Nothing books, so the one store balance stays 0 — no settled value moved.
		const run = await runRealLift(
			line(2),
			{ from: 0, to: 1, amount: 5, depth: 2 },
			{
				discoverConditions: {},
				liftConditions: { dropFraction: 1 },
				selfVoter: (id) => id === 0,
				ttlMs: DEADLINE_TTL_MS,
				consensusExtra: { recoveryGiveupMs: DEADLINE_RECOVERY_GIVEUP_MS },
			},
		)
		expect(run.result?.outcome).toBe('void')
		expect(run.report).toBeUndefined() // a void books nothing
		expect(run.balances).toEqual([0]) // the real store never moved
		expect(run.sim.net.deliveryErrors).toEqual([]) // a dropped push is not a delivery error
	})

	it('dropped-push stalled-recovery: the lift commits, harm is a strict payer→payee flow, interior relays net zero', async () => {
		const run = await droppedPushRecovers()
		expect(run.result?.outcome).toBe('commit')
		expect(run.report?.pendingProtocolFailure).toBe(0) // every finalised tally came from a committed endpoint
		expect(run.report?.recordedCount).toBe(4) // all four tallies booked (completion 1.0 — the strand recovered)
		expect(withinBounds(run.net, run.balances)).toBe(true)
		// Linear conservation: the payer (0) loses 5, the payee (4) gains 5, every interior relay nets zero — the
		// harm is contained to the money path, nothing stranded on a remote party.
		expect(storeNetPosition(run.net, run.balances, 0)).toBe(-5)
		expect(storeNetPosition(run.net, run.balances, 4)).toBe(5)
		for (const interior of [1, 2, 3]) {
			expect(storeNetPosition(run.net, run.balances, interior)).toBe(0)
		}
	})

	it('dead-voter pending: the sole voter is cut off, the lift stays pending, and no store balance moves', async () => {
		// line(2), pay 0 → 1 with node 1 (the payee, cut off by the dropped link) the sole voter: the voter never
		// hears the record and never votes, the loop abandons → pending. Credit is held but no settled money moves,
		// so the store balance stays 0 (no remote harm).
		const run = await runRealLift(
			line(2),
			{ from: 0, to: 1, amount: 5, depth: 2 },
			{
				discoverConditions: {},
				liftConditions: { dropFraction: 1 },
				selfVoter: (id) => id === 1,
				consensusExtra: { recoveryGiveupMs: STUCK_RECOVERY_GIVEUP_MS },
			},
		)
		expect(run.result?.outcome).toBe('pending')
		expect(run.report).toBeUndefined() // a pending books nothing
		expect(run.balances).toEqual([0]) // credit held, but no settled value moved anywhere
		expect(run.sim.net.deliveryErrors).toEqual([])
	})
})

describe('real entity — hostile actors cannot move the real store beyond a direct partner (principle 5)', () => {
	it('a refuser voids the lift and nobody loses value (remote parties untouched)', async () => {
		// line(3), pay 0 → 2, node 1 declines to promise (shouldPromise:false): it signs NP → void. The attack
		// harmed no one — nothing books, every store balance stays 0.
		const run = await runRealLift(
			line(3),
			{ from: 0, to: 2, amount: 5, depth: 3 },
			{ consensusExtra: { resourceFor: makeSimResources({ 1: { shouldPromise: false } }).resourceFor } },
		)
		expect(run.result?.outcome).toBe('void')
		expect(run.report).toBeUndefined()
		expect(run.balances).toEqual([0, 0]) // the refuser's attack moved nothing
	})

	it('a non-relayer with contact points recovers, and remote parties are made whole', async () => {
		// The stalled-recovery run framed as the bad-actor containment case: node 2 refuses to relay, yet the
		// stranded members recover via the contact point, the lift commits, and conservation holds — the bad actor
		// could not strand value on a remote party.
		const run = await droppedPushRecovers()
		expect(run.result?.outcome).toBe('commit')
		expect(run.report?.recordedCount).toBe(4) // all cooperating tallies recorded
		expect(run.report?.pendingProtocolFailure).toBe(0)
		expect(withinBounds(run.net, run.balances)).toBe(true)
		expect(storeNetPosition(run.net, run.balances, 0)).toBe(-5)
		expect(storeNetPosition(run.net, run.balances, 4)).toBe(5)
		for (const interior of [1, 2, 3]) {
			expect(storeNetPosition(run.net, run.balances, interior)).toBe(0)
		}
	})

	it('a forged commit cannot move the real store — the honest record is the only thing that books', async () => {
		// line(3) honest commit on the real entity, node 2 the sole voter → both tallies book (−5 each).
		const run = await runRealLift(line(3), { from: 0, to: 2, amount: 5, depth: 3 }, { selfVoter: (id) => id === 2 })
		expect(run.result?.outcome).toBe('commit')
		expect(run.balances).toEqual([-5, -5])

		// Forge the voter's commit with an attacker key (the attacker never holds node 2's key) and inject it at the
		// originator alongside the genuine set. The promise phase is complete, so the forged commit verifies-then-drops.
		const tx = run.result!.transactionCode
		const voterKey = run.sim.net.memberKey(entityName(2))
		const settled = await run.sim.net.consensusNode('0').serveRecord(tx)
		expect(settled).toBeDefined()
		const forged = await forgeFace(IDENTITY_SEED, voterKey, 'attacker', 'C', settled!)
		await run.sim.net.consensusNode('0').update({ ...settled!, commits: [...settled!.commits, forged] })
		await run.sim.net.clock.runUntilIdle()

		// Re-book the SAME result: the booker reads the still-genuine served record, so the finalise is idempotent
		// and the store does not move. The forged value never entered the served record.
		await bookCommittedLift(run.sim, run.net, run.store, run.result!)
		const after = run.net.tallies.map((_, t) => run.store.record(t).balance)
		expect(after).toEqual([-5, -5])
		expect(withinBounds(run.net, after)).toBe(true)
		const served = await run.sim.net.consensusNode('0').serveRecord(tx)
		expect(served!.commits.some((commit) => commit.value === forged.value)).toBe(false)
	})

	it('a junk-commit flood cannot move the real store — every junk commit drops on arrival', async () => {
		// Same shape, but flood the voter's commit slot with more distinct junk commits than the retired per-voter
		// pool cap would have held. Post record-digest-cutover a commit binds no promise set, so each junk commit
		// verifies on arrival and drops `forged`; nothing is ever pooled, and the genuine commit still stands.
		const run = await runRealLift(line(3), { from: 0, to: 2, amount: 5, depth: 3 }, { selfVoter: (id) => id === 2 })
		expect(run.result?.outcome).toBe('commit')
		expect(run.balances).toEqual([-5, -5])

		const tx = run.result!.transactionCode
		const voterKey = run.sim.net.memberKey(entityName(2))
		const settled = await run.sim.net.consensusNode('0').serveRecord(tx)
		const genuineC = settled!.commits.find((commit) => commit.address === voterKey)
		expect(genuineC).toBeDefined()
		const junk = junkCommits(genuineC!, MAX_PENDING_COMMITS_PER_VOTER + 1)
		await run.sim.net.consensusNode('0').update({ ...settled!, commits: [...settled!.commits, ...junk] })
		await run.sim.net.clock.runUntilIdle()

		// Every junk commit fails verification on arrival and drops — none enters the served record, so the booker
		// only ever reads the genuine voter commit. (The re-book below is idempotent on an already-settled store, so
		// THIS is what proves the flood was rejected rather than merely re-applied to no effect.)
		const afterFlood = await run.sim.net.consensusNode('0').serveRecord(tx)
		const junkValues = new Set(junk.map((commit) => commit.value))
		expect(afterFlood!.commits.some((commit) => junkValues.has(commit.value))).toBe(false)

		await bookCommittedLift(run.sim, run.net, run.store, run.result!)
		const after = run.net.tallies.map((_, t) => run.store.record(t).balance)
		expect(after).toEqual([-5, -5]) // the flood never moved the store
		expect(withinBounds(run.net, after)).toBe(true)
	})
})
