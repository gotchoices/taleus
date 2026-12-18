import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToBase64url } from '../base64url.js'
import type { Signer, Verifier } from '../crypto.js'
import { VirtualClock } from '../testing/clock.js'
import { generate } from '../session-code.js'
import type { TraceEvent } from '../trace.js'
import { DEFAULT_CONSENSUS_METHOD, type Address, type MemberType, type Plan, type UniQuery } from '../discovery/types.js'
import type { TrxLink } from '../consensus/types.js'
import type { TrxParticipantResource } from '../consensus/resource.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../ruleset/chit-proof.js'
import type { KeyClass, SignedFact } from '../ruleset/facts.js'
import type { ParamValue } from '../ruleset/model.js'
import { payeeDecidesRuleSet, escalationLadderRuleSet, repairableReleaseRuleSet } from '../ruleset/catalog.js'
import { cidOf } from '../ruleset/encode.js'
import { catalogResolver } from '../ruleset/resolver.js'
import type { Driver } from './driver.js'
import { MapDriverRegistry } from './registry.js'
import { MemorySettlementStore } from './store.js'
import { SettlementNode, type PersonKeyCheck } from './node.js'

/**
 * The shared settlement test harness: the one home for the fixtures the settlement suites had each
 * been copying (and quietly letting drift) — a keyring of fake ed25519 identities, a signer for a
 * fact the way a real node would, the immutable lift-core builder (`liftRefFor`), and the tiny
 * in-memory network of settlement nodes passing signed facts to each other on one shared virtual
 * clock (`buildNet` and its `NodeSpec`/`NetNode`/`Net` types).
 *
 * Named `test-harness.ts` (matching the package convention, e.g. `taleus-core/src/lift/test-harness.ts`)
 * so the `test-*.ts` basename (matched by `tsconfig.build.json`'s exclude) keeps it out of the shipped `dist/` build. It
 * is scanned by `containment.test.ts` (a non-`.test.ts` source under `src/settlement`) and so imports
 * nothing from the legacy consensus settlement path (`consensus/engine.js` / the disallowed
 * `consensus/participant.js` exports), and never references the legacy voter-majority classifier or
 * constructs a legacy consensus participant (the two code shapes that guard forbids).
 *
 * Everything below is a superset union of the copies across the five settlement suites, so that for the
 * common case (routine-keyed facts, no `dependsOn`, no high key) the objects it produces are
 * byte-identical to the simpler copies — the suites assert `JSON.stringify` equality between nodes and
 * exact `toHaveLength` counts, so identity is the acceptance bar. The high-key branch, the `dependsOn`
 * mapping and the node's person-key port (answered from the keyring, so a node confirms a link
 * partner's high fact whenever it is signed with one of that partner's keyring person keys) are inert
 * for suites that never exercise them.
 */

/* ── crypto / identity fixtures ───────────────────────────────────────────────────────────── */

/** The try/catch ed25519 verifier: a malformed input is a failed check, never a throw. */
export const verifier: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return ed25519.verify(signature, digest, publicKey)
		} catch {
			return false
		}
	},
}

/** A fresh ed25519 pair wrapped as a {@link Signer}. */
export function makeSigner(): Signer {
	const { secretKey, publicKey } = ed25519.keygen()
	return { publicKey, sign: (digest) => ed25519.sign(digest, secretKey) }
}

/**
 * Mints real ed25519 pairs per member label; member identifiers in the topology ARE the routine keys.
 * A member declared with `high: n` (or `true` = 1) gets `n` person (high) pairs — the person keys it
 * registered on its tallies; `index` picks one (default the first). `highKeys` lists a member's person
 * public keys by its routine key — the fixture's stand-in for the tally-registered key set
 * {@link buildNet}'s person-key port answers from.
 */
