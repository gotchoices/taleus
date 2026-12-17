import { liftStatus, type LiftPhase } from 'tallynet'
import { invoice, startLift, type StartedLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { buildReferenceNetwork, type ReferenceNetwork } from './reference-network.js'
import type { TallySpec } from './tally-graph.js'

// The reference host end to end: real payments through route discovery and settlement on one virtual
// clock, each member reading its lift's status after every hop the way an app screen would (guide § 2, § 6).
// Every scenario runs under payee-decides; the other driver rule sets are the dry run's next half.

const PHASE_ORDER: readonly (LiftPhase | 'unseen')[] = ['unseen', 'forming', 'promised', 'deciding', 'decided', 'settled']
const CAPACITY = '100'
const PAYMENT = '5'

/** Tallies along `nodes` in order, each carrying lifts from one node to the next. */
function chain(...nodes: string[]): TallySpec[] {
	return nodes.slice(0, -1).map((from, index) => {
		const to = nodes[index + 1]
		return { id: `tally-${from}-${to}`, from, to, units: CAPACITY }
	})
}

async function network(nodes: string[], tallies: TallySpec[]): Promise<ReferenceNetwork> {
	return buildReferenceNetwork({ nodes, tallies })
}

async function payeeDecides(net: ReferenceNetwork, payer: string, payee: string): Promise<StartedLift> {
	const origin = net.member(payer)
	return startLift(net.clock, origin, {
		target: invoice(net.member(payee), 'invoice-1'),
		units: PAYMENT,
		ruleSet: origin.ruleSets.cids.payeeDecides,
	})
}

/**
 * Every member read its way to `settled` with `outcome`, its phases never going back in § 2 order, and
 * the notifier quiet but for one final `settled` — payee-decides has no human step (§ 6).
 */
function expectSettled(net: ReferenceNetwork, watch: LiftWatch, outcome: string): void {
	for (const { nodeId } of net.members) {
		const ranks = watch.phases(nodeId).map((phase) => PHASE_ORDER.indexOf(phase))
		expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
		expect(watch.phases(nodeId).at(-1)).toBe('settled')
		expect(watch.final(nodeId).outcome).toBe(outcome)
		expect(watch.events(nodeId)).toEqual(['settled'])
		expect(watch.timeline(nodeId).flatMap((reading) => reading.attention.reasons)).toEqual([])
	}
}

/** The member's tallies as its screen shows them: each maps back to a tally the host holds (amounts by id). */
function expectDispositions(net: ReferenceNetwork, watch: LiftWatch, expected: (disposition: string) => boolean): void {
	for (const { nodeId } of net.members) {
		const tallies = watch.final(nodeId).tallies
		expect(tallies.length).toBeGreaterThan(0)
		for (const position of tallies) {
			expect(net.graph.tallyForNonce(nodeId, watch.liftRef, position.tally)).toBeDefined()
			expect(expected(position.disposition)).toBe(true)
		}
	}
}

/**
 * The host-side seams one settled lift must leave intact (guide § 3): every release balances an earlier
 * hold exactly once with the lift's outcome, every hold and release names one of the host's own tallies,
 * nothing was lost in flight, no host logged a failure, and the § 6 guards hold — an unseen code has no
 * context, and an outsider reads an empty status from every member's context.
 */
async function expectSeamsHold(net: ReferenceNetwork, lift: StartedLift, success: boolean): Promise<void> {
	const { liftRef } = lift
	const code = liftRef.transactionCode
	expect(net.transport.lost).toEqual([])
	expect(net.recorder.logs).toEqual([])
	for (const member of net.members) {
		member.hold.assertBalanced()
		expect(member.queue.maxInFlight).toBeLessThanOrEqual(1)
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
		expect(await member.node.liftContext('never-minted')).toBeUndefined()
		const ctx = await member.node.liftContext(code)
		if (!ctx) throw new Error(`host ${member.nodeId} has no context for lift ${code}`)
		const outsider = liftStatus(ctx, member.vault.mint('outsider').routine)
		expect([outsider.tallies, outsider.actions, outsider.ship]).toEqual([[], [], 'n/a'])
	}
}

test('a payment out, A → B → C → D, routes within capacity and settles commit', async () => {
	const net = await network(['A', 'B', 'C', 'D'], chain('A', 'B', 'C', 'D'))
	const tooLarge = startLift(net.clock, net.member('A'), {
		target: invoice(net.member('D'), 'invoice-0'),
		units: '500',
		ruleSet: net.member('A').ruleSets.cids.payeeDecides,
	})
	await expect(tooLarge).rejects.toThrow('found no route')

	const lift = await payeeDecides(net, 'A', 'D')
	// The plan names the lift's amount on every hop, never a tally's capacity.
	expect(lift.plan.path.map((link) => link.intents)).toEqual(lift.plan.path.map(() => ({ L: { units: PAYMENT } })))
	expect(net.member('A').hold.holds.map((entry) => entry.transactionCode)).toContain(lift.liftRef.transactionCode)
	const watch = new LiftWatch(net, lift.liftRef)
	await watch.untilIdle()

	expectSettled(net, watch, 'commit')
	expectDispositions(net, watch, (disposition) => disposition === 'uneven')
	const ctx = await net.member('B').node.liftContext(lift.liftRef.transactionCode)
	expect(ctx?.payer).not.toBe(ctx?.payee)
	await expectSeamsHold(net, lift, true)
})

test('a circular clearing lift, A → B → C → A, closes without a peer-match and settles commit', async () => {
	const net = await network(['A', 'B', 'C'], chain('A', 'B', 'C', 'A'))
	const lift = await payeeDecides(net, 'A', 'A')
	expect(lift.plan.path).toHaveLength(3)
	const watch = new LiftWatch(net, lift.liftRef)
	await watch.untilIdle()

	expectSettled(net, watch, 'commit')
	expectDispositions(net, watch, (disposition) => disposition === 'uneven')
	const ctx = await net.member('B').node.liftContext(lift.liftRef.transactionCode)
	expect(ctx?.payer).toBe(ctx?.payee)
	await expectSeamsHold(net, lift, true)
})

test('the payer withdraws a circular lift right after start; it voids and every tally releases as a failure', async () => {
	const net = await network(['A', 'B', 'C'], chain('A', 'B', 'C', 'A'))
	const lift = await payeeDecides(net, 'A', 'A')
	const code = lift.liftRef.transactionCode
	const watch = new LiftWatch(net, lift.liftRef)
	await watch.read()
	expect(await net.member('A').abort(code)).toBe('aborted')
	await watch.untilIdle()

	expectSettled(net, watch, 'void')
	expectDispositions(net, watch, (disposition) => disposition !== 'uneven' && disposition !== 'set-aside')
	await expectSeamsHold(net, lift, false)
	// Both `already-aborted` and `already-decided` hold now; the decided outcome wins.
	expect(await net.member('A').abort(code)).toBe('already-decided')
	expect(await net.member('B').abort(code)).toBe('not-originator')
	expect(await net.member('A').abort('never-minted')).toBe('unknown')
})

test('the payer cannot withdraw a linear lift; abort signs nothing and the lift still commits', async () => {
	const net = await network(['A', 'B', 'C'], chain('A', 'B', 'C'))
	const lift = await payeeDecides(net, 'A', 'C')
	const code = lift.liftRef.transactionCode
	const payer = net.member('A')
	const before = await payer.node.serveFacts(code)
	expect(await payer.abort(code)).toBe('no-withdrawal')
	expect(await payer.node.serveFacts(code)).toEqual(before)
	const watch = new LiftWatch(net, lift.liftRef)
	await watch.untilIdle()

	expectSettled(net, watch, 'commit')
	await expectSeamsHold(net, lift, true)
})
