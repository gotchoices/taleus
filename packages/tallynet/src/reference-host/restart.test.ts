import type { TraceEvent } from 'tallynet'
import type { ReferenceMember, ReferenceNetwork } from './reference-network.js'
import {
	advanceTo,
	conflictLog,
	deadline,
	expectOutsiderGuards,
	expectPhasesMonotone,
	holdRecord,
	releaseLog,
	screen,
	signedKinds,
	traced,
	waitingPayee,
	SCENARIO_TIMEOUT_MS,
	TTL_MS,
} from './scenario-checks.js'

// The reference host across a crash (guide § 3 *Start-up and shutdown*): `waitingPayee`'s four-party chain
// under repairable release, where devices die mid-lift and come back as fresh hosts over their durable
// state (store, keys, hold) — `network.restart` wires the host and runs `node.resume()` before it rejoins
// the wire. Every money step must still happen exactly once: no hold released twice, none released
// without a hold, and nothing done by a dead instance.

/** The kinds one node instance signed — not its predecessor's under the same `nodeId`. */
function instanceSigned(member: ReferenceMember): string[] {
	return member.events().flatMap((event) => (event.type === 'fact-signed' ? [`${event.kind}/${event.keyClass}`] : []))
}

/** The holds and releases every hold has recorded, as counts — a money step shows up here. */
function moneySteps(net: ReferenceNetwork): number[] {
	return net.members.flatMap(({ hold }) => [hold.holds.length, hold.releases.length])
}

function pushFailures(events: readonly TraceEvent[]): string[] {
	return events.flatMap((event) => (event.type === 'facts-pushed' && !event.ok ? [event.to] : []))
}