export interface Ring {
	key: (label: string) => string
	high: (label: string, index?: number) => string
	signerFor: (label: string, keyClass: KeyClass, index?: number) => Signer
	/** Every person public key of the member whose routine key is `routineKey` (empty when none). */
	highKeys: (routineKey: string) => readonly string[]
	/**
	 * The signer for a member identified by its ROUTINE key (not its label) under `keyClass`, or
	 * `undefined` when no member has that routine key, or it has no such key. This is the reverse of
	 * {@link signerFor}: a node custodying several members' keys signs by `fact.signer` (a routine key),
	 * not by its own label.
	 */
	signerByKey: (routineKey: string, keyClass: KeyClass, index?: number) => Signer | undefined
}

export function keyring(members: { id: string; high?: number | boolean }[]): Ring {
	const reg = new Map<string, { routine: Signer; high: Signer[] }>()
	for (const m of members) {
		const count = m.high === true ? 1 : m.high || 0
		reg.set(m.id, { routine: makeSigner(), high: Array.from({ length: count }, makeSigner) })
	}
	const signerFor = (label: string, keyClass: KeyClass, index = 0): Signer => {
		const entry = reg.get(label)
		const signer = entry ? (keyClass === 'high' ? entry.high[index] : entry.routine) : undefined
		if (!signer) {
			throw new Error(`fixture: no ${keyClass} key #${index} for ${label}`)
		}
		return signer
	}
	const key = (label: string): string => bytesToBase64url(signerFor(label, 'routine').publicKey)
	const high = (label: string, index = 0): string => bytesToBase64url(signerFor(label, 'high', index).publicKey)
	const labelByRoutineKey = new Map<string, string>()
	for (const m of members) {
		labelByRoutineKey.set(key(m.id), m.id)
	}
	const signerByKey = (routineKey: string, keyClass: KeyClass, index = 0): Signer | undefined => {
		const label = labelByRoutineKey.get(routineKey)
		return label === undefined ? undefined : keyClass === 'high' ? reg.get(label)!.high[index] : reg.get(label)!.routine
	}
	const highKeys = (routineKey: string): readonly string[] => {
		const label = labelByRoutineKey.get(routineKey)
		return label === undefined ? [] : reg.get(label)!.high.map((signer) => bytesToBase64url(signer.publicKey))
	}
	return { key, high, signerFor, signerByKey, highKeys }
}

export interface MemberSpec {
	id: string
	/** Default `['P']`; a voter/payee is `['P', 'V']`, a referee is `['V']` alone. */
	types?: MemberType[]
	/** Labels of members this member nominates (referees). */
	dependsOn?: string[]
}

/** One directed link, by member label: `nonce: from → to`. */
export interface LinkSpec {
	nonce: string
	from: string
	to: string
}

export const pdCid = cidOf(payeeDecidesRuleSet)
export const ladderCid = cidOf(escalationLadderRuleSet)
export const repairCid = cidOf(repairableReleaseRuleSet)

/**
 * A self-consistent {@link LiftRef} with a REAL linked topology. `dependsOn` maps onto each member's
 * `dependsOn` key list; `ruleSet` defaults to {@link pdCid} and is overridden per suite as needed.
 * For routine, no-`dependsOn` members the member objects are byte-identical to the simpler copies.
 */
export function liftRefFor(ring: Ring, members: MemberSpec[], links: LinkSpec[], overrides: Partial<LiftRef> = {}): LiftRef {
	const linkMap: Record<string, TrxLink<unknown>> = {}
	for (const link of links) {
		linkMap[link.nonce] = { source: ring.key(link.from), target: ring.key(link.to), intents: {} }
	}
	return {
		transactionCode: 'tx-1',
		sessionCode: 'sc-1',
		topology: {
			members: members.map((m) => ({
				types: m.types ?? ['P'],
				address: { key: ring.key(m.id) },
				...(m.dependsOn ? { dependsOn: m.dependsOn.map((d) => ({ key: ring.key(d) })) } : {}),
			})),
			links: linkMap,
		},
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: pdCid,
		ruleSetValues: {},
		linksRoot: '',
		...overrides,
	}
}

/**
 * Sign one fact over the real preimage (`proofFactPreimage` — the ONE selector sign and verify share).
 * A high fact is signed with the member's `highIndex`th person key and carries it as its `signerKey`
 * (the ProofFact contract); a routine fact omits it, so the object is byte-identical to the
 * routine-only copies.
 */
