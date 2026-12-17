import type { LiftAction, LiftRef } from 'tallynet'
import { SeededRandom } from 'tallynet/testing'
import { personFactSigner } from './fact-signers.js'
import { invoice, startLift, type StartedLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { PersonKeyring } from './person-keyring.js'
import { confirmStep } from './person-step.js'
import type { DriverRuleSetOptions } from './rule-sets.js'
import type { ReferencePayload, ReferenceTerms } from './member-host.js'
import { buildReferenceNetwork, type ReferenceMember, type ReferenceNetwork } from './reference-network.js'
import { chain, expectDispositions, expectPhasesMonotone, expectSeamsHold, signedKinds, traced } from './scenario-checks.js'

// The reference host under the escalation ladder (catalog `escalation-ladder.md`): a payment A → B → C
// that settles by every participant sealing, and one whose payee waits, so the `human: true` rungs are
// all that can move it — signed by each person with their own high key through the § 6 flow.
// Three parties, not four (question 49): a healthy lift's status read-out is milliseconds at any size, but a
// stuck one — here, from the first abandon on — pays the whole bounded can-finish search on every read:
// ≈ 0.2 s per read at three parties, ≈ 0.8–1.4 s at four. At four the human-step test measured ≈ 20 s of
// its 30 s timeout (the seal path ≈ 4 s), too close to keep. `abandonNeed: 2` is the smaller of the two
// legal values for three (`2 × abandonNeed > 3`, `abandonNeed <= 3`); B partners two tallies, so
// `abandon(e)` is offered twice there.

const PAYMENT = '5'
const ABANDON_NEED = { abandonNeed: 2 }
/** A step reaches every member of a three-party chain, and every reply comes back, within six 10 ms hops. */
const STEP_HOPS = 6
/** Each test reads every member after every hop; the stuck stretch's reads make that seconds, not milliseconds. */
const LADDER_TIMEOUT_MS = 30_000

function ladderNetwork(driverOptions?: Record<string, DriverRuleSetOptions<ReferenceTerms, ReferencePayload>>): Promise<ReferenceNetwork> {
	return buildReferenceNetwork({ nodes: ['A', 'B', 'C'], tallies: chain('A', 'B', 'C'), driverOptions })
}

function ladderLift(net: ReferenceNetwork, values: Record<string, number>): Promise<StartedLift> {
	const origin = net.member('A')
	return startLift(net.clock, origin, {
		target: invoice(net.member('C'), 'invoice-1'),
		units: PAYMENT,
		ruleSet: origin.ruleSets.cids.escalationLadder,
		ruleSetValues: values,
	})
}

const convene = (action: LiftAction): boolean => action.kind === 'convene'
const bareAbandon = (action: LiftAction): boolean => action.kind === 'abandon' && !action.binding

/** A step as `kind` or `kind(tally)`, so a bare `abandon` and an `abandon(e)` read apart. */
const stepName = (kind: string, tally?: string): string => (tally === undefined ? kind : `${kind}(${tally})`)

/** The rungs `nodeId`'s node offered a person, in offer order. */
function offeredKinds(net: ReferenceNetwork, nodeId: string, code: string): string[] {
	return traced(net, nodeId, code, 'human-step-offered').map((event) => stepName(event.kind, event.tally))
}

/**
 * The high-key facts `member` holds, as `<node>:<kind>`, sorted — each checked to carry the public half of
 * its own signer's high key. The node traces only its own signatures, so a person's fact shows up here
 * and nowhere in the trace (question 51).
 */
async function heldHighFacts(net: ReferenceNetwork, liftRef: LiftRef, member: ReferenceMember): Promise<string[]> {
	const delivery = await member.node.serveFacts(liftRef.transactionCode)
	const owners = new Map<string, ReferenceMember>()
	for (const candidate of net.members) {
		const self = await candidate.selfIn(liftRef)
		if (self) owners.set(self.key, candidate)
	}
	const held = (delivery?.facts ?? []).filter((proof) => proof.fact.key === 'high')
	for (const proof of held) expect(proof.signerKey).toBe(owners.get(proof.fact.signer)?.vault.highKeyOf(proof.fact.signer))
	return held.map((proof) => `${owners.get(proof.fact.signer)?.nodeId}:${proof.fact.kind}`).sort()
}

test('a ladder lift proposed without abandonNeed finds no route; only the originator logs why (question 47)', async () => {
	const net = await ladderNetwork()
	await expect(ladderLift(net, {})).rejects.toThrow('found no route')
	expect(net.recorder.logs.map((entry) => entry.nodeId)).toEqual(['A'])
	expect(net.recorder.logs[0]?.message).toContain("required value for 'abandonNeed' is missing")
})

test(
	'the seal path: every participant seals and the lift settles commit',
	async () => {
		const net = await ladderNetwork()
		const lift = await ladderLift(net, ABANDON_NEED)
		const code = lift.liftRef.transactionCode
		const watch = new LiftWatch(net, lift.liftRef)
		await watch.untilIdle()

		expectPhasesMonotone(net, watch)
		// The originator's first reading past `forming` is already `settled`: its own seal is the last one in.
		expect(net.members.map(({ nodeId }) => watch.phases(nodeId))).toEqual([
			['forming', 'settled'],
			['unseen', 'forming', 'decided', 'settled'],
			['unseen', 'decided', 'settled'],
		])
		// `convene` is offered from the moment every promise is in until the full seal, which clears it; the
		// originator reads no status between the two, so its notifier only ever says `settled`. `stalled` is
		// never read on a healthy lift (question 54).
		expect(net.members.map(({ nodeId }) => watch.events(nodeId))).toEqual([
			['settled'],
			['needs-attention', 'cleared', 'settled'],
			['needs-attention', 'cleared', 'settled'],
		])
		for (const { nodeId } of net.members) {
			const final = watch.final(nodeId)
			expect([final.outcome, final.ship]).toEqual(['commit', 'safe'])
			expect(final.tallies.map((tally) => [tally.effect, tally.finality])).toEqual(final.tallies.map(() => ['moves', 'final']))
			expect(final.actions).toEqual([])
			const reasons = new Set(watch.timeline(nodeId).flatMap((reading) => reading.attention.reasons))
			expect(reasons).toEqual(new Set(nodeId === 'A' ? [] : ['human-step']))
			expect(signedKinds(net, nodeId, code).filter((kind) => kind.startsWith('seal'))).toEqual(['seal/routine'])
			expect(offeredKinds(net, nodeId, code)).toEqual(['convene'])
		}
		expectDispositions(net, watch, (disposition) => disposition === 'uneven')

		// Value releases when the outcome is decided, not at the last seal: a decided lift releases whatever
		// reads, and the seal gates only finality (`provisional` until every seal) and the ship signal. Each
		// node seals in the same step it learns the commit, so the payee — sealing as it votes — releases
		// before the last seal lands and before the ship signal holds anywhere.
		const sealTime = (nodeId: string): number | undefined => traced(net, nodeId, code, 'fact-signed').find((event) => event.kind === 'seal')?.time
		for (const { nodeId } of net.members) {
			const releases = traced(net, nodeId, code, 'tally-released')
			expect(releases.map((release) => release.time)).toEqual(releases.map(() => sealTime(nodeId)))
		}
		const lastSeal = Math.max(...net.members.map(({ nodeId }) => sealTime(nodeId) ?? Infinity))
		expect(traced(net, 'C', code, 'tally-released')[0]?.time).toBeLessThan(lastSeal)
		await expectSeamsHold(net, lift, true)
	},
	LADDER_TIMEOUT_MS,
)

test(
	'the human step: the payee waits, a person convenes, a majority abandons, every tally releases as a failure',
	async () => {
		const net = await ladderNetwork({ C: { escalationLadder: { payeeVote: () => 'wait' } } })
		const lift = await ladderLift(net, ABANDON_NEED)
		const { liftRef } = lift
		const code = liftRef.transactionCode
		const [payer, middle] = [net.member('A'), net.member('B')]
		const watch = new LiftWatch(net, liftRef)

		// No rung is offered until every promise is in; the payer is the last to hear them all.
		expect(await confirmStep(payer, liftRef, convene)).toBe('not-offered')
		await watch.hops(STEP_HOPS)
		for (const { nodeId } of net.members) {
			const status = watch.final(nodeId)
			expect(status.phase).toBe('promised')
			expect(status.actions.find(convene)).toMatchObject({ key: 'high', human: true })
			expect(watch.timeline(nodeId).at(-1)?.attention).toMatchObject({ needsAttention: true, reasons: ['human-step'] })
			expect(offeredKinds(net, nodeId, code)).toEqual(['convene'])
		}

		// A person holding no high key for the seat: nothing signed, nothing ingested, nothing thrown.
		const before = await middle.node.serveFacts(code)
		const stranger = personFactSigner(middle.vault, new PersonKeyring(new SeededRandom(99)), net.recorder.logFor('B'))
		expect(await confirmStep(middle, liftRef, convene, stranger)).toBe('no-key')
		expect(await middle.node.serveFacts(code)).toEqual(before)

		expect(await confirmStep(payer, liftRef, convene)).toBe('signed')
		await watch.hops(STEP_HOPS)
		for (const { nodeId } of net.members) {
			const { actions, tallies } = watch.final(nodeId)
			const abandons = actions.filter((action) => action.kind === 'abandon')
			expect(abandons.filter(bareAbandon)).toHaveLength(1)
			expect(abandons.filter((action) => action.binding?.tally).length).toBe(tallies.length)
			expect(actions.some(convene)).toBe(nodeId !== 'A')
			const offered = abandons.map((action) => stepName(action.kind, action.binding?.tally)).sort()
			expect(offeredKinds(net, nodeId, code)).toEqual(['convene', ...offered])
		}

		expect(await confirmStep(payer, liftRef, bareAbandon)).toBe('signed')
		await watch.hops(STEP_HOPS)
		const majorityAt = net.clock.now()
		expect(await confirmStep(middle, liftRef, bareAbandon)).toBe('signed')
		await watch.hops(STEP_HOPS)

		// The second abandon is the majority: B releases as it signs, its partners one hop later.
		const releaseTimes = net.members.map(({ nodeId }) => [...new Set(traced(net, nodeId, code, 'tally-released').map((event) => event.time))])
		expect(releaseTimes).toEqual([[majorityAt + net.latencyMs], [majorityAt], [majorityAt + net.latencyMs]])
		// A majority-abandoned lift has no outcome and no `settled` phase to reach (question 52). Every tally
		// reads an agreed `none`, so no person is asked for anything more; with no outcome and no machine path
		// it reads `stalled` rather than done — the missing "ended without an outcome" reading is
		// `tallynet-ship-signal-settled`'s.
		for (const { nodeId } of net.members) {
			const final = watch.final(nodeId)
			expect([final.phase, final.outcome, final.ship, final.canFinish]).toEqual(['promised', null, 'not-yet', false])
			expect(final.tallies.map((tally) => [tally.disposition, tally.effect, tally.finality])).toEqual(
				final.tallies.map(() => ['cleared', 'none', 'final']),
			)
			expect(final.actions.filter((action) => action.human)).toEqual([])
			expect(watch.timeline(nodeId).at(-1)?.attention).toMatchObject({ needsAttention: false, reasons: ['stalled'] })
			expect(watch.events(nodeId)).toEqual(['needs-attention', 'cleared'])
			expect(signedKinds(net, nodeId, code).filter((kind) => kind.endsWith('/high'))).toEqual([])
			expect(await heldHighFacts(net, liftRef, net.member(nodeId))).toEqual(['A:abandon', 'A:convene', 'B:abandon'])
		}
		// One recovery loop per node keeps polling to the give-up ceiling (`node.d.ts`), so the lift never idles.
		expect(net.clock.pendingTimers).toBe(net.members.length)
		await expectSeamsHold(net, lift, false)
	},
	LADDER_TIMEOUT_MS,
)

test('a restart re-offers a still-pending human step once per node instance (parent question 40)', async () => {
	const net = await ladderNetwork({ C: { escalationLadder: { payeeVote: () => 'wait' } } })
	const { liftRef } = await ladderLift(net, ABANDON_NEED)
	const code = liftRef.transactionCode
	// No status reads: the trace alone says what was offered, and the ladder's read-out is the slow part.
	await net.clock.advance(STEP_HOPS * net.latencyMs)
	expect(net.members.map(({ nodeId }) => offeredKinds(net, nodeId, code))).toEqual([['convene'], ['convene'], ['convene']])

	net.crash('B')
	await net.clock.advance(net.latencyMs)
	const restarted = await net.restart('B')
	const offeredByInstance = (): string[] =>
		restarted.events().flatMap((event) => (event.type === 'human-step-offered' ? [event.kind] : []))
	expect(offeredByInstance()).toEqual(['convene'])
	await restarted.node.resume()
	await net.clock.advance(STEP_HOPS * net.latencyMs)
	expect(offeredByInstance()).toEqual(['convene'])
	expect(net.members.map(({ nodeId }) => offeredKinds(net, nodeId, code))).toEqual([['convene'], ['convene', 'convene'], ['convene']])
	expect(net.recorder.logs).toEqual([])
})
