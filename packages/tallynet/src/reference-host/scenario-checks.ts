/**
 * The checks every reference-host scenario shares: how a test builds a chain of tallies, and what a lift
 * must leave behind on every member's screen and at every host's seams (guide § 2, § 3, § 6). Jest
 * globals: this module is imported by test files only (and is outside the package build).
 */
import { liftStatus, type LiftPhase, type LiftRef, type LiftStatus, type PayeeVote, type ShipState, type TraceEvent } from 'tallynet'
import { invoice, startLift, type StartedLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { buildReferenceNetwork, type ReferenceNetwork } from './reference-network.js'
import type { TallySpec } from './tally-graph.js'

const PHASE_ORDER: readonly (LiftPhase | 'unseen')[] = ['unseen', 'forming', 'promised', 'deciding', 'decided', 'settled']
const CAPACITY = '100'

/** Tallies along `nodes` in order, each carrying lifts from one node to the next. */
export function chain(...nodes: string[]): TallySpec[] {
	return nodes.slice(0, -1).map((from, index) => {
		const to = nodes[index + 1]
		return { id: `tally-${from}-${to}`, from, to, units: CAPACITY }
	})
}

export type EventOf<T extends TraceEvent['type']> = Extract<TraceEvent, { type: T }>

/** The `type` events host `nodeId` traced for lift `code`, in order. */
export function traced<T extends TraceEvent['type']>(net: ReferenceNetwork, nodeId: string, code: string, type: T): EventOf<T>[] {
	return net.recorder
		.eventsOf(nodeId)
		.filter((event): event is EventOf<T> => event.type === type && 'transactionCode' in event && event.transactionCode === code)
}

/** The kinds `nodeId`'s node signed, as `<kind>/<key class>`. */
export function signedKinds(net: ReferenceNetwork, nodeId: string, code: string): string[] {
	return traced(net, nodeId, code, 'fact-signed').map((event) => `${event.kind}/${event.keyClass}`)
}

/** Every member's phases never went back in § 2 order. */
export function expectPhasesMonotone(net: ReferenceNetwork, watch: LiftWatch): void {
	for (const { nodeId } of net.members) expectPhaseOrder(watch.phases(nodeId))
}

/** `phases` never go back in § 2 order — one device's readings, or a person's across devices. */
export function expectPhaseOrder(phases: readonly (LiftPhase | 'unseen')[]): void {
	const ranks = phases.map((phase) => PHASE_ORDER.indexOf(phase))
	expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
}

/** The member's tallies as its screen shows them: each maps back to a tally the host holds (amounts by id). */
export function expectDispositions(net: ReferenceNetwork, watch: LiftWatch, expected: (disposition: string) => boolean): void {
	for (const { nodeId, person } of net.members) {
		const tallies = watch.final(nodeId).tallies
		expect(tallies.length).toBeGreaterThan(0)
		for (const position of tallies) {
			expect(net.graph.tallyForNonce(person, watch.liftRef, position.tally)).toBeDefined()
			expect(expected(position.disposition)).toBe(true)
		}
	}
}

/** Nothing was lost in flight, no host logged a failure, and no host's per-code queue ever overlapped. */
export function expectQuietWire(net: ReferenceNetwork): void {
	expect(net.transport.lost).toEqual([])
	expect(net.recorder.logs).toEqual([])
	for (const member of net.members) expect(member.queue.maxInFlight).toBeLessThanOrEqual(1)
}

/**
 * The § 6 guards at every member: an unseen code has no context, and an outsider reads an empty status
 * from the member's context — no tallies, no actions and, by `liftStatus`'s contract, `ship: 'n/a'`.
 * `outsiderShip` overrides that last for a rule set whose outsider reads otherwise, so a scenario states
 * the mismatch where it calls this.
 */
export async function expectOutsiderGuards(net: ReferenceNetwork, liftRef: LiftRef, outsiderShip: ShipState = 'n/a'): Promise<void> {
	for (const member of net.members) {
		expect(await member.node.liftContext('never-minted')).toBeUndefined()
		const ctx = await member.node.liftContext(liftRef.transactionCode)
		if (!ctx) throw new Error(`host ${member.nodeId} has no context for lift ${liftRef.transactionCode}`)
		const outsider = liftStatus(ctx, member.vault.mint('outsider').routine)
		expect([outsider.tallies, outsider.actions, outsider.ship]).toEqual([[], [], outsiderShip])
	}
}

/**
 * The host-side seams one finished lift must leave intact (guide § 3): every release balances an earlier
 * hold exactly once with `success`, every hold and release names one of the host's own tallies, the wire
 * stayed quiet ({@link expectQuietWire}) and the § 6 guards hold ({@link expectOutsiderGuards}).
 */
export async function expectSeamsHold(net: ReferenceNetwork, lift: StartedLift, success: boolean, outsiderShip: ShipState = 'n/a'): Promise<void> {
	const { liftRef } = lift
	const code = liftRef.transactionCode
	expectQuietWire(net)
	for (const member of net.members) {
		member.hold.assertBalanced()
		const self = await member.selfIn(liftRef)
		if (!self) throw new Error(`host ${member.nodeId} holds no member key in lift ${code}`)
		const held = member.hold.holds.filter((entry) => entry.transactionCode === code).flatMap((entry) => entry.nonces)
		const releases = member.hold.releases.filter((entry) => entry.transactionCode === code)
		expect(held.length).toBeGreaterThan(0)
		for (const nonce of held) {
			expect(net.graph.tallyForNonce(member.person, liftRef, nonce)).toBeDefined()
			expect(member.hold.releaseCount(code, self.key, nonce)).toBe(1)
		}
		expect(releases.map((entry) => entry.success)).toEqual(releases.map(() => success))
	}
	await expectOutsiderGuards(net, liftRef, outsiderShip)
}

// ── Repairable release (catalog `repairable-release.md`) on a four-party chain A → B → C → D ──────────
// The deadline is `expiry + grace + step × position(e)`, read against the node's absolute clock, so
// `expiry` is a clock time (question 58). Positions on this chain: A→B 2, B→C 1, C→D 0.

const PAYMENT = '5'
/** The transaction code's lifetime, handed to `start`: past the node's 30 s promise margin. */
export const TTL_MS = 60_000
const STEP_MS = 1_000
/** `step > deliveryBound` is the rule set's constraint; three 10 ms hops fit well inside it. */
const DELIVERY_BOUND_MS = 100
/** The node-scope `grace` default the catalog states; the other three values have none (question 59). */
const GRACE_MS = 5_000
/** Every promise reaches every member of a four-party chain within ten 10 ms hops. */
const PROMISE_HOPS = 10
/** A four-party scenario reads every member's status after every hop: 5–8 s, so the default 5 s is too tight. */
export const SCENARIO_TIMEOUT_MS = 30_000

export type Release = [time: number, nodeId: string, tally: string, effect: string, success: boolean]
export type Conflict = [time: number, nodeId: string, tally: string, stored: string, current: string]

/** One member's screen as a person reads it (§ 6), each tally as `disposition/effect/finality`. */
export interface Screen {
	readonly phase: LiftStatus['phase']
	readonly outcome: string | null
	readonly ship: LiftStatus['ship']
	readonly canFinish: boolean
	readonly attention: readonly string[] | undefined
	readonly tallies: readonly string[]
}

export interface Scenario {
	readonly net: ReferenceNetwork
	readonly lift: StartedLift
	readonly watch: LiftWatch
	readonly code: string
	readonly expiry: number
	/** Change the payee's vote policy; the node consults it only when it next advances (question 65). */
	readonly vote: (next: PayeeVote) => void
}

/** A four-party chain under repairable release, payee D waiting, every promise in. `expiry` is relative to now. */
export async function waitingPayee(expiryIn: number): Promise<Scenario> {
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
export function deadline(expiry: number, position: number): number {
	return expiry + GRACE_MS + STEP_MS * position
}

export async function advanceTo(net: ReferenceNetwork, time: number): Promise<void> {
	await net.clock.advance(time - net.clock.now())
}

/** The id of `person`'s tally that lift link `nonce` names. */
export function tallyId(net: ReferenceNetwork, person: string, liftRef: LiftRef, nonce: string): string {
	return net.graph.tallyForNonce(person, liftRef, nonce)?.id ?? `unknown nonce ${nonce}`
}

/**
 * Every `tally-released` a current device traced, in order, its tally named by id. A device that handed
 * over is no longer a member, so its own releases are not here.
 */
export function releaseLog(net: ReferenceNetwork, liftRef: LiftRef): Release[] {
	return net.members.flatMap(({ nodeId, person }) =>
		traced(net, nodeId, liftRef.transactionCode, 'tally-released').map((event): Release => [
			event.time,
			nodeId,
			tallyId(net, person, liftRef, event.tally),
			event.effect,
			event.success,
		]),
	).sort((a, b) => a[0] - b[0])
}

export function conflictLog(net: ReferenceNetwork, liftRef: LiftRef): Conflict[] {
	return net.members.flatMap(({ nodeId, person }) =>
		traced(net, nodeId, liftRef.transactionCode, 'tally-release-conflict').map((event): Conflict => [
			event.time,
			nodeId,
			tallyId(net, person, liftRef, event.tally),
			event.stored,
			event.current,
		]),
	).sort((a, b) => a[0] - b[0])
}

/**
 * What each person's hold saw per tally it held in the lift: the `success` of every release, in order —
 * `[]` for a tally held and never released. Also checks no release came without an earlier hold. Keyed
 * by person: the hold is durable, so it spans every device that acted for them.
 */
export function holdRecord(net: ReferenceNetwork, liftRef: LiftRef): Record<string, Record<string, boolean[]>> {
	const code = liftRef.transactionCode
	const record: Record<string, Record<string, boolean[]>> = {}
	for (const { person, hold } of net.members) {
		hold.assertBalanced()
		const byTally: Record<string, boolean[]> = {}
		for (const entry of hold.holds.filter((held) => held.transactionCode === code)) {
			for (const nonce of entry.nonces) byTally[tallyId(net, person, liftRef, nonce)] = []
		}
		for (const entry of hold.releases.filter((released) => released.transactionCode === code)) {
			for (const nonce of entry.nonces) (byTally[tallyId(net, person, liftRef, nonce)] ??= []).push(entry.success)
		}
		record[person] = byTally
	}
	return record
}

export function screen(watch: LiftWatch, nodeId: string): Screen {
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