export async function signFact(ring: Ring, liftRef: LiftRef, label: string, fact: Omit<SignedFact, 'signer'>, highIndex = 0): Promise<ProofFact> {
	const full: SignedFact = { ...fact, signer: ring.key(label) }
	const sig = bytesToBase64url(await ring.signerFor(label, full.key, highIndex).sign(proofFactPreimage(liftRef, full)))
	const pf: ProofFact = { fact: full, sig }
	if (full.key === 'high') {
		pf.signerKey = ring.high(label, highIndex)
	}
	return pf
}

/** Mint live transaction + session codes anchored at the clock's current `now`, so expiry gates pass. */
export const TTL_MS = 600_000
export function liveCodes(clock: VirtualClock, ttlMs: number = TTL_MS): { transactionCode: string; sessionCode: string } {
	return {
		transactionCode: generate(ttlMs, { now: clock.now() }),
		sessionCode: generate(ttlMs, { now: clock.now() }),
	}
}

/* ── the clocked peers-map network ────────────────────────────────────────────────────────── */

/** A per-link push latency, so deliveries genuinely interleave on the shared clock. */
export const LATENCY_MS = 100

export interface NodeSpec {
	/** The driver to register under the lift's rule set; omitted → empty registry (relay-only). */
	driver?: Driver<unknown, unknown>
	/** Peers' pushes TO this node are silently not delivered (a down inbound link); it may still pull. */
	dropInbound?: boolean
	/** Wire `fetchFacts` to peers' `serveFacts` (so the recovery loop can pull). */
	fetchFromPeers?: boolean
	/** The host's commit vote gate — `false` → the payee's vote.commit is vetoed; omitted → true. */
	shouldCommit?: boolean
	/**
	 * The member keys this node custodies — defaults to just its own `ring.key(label)`. A node that acts
	 * under a different member key per lift (one settlement service serving many members) lists them all;
	 * {@link buildOne}'s `selfIn` then resolves whichever of these is present in each lift's topology.
	 */
	ownedKeys?: Set<string>
	/** `false` leaves the node's person-key port unwired, so it confirms no partner's high fact. */
	personKeys?: false
}

export interface NetNode {
	label: string
	key: string
	node: SettlementNode<unknown, unknown>
	store: MemorySettlementStore
	/** Each `release` hook call, in call order: which tally and whether it committed (success). */
	releases: { tally: string; success: boolean }[]
	/**
	 * Every tally this node's `promise` hook reserved — its "pending chit" holds, pushed per link in
	 * hook-call order (so a release can be checked against a prior hold). Unlike {@link releases}, which
	 * the node narrows to one tally per call, `promise` fires ONCE per promise-signing with ALL our
	 * links, so one hook call pushes every one. The originator's own hold is recorded here too (it comes
	 * from `start`, every other party's from `advance`). In-memory capture only — it never touches the
	 * signed fact set, so the byte-identity assertions are unaffected.
	 */
	holds: string[]
	/** The full trace stream; the per-suite `signed`/`offered` arrays are {@link signedKinds}/{@link offeredKinds}. */
	traces: TraceEvent[]
	/** The spec this node was built with — {@link restartNode} reuses it when no override spec is given. */
	spec: NodeSpec
}

export interface Net {
	clock: VirtualClock
	nodes: Map<string, NetNode>
	/** The live key→node map each node's `updateFacts` delivers through; {@link restartNode} swaps a fresh node in here so peers deliver to it. */
	peers: Map<string, SettlementNode<unknown, unknown>>
	/** Keys whose inbound pushes are dropped (shared by every node's `updateFacts`); {@link restartNode} re-reads/updates it per restart spec. */
	dropped: Set<string>
}

/** The shared scaffolding one node is built over — the context {@link buildOne} needs, so {@link buildNet} and {@link restartNode} construct nodes identically. */
interface NetContext {
	clock: VirtualClock
	peers: Map<string, SettlementNode<unknown, unknown>>
	dropped: Set<string>
	ring: Ring
	liftRef: LiftRef
}

