/**
 * One member host of the reference network: a `SettlementNode` with every § 3 port wired — per-lift key
 * vault behind the signer and `selfIn` (the person's high keys held apart, in a keyring only the person's
 * signer reads), ed25519 verifier, in-memory store, the in-process transport,
 * the recording hold, the driver registry and resolver, trace and log into the scenario's recorder — on
 * the scenario's one clock. Discovery and the lifts themselves are wired by the scenarios.
 *
 * The store, keys and hold are the device's {@link DurableState}, handed in: a restart wires a fresh host
 * over the state the crashed one left behind.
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
import { LiftKeyVault, vaultSelfIn } from './key-vault.js'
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
	const selfIn = vaultSelfIn(vault)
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
		clock: options.clock,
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
	// Start-up duty (§ 3): resume stored lifts before any inbound delivery can reach `ingest`.
	await node.resume()
	transport.register({
		nodeId,
		holds: (memberKey) => vault.holds(memberKey),
		receive: (delivery, from) =>
			ingest(delivery, from).then(
				() => undefined,
				(error: unknown) => log(`ingest of a delivery for ${delivery.liftRef.transactionCode} failed`, error),
			),
		serve: (transactionCode) => node.serveFacts(transactionCode),
	})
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
		logs: () => recorder.logsOf(nodeId),
	}
}
