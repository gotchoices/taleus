import type { LiftWatch } from './lift-watch.js'
import type { ReferenceNetwork } from './reference-network.js'
import {
	advanceTo,
	conflictLog,
	deadline,
	expectOutsiderGuards,
	expectPhasesMonotone,
	expectQuietWire,
	holdRecord,
	releaseLog,
	screen,
	signedKinds,
	tallyId,
	traced,
	waitingPayee,
	SCENARIO_TIMEOUT_MS,
	TTL_MS,
	type Screen,
} from './scenario-checks.js'

// The reference host under repairable release (catalog `repairable-release.md`): a payment A → B → C → D
// whose payee never votes, so each receiver's timed `release(e)` hands its set-aside value back — and one
// whose payee turns to commit after those releases, so `reassert(e)` revives them. The setup and the
// deadline arithmetic are `waitingPayee` and `deadline`; the payee's own tally is barred
// (`position(e) > 0`), so only C and B ever sign `release`.

/** The tallies a member is offered `release(e)` on, by id. */
function offeredReleases(net: ReferenceNetwork, watch: LiftWatch, nodeId: string): string[] {
	return watch.final(nodeId).actions.flatMap((action) => {
		const tally = action.kind === 'release' ? action.binding?.tally : undefined
		return tally ? [tallyId(net, nodeId, watch.liftRef, tally)] : []
	})
}

test('the payee never decides: each receiver releases on its deadline, the payee\'s own tally stays held', async () => {
	// `expiry` as near the code's own expiry as the originator can name it before `start`: the code expires
	// TTL after `start`, which runs after the route search, so 120 ms later.
	const { net, lift, watch, code, expiry, vote } = await waitingPayee(TTL_MS)
	const { liftRef } = lift
	const hop = net.latencyMs
	// Nothing moves: every undecided tally reads `none`, set aside while the node holds it and cleared once a
	// `release(e)` hands it back. Only the payee's tally partners read a ship state (question 67). A screen
	// lists tallies by position, and positions fall along the chain, so in reverse chain order.
	const undecided = (nodeId: string, released: readonly string[]): Screen => ({
		phase: 'promised',
		outcome: null,
		ship: nodeId === 'C' || nodeId === 'D' ? 'not-yet' : 'n/a',
		canFinish: true,
		attention: [],
		tallies: net.graph.heldBy(nodeId).reverse().map(({ id }) => `${released.includes(id) ? 'cleared' : 'set-aside'}/none/provisional`),
	})
	const expectUndecided = (released: readonly string[] = []): void => {
		for (const { nodeId } of net.members) expect(screen(watch, nodeId)).toEqual(undecided(nodeId, released))
	}
	expectUndecided()
	expect(net.members.map(({ nodeId }) => offeredReleases(net, watch, nodeId))).toEqual([[], ['tally-A-B'], ['tally-B-C'], []])
	const handedBack = ['tally-A-B', 'tally-B-C']

	// C's deadline: C releases its received tally; B follows one hop later through the seek-first clause
	// (its own give was released), not at its own deadline; A one hop after B. C → D is never released.
	await advanceTo(net, deadline(expiry, 1))
	await watch.hops(3)
	expectUndecided(handedBack)
	await advanceTo(net, deadline(expiry, 2) + hop)
	await watch.read()
	const cAt = deadline(expiry, 1)
	expect(releaseLog(net, liftRef)).toEqual([
		[cAt, 'C', 'tally-B-C', 'none', false],
		[cAt + hop, 'B', 'tally-B-C', 'none', false],
		[cAt + hop, 'B', 'tally-A-B', 'none', false],
		[cAt + 2 * hop, 'A', 'tally-A-B', 'none', false],
	])
	expect(net.members.map(({ nodeId }) => signedKinds(net, nodeId, code))).toEqual([
		['promise/routine'],
		['promise/routine', 'release/routine'],
		['promise/routine', 'release/routine'],
		['promise/routine'],
	])
	expectUndecided(handedBack)
	expect(net.members.map(({ nodeId }) => offeredReleases(net, watch, nodeId))).toEqual([[], [], [], []])

	// Too late: the code has expired, so the payee's node refuses the vote — no fact and no trace, one log line,
	// logged once however often the node advances after it.
	vote('commit')
	const payee = net.member('D')
	const eventsBefore = payee.events().length
	await payee.queue.run(code, () => payee.node.advance(code))
	expect(payee.events()).toHaveLength(eventsBefore)
	expect(signedKinds(net, 'D', code)).toEqual(['promise/routine'])
	const refusal = [...net.recorder.logs]
	expect(refusal.map(({ nodeId, args }) => [nodeId, ...args])).toEqual([['D', 'vote.commit', code, 'the lift code has expired']])

	// Run every timer out: each recovery loop gives up (an hour past the code's expiry, by the library's
	// constant), and the payee's tally is still held at both ends (question 64).
	await net.clock.runUntilIdle()
	await watch.read()
	expect(net.members.map(({ nodeId }) => traced(net, nodeId, code, 'recovery-abandoned').length)).toEqual([1, 1, 1, 1])
	expect(releaseLog(net, liftRef)).toHaveLength(4)
	expect(holdRecord(net, liftRef)).toEqual({
		A: { 'tally-A-B': [false] },
		B: { 'tally-A-B': [false], 'tally-B-C': [false] },
		C: { 'tally-B-C': [false], 'tally-C-D': [] },
		D: { 'tally-C-D': [] },
	})
	expectUndecided(handedBack)
	expectPhasesMonotone(net, watch)
	for (const { nodeId } of net.members) expect(watch.events(nodeId)).toEqual([])
	expectQuietWire(net, refusal)
	await expectOutsiderGuards(net, liftRef)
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
		['promise/routine'],
		['promise/routine', 'release/routine', 'reassert/routine'],
		['promise/routine', 'release/routine', 'reassert/routine'],
		['promise/routine', 'vote.commit/routine'],
	])
	// The commit releases the payee's tally with success; every tally released earlier conflicts once, at
	// each end, and the node does not act on it — the documented post-lock path. C's one push carries the
	// commit and its own reassert together, so B reads both its tallies in one pass, in the lift's link order.
	expect(releaseLog(net, liftRef).filter(([time]) => time >= nudgedAt)).toEqual([
		[nudgedAt, 'D', 'tally-C-D', 'moves', true],
		[nudgedAt + hop, 'C', 'tally-C-D', 'moves', true],
	])
	expect(conflictLog(net, liftRef)).toEqual([
		[nudgedAt + hop, 'C', 'tally-B-C', 'none', 'moves'],
		[nudgedAt + 2 * hop, 'B', 'tally-B-C', 'none', 'moves'],
		[nudgedAt + 2 * hop, 'B', 'tally-A-B', 'none', 'moves'],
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
	await expectOutsiderGuards(net, liftRef)
}, SCENARIO_TIMEOUT_MS)
