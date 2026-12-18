/**
 * Every device's app screen for one lift (guide § 6): after each step of the scenario, each live device
 * reads `liftContext` → `liftStatus` + `attentionState` for its person's per-lift key, and feeds the
 * previous and current attention readings to `attentionEvents`, the way an inbox notifier would. The
 * readings pile up as one timeline per device, so a scenario can check what a person would have seen, and
 * when.
 *
 * A reading takes the member key from key custody (the vault), not through the per-lift lock: a screen
 * acts in no seat, and a person's two devices over one store show the same payment whichever of them holds
 * it (§ 3) — reading through `selfIn` would claim a free seat for the reader, and throw on a held one.
 */
import {
	attentionEvents,
	attentionState,
	canonicalFactJson,
	liftStatus,
	type AttentionEvent,
	type AttentionState,
	type LiftPhase,
	type LiftRef,
	type LiftStatus,
} from 'tallynet'
import type { ReferenceDevice, ReferenceNetwork } from './reference-network.js'

/** The attention baseline before a host has seen the lift at all — the first reading compares to it. */
const NOT_YET_SEEN: AttentionState = { needsAttention: false, reasons: [], settled: false, outcome: null }

export interface StatusReading {
	readonly time: number
	/**
	 * Which {@link LiftWatch.read} took it, counted per watch. One read is one moment across every device,
	 * and two reads can share a clock time, so a person's devices' timelines merge by this, not by `time`.
	 */
	readonly round: number
	/** `undefined` while the host has not yet seen the lift (`liftContext` returned `undefined`). */
	readonly status: LiftStatus | undefined
	readonly attention: AttentionState
	/** What a notifier would deliver for the change since the previous reading. */
	readonly events: readonly AttentionEvent[]
}

const DEFAULT_MAX_STEPS = 1_000

export class LiftWatch {
	private readonly timelines = new Map<string, StatusReading[]>()
	/** The fact set (canonical JSON, in `mergeFacts` order) each host's latest reading was computed from. */
	private readonly readFrom = new Map<string, string>()
	private rounds = 0

	constructor(
		private readonly network: ReferenceNetwork,
		readonly liftRef: LiftRef,
	) {}

	/**
	 * One reading per live device, added ones included. A device whose person holds no member key in the
	 * lift (relay-only) has no screen, and neither has a crashed one.
	 */
	async read(): Promise<void> {
		const round = this.rounds++
		for (const device of this.network.devices) {
			if (!this.network.isDown(device.nodeId)) await this.readDevice(device, round)
		}
	}

	/**
	 * Read, then advance the clock one hop's latency and read again, until no timer is pending. Throws
	 * past `maxSteps` — a recovery loop that never goes idle after its lift settles is itself a finding.
	 */
	async untilIdle(maxSteps = DEFAULT_MAX_STEPS): Promise<void> {
		const { clock, latencyMs } = this.network
		await this.read()
		for (let step = 0; clock.pendingTimers > 0; step++) {
			if (step >= maxSteps) {
				throw new Error(`lift ${this.liftRef.transactionCode}: ${clock.pendingTimers} timers still pending after ${maxSteps} steps`)
			}
			await clock.advance(latencyMs)
			await this.read()
		}
	}

	/**
	 * Read, then advance the clock one hop's latency and read again, `count` times. For a lift that never
	 * goes idle — one waiting on a person keeps its recovery loop armed until the give-up ceiling.
	 */
	async hops(count: number): Promise<void> {
		await this.read()
		for (let step = 0; step < count; step++) {
			await this.network.clock.advance(this.network.latencyMs)
			await this.read()
		}
	}

	timeline(nodeId: string): readonly StatusReading[] {
		return this.timelines.get(nodeId) ?? []
	}

	/** The latest status `nodeId` read; throws if that host never saw the lift. */
	final(nodeId: string): LiftStatus {
		const status = this.timeline(nodeId).at(-1)?.status
		if (!status) throw new Error(`host ${nodeId} never saw lift ${this.liftRef.transactionCode}`)
		return status
	}

	/** The phases `nodeId` read, consecutive repeats collapsed; `unseen` for readings before the lift arrived. */
	phases(nodeId: string): readonly (LiftPhase | 'unseen')[] {
		const phases: (LiftPhase | 'unseen')[] = []
		for (const reading of this.timeline(nodeId)) {
			const phase = reading.status?.phase ?? 'unseen'
			if (phases.at(-1) !== phase) phases.push(phase)
		}
		return phases
	}

	/** Every notifier event `nodeId` would have delivered, in order. */
	events(nodeId: string): readonly AttentionEvent[] {
		return this.timeline(nodeId).flatMap((reading) => reading.events)
	}

	private async readDevice(device: ReferenceDevice, round: number): Promise<void> {
		const self = device.vault.memberIn(this.liftRef)
		if (!self) return
		const ctx = await device.node.liftContext(this.liftRef.transactionCode)
		const timeline = this.timelineOf(device.nodeId)
		const time = this.network.clock.now()
		const latest = timeline.at(-1)
		const facts = ctx && ctx.facts.map(canonicalFactJson).join('\n')
		if (latest?.status && facts === this.readFrom.get(device.nodeId)) {
			// The read-out is pure in the context, and the rest of the context is fixed per lift, so an
			// identical fact set is the same reading — recomputing it costs seconds per lift under the
			// ladder (question 49). Not a count: the admission filter can drop a high fact as a conflicting
			// pledge arrives, leaving the count unchanged and the read-out different.
			// NOTE: if `LiftContext` ever carries the time or other state that changes without a new fact,
			// this skip serves a stale reading; key it on that state too.
			timeline.push({ ...latest, time, round, events: [] })
			return
		}
		const attention = ctx ? attentionState(ctx, self.key) : NOT_YET_SEEN
		timeline.push({
			time,
			round,
			status: ctx ? liftStatus(ctx, self.key) : undefined,
			attention,
			events: attentionEvents(latest?.attention ?? NOT_YET_SEEN, attention),
		})
		if (facts !== undefined) this.readFrom.set(device.nodeId, facts)
	}

	private timelineOf(nodeId: string): StatusReading[] {
		let timeline = this.timelines.get(nodeId)
		if (!timeline) {
			timeline = []
			this.timelines.set(nodeId, timeline)
		}
		return timeline
	}
}
