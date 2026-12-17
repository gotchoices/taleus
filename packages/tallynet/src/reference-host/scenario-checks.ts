/**
 * The checks every reference-host scenario shares: how a test builds a chain of tallies, and what a lift
 * must leave behind on every member's screen and at every host's seams (guide § 2, § 3, § 6). Jest
 * globals: this module is imported by test files only (and is outside the package build).
 */
import { liftStatus, type LiftPhase, type LiftRef, type ShipState, type TraceEvent } from 'tallynet'
import type { StartedLift } from './lift-flow.js'
import type { LiftWatch } from './lift-watch.js'
import type { ReferenceNetwork } from './reference-network.js'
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
	for (const { nodeId } of net.members) {
		const ranks = watch.phases(nodeId).map((phase) => PHASE_ORDER.indexOf(phase))
		expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
	}
}

/** The member's tallies as its screen shows them: each maps back to a tally the host holds (amounts by id). */
export function expectDispositions(net: ReferenceNetwork, watch: LiftWatch, expected: (disposition: string) => boolean): void {
	for (const { nodeId } of net.members) {
		const tallies = watch.final(nodeId).tallies
		expect(tallies.length).toBeGreaterThan(0)
		for (const position of tallies) {
			expect(net.graph.tallyForNonce(nodeId, watch.liftRef, position.tally)).toBeDefined()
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
			expect(net.graph.tallyForNonce(member.nodeId, liftRef, nonce)).toBeDefined()
			expect(member.hold.releaseCount(code, self.key, nonce)).toBe(1)
		}
		expect(releases.map((entry) => entry.success)).toEqual(releases.map(() => success))
	}
	await expectOutsiderGuards(net, liftRef, outsiderShip)
}
