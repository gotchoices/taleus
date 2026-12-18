import type { LiftRef, PayeeVote, TraceEvent } from 'tallynet'
import { HAND_OVER_NODE_ID, type Seat } from './lift-lock.js'
import { findRoute, invoice, startLift, startRoute } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { buildReferenceNetwork, type ReferenceDevice, type ReferenceMember, type ReferenceNetwork } from './reference-network.js'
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
	signedKinds,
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
	await laptop.node.advance(code)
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
	await expectSeamsHold(net, lift, true)
}, SCENARIO_TIMEOUT_MS)

// ── One lift moved between two live devices (guide § 3, per-lift takeover; question 76) ─────────────────

/** A committed payment along A → B → C → D: every tally each person held released once, as a success. */
const COMMITTED_CHAIN = {
	A: { 'tally-A-B': [true] },
	B: { 'tally-A-B': [true], 'tally-B-C': [true] },
	C: { 'tally-B-C': [true], 'tally-C-D': [true] },
	D: { 'tally-C-D': [true] },
}

/** Advance the clock one hop, then read every watch. */
async function hop(net: ReferenceNetwork, watches: readonly LiftWatch[]): Promise<void> {
	await net.clock.advance(net.latencyMs)
	for (const watch of watches) await watch.read()
}

/**
 * Read every watch, then hop until `done` holds; throws past `maxHops`. A watch's own `untilIdle` cannot
 * drive two lifts while one waits on its person: that lift's recovery timer keeps the clock from idling.
 */
async function hopUntil(net: ReferenceNetwork, watches: readonly LiftWatch[], done: () => boolean, maxHops = 100): Promise<void> {
	for (const watch of watches) await watch.read()
	for (let count = 0; !done(); count++) {
		if (count >= maxHops) throw new Error(`still not done after ${maxHops} hops`)
		await hop(net, watches)
	}
}

/** The phase `nodeId` last read, `unseen` before the lift reached it. */
function phaseOf(watch: LiftWatch, nodeId: string): string {
	return watch.timeline(nodeId).at(-1)?.status?.phase ?? 'unseen'
}

/** `nodeId`'s trace for lift `code`, every type, as {@link describe} renders it. */
function liftTrace(net: ReferenceNetwork, nodeId: string, code: string): string[] {
	return net.recorder.eventsOf(nodeId).filter((event) => 'transactionCode' in event && event.transactionCode === code).map(describe)
}

/** `device`'s person's member key in the lift, from key custody — no seat claimed. */
function keyIn(device: ReferenceDevice, liftRef: LiftRef): string {
	const self = device.vault.memberIn(liftRef)
	if (!self) throw new Error(`${device.nodeId} holds no member key in lift ${liftRef.transactionCode}`)
	return self.key
}

/**
 * Nothing the person's key signed in the lift was signed twice: every `fact-signed` across the person's
 * devices is one stored fact under that key, and no stored pair under it contradicts the other.
 */
async function expectSignedOnce(net: ReferenceNetwork, devices: readonly ReferenceDevice[], liftRef: LiftRef): Promise<void> {
	const code = liftRef.transactionCode
	const memberKey = keyIn(devices[0], liftRef)
	const ctx = await devices[0].node.liftContext(code)
	const stored = (ctx?.facts ?? []).filter((fact) => fact.signer === memberKey).map((fact) => `${fact.kind}/${fact.key}`)
	const signed = devices.flatMap(({ nodeId }) => signedKinds(net, nodeId, code))
	expect(signed.sort()).toEqual(stored.sort())
	const kinds = new Set(stored.map((entry) => entry.split('/')[0]))
	for (const [one, other] of [['vote.commit', 'vote.void'], ['promise', 'refuse']]) {
		expect(kinds.has(one) && kinds.has(other)).toBe(false)
	}
}

/** The person's phases across their devices, merged read by read, never went back. */
function expectPersonPhaseOrder(watch: LiftWatch, deviceIds: readonly string[]): void {
	const readings = deviceIds.flatMap((nodeId) => watch.timeline(nodeId)).sort((a, b) => a.round - b.round)
	expectPhaseOrder(readings.map((reading) => reading.status?.phase ?? 'unseen'))
}

