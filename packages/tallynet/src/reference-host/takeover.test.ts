import type { LiftRef, PayeeVote, TraceEvent } from 'tallynet'
import { HAND_OVER_NODE_ID, type Seat } from './lift-lock.js'
import { invoice, startLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { buildReferenceNetwork, type ReferenceMember } from './reference-network.js'
import {
	advanceTo,
	chain,
	expectPhaseOrder,
	expectPhasesMonotone,
	expectSeamsHold,
	holdRecord,
	releaseLog,
	screen,
	SCENARIO_TIMEOUT_MS,
} from './scenario-checks.js'

// The reference host across a takeover (guide § 3 *Per-lift identity and key custody*): a person's second
// device finishes a lift their first device started. The first lets go of its seat in the per-lift lock;
// pushes landing meanwhile are parked, not lost; the second acquires the seat, opens the same durable
// state (store, keys, hold), resumes, ingests what was parked and acts under the same member key.

/** What one node instance traced, as `<type> <time>` plus `from` for a receipt, the kind for a signature. */
function instanceTrace(member: ReferenceMember): string[] {
	return member.events().map(describe)
}

function describe(event: TraceEvent): string {
	if (event.type === 'facts-received') return `${event.type} ${event.time} ${event.from ?? '-'}`
	if (event.type === 'fact-signed') return `${event.type} ${event.time} ${event.kind}/${event.keyClass}`
	return `${event.type} ${event.time}`
}

async function memberKey(member: ReferenceMember, liftRef: LiftRef): Promise<string> {
	const self = await member.selfIn(liftRef)
	if (!self) throw new Error(`${member.nodeId} holds no member key in lift ${liftRef.transactionCode}`)
	return self.key
}

test('the payee hands a waiting lift to a second device, which votes under the same key; nothing is lost or done twice', async () => {
	// Payee-decides on A → B → C → D, payee D waiting on the person, 10 ms hops.
	let vote: PayeeVote = 'wait'
	const net = await buildReferenceNetwork({
		nodes: ['A', 'B', 'C', 'D'],
		tallies: chain('A', 'B', 'C', 'D'),
		driverOptions: { D: { payeeDecides: { payeeVote: () => vote } } },
	})
	const origin = net.member('A')
	const lift = await startLift(net.clock, origin, {
		target: invoice(net.member('D'), 'invoice-1'),
		units: '5',
		ruleSet: origin.ruleSets.cids.payeeDecides,
	})
	const { liftRef } = lift
	const code = liftRef.transactionCode
	const t0 = net.clock.now()
	const hop = net.latencyMs
	const watch = new LiftWatch(net, liftRef)
	const phone = net.member('D')
	const seat: Seat = { transactionCode: code, memberKey: await memberKey(phone, liftRef) }
	const cKey = await memberKey(net.member('C'), liftRef)

	// D's phone promises at t0+30 and waits; its push reaches C at t0+40, and C — already holding
	// everything D sent — has nothing to send back. The second device cannot take the seat while the
	// phone holds it.
	const handOverAt = t0 + 4 * hop + hop / 2
	await watch.hops(4)
	await advanceTo(net, handOverAt)
	await watch.read()
	// D's promise is still on its way back to A and B.
	expect(net.members.map(({ nodeId }) => screen(watch, nodeId).phase)).toEqual(['forming', 'forming', 'promised', 'promised'])
	expect(net.locks.holderOf(seat)).toBe('D')
	expect(() => net.locks.acquire(seat, 'D-laptop')).toThrow('D holds it')
	const phoneCtx = await phone.node.liftContext(code)
	expect(phoneCtx?.facts.filter((fact) => fact.signer === seat.memberKey).map((fact) => fact.kind)).toEqual(['promise'])
	expect([phone.hold.holds.length, phone.hold.releases.length]).toEqual([1, 0])
	const keys = phone.vault.held()
	expect(phone.timers.pending).toBeGreaterThan(0)

	// Hand-over: the phone's node is disposed (every timer it armed cleared), it leaves both wires, and
	// its seat waits in the lock — where the phone can no longer act.
	expect(net.handOver('D')).toEqual([seat])
	expect(net.locks.holderOf(seat)).toBe(HAND_OVER_NODE_ID)
	expect(phone.timers.pending).toBe(0)
	const phoneEvents = phone.events().length
	await expect(phone.selfIn(liftRef)).rejects.toThrow('in hand-over')

	// Every member already holds the full set, so nothing new heads for the seat while the lift waits on the
	// person. The wire re-sends C's last push instead (an at-least-once wire may): it lands on the seat in
	// hand-over and is parked, not lost.
	const relay = net.member('C')
	const relaySet = await relay.node.serveFacts(code)
	if (!relaySet) throw new Error(`C holds no facts for lift ${code}`)
	await net.transport.portsFor(relay).updateFacts(relaySet, { key: seat.memberKey })
	const takeOverAt = handOverAt + 5 * hop
	await watch.hops(5)
	expect(net.clock.now()).toBe(takeOverAt)
	expect(net.transport.lost).toEqual([])
	expect(net.locks.parked.map(({ seat: parkedSeat, from, parkedAt }) => [parkedSeat, from?.key, parkedAt])).toEqual([
		[seat, cKey, handOverAt + hop],
	])

	// Takeover: the laptop holds the seat, the same keys, the same member key. Its `resume` traces nothing;
	// it ingests the parked push exactly once, and neither signs (the person has not voted) nor pushes
	// (C already holds that set).
	const laptop = await net.takeOver('D', 'D-laptop')
	expect(net.locks.holderOf(seat)).toBe('D-laptop')
	expect(laptop.vault.held()).toEqual(keys)
	expect(await memberKey(laptop, liftRef)).toBe(seat.memberKey)
	const ingested = [`facts-received ${takeOverAt} ${cKey}`]
	expect(instanceTrace(laptop)).toEqual(ingested)
	await watch.read()
	expect(screen(watch, 'D-laptop').phase).toBe('promised')

	// The person votes on the laptop: it signs D's vote under the routine key the phone promised with,
	// releases C → D, then pushes (the push follows the advance that signed); the release runs back up the
	// chain one hop at a time.
	vote = 'commit'
	const votedAt = net.clock.now()
	await laptop.queue.run(code, () => laptop.node.advance(code))
	await watch.untilIdle()
	expect(instanceTrace(laptop)).toEqual([
		...ingested,
		`fact-signed ${votedAt} vote.commit/routine`,
		`tally-released ${votedAt}`,
		`facts-pushed ${votedAt}`,
	])
	const laptopCtx = await laptop.node.liftContext(code)
	expect(laptopCtx?.facts.filter((fact) => fact.signer === seat.memberKey).map((fact) => fact.kind)).toEqual(['promise', 'vote.commit'])

	// The hold the phone placed is released once, by the laptop; every tally releases once, as a success.
	expect(holdRecord(net, liftRef)).toEqual({
		A: { 'tally-A-B': [true] },
		B: { 'tally-A-B': [true], 'tally-B-C': [true] },
		C: { 'tally-B-C': [true], 'tally-C-D': [true] },
		D: { 'tally-C-D': [true] },
	})
	expect(releaseLog(net, liftRef)).toEqual([
		[votedAt, 'D-laptop', 'tally-C-D', 'moves', true],
		[votedAt + hop, 'C', 'tally-B-C', 'moves', true],
		[votedAt + hop, 'C', 'tally-C-D', 'moves', true],
		[votedAt + 2 * hop, 'B', 'tally-B-C', 'moves', true],
		[votedAt + 2 * hop, 'B', 'tally-A-B', 'moves', true],
		[votedAt + 3 * hop, 'A', 'tally-A-B', 'moves', true],
	])
	for (const { nodeId } of net.members) {
		expect(screen(watch, nodeId)).toMatchObject({ phase: 'settled', outcome: 'commit' })
	}

	// The phone's instance stayed inert from the hand-over to idle: no event, no timer armed or fired.
	expect(phone.events()).toHaveLength(phoneEvents)
	expect(phone.timers.pending).toBe(0)
	expect(phone.timers.fired.filter((time) => time >= handOverAt)).toEqual([])
	expect(net.clock.pendingTimers).toBe(0)
	expect(net.locks.holderOf(seat)).toBe('D-laptop')
	// The person's screen across both devices never went back.
	expectPhaseOrder([...watch.phases('D'), ...watch.phases('D-laptop')])
	expectPhasesMonotone(net, watch)
	expect(phone.queue.maxInFlight).toBeLessThanOrEqual(1)
	await expectSeamsHold(net, lift, true)
}, SCENARIO_TIMEOUT_MS)