/**
 * Build a network of settlement nodes over one shared {@link VirtualClock}: each node's `updateFacts`
 * schedules the delivery on the clock with {@link LATENCY_MS} latency and resolves immediately
 * (fire-and-forget — it never awaits the neighbour's `ingest`, exactly as `network.ts`'s consensus
 * transport does). A `release` hook records every per-tally release so the side-effects can be asserted,
 * and the full trace stream is captured per node.
 *
 * Each node's person-key port is answered from the ring (unless `personKeys: false`): a link partner's
 * high fact is confirmed when it is signed with one of that member's keyring person keys, so delivering
 * a person step to a partner's node confirms it automatically. A suite with no high facts never asks.
 * `dropInbound` drops pushes TO the dropped node, `fetchFromPeers` wires the pull responder, and
 * `shouldCommit` installs the payee's commit-vote gate.
 */
export function buildNet(ring: Ring, liftRef: LiftRef, nodeLabels: string[], specs: Record<string, NodeSpec> = {}): Net {
	const clock = new VirtualClock()
	const peers = new Map<string, SettlementNode<unknown, unknown>>()
	const nodes = new Map<string, NetNode>()
	const dropped = new Set<string>()
	for (const label of nodeLabels) {
		if (specs[label]?.dropInbound) {
			dropped.add(ring.key(label))
		}
	}
	const ctx: NetContext = { clock, peers, dropped, ring, liftRef }
	for (const label of nodeLabels) {
		const netNode = buildOne(ctx, label, specs[label] ?? {}, new MemorySettlementStore())
		peers.set(netNode.key, netNode.node)
		nodes.set(label, netNode)
	}
	return { clock, nodes, peers, dropped }
}

/**
 * Build one settlement node over the shared network scaffolding — the single construction path both
 * {@link buildNet} and {@link restartNode} use, so a restarted node is byte-for-byte the same shape as
 * a freshly-built one (DRY — the whole point of this file). `store` is injected: {@link buildNet} hands
 * a fresh {@link MemorySettlementStore}; {@link restartNode} hands the SAME store the old node used, so
 * the persisted lift cores, facts, peer deliveries and release locks survive the restart. Fresh
 * `releases`/`traces` arrays: a restarted process starts with empty in-memory capture.
 */
