/**
 * One member host of the reference network: a `SettlementNode` with every § 3 port wired — per-lift key
 * vault behind the signer and `selfIn` (the person's own keys held apart, in a keyring only the person's
 * signer reads), the tally partners' person-key check, ed25519 verifier, in-memory store, the in-process
 * transport, the recording hold, the driver registry and resolver, trace and log into the scenario's
 * recorder — on the scenario's one clock. Discovery and the lifts themselves are wired by the scenarios.
 *
 * The store, keys and hold are the device's {@link DurableState}, handed in: a restart wires a fresh host
 * over the state the crashed one left behind; a person's second device takes the first's seats over by
 * wiring a host over the same state once the per-lift lock lets it (`lift-lock.ts`), or runs beside the
 * first over that state and takes one lift at a time from it ({@link moveLift}).
 */
import {
	SettlementNode,
	type Address,
	type Clock,
	type FactDelivery,
	type FactSigner,
	type LiftRef,
	type PersonKeyCheck,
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
import type { DeviceRole, LiftLocks, ParkedDelivery, Seat } from './lift-lock.js'
import { PersonKeyring } from './person-keyring.js'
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
 * What a device keeps across a crash: the settlement store, the node's per-lift keys, the person's
 * keys, and the value ledger the recording hold stands for. Everything else a host holds — the node and its
 * timers — is process memory and dies with it. In one process the memory store's backing data is the
 * instance itself, so handing the same instance to a restarted host is its reopening.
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
 * person's `personKeyCount` person keys, default one — the person's own device, never the node's).
 */
export function freshDurableState(random: RandomSource, personRandom: RandomSource, personKeyCount?: number): DurableState {
	return {
		store: new MemorySettlementStore(),
		vault: new LiftKeyVault(random),
		keyring: new PersonKeyring(personRandom, personKeyCount),
		hold: new RecordingHold<ReferenceTerms, ReferencePayload>(),
	}
}

/**
 * How a device comes up over its durable state, before it registers on the transport (§ 3 start-up duty):
 * - `start` — a first start or a restart: resume every stored lift (the blanket `resume()`);
 * - `take-over` — the person's other device handed these seats over: acquire them, resume those lifts
 *   alone, then ingest what the lock parked meanwhile;
 * - `alongside` — added beside the person's live device over the same store: resume nothing; it acts in a
 *   lift only once one is moved to it ({@link moveLift}), and receives only for seats it holds.
 */
export type StartUp =
	| { readonly kind: 'start' }
	| { readonly kind: 'take-over'; readonly seats: readonly Seat[] }
	| { readonly kind: 'alongside' }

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
	/** Default `start`. */
	readonly startUp?: StartUp
	/** Default: the three driver-backed rule sets with default driver options. */
	readonly ruleSets?: DriverRuleSets<ReferenceTerms, ReferencePayload>
	readonly tuning?: NodeTuning
	/** Answers for a tally partner's person keys, so the node can confirm the partner's `key: high` steps. */
	readonly personKeys?: PersonKeyCheck
}

export interface MemberHost extends DurableState {
	readonly nodeId: string
	readonly node: SettlementNode<ReferenceTerms, ReferencePayload>
	readonly ruleSets: DriverRuleSets<ReferenceTerms, ReferencePayload>
	readonly selfIn: (liftRef: LiftRef) => Promise<Address | undefined>
	/** The signer a person confirms a `human: true` step with (§ 6 action flow); both key classes. */
	readonly personSigner: FactSigner
	/**
	 * Hand the node a delivery as the transport does: an ingest failure is logged, never thrown. What a
	 * takeover replays parked deliveries through.
	 */
	receive(delivery: FactDelivery, from: Address | undefined): Promise<void>
	/** Every event this host instance's node traced — not a restarted instance's under the same `nodeId`. */
	events(): readonly TraceEvent[]
	/** This node instance's own timers on the shared clock. */
	readonly timers: InstanceTimers
	logs(): LogEntry[]
}

/**
 * Build, start up and register one member host. The host calls its node directly — `node.start`,
 * `node.ingest`, `node.abort`, `node.advance` — with no ordering of its own: the node runs each lift's
 * work single-file (guide § 3, *Idempotence and ordering*).
 */