test('the payee moves one waiting lift to a second live device while another stays on the first; each is signed once', async () => {
	// Payee-decides on A → B → C → D, 10 ms hops; payee D waits on the person, per lift.
	const votes = new Map<string, PayeeVote>()
	const net = await buildReferenceNetwork({
		nodes: ['A', 'B', 'C', 'D'],
		tallies: chain('A', 'B', 'C', 'D'),
		driverOptions: { D: { payeeDecides: { payeeVote: (view) => votes.get(view.liftRef.transactionCode) ?? 'wait' } } },
	})
	const origin = net.member('A')
	const request = (label: string) => ({ target: invoice(net.member('D'), label), units: '5', ruleSet: origin.ruleSets.cids.payeeDecides })
	// Both searches first: a search drives the clock to idle, which would run a started lift to its give-up.
	const routeX = await findRoute(net.clock, origin, request('invoice-1'))
	const routeY = await findRoute(net.clock, origin, request('invoice-2'))
	const liftX = await startRoute(origin, routeX)
	const liftY = await startRoute(origin, routeY)
	const [x, y] = [liftX.liftRef.transactionCode, liftY.liftRef.transactionCode]
	const watchX = new LiftWatch(net, liftX.liftRef)
	const watchY = new LiftWatch(net, liftY.liftRef)
	const watches = [watchX, watchY]
	const phone = net.member('D')
	const relay = net.member('C')
	await hopUntil(net, watches, () => watches.every((watch) => phaseOf(watch, 'D') === 'promised'))
	const seatX: Seat = { transactionCode: x, memberKey: keyIn(phone, liftX.liftRef) }
	const seatY: Seat = { transactionCode: y, memberKey: keyIn(phone, liftY.liftRef) }
	expect([net.locks.holderOf(seatX), net.locks.holderOf(seatY)]).toEqual(['D', 'D'])

	// The laptop joins over the phone's store and keys, holding no seat; then X moves to it. Payee-decides
	// arms no driver timer (its `timers` is always empty), so a waiting lift holds exactly one timer, its
	// recovery tick at the code's expiry: the phone drops X's, the laptop arms its own on resume — which
	// signs nothing (the person has not voted) and so traces nothing.
	const laptop = await net.addDevice('D', 'D-laptop')
	expect(laptop.timers.pending).toBe(0)
	expect(phone.timers.pending).toBe(2)
	const movedAt = net.clock.now()
	expect(await net.moveLift(x, 'D', 'D-laptop')).toEqual([])
	const phoneTraceX = liftTrace(net, 'D', x)
	expect([net.locks.holderOf(seatX), net.locks.holderOf(seatY)]).toEqual(['D-laptop', 'D'])
	expect([phone.timers.pending, laptop.timers.pending]).toEqual([1, 1])
	expect(laptop.events()).toEqual([])

	// Nothing new heads for D while both lifts wait on the person, so C re-sends its last push to both of
	// D's seats (an at-least-once wire may): each lands on the one device holding its seat. C's set predates
	// D's promise, still in flight to C, so each device answers with a push of what C lacks.
	for (const seat of [seatX, seatY]) {
		const relaySet = await relay.node.serveFacts(seat.transactionCode)
		if (!relaySet) throw new Error(`C holds no facts for lift ${seat.transactionCode}`)
		await net.transport.portsFor(relay).updateFacts(relaySet, { key: seat.memberKey })
	}
	await hop(net, watches)
	const resentAt = movedAt + net.latencyMs
	const answered = (liftRef: LiftRef): string[] => [`facts-received ${resentAt} ${keyIn(relay, liftRef)}`, `facts-pushed ${resentAt}`]
	expect(liftTrace(net, 'D-laptop', x)).toEqual(answered(liftX.liftRef))
	expect(liftTrace(net, 'D', y).slice(-2)).toEqual(answered(liftY.liftRef))

	// The person commits X on the laptop: it signs under the phone's X member key, and X settles everywhere
	// while Y still waits on the phone.
	votes.set(x, 'commit')
	await laptop.node.advance(x)
	await hopUntil(net, watches, () => net.members.every(({ nodeId }) => phaseOf(watchX, nodeId) === 'settled'))
	expect(signedKinds(net, 'D-laptop', x)).toEqual(['vote.commit/routine'])
	const storedX = await laptop.node.liftContext(x)
	expect(storedX?.facts.filter((fact) => fact.signer === seatX.memberKey).map((fact) => fact.kind)).toEqual(['promise', 'vote.commit'])
	expect(phaseOf(watchY, 'D')).toBe('promised')

	// Then Y on the phone, and everything runs to idle.
	votes.set(y, 'commit')
	await phone.node.advance(y)
	await hopUntil(net, watches, () => net.clock.pendingTimers === 0)

	// Each device acted only in its own lift: the phone nothing in X since the move, the laptop nothing in Y.
	expect(liftTrace(net, 'D', x)).toEqual(phoneTraceX)
	expect(liftTrace(net, 'D-laptop', y)).toEqual([])
	for (const [lift, watch] of [[liftX, watchX], [liftY, watchY]] as const) {
		await expectSignedOnce(net, [phone, laptop], lift.liftRef)
		expect(holdRecord(net, lift.liftRef)).toEqual(COMMITTED_CHAIN)
		for (const { nodeId } of net.members) expect(screen(watch, nodeId)).toMatchObject({ phase: 'settled', outcome: 'commit' })
		// The phone keeps reading X from the shared store after the move, so the person's two timelines
		// interleave; concatenated, they would read settled → promised.
		expectPersonPhaseOrder(watch, ['D', 'D-laptop'])
		expectPhasesMonotone(net, watch)
		// Includes a quiet wire — nothing lost, so every delivery after the laptop joined found one holder —
		// and no log line, which a delivery dropped by a stood-down lift would have left.
		await expectSeamsHold(net, lift, true)
	}
	expect(net.clock.pendingTimers).toBe(0)
}, SCENARIO_TIMEOUT_MS)