function buildOne(ctx: NetContext, label: string, spec: NodeSpec, store: MemorySettlementStore): NetNode {
	const { clock, peers, dropped, ring, liftRef } = ctx
	const key = ring.key(label)
	const nodeId = key
	const owned = spec.ownedKeys ?? new Set([key])
	// Which member is this node in a given lift? The owned key present in the topology (undefined =
	// relay-only). A node custodying several keys answers with a different member per lift.
	const selfIn = (ref: LiftRef): Promise<Address | undefined> =>
		Promise.resolve(ref.topology.members.find((m) => owned.has(m.address.key))?.address)
	const releases: { tally: string; success: boolean }[] = []
	const holds: string[] = []
	const traces: TraceEvent[] = []
	const registry = new MapDriverRegistry<unknown, unknown>()
	if (spec.driver) {
		registry.register(liftRef.ruleSet, spec.driver)
	}
	const resource: TrxParticipantResource<unknown, unknown> = {
		// The hold records which tallies it reserved. Unlike `release` — which the node calls once per
		// tally with a narrowed context — `promise` is called ONCE per promise-signing with ALL our
		// links, so record every one (both directions). This is the "pending chit" capture the e2e suite
		// asserts against: the originator reserves its own tally at `start`, every other party at `advance`.
		promise: (holdCtx) => {
			for (const link of holdCtx.outLinks) {
				holds.push(link.nonce)
			}
			for (const link of holdCtx.inLinks) {
				holds.push(link.nonce)
			}
		},
		release: (releaseCtx) => {
			const tally = releaseCtx.outLinks[0]?.nonce ?? releaseCtx.inLinks[0]?.nonce ?? '?'
			releases.push({ tally, success: releaseCtx.success })
		},
		...(spec.shouldCommit !== undefined ? { shouldCommit: () => spec.shouldCommit! } : {}),
	}
	const node = new SettlementNode<unknown, unknown>({
		selfIn,
		nodeId,
		signer: {
			// A real FactSigner over the ring: signs the member named by `fact.signer` (restricted to the
			// keys this node custodies), undefined for a key it lacks, and attaches `signerKey` for a high
			// key. For the common case (owned = this node's own key, so fact.signer === that key) this is
			// byte-identical to signing by label — the driver sets fact.signer from view.self.
			sign: async (ref, fact, keyClass) => {
				if (!owned.has(fact.signer)) {
					return undefined
				}
				const signer = ring.signerByKey(fact.signer, keyClass)
				if (!signer) {
					return undefined
				}
				const sig = bytesToBase64url(await signer.sign(proofFactPreimage(ref, fact)))
				return { fact, sig, ...(keyClass === 'high' ? { signerKey: bytesToBase64url(signer.publicKey) } : {}) }
			},
		},
		...(spec.personKeys === false ? {} : { personKeys: ringPersonKeys(ring, owned) }),
		verifier,
		store,
		updateFacts: async (delivery, to) => {
			if (!dropped.has(to.key)) {
				const peer = peers.get(to.key)
				if (peer) {
					// The `from` is this node's member identity in THIS lift (relay-only → the bare nodeId).
					// Resolved BEFORE scheduling so the fire-and-forget callback captures a stable value.
					const from = (await selfIn(delivery.liftRef)) ?? { key: nodeId }
					// Fire-and-forget: schedule on the clock, resolve now, never await the neighbour inline.
					clock.setTimer(() => {
						void peer.ingest(delivery, from).then(
							() => {},
							() => {}, // a receiver-side throw is the neighbour's to log; never propagated to the sender
						)
					}, LATENCY_MS)
				}
			}
		},
		...(spec.fetchFromPeers
			? {
					fetchFacts: (transactionCode, from) => {
						const peer = peers.get(from.key)
						return peer ? peer.serveFacts(transactionCode) : Promise.resolve(undefined)
					},
				}
			: {}),
		clock,
		registry,
		resolver: catalogResolver(),
		resource,
		trace: (event) => {
			traces.push(event)
		},
	})
	return { label, key, node, store, releases, holds, traces, spec }
}

/**
 * The person-key port over the keyring: `key` is one of `member`'s keyring person keys, and the tally
 * `nonce` names joins `member` to a member this node custodies.
 */
export function ringPersonKeys(ring: Ring, owned: ReadonlySet<string>): PersonKeyCheck {
	return {
		isPersonKey: (ref, nonce, member, key) => {
			const link = ref.topology.links[nonce]
			const ours = link !== undefined
				&& ((link.source === member && owned.has(link.target)) || (link.target === member && owned.has(link.source)))
			return Promise.resolve(ours && ring.highKeys(member).includes(key))
		},
	}
}

/**
 * Restart `label`'s node: dispose the old instance's timers (emulating a crash — see node.ts
 * `dispose()`), build a fresh {@link SettlementNode} over the SAME {@link MemorySettlementStore} (its
 * persisted lift cores, facts, peer deliveries and release locks survive), and swap it into
 * {@link Net.peers} + {@link Net.nodes} so peers now deliver to the new instance. Fresh
 * `traces`/`releases` arrays: a restarted process starts with empty in-memory capture, while the store
 * persists across the restart. Returns the fresh {@link NetNode}. `spec` defaults to the one
 * {@link buildNet} used for the label; a different `spec.dropInbound` is applied to the shared
 * `dropped` set.
 */
export function restartNode(net: Net, ring: Ring, liftRef: LiftRef, label: string, spec?: NodeSpec): NetNode {
	const old = net.nodes.get(label)!
	old.node.dispose() // emulate the crash: cancel the old instance's armed timers on the shared clock
	const effectiveSpec = spec ?? old.spec
	const key = ring.key(label)
	if (effectiveSpec.dropInbound) {
		net.dropped.add(key)
	} else {
		net.dropped.delete(key)
	}
	const ctx: NetContext = { clock: net.clock, peers: net.peers, dropped: net.dropped, ring, liftRef }
	const fresh = buildOne(ctx, label, effectiveSpec, old.store)
	net.peers.set(key, fresh.node)
	net.nodes.set(label, fresh)
	return fresh
}

