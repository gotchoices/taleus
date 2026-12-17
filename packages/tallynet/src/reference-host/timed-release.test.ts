import type { LiftRef, LiftStatus, PayeeVote } from 'tallynet'
import { invoice, startLift, type StartedLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { buildReferenceNetwork, type ReferenceNetwork } from './reference-network.js'
import { chain, expectPhasesMonotone, signedKinds, traced } from './scenario-checks.js'

// The reference host under repairable release (catalog `repairable-release.md`): a payment A → B → C → D
// whose payee never votes, so each receiver's timed `release(e)` hands its set-aside value back — and one
// whose payee turns to commit after those releases, so `reassert(e)` revives them.
// The deadline is `expiry + grace + step × position(e)`, read against the node's absolute clock, so
// `expiry` is a clock time (question 58). Positions on this chain: A→B 2, B→C 1, C→D 0 — and the payee's
// own tally is barred (`position(e) > 0`), so only C and B ever sign `release`.

const PAYMENT = '5'
/** The transaction code's lifetime, handed to `start`: past the node's 30 s promise margin. */
const TTL_MS = 60_000
const STEP_MS = 1_000
/** `step > deliveryBound` is the rule set's constraint; three 10 ms hops fit well inside it. */
const DELIVERY_BOUND_MS = 100
/** The node-scope `grace` default the catalog states; the other three values have none (question 59). */
const GRACE_MS = 5_000
/** Every promise reaches every member of a four-party chain within ten 10 ms hops. */
const PROMISE_HOPS = 10
/** Past every recovery loop's give-up: the code's expiry + `RECOVERY_GIVEUP_MS` (3 600 000), then the next tick. */
const PAST_GIVE_UP_MS = 3_700_000
/** Each scenario reads every member's status after every hop at four parties: 5–8 s here, so the default 5 s is too tight. */
const SCENARIO_TIMEOUT_MS = 30_000

type Release = [time: number, nodeId: string, tally: string, effect: string, success: boolean]
type Conflict = [time: number, nodeId: string, tally: string, stored: string, current: string]

/** One member's screen as a person reads it (§ 6), each tally as `disposition/effect/finality`. */
interface Screen {
	readonly phase: LiftStatus['phase']
	readonly outcome: string | null
	readonly ship: LiftStatus['ship']
	readonly canFinish: boolean
	readonly attention: readonly string[] | undefined
	readonly tallies: readonly string[]
}

interface Scenario {
	readonly net: ReferenceNetwork
	readonly lift: StartedLift
	readonly watch: LiftWatch
	readonly code: string
	readonly expiry: number
	/** Change the payee's vote policy; the node consults it only when it next advances (question 65). */
	readonly vote: (next: PayeeVote) => void
}

/** A four-party chain under repairable release, payee D waiting, every promise in. `expiry` is relative to now. */
async function waitingPayee(expiryIn: number): Promise<Scenario> {
	let vote: PayeeVote = 'wait'
	const net = await buildReferenceNetwork({
		nodes: ['A', 'B', 'C', 'D'],
		tallies: chain('A', 'B', 'C', 'D'),
		driverOptions: { D: { repairableRelease: { payeeVote: () => vote } } },
	})
	const origin = net.member('A')
	const expiry = net.clock.now() + expiryIn
	const lift = await startLift(net.clock, origin, {
		target: invoice(net.member('D'), 'invoice-1'),
		units: PAYMENT,
		ruleSet: origin.ruleSets.cids.repairableRelease,
		ruleSetValues: { expiry, step: STEP_MS, deliveryBound: DELIVERY_BOUND_MS },
		ttlMs: TTL_MS,
	})
	const watch = new LiftWatch(net, lift.liftRef)
	await watch.hops(PROMISE_HOPS)
	return { net, lift, watch, code: lift.liftRef.transactionCode, expiry, vote: (next) => (vote = next) }
}

/** The receiver at `position` signs `release(e)` no earlier than this. */
function deadline(expiry: number, position: number): number {
	return expiry + GRACE_MS + STEP_MS * position
}

async function advanceTo(net: ReferenceNetwork, time: number): Promise<void> {
	await net.clock.advance(time - net.clock.now())
}

function tallyId(net: ReferenceNetwork, nodeId: string, liftRef: LiftRef, nonce: string): string {
	return net.graph.tallyForNonce(nodeId, liftRef, nonce)?.id ?? `unknown nonce ${nonce}`
}

/** Every `tally-released` any node traced, in order, its tally named by id. */
function releaseLog(net: ReferenceNetwork, liftRef: LiftRef): Release[] {
	return net.members.flatMap(({ nodeId }) =>
		traced(net, nodeId, liftRef.transactionCode, 'tally-released').map((event): Release => [
			event.time,
			nodeId,
			tallyId(net, nodeId, liftRef, event.tally),
			event.effect,
			event.success,
		]),
	).sort((a, b) => a[0] - b[0])
}

function conflictLog(net: ReferenceNetwork, liftRef: LiftRef): Conflict[] {
	return net.members.flatMap(({ nodeId }) =>
		traced(net, nodeId, liftRef.transactionCode, 'tally-release-conflict').map((event): Conflict => [
			event.time,
			nodeId,
			tallyId(net, nodeId, liftRef, event.tally),
			event.stored,
			event.current,
		]),
	).sort((a, b) => a[0] - b[0])
}

/**
 * What each host's hold saw per tally it held in the lift: the `success` of every release, in order —
 * `[]` for a tally held and never released. Also checks no release came without an earlier hold.
 */
function holdRecord(net: ReferenceNetwork, liftRef: LiftRef): Record<string, Record<string, boolean[]>> {
	const code = liftRef.transactionCode
	const record: Record<string, Record<string, boolean[]>> = {}
	for (const { nodeId, hold } of net.members) {
		hold.assertBalanced()
		const byTally: Record<string, boolean[]> = {}
		for (const entry of hold.holds.filter((held) => held.transactionCode === code)) {
			for (const nonce of entry.nonces) byTally[tallyId(net, nodeId, liftRef, nonce)] = []
		}
		for (const entry of hold.releases.filter((released) => released.transactionCode === code)) {
			for (const nonce of entry.nonces) (byTally[tallyId(net, nodeId, liftRef, nonce)] ??= []).push(entry.success)
		}
		record[nodeId] = byTally
	}
	return record
}

function screen(watch: LiftWatch, nodeId: string): Screen {
	const status = watch.final(nodeId)
	return {
		phase: status.phase,
		outcome: status.outcome,
		ship: status.ship,
		canFinish: status.canFinish,
		attention: watch.timeline(nodeId).at(-1)?.attention.reasons,
		tallies: status.tallies.map((tally) => `${tally.disposition}/${tally.effect}/${tally.finality}`),
	}
}

/** The tallies a member is offered `release(e)` on, by id. */
function offeredReleases(net: ReferenceNetwork, watch: LiftWatch, nodeId: string): string[] {
	return watch.final(nodeId).actions.flatMap((action) => {
		const tally = action.kind === 'release' ? action.binding?.tally : undefined
		return tally ? [tallyId(net, nodeId, watch.liftRef, tally)] : []
	})
}

function expectQuietWire(net: ReferenceNetwork): void {
	expect(net.transport.lost).toEqual([])
	expect(net.recorder.logs).toEqual([])
	for (const member of net.members) expect(member.queue.maxInFlight).toBeLessThanOrEqual(1)
}

test('the payee never decides: each receiver releases on its deadline, the payee\'s own tally stays held', async () => {
	// `expiry` as near the code's own expiry as the originator can name it before `start`: the code expires
	// TTL after `start`, which runs after the route search, so 120 ms later.
	const { net, lift, watch, code, expiry, vote } = await waitingPayee(TTL_MS)
	const { liftRef } = lift
	const hop = net.latencyMs
	// Nothing moves, and nothing is set aside: every undecided tally reads `none` (question 62). Only the
	// payee's tally partners read a ship state (question 67).
	const undecided = (nodeId: string): Screen => ({
		phase: 'promised',
		outcome: null,
		ship: nodeId === 'C' || nodeId === 'D' ? 'not-yet' : 'n/a',
		canFinish: true,
		attention: [],
		tallies: net.graph.heldBy(nodeId).map(() => 'cleared/none/provisional'),
	})
	const expectUndecided = (): void => {
		for (const { nodeId } of net.members) expect(screen(watch, nodeId)).toEqual(undecided(nodeId))
	}
	expectUndecided()
	expect(net.members.map(({ nodeId }) => offeredReleases(net, watch, nodeId))).toEqual([[], ['tally-A-B'], ['tally-B-C'], []])

	// C's deadline: C releases its received tally; B follows one hop later through the seek-first clause
	// (its own give was released), not at its own deadline; A one hop after B. C → D is never released.
	await advanceTo(net, deadline(expiry, 1))
	await watch.hops(3)
	expectUndecided()
	await advanceTo(net, deadline(expiry, 2) + hop)
	await watch.read()
	const cAt = deadline(expiry, 1)
	expect(releaseLog(net, liftRef)).toEqual([
		[cAt, 'C', 'tally-B-C', 'none', false],
		[cAt + hop, 'B', 'tally-B-C', 'none', false],
		[cAt + hop, 'B', 'tally-A-B', 'none', false],
		[cAt + 2 * hop, 'A', 'tally-A-B', 'none', false],
	])
	// The originator's promise, signed inside `start`, is not traced as `fact-signed`.
	expect(net.members.map(({ nodeId }) => signedKinds(net, nodeId, code))).toEqual([
		[],
		['promise/routine', 'release/routine'],
		['promise/routine', 'release/routine'],
		['promise/routine'],
	])
	expectUndecided()
	expect(net.members.map(({ nodeId }) => offeredReleases(net, watch, nodeId))).toEqual([[], [], [], []])

	// Too late: the code has expired, so the payee's node refuses the vote — no fact, no trace, no log (question 61).
	vote('commit')
	const payee = net.member('D')
	const eventsBefore = payee.events().length
	await payee.queue.run(code, () => payee.node.advance(code))
	expect(payee.events()).toHaveLength(eventsBefore)
	expect(signedKinds(net, 'D', code)).toEqual(['promise/routine'])

	// Past the recovery give-up every loop stops, and the payee's tally is still held at both ends (question 64).
	await advanceTo(net, PAST_GIVE_UP_MS)
	await watch.read()
	expect(net.members.map(({ nodeId }) => traced(net, nodeId, code, 'recovery-abandoned').length)).toEqual([1, 1, 1, 1])
	expect(net.clock.pendingTimers).toBe(0)
	expect(releaseLog(net, liftRef)).toHaveLength(4)
	expect(holdRecord(net, liftRef)).toEqual({
		A: { 'tally-A-B': [false] },
		B: { 'tally-A-B': [false], 'tally-B-C': [false] },
		C: { 'tally-B-C': [false], 'tally-C-D': [] },
		D: { 'tally-C-D': [] },
	})
	expectUndecided()
	expectPhasesMonotone(net, watch)
	for (const { nodeId } of net.members) expect(watch.events(nodeId)).toEqual([])
	expectQuietWire(net)
}, SCENARIO_TIMEOUT_MS)

test('a late commit revives the released tallies; the hold keeps the void releases (question 66)', async () => {
	// `expiry` well inside the code's lifetime, so every release lands while the payee may still vote.
	const { net, lift, watch, code, expiry, vote } = await waitingPayee(10_000)
	const { liftRef } = lift
	const hop = net.latencyMs
	await advanceTo(net, deadline(expiry, 1))
	await watch.hops(3)
	expect(releaseLog(net, liftRef).map(([, nodeId, tally]) => `${nodeId}:${tally}`)).toEqual(['C:tally-B-C', 'B:tally-B-C', 'B:tally-A-B', 'A:tally-A-B'])

	// The person decides; the node consults the policy only when it next advances (question 65).
	vote('commit')
	await watch.hops(3)
	expect(signedKinds(net, 'D', code)).toEqual(['promise/routine'])
	const payee = net.member('D')
	const nudgedAt = net.clock.now()
	await payee.queue.run(code, () => payee.node.advance(code))
	await watch.untilIdle()

	expect(net.members.map(({ nodeId }) => signedKinds(net, nodeId, code))).toEqual([
		[],
		['promise/routine', 'release/routine', 'reassert/routine'],
		['promise/routine', 'release/routine', 'reassert/routine'],
		['promise/routine', 'vote.commit/routine'],
	])
	// The commit releases the payee's tally with success; every tally released earlier conflicts once, at
	// each end, and the node does not act on it — the documented post-lock path.
	expect(releaseLog(net, liftRef).filter(([time]) => time >= nudgedAt)).toEqual([
		[nudgedAt, 'D', 'tally-C-D', 'moves', true],
		[nudgedAt + hop, 'C', 'tally-C-D', 'moves', true],
	])
	expect(conflictLog(net, liftRef)).toEqual([
		[nudgedAt + hop, 'C', 'tally-B-C', 'none', 'moves'],
		[nudgedAt + 2 * hop, 'B', 'tally-A-B', 'none', 'moves'],
		[nudgedAt + 2 * hop, 'B', 'tally-B-C', 'none', 'moves'],
		[nudgedAt + 3 * hop, 'A', 'tally-A-B', 'none', 'moves'],
	])
	expect(holdRecord(net, liftRef)).toEqual({
		A: { 'tally-A-B': [false] },
		B: { 'tally-A-B': [false], 'tally-B-C': [false] },
		C: { 'tally-B-C': [false], 'tally-C-D': [true] },
		D: { 'tally-C-D': [true] },
	})
	// Every screen reads the value moved — including the tallies the hold handed back.
	for (const { nodeId } of net.members) {
		expect(screen(watch, nodeId)).toEqual({
			phase: 'settled',
			outcome: 'commit',
			ship: nodeId === 'C' || nodeId === 'D' ? 'not-yet' : 'n/a',
			canFinish: true,
			attention: [],
			tallies: net.graph.heldBy(nodeId).map(() => 'uneven/moves/final-unless-double'),
		})
	}
	expectPhasesMonotone(net, watch)
	expectQuietWire(net)
}, SCENARIO_TIMEOUT_MS)
