/**
 * Every member's app screen for one lift (guide § 6): after each step of the scenario, each member host
 * reads `liftContext` → `liftStatus` + `attentionState` for its own per-lift key, and feeds the previous
 * and current attention readings to `attentionEvents`, the way an inbox notifier would. The readings
 * pile up as one timeline per host, so a scenario can check what a person would have seen, and when.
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
import type { ReferenceMember, ReferenceNetwork } from './reference-network.js'

/** The attention baseline before a host has seen the lift at all — the first reading compares to it. */
const NOT_YET_SEEN: AttentionState = { needsAttention: false, reasons: [], settled: false, outcome: null }

export interface StatusReading {
	readonly time: number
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

	constructor(
		private readonly network: ReferenceNetwork,
		readonly liftRef: LiftRef,
	) {}

	/**
	 * One reading per member host. A host holding no member key in the lift (relay-only) has no screen,
	 * and neither has a crashed one.
	 */
	async read(): Promise<void> {
		for (const member of this.network.members) {
			if (!this.network.isDown(member.nodeId)) await this.readMember(member)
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

	private async readMember(member: ReferenceMember): Promise<void> {
		const self = await member.selfIn(this.liftRef)
		if (!self) return
		const ctx = await member.node.liftContext(this.liftRef.transactionCode)
		const timeline = this.timelineOf(member.nodeId)
		const time = this.network.clock.now()
		const latest = timeline.at(-1)
		const facts = ctx && ctx.facts.map(canonicalFactJson).join('\n')
		if (latest?.status && facts === this.readFrom.get(member.nodeId)) {
			// The read-out is pure in the context, and the rest of the context is fixed per lift, so an
			// identical fact set is the same reading — recomputing it costs seconds per lift under the
			// ladder (question 49). Not a count: the admission filter can drop a high fact as a conflicting
			// pledge arrives, leaving the count unchanged and the read-out different.
			// NOTE: if `LiftContext` ever carries the time or other state that changes without a new fact,
			// this skip serves a stale reading; key it on that state too.
			timeline.push({ ...latest, time, events: [] })
			return
		}
		const attention = ctx ? attentionState(ctx, self.key) : NOT_YET_SEEN
		timeline.push({
			time,
			status: ctx ? liftStatus(ctx, self.key) : undefined,
			attention,
			events: attentionEvents(latest?.attention ?? NOT_YET_SEEN, attention),
		})
		if (facts !== undefined) this.readFrom.set(member.nodeId, facts)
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