/* ── originate through the production start(...) ────────────────────────────────────────────── */

/**
 * Begin a lift through the production `SettlementNode.start(...)` (the originator flow), building the
 * `Plan`/`UniQuery` from the same `MemberSpec`/`LinkSpec` fixtures `liftRefFor` uses. Returns the started
 * lift core — its `transactionCode` is freshly minted by `start`, so callers read `tx` off the RETURN,
 * never off a template `liftRef`. The seed promise `start` signs is byte-identical to the hand-built
 * `signFact(ring, liftRef, <origin>, { kind: 'promise', key: 'routine' })` the suites used to ingest, so
 * the happy-path final store is the same (e.g. 4 facts for the 3-party commit).
 */
export async function startLift(
	net: Net,
	ring: Ring,
	members: MemberSpec[],
	links: LinkSpec[],
	options: { ruleSet?: string; ruleSetValues?: Record<string, ParamValue | ParamValue[]>; ttlMs?: number } = {},
): Promise<LiftRef> {
	const ttlMs = options.ttlMs ?? TTL_MS
	const sessionCode = generate(ttlMs, { now: net.clock.now() })
	const plan: Plan<unknown, unknown> = {
		members: members.map((m) => ({
			types: m.types ?? ['P'],
			address: { key: ring.key(m.id) },
			...(m.dependsOn ? { dependsOn: m.dependsOn.map((d) => ({ key: ring.key(d) })) } : {}),
		})),
		path: links.map((l) => ({ nonce: l.nonce, intents: {} })),
	}
	const query: UniQuery<unknown> = {
		target: { address: { key: ring.key(members[members.length - 1].id) } },
		sessionCode,
		intents: {},
		maxDepth: members.length,
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: options.ruleSet ?? pdCid,
		ruleSetValues: options.ruleSetValues ?? {},
		ttlMs,
	}
	const originator = net.nodes.get(members[0].id)
	if (!originator) {
		throw new Error(`startLift: originator node '${members[0].id}' is not in the net`)
	}
	return originator.node.start({ plan, query, payload: null, linksRoot: '', ttlMs })
}

/* ── read helpers ─────────────────────────────────────────────────────────────────────────── */

/** Releases recorded by a node, sorted by tally so assertions do not depend on release order. */
export const sortedReleases = (node: NetNode): { tally: string; success: boolean }[] =>
	[...node.releases].sort((a, b) => (a.tally < b.tally ? -1 : a.tally > b.tally ? 1 : 0))

export const factsJson = async (node: NetNode, tx: string): Promise<string> => JSON.stringify(await node.store.getFacts(tx))

export function tracesOfType<T extends TraceEvent['type']>(traces: TraceEvent[], type: T): Extract<TraceEvent, { type: T }>[] {
	return traces.filter((event): event is Extract<TraceEvent, { type: T }> => event.type === type)
}

/** The kinds this node auto-signed (derived from the captured trace stream). */
export const signedKinds = (node: NetNode): string[] => tracesOfType(node.traces, 'fact-signed').map((t) => t.kind)

/** The human-step kinds this node surfaced to a person (never auto-signed). */
export const offeredKinds = (node: NetNode): string[] => tracesOfType(node.traces, 'human-step-offered').map((t) => t.kind)

/** The immutable lift core a node actually stored — the value-threading regression reads `ruleSet` + `ruleSetValues` off this. */
export const storedCore = async (node: NetNode, tx: string): Promise<LiftRef> => (await node.store.getLiftRef(tx))!

/** A driver that signs nothing and arms nothing: a participant that only relays, merges and releases. */
export const silentDriver: Driver<unknown, unknown> = { advance: () => [], timers: () => [] }
