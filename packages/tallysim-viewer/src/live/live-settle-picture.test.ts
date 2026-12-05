/**
 * A live settle must end in the same picture a replay of the same run shows: the committed (or released) route,
 * the Settle and Outcome steps filled. This drives a real `tallysim` World through the viewer's own service-session
 * adapter (as `replay/paint-samples.test.ts` does for the search picture), derives what the replay controller
 * derives at the final cursor — the timeline WITH its consensus binding, the steps model — and compares it to the
 * same derivation over the World's own `save trace` parsed as a replay.
 *
 * The regression this pins: the live index used to carry no lift entry, so every consensus event was filtered out
 * and a settled live payment kept showing the search picture with "Settle: not started / Outcome: pending".
 */

import { World, type Command, type CommandResult, type Issuer } from 'tallysim'
import { createServiceSession } from './service-session.js'
import type { AppliedResult } from './service-client.js'
import { createTimeline, type ActiveSet, type ConsensusBinding } from '../core/timeline.js'
import { createLiftResolver, indexTrace, type TraceIndex } from '../core/trace-index.js'
import { createDeanonymiser } from '../core/deanonymise.js'
import { deriveSteps, type PaymentStepModel } from '../core/steps.js'

const VERSIONS = { tallysimVersion: 't', tallynetVersion: 't' }

/** Reduce a {@link CommandResult} to an `applied` frame's result (the viewer sees presence booleans, not bytes). */
function toApplied(result: CommandResult): AppliedResult {
	const { saved, ...rest } = result
	return saved === undefined ? rest : { ...rest, saved: { trace: saved.trace !== undefined, metrics: saved.metrics !== undefined } }
}

/** One real World behind the adapter; `foreign` dispatches as another client (the agent), then drains the adapter's catch-up sends. */
function makeHarness() {
	const world = new World(VERSIONS)
	const outbound: Command[] = []
	const session = createServiceSession({ send: (command) => outbound.push(command) })
	async function deliver(command: Command, issuer: Issuer): Promise<void> {
		session.receiveApplied(toApplied(await world.dispatch(command, issuer)))
	}
	async function pump(): Promise<void> {
		while (outbound.length > 0) {
			await deliver(outbound.shift() as Command, 'viewer')
		}
	}
	async function foreign(command: Command): Promise<void> {
		await deliver(command, 'agent')
		await pump()
	}
	return { world, session, foreign }
}

interface EndPicture {
	active: ActiveSet
	steps: PaymentStepModel
}

/** What the replay controller derives at the last event for the index's first session (consensus-bound when a lift is recorded). */
function endPicture(index: TraceIndex): EndPicture {
	const query = index.sessions()[0]
	const code = query.sessionCode
	const events = index.eventsForSession(code)
	const deanon = createDeanonymiser(index.network)
	const lift = index.liftFor(code)
	const consensus: ConsensusBinding | undefined = lift !== undefined ? { lift, resolver: createLiftResolver(lift) } : undefined
	const timeline = createTimeline({ sessionCode: code, events, resolveTally: (nonce) => deanon.tallyOfNonce(code, nonce), consensus })
	const end = Math.max(...events.map((event) => event.time))
	const active = timeline.deriveActiveSet(end)
	const steps = deriveSteps({ mode: 'live', query, lift, active, entityCount: index.network.entityCount, atEnd: true, startTime: 0 })
	return { active, steps }
}

async function settledRun(): Promise<{ h: ReturnType<typeof makeHarness>; live: TraceIndex }> {
	const h = makeHarness()
	h.session.setConnection('connected')
	h.session.receiveSnapshot(h.world.snapshot(), 'viewer')
	await h.foreign({ cmd: 'generate', generator: 'scale-free', params: { entityCount: 60, edgesPerNode: 2 }, capacity: { kind: 'constant', limit: 100 }, seed: 11 })
	await h.foreign({ cmd: 'startPayment', from: 0, to: 47, amount: 10, depth: 6 })
	await h.foreign({ cmd: 'discover' })
	await h.foreign({ cmd: 'run' })
	await h.foreign({ cmd: 'proceed', planIndex: 0 })
	await h.foreign({ cmd: 'run' })
	const live = h.session.state().index
	if (live === undefined) {
		throw new Error('live run minted no index')
	}
	return { h, live }
}

describe('live settle picture', () => {
	it('an agent-settled live payment ends committed, with Settle and Outcome filled — same as its saved-trace replay', async () => {
		const { h, live } = await settledRun()
		expect(h.session.state().payment.outcome).toBe('commit')

		const lift = live.liftFor(live.sessions()[0].sessionCode)
		expect(lift).toBeDefined()
		const picture = endPicture(live)
		expect(picture.active.consensus?.decision).toBe('commit')
		const committed = (picture.active.consensus?.edges ?? []).filter((edge) => edge.phase === 'committed').map((edge) => edge.tally)
		expect(committed).toEqual([...(lift?.tallyPath ?? [])].sort((a, b) => a - b))
		expect(picture.active.consensus?.unresolved).toEqual([])
		expect(picture.steps.settle).toBeDefined()
		expect(picture.steps.outcome).toBeDefined()
		expect(picture.steps.current).toBe(5)

		const saved = await h.world.dispatch({ cmd: 'save', what: 'trace' }, 'agent')
		const replay = indexTrace((saved.saved?.trace ?? '').split('\n'))
		expect(lift).toEqual(replay.liftFor(replay.sessions()[0].sessionCode))
		const replayPicture = endPicture(replay)
		expect(picture.active.consensus).toEqual(replayPicture.active.consensus)
		expect(picture.steps.settle).toEqual(replayPicture.steps.settle)
		expect(picture.steps.outcome).toEqual(replayPicture.steps.outcome)
	})

	it('the reconstructed live header carries the lift, like a saved trace header', async () => {
		const { live } = await settledRun()
		expect(live.header.lifts?.length).toBe(1)
		expect(live.lifts()).toEqual(live.header.lifts)
	})
})