export async function wireMemberHost(options: MemberHostOptions): Promise<MemberHost> {
	const { nodeId, recorder, transport, durable } = options
	const { vault, keyring, hold } = durable
	const log = recorder.logFor(nodeId)
	const selfIn = lockedSelfIn(vault, options.locks, nodeId)
	const clock = new InstanceClock(options.clock)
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
		...(options.personKeys ? { personKeys: options.personKeys } : {}),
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
	const receive = (delivery: FactDelivery, from: Address | undefined): Promise<void> =>
		node.ingest(delivery, from).then(
			() => undefined,
			(error: unknown) => log(`ingest of a delivery for ${delivery.liftRef.transactionCode} failed`, error),
		)
	const startUp: StartUp = options.startUp ?? { kind: 'start' }
	const role: DeviceRole = startUp.kind === 'alongside' ? 'alongside' : 'primary'
	const parked = await comeUp(node, options.locks, startUp, nodeId)
	transport.register({
		nodeId,
		holds: (memberKey, transactionCode) => vault.holds(memberKey) && options.locks.mayHold({ transactionCode, memberKey }, nodeId, role),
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
		ruleSets,
		selfIn,
		personSigner: personFactSigner(vault, keyring, log),
		receive,
		events: () => traced,
		timers: clock,
		logs: () => recorder.logsOf(nodeId),
	}
}

/**
 * The `selfIn` port: this host's member in the lift, from its vault, with the seat claimed for this
 * device. Every node path that acts as a member goes through here (start, ingest, advance, resume, the
 * transport's `from`), which is what § 3 ties the per-lift lock to; a status read takes the member from
 * the vault without the lock. A seat another device holds, or one in hand-over, throws: `undefined`
 * would turn this member relay-only mid-lift.
 */
function lockedSelfIn(vault: LiftKeyVault, locks: LiftLocks, nodeId: string): (liftRef: LiftRef) => Promise<Address | undefined> {
	return (liftRef) =>
		Promise.resolve().then(() => {
			const self = vault.memberIn(liftRef)
			if (self) locks.claim({ transactionCode: liftRef.transactionCode, memberKey: self.key }, nodeId)
			return self
		})
}

/**
 * The per-lift takeover recipe (guide § 3) between two live devices of one person over one store: `from`
 * stands the lift down — the push its last step owes goes out while it still holds the seat — and only
 * then lets go; `to` acquires the seat, takes the lift up, and ingests whatever the lock parked in between.
 * Returns those parked deliveries. Throws when `from` holds no seat in the lift.
 */
// NOTE: on the virtual clock nothing lands while `standDown` awaits. On a real transport a delivery landing
// between `standDown` and `release` reaches the stood-down node and is dropped; such a host parks from the
// stand-down on, or has `to` pull the lift (`pullFacts`) once it has resumed it. Likewise if `to`'s
// `resume` throws (the memory store never does), the parked deliveries are already out of the lock.
export async function moveLift(locks: LiftLocks, transactionCode: string, from: MemberHost, to: MemberHost): Promise<ParkedDelivery[]> {
	const seats = locks.heldBy(from.nodeId).filter((seat) => seat.transactionCode === transactionCode)
	if (seats.length === 0) throw new Error(`${from.nodeId} holds no seat in lift ${transactionCode}`)
	await from.node.standDown(transactionCode)
	for (const seat of seats) locks.release(seat, from.nodeId)
	const parked = acquireSeats(locks, seats, to.nodeId)
	await to.node.resume(transactionCode)
	for (const { delivery, from: sender } of parked) await to.receive(delivery, sender)
	return parked
}

/**
 * The start-up duty (§ 3) for how this device comes up, run before it registers on the transport so no
 * inbound delivery reaches `ingest` ahead of it. Returns the deliveries parked for seats it took over, to
 * ingest once registered.
 */
async function comeUp(
	node: SettlementNode<ReferenceTerms, ReferencePayload>,
	locks: LiftLocks,
	startUp: StartUp,
	nodeId: string,
): Promise<ParkedDelivery[]> {
	switch (startUp.kind) {
		case 'start':
			await node.resume()
			return []
		case 'take-over': {
			// The seats first, since `resume` reaches `selfIn`, which claims them. Only those lifts: the
			// store is the person's, and a lift no seat here covers is not this device's to take up.
			const parked = acquireSeats(locks, startUp.seats, nodeId)
			for (const transactionCode of new Set(startUp.seats.map((seat) => seat.transactionCode))) await node.resume(transactionCode)
			return parked
		}
		case 'alongside':
			return []
	}
}

/** Take each handed-over seat for `nodeId`; the deliveries parked for them, in landing order per seat. */
function acquireSeats(locks: LiftLocks, seats: readonly Seat[], nodeId: string): ParkedDelivery[] {
	return seats.flatMap((seat) => locks.acquire(seat, nodeId))
}