test('a crash mid-lift: a deadline crossed while down is signed at restart, a pushed-to dead giver catches up by pulling, no money step runs twice', async () => {
	// `expiry` well inside the code's lifetime, as in the late-commit scenario: C's deadline is 16 s, B's 17 s.
	const { net, lift, watch, code, expiry, vote } = await waitingPayee(10_000)
	const { liftRef } = lift
	const hop = net.latencyMs
	const crashed: ReferenceMember[] = []

	// C dies before its deadline; its timer dies with it, so nothing is released while it is down.
	await advanceTo(net, deadline(expiry, 1) - 4_000)
	await watch.read()
	const oldC = net.member('C')
	crashed.push(oldC)
	net.crash('C')
	const oldCEvents = oldC.events().length
	const restartAt = deadline(expiry, 1) + 500
	await advanceTo(net, restartAt)
	await watch.read()
	expect(oldC.events()).toHaveLength(oldCEvents)
	expect(releaseLog(net, liftRef)).toEqual([])

	// Restarted between C's and B's deadlines: `resume` signs C's overdue release at the restart time, once.
	const newC = await net.restart('C')
	expect(instanceSigned(newC)).toEqual(['release/routine'])
	expect(signedKinds(net, 'C', code)).toEqual(['promise/routine', 'release/routine'])
	expect(releaseLog(net, liftRef)).toEqual([[restartAt, 'C', 'tally-B-C', 'none', false]])

	// A second `resume` (a host calling it twice) arms nothing, signs nothing and moves no money. Safe to
	// call here only because no delivery lands at this instant: `resume` must not race a queued ingest.
	const [newCEvents, pending, steps] = [newC.events().length, net.clock.pendingTimers, moneySteps(net)]
	await newC.node.resume()
	expect([newC.events().length, net.clock.pendingTimers, moneySteps(net)]).toEqual([newCEvents, pending, steps])

	// B follows C's release one hop later (seek-first) and pushes to A twice — its merged set, then again
	// with its own release. A dies half a hop before they land, so both are lost on the wire.
	await advanceTo(net, restartAt + hop + hop / 2)
	const oldA = net.member('A')
	crashed.push(oldA)
	net.crash('A')
	const oldAEvents = oldA.events().length
	const aKey = (await oldA.selfIn(liftRef))?.key
	await advanceTo(net, restartAt + 3 * hop)
	expect(net.transport.lost.map(({ toNodeId, memberKey, at }) => [toNodeId, memberKey, at])).toEqual([
		['A', aKey, restartAt + 2 * hop],
		['A', aKey, restartAt + 2 * hop],
	])
	expect(releaseLog(net, liftRef)).toEqual([
		[restartAt, 'C', 'tally-B-C', 'none', false],
		[restartAt + hop, 'B', 'tally-B-C', 'none', false],
		[restartAt + hop, 'B', 'tally-A-B', 'none', false],
	])

	// The payee commits late while A is down: C and B revive their released tallies (`reassert`), each
	// conflicting once per already-released end, as in the late-commit scenario. B's pushes to the dead A
	// fail at send — each logged and traced by B, none lost in flight.
	vote('commit')
	const payee = net.member('D')
	const nudgedAt = net.clock.now()
	await payee.queue.run(code, () => payee.node.advance(code))
	await watch.hops(5)
	expect(releaseLog(net, liftRef).filter(([time]) => time >= nudgedAt)).toEqual([
		[nudgedAt, 'D', 'tally-C-D', 'moves', true],
		[nudgedAt + hop, 'C', 'tally-C-D', 'moves', true],
	])
	const conflicts = [
		[nudgedAt + hop, 'C', 'tally-B-C', 'none', 'moves'],
		[nudgedAt + 2 * hop, 'B', 'tally-A-B', 'none', 'moves'],
		[nudgedAt + 2 * hop, 'B', 'tally-B-C', 'none', 'moves'],
	]
	expect(conflictLog(net, liftRef)).toEqual(conflicts)
	const failed = pushFailures(net.member('B').events())
	expect(failed.length).toBeGreaterThan(0)
	expect(new Set(failed)).toEqual(new Set([aKey]))
	expect(net.recorder.logs.map(({ nodeId, message, args }) => [nodeId, message.includes('push to %s failed'), args[0]])).toEqual(
		failed.map(() => ['B', true, aKey]),
	)
	expect(net.transport.lost).toHaveLength(2)

	// A comes back while B, C and D read the lift settled. `resume` finds nothing to sign or push (A has no
	// release deadline of its own), and nothing re-delivers what A missed: A reads `promised` until its
	// recovery loop first ticks, after the code's expiry (question 71).
	await advanceTo(net, nudgedAt + 3_000)
	const newA = await net.restart('A')
	await watch.read()
	expect(oldA.events()).toHaveLength(oldAEvents)
	expect(newA.events()).toEqual([])
	expect(net.members.map(({ nodeId }) => screen(watch, nodeId).phase)).toEqual(['promised', 'settled', 'settled', 'settled'])
	await advanceTo(net, TTL_MS)
	await watch.read()
	expect(screen(watch, 'A').phase).toBe('promised')

	// Its first tick pulls B's set: B's release, B's reassert and D's commit arrive in one delivery, so A's
	// first lock on A→B is already `moves` — the pre-lock revive, with no conflict at A.
	await net.clock.runUntilIdle()
	await watch.read()
	expect(newA.events().map((event) => event.type)).toEqual(['facts-pulled', 'facts-received', 'tally-released'])
	const aReleasedAt = traced(net, 'A', code, 'tally-released')[0]?.time ?? 0
	expect(aReleasedAt).toBeGreaterThan(TTL_MS)
	expect(releaseLog(net, liftRef).at(-1)).toEqual([aReleasedAt, 'A', 'tally-A-B', 'moves', true])
	expect(conflictLog(net, liftRef)).toEqual(conflicts)

	// Every hold released each tally exactly once, each after its hold; dead instances stayed silent.
	expect(holdRecord(net, liftRef)).toEqual({
		A: { 'tally-A-B': [true] },
		B: { 'tally-A-B': [false], 'tally-B-C': [false] },
		C: { 'tally-B-C': [false], 'tally-C-D': [true] },
		D: { 'tally-C-D': [true] },
	})
	expect([oldA.events().length, oldC.events().length]).toEqual([oldAEvents, oldCEvents])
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
	expect(net.clock.pendingTimers).toBe(0)
	expectPhasesMonotone(net, watch)
	for (const member of [...net.members, ...crashed]) expect(member.queue.maxInFlight).toBeLessThanOrEqual(1)
	await expectOutsiderGuards(net, liftRef)
}, SCENARIO_TIMEOUT_MS)
