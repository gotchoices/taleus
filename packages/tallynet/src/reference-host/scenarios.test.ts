import { invoice, startLift, type StartedLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { buildReferenceNetwork, type ReferenceNetwork } from './reference-network.js'
import { chain, expectDispositions, expectPhasesMonotone, expectSeamsHold } from './scenario-checks.js'
import type { TallyTerms } from './tally-graph.js'

// The reference host end to end: real payments through route discovery and settlement on one virtual
// clock, each member reading its lift's status after every hop the way an app screen would (guide § 2, § 6).
// Every scenario here runs under payee-decides; `ladder.test.ts` runs the escalation ladder.

const PAYMENT = '5'

async function network(nodes: string[], tallies: TallyTerms[]): Promise<ReferenceNetwork> {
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
	expectPhasesMonotone(net, watch)
	for (const { nodeId } of net.members) {
		expect(watch.phases(nodeId).at(-1)).toBe('settled')
		expect(watch.final(nodeId).outcome).toBe(outcome)
		expect(watch.events(nodeId)).toEqual(['settled'])
		expect(watch.timeline(nodeId).flatMap((reading) => reading.attention.reasons)).toEqual([])
		expect(watch.final(nodeId).actions).toEqual([])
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
	expect(await net.member('A').node.abort(code)).toBe('aborted')
	await watch.untilIdle()

	expectSettled(net, watch, 'void')
	expectDispositions(net, watch, (disposition) => disposition !== 'uneven' && disposition !== 'set-aside')
	await expectSeamsHold(net, lift, false)
	// Both `already-aborted` and `already-decided` hold now; the decided outcome wins.
	expect(await net.member('A').node.abort(code)).toBe('already-decided')
	expect(await net.member('B').node.abort(code)).toBe('not-originator')
	expect(await net.member('A').node.abort('never-minted')).toBe('unknown')
})

test('the payer cannot withdraw a linear lift; abort signs nothing and the lift still commits', async () => {
	const net = await network(['A', 'B', 'C'], chain('A', 'B', 'C'))
	const lift = await payeeDecides(net, 'A', 'C')
	const code = lift.liftRef.transactionCode
	const payer = net.member('A')
	const before = await payer.node.serveFacts(code)
	expect(await payer.node.abort(code)).toBe('no-withdrawal')
	expect(await payer.node.serveFacts(code)).toEqual(before)
	const watch = new LiftWatch(net, lift.liftRef)
	await watch.untilIdle()

	expectSettled(net, watch, 'commit')
	await expectSeamsHold(net, lift, true)
})
