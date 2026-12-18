import type { LiftAction, LiftRef, ProofFact } from 'tallynet'
import { SeededRandom } from 'tallynet/testing'
import { personFactSigner } from './fact-signers.js'
import { invoice, startLift, type StartedLift } from './lift-flow.js'
import { LiftWatch } from './lift-watch.js'
import { PersonKeyring } from './person-keyring.js'
import { confirmStep } from './person-step.js'
import type { DriverRuleSetOptions } from './rule-sets.js'
import type { ReferencePayload, ReferenceTerms } from './member-host.js'
import { buildReferenceNetwork, type ReferenceMember, type ReferenceNetwork } from './reference-network.js'
import { chain, expectDispositions, expectPhasesMonotone, expectQuietWire, expectSeamsHold, signedKinds, traced } from './scenario-checks.js'

// The reference host under the escalation ladder (catalog `escalation-ladder.md`): a payment A → B → C
// that settles by every participant sealing, and one whose payee waits, so the `human: true` rungs are
// all that can move it — signed by each person with one of their own person keys through the § 6 flow, and
// counted once the signer's tally partner on the route confirms it against the keys registered on their tally.
// Three parties, not four (question 49): a healthy lift's status read-out is milliseconds at any size, but a
// stuck one — here, from the first abandon until the majority ends the lift — pays the whole bounded
// can-finish search on every read: ≈ 0.2 s per read at three parties, ≈ 0.8–1.4 s at four. At four the
// human-step test measured ≈ 20 s of its 30 s timeout (the seal path ≈ 4 s), too close to keep.
// `abandonNeed: 2` is the smaller of the two legal values for three (`2 × abandonNeed > 3`,
// `abandonNeed <= 3`); B partners two tallies, so `abandon(e)` is offered twice there.

const PAYMENT = '5'
const ABANDON_NEED = { abandonNeed: 2 }
/** A step reaches every member of a three-party chain, and every reply comes back, within six 10 ms hops. */
const STEP_HOPS = 6
/** Each test reads every member after every hop; the stuck stretch's reads make that seconds, not milliseconds. */
const LADDER_TIMEOUT_MS = 30_000

