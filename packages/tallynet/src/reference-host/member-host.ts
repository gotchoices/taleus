/**
 * One member host of the reference network: a `SettlementNode` with every § 3 port wired — per-lift key
 * vault behind the signer and `selfIn` (the person's high keys held apart, in a keyring only the person's
 * signer reads), ed25519 verifier, in-memory store, the in-process transport,
 * the recording hold, the driver registry and resolver, trace and log into the scenario's recorder — on
 * the scenario's one clock. Discovery and the lifts themselves are wired by the scenarios.
 *
 * The store, keys and hold are the device's {@link DurableState}, handed in: a restart wires a fresh host
 * over the state the crashed one left behind, and a person's second device takes a lift over by wiring a
 * host over the first device's state once the per-lift lock lets it (`lift-lock.ts`).
 */
import {
	SettlementNode,
	type AbortResult,
	type Address,
	type Clock,
	type FactDelivery,
	type FactSigner,
	type LiftRef,
	type RandomSource,
	type SettlementNodeConfig,
	type SettlementStore,
	type TraceEvent,
	type TraceSink,
} from 'tallynet'
import { MemorySettlementStore } from 'tallynet/testing'
import { nodeFactSigner, personFactSigner } from './fact-signers.js'
import { InstanceClock, type InstanceTimers } from './instance-clock.js'
import { LiftKeyVault } from './key-vault.js'
import type { LiftLocks, ParkedDelivery, Seat } from './lift-lock.js'
import { PersonKeyring } from './person-keyring.js'
import { PerCodeQueue } from './per-code-queue.js'
import type { HostRecorder, LogEntry } from './recorder.js'
import { RecordingHold } from './recording-hold.js'
import { driverRuleSets, type DriverRuleSets } from './rule-sets.js'
import type { InProcessTransport } from './transport.js'
import { ed25519Verifier } from './verifier.js'

/**
 * Per-intent link terms. Amounts ride as decimal strings, never numbers (guide § 9), so a terms value
 * survives the canonical DAG-CBOR wire and the signed lift core unchanged.
 */
export type ReferenceTerms = {
	readonly units: string
}

/** The host carries no Taleus payload. */
export type ReferencePayload = null

/** The node knobs a scenario may tune; every other port is the host's fixed wiring. */
export type NodeTuning = Pick<
	SettlementNodeConfig<ReferenceTerms, ReferencePayload>,
	'nodeParams' | 'skewGraceMs' | 'minPromiseMarginMs' | 'recoveryBaseMs' | 'recoveryMaxMs' | 'recoveryGiveupMs'
>

/**
 * What a device keeps across a crash: the settlement store, the node's per-lift keys, the person's high
 * keys, and the value ledger the recording hold stands for. Everything else a host holds — the node, its
 * timers, the per-code queue — is process memory and dies with it. In one process the memory store's
 * backing data is the instance itself, so handing the same instance to a restarted host is its reopening.
 */
export interface DurableState {
	readonly store: SettlementStore
	readonly vault: LiftKeyVault
	readonly keyring: PersonKeyring
	readonly hold: RecordingHold<ReferenceTerms, ReferencePayload>
}

/**
 * A device's first start: an empty store and hold, and key custody seeded from `random` (the node's
 * per-lift keys; `SeededRandom` in tests, `webRandomSource` in production) and `personRandom` (the
 * person's high keys — the person's own device, never the node's).
 */
export function freshDurableState(random: RandomSource, personRandom: RandomSource): DurableState {
	const keyring = new PersonKeyring(personRandom)
	return {
		store: new MemorySettlementStore(),
		vault: new LiftKeyVault(random, (memberKey) => keyring.mintFor(memberKey)),
		keyring,
		hold: new RecordingHold<ReferenceTerms, ReferencePayload>(),
	}
}

export interface MemberHostOptions {
	readonly nodeId: string
	readonly clock: Clock
	readonly durable: DurableState
	/** Seeds the transaction codes this host's node mints at `start`; kept apart so starting a lift never shifts the keys. */
	readonly transactionRandom: RandomSource
	readonly recorder: HostRecorder
	readonly transport: InProcessTransport
	/** The network's per-lift lock table: which device may act in each seat. */
	readonly locks: LiftLocks
	/** Seats another device of this person handed over, acquired before `resume` (a takeover). */
	readonly takeOver?: readonly Seat[]
	/** Default: the three driver-backed rule sets with default driver options. */
	readonly ruleSets?: DriverRuleSets<ReferenceTerms, ReferencePayload>
	readonly tuning?: NodeTuning
}