function ladderNetwork(
	driverOptions?: Record<string, DriverRuleSetOptions<ReferenceTerms, ReferencePayload>>,
	personKeyCounts?: Record<string, number>,
): Promise<ReferenceNetwork> {
	return buildReferenceNetwork({ nodes: ['A', 'B', 'C'], tallies: chain('A', 'B', 'C'), driverOptions, personKeyCounts })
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

/** Each member of the lift by its member key. */
async function membersByKey(net: ReferenceNetwork, liftRef: LiftRef): Promise<Map<string, ReferenceMember>> {
	const owners = new Map<string, ReferenceMember>()
	for (const candidate of net.members) {
		const self = await candidate.selfIn(liftRef)
		if (self) owners.set(self.key, candidate)
	}
	return owners
}

/** The facts `member`'s node stores, raw high ones included (`serveFacts` strips those). */
async function storedFacts(member: ReferenceMember, liftRef: LiftRef): Promise<readonly ProofFact[]> {
	return member.store.getFacts(liftRef.transactionCode)
}

/** The raw person-signed facts `member`'s node stores. */
async function storedHighFacts(member: ReferenceMember, liftRef: LiftRef): Promise<ProofFact[]> {
	return (await storedFacts(member, liftRef)).filter((proof) => proof.fact.key === 'high')
}

/**
 * The raw person-signed facts `member`'s node stores, as `<node>:<kind>`, sorted — each checked to carry
 * one of its own signer's person keys. The node traces only its own signatures, so a person's fact shows
 * up here and nowhere in the trace (question 51).
 */
async function heldHighFacts(net: ReferenceNetwork, liftRef: LiftRef, member: ReferenceMember): Promise<string[]> {
	const owners = await membersByKey(net, liftRef)
	const held = await storedHighFacts(member, liftRef)
	for (const proof of held) expect(owners.get(proof.fact.signer)?.keyring.publicKeys()).toContain(proof.signerKey)
	return held.map((proof) => `${owners.get(proof.fact.signer)?.nodeId}:${proof.fact.kind}`).sort()
}

/** The partner confirmations `member`'s node stores, as `<confirming node>:<signer's node>:<kind>`, sorted. */
async function heldConfirmations(net: ReferenceNetwork, liftRef: LiftRef, member: ReferenceMember): Promise<string[]> {
	const owners = await membersByKey(net, liftRef)
	const nodeOf = (key: string): string | undefined => owners.get(key)?.nodeId
	return (await storedFacts(member, liftRef))
		.flatMap(({ fact }) => (fact.confirms ? [`${nodeOf(fact.signer)}:${nodeOf(fact.confirms.signer)}:${fact.confirms.kind}`] : []))
		.sort()
}

/** `read` of every member, in member order. */
async function eachMember<T>(net: ReferenceNetwork, read: (member: ReferenceMember) => Promise<T>): Promise<T[]> {
	const results: T[] = []
	for (const member of net.members) results.push(await read(member))
	return results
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
	'the human step: the payee waits, a person convenes, a majority abandons (one with a second person key), every tally releases as a failure',
	async () => {
		// B registered two person keys on each of its tallies and abandons with the second.
		const net = await ladderNetwork({ C: { escalationLadder: { payeeVote: () => 'wait' } } }, { B: 2 })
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
		const secondKey = personFactSigner(middle.vault, middle.keyring, net.recorder.logFor('B'), 1)
		expect(await confirmStep(middle, liftRef, bareAbandon, secondKey)).toBe('signed')
		await watch.hops(STEP_HOPS)

		// The second abandon is the majority, but counts nowhere until a partner confirms it: A and C confirm
		// it as it lands and release, B once their confirmation comes back.
		const releaseTimes = net.members.map(({ nodeId }) => [...new Set(traced(net, nodeId, code, 'tally-released').map((event) => event.time))])
		expect(releaseTimes).toEqual([[majorityAt + net.latencyMs], [majorityAt + 2 * net.latencyMs], [majorityAt + net.latencyMs]])
		// Every tally reads an agreed `none`: the majority-abandoned lift has ended — `settled`, null outcome (question 52).
		for (const { nodeId } of net.members) {
			const final = watch.final(nodeId)
			expect([final.phase, final.outcome, final.ship, final.canFinish]).toEqual(['settled', null, 'failed', true])
			expect(final.tallies.map((tally) => [tally.disposition, tally.effect, tally.finality])).toEqual(
				final.tallies.map(() => ['cleared', 'none', 'final']),
			)
			expect(final.actions.filter((action) => action.human)).toEqual([])
			expect(watch.timeline(nodeId).at(-1)?.attention).toMatchObject({ needsAttention: false, reasons: [] })
			expect(watch.events(nodeId)).toEqual(['needs-attention', 'cleared', 'settled'])
			expect(signedKinds(net, nodeId, code).filter((kind) => kind.endsWith('/high'))).toEqual([])
		}
		// A raw person-signed fact stays on its signer's node and its tally partners'; only the confirmations diffuse.
		expect(await eachMember(net, (member) => heldHighFacts(net, liftRef, member))).toEqual([
			['A:abandon', 'A:convene', 'B:abandon'],
			['A:abandon', 'A:convene', 'B:abandon'],
			['B:abandon'],
		])
		expect((await storedHighFacts(net.member('C'), liftRef)).map((proof) => proof.signerKey)).toEqual([middle.keyring.publicKeys()[1]])
		const confirmations = ['A:B:abandon', 'B:A:abandon', 'B:A:convene', 'C:B:abandon']
		expect(await eachMember(net, (member) => heldConfirmations(net, liftRef, member))).toEqual(net.members.map(() => confirmations))
		// One recovery loop per node keeps polling to the give-up ceiling (`node.d.ts`), so the lift never idles.
		expect(net.clock.pendingTimers).toBe(net.members.length)
		await expectSeamsHold(net, lift, false)
	},
	LADDER_TIMEOUT_MS,
)

test(
	'a step signed with a key the partners never registered: they refuse it, and it counts nowhere',
	async () => {
		const net = await ladderNetwork({ C: { escalationLadder: { payeeVote: () => 'wait' } } })
		const { liftRef } = await ladderLift(net, ABANDON_NEED)
		const code = liftRef.transactionCode
		const middle = net.member('B')
		const watch = new LiftWatch(net, liftRef)
		await watch.hops(STEP_HOPS)
		const self = await middle.selfIn(liftRef)
		if (!self) throw new Error(`host B holds no member key in lift ${code}`)

		// A person key B's person never registered on either tally.
		const keyring = new PersonKeyring(new SeededRandom(99))
		const [strangerKey] = keyring.publicKeys()
		const stranger = personFactSigner(middle.vault, keyring, net.recorder.logFor('B'))
		expect(await confirmStep(middle, liftRef, convene, stranger)).toBe('signed')
		await watch.hops(STEP_HOPS)

		const refused = `person-key-refused:${self.key}`
		const reasons = net.members.map(({ nodeId }) => traced(net, nodeId, code, 'fact-rejected').map((event) => event.reason))
		expect(reasons).toEqual([[refused], [], [refused]])
		expectQuietWire(
			net,
			['A', 'C'].map((nodeId) => ({
				nodeId,
				time: expect.any(Number) as number,
				message: 'tallynet settlement: fact rejected on transaction %s: %s',
				args: [code, refused],
			})),
		)
		// B's node keeps its own member's step, as it keeps any; the partners keep nothing and confirm nothing.
		const rawHigh = await eachMember(net, async (member) => (await storedHighFacts(member, liftRef)).map((proof) => proof.signerKey))
		expect(rawHigh).toEqual([[], [strangerKey], []])
		expect(await eachMember(net, (member) => heldConfirmations(net, liftRef, member))).toEqual([[], [], []])
		for (const { nodeId } of net.members) {
			const status = watch.final(nodeId)
			expect(status.phase).toBe('promised')
			expect(status.actions.filter((action) => action.kind === 'abandon')).toEqual([])
			expect(offeredKinds(net, nodeId, code)).toEqual(['convene'])
		}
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