export interface MemberHost extends DurableState {
	readonly nodeId: string
	readonly node: SettlementNode<ReferenceTerms, ReferencePayload>
	readonly queue: PerCodeQueue
	readonly ruleSets: DriverRuleSets<ReferenceTerms, ReferencePayload>
	readonly selfIn: (liftRef: LiftRef) => Promise<Address | undefined>
	/** The signer a person confirms a `human: true` step with (§ 6 action flow); both key classes. */
	readonly personSigner: FactSigner
	/** Ingest through the per-code queue — a § 6 action fact, or any delivery the host itself hands in. */
	ingest(delivery: FactDelivery, from?: Address): Promise<FactDelivery>
	/** `node.abort` through the per-code queue. */
	abort(transactionCode: string): Promise<AbortResult>
	/** Every event this host instance's node traced — not a restarted instance's under the same `nodeId`. */
	events(): readonly TraceEvent[]
	/** This node instance's own timers on the shared clock. */
	readonly timers: InstanceTimers
	logs(): LogEntry[]
}

/**
 * Build, start up and register one member host. `node.start` stays unqueued (call `host.node.start`):
 * the lift's code is minted inside it, and no peer can deliver for a code it has not yet been sent.
 * NOTE: `start` ends in an unqueued `ingest` + `advance`; a reply to its first push could land while that
 * advance still runs. Safe over `MemorySettlementStore` on the `VirtualClock` (all microtasks, so `start`
 * finishes before the next timer fires); if this host ever takes a store that crosses a real macrotask,
 * route `start`'s tail through the queue (needs the code before `start` returns).
 */
export async function wireMemberHost(options: MemberHostOptions): Promise<MemberHost> {
	const { nodeId, recorder, transport, durable } = options
	const { vault, keyring, hold } = durable
	const log = recorder.logFor(nodeId)
	const selfIn = lockedSelfIn(vault, options.locks, nodeId)
	const clock = new InstanceClock(options.clock)
	const queue = new PerCodeQueue()
	const traced: TraceEvent[] = []
	const recordTrace = recorder.traceFor(nodeId)
	const trace: TraceSink = (event) => {
		traced.push(event)
		recordTrace(event)
	}
	const ruleSets = options.ruleSets ?? driverRuleSets<ReferenceTerms, ReferencePayload>()
	const node = new SettlementNode<ReferenceTerms, ReferencePayload>({
		...options.tuning,
		nodeId,
		selfIn,
		signer: nodeFactSigner(vault, log),
		verifier: ed25519Verifier(log),
		store: durable.store,
		...transport.portsFor({ nodeId, selfIn }),
		clock,
		random: options.transactionRandom,
		registry: ruleSets.registry,
		resolver: ruleSets.resolver,
		trace,
		log,
		resource: hold,
		payload: null,
	})
	const ingest = (delivery: FactDelivery, from?: Address): Promise<FactDelivery> =>
		queue.run(delivery.liftRef.transactionCode, () => node.ingest(delivery, from))
	const receive = (delivery: FactDelivery, from: Address | undefined): Promise<void> =>
		ingest(delivery, from).then(
			() => undefined,
			(error: unknown) => log(`ingest of a delivery for ${delivery.liftRef.transactionCode} failed`, error),
		)
	// Takeover (§ 3): the seats first, since `resume` reaches `selfIn`, which claims them.
	const parked = acquireSeats(options.locks, options.takeOver ?? [], nodeId)
	// Start-up duty (§ 3): resume stored lifts before any inbound delivery can reach `ingest`.
	await node.resume()
	transport.register({
		nodeId,
		holds: (memberKey, transactionCode) => vault.holds(memberKey) && options.locks.mayHold({ transactionCode, memberKey }, nodeId),
		receive,
		serve: (transactionCode) => node.serveFacts(transactionCode),
	})
	// NOTE: on the virtual clock nothing lands between `acquire` and `register` — the takeover runs
	// between clock steps. A host on a real transport must keep the seat parking until the new device is
	// registered, or a delivery in that gap finds no holder and is lost.
	for (const { delivery, from } of parked) await receive(delivery, from)
	return {
		...durable,
		nodeId,
		node,
		queue,
		ruleSets,
		selfIn,
		personSigner: personFactSigner(vault, keyring, log),
		ingest,
		abort: (transactionCode) => queue.run(transactionCode, () => node.abort(transactionCode)),
		events: () => traced,
		timers: clock,
		logs: () => recorder.logsOf(nodeId),
	}
}

/**
 * The `selfIn` port: this host's member in the lift, from its vault, with the seat claimed for this
 * device. Every node path that acts as a member goes through here (start, ingest, advance, resume, the
 * transport's `from`, a status read), which is what § 3 ties the per-lift lock to. A seat another
 * device holds, or one in hand-over, throws: `undefined` would turn this member relay-only mid-lift.
 */
function lockedSelfIn(vault: LiftKeyVault, locks: LiftLocks, nodeId: string): (liftRef: LiftRef) => Promise<Address | undefined> {
	return (liftRef) =>
		Promise.resolve().then(() => {
			const self = vault.memberIn(liftRef)
			if (self) locks.claim({ transactionCode: liftRef.transactionCode, memberKey: self.key }, nodeId)
			return self
		})
}

/** Take each handed-over seat for `nodeId`; the deliveries parked for them, in landing order per seat. */
function acquireSeats(locks: LiftLocks, seats: readonly Seat[], nodeId: string): ParkedDelivery[] {
	return seats.flatMap((seat) => locks.acquire(seat, nodeId))
}
