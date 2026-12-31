/**
 * The fault model for the {@link World}: turn a set of injected {@link Fault}s into the wiring a timed-fault
 * build needs — a clock-reading per-link condition layer (for {@link SimFaultWiring}) plus clock-gated
 * behaviour predicates merged into the {@link ConsensusConfig}. Every fault is gated by ONE clock's `now()`: a
 * fault carries an **effective-from** simulated time, so the same fault set replays to the same outcome (the
 * World re-runs the current attempt from a clean build on every inject/remove — see `world.ts`). See
 * `docs/design.md` § Control — faults.
 *
 * ── Install-time graph read, runtime node-locality ──────────────────────────────────────────────────────────
 * `installFaults` is **manager/setup** code: it reads the whole {@link Network} ONCE to resolve each link
 * fault's target link set (an entity's incident links, or a tally's one link). The predicates it returns never
 * re-read the graph — a link predicate only checks `now >= fromTime && linkId ∈ precomputedSet`, and a
 * behaviour predicate only reads `clock.now()` — so nothing crosses the node-isolation boundary at runtime
 * (`fault.ts` is a world/observer-setup module; see `node-isolation.test.ts`).
 *
 * ── How each kind reaches the engine ────────────────────────────────────────────────────────────────────────
 * - **Link faults** (`offline`, `cut-link`, `slow`, `slow-link`) → the {@link FaultWiring.linkCondition} layer,
 *   composed over the compiled base map by the harness (`composeFaultCondition`): `offline`/`cut-link` ⇒
 *   `{ drop }`, `slow`/`slow-link` ⇒ `{ latencyMs: SLOW_LATENCY_MS }`. `offline`/`slow` target BOTH of an
 *   entity's incident links (a sleeping / slow node); `cut-link`/`slow-link` target one tally's link.
 * - **Behaviour faults** (`refuse`, `non-relay`, `vote-void`) → the per-entity {@link ConsensusConfig} ports,
 *   each gated by the shared clock: `refuse` ⇒ a `resourceFor` whose `shouldPromise` signs `NP` at/after
 *   `fromTime` (the whole lift voids); `vote-void` ⇒ a `resourceFor` whose `shouldCommit` signs `NC`;
 *   `non-relay` ⇒ a `refuseRelayFor` that drops the entity's commit-phase relays from `fromTime`.
 */

import type { TrxParticipantResource } from 'tallynet'
import type { LinkCondition, VirtualClock } from 'tallynet/testing'
import type { Network } from '../model.js'
import type { ConsensusConfig } from '../sim/harness.js'
import { linkIdForTally } from '../sim/naming.js'
import type { LiftTerms } from '../sim/terms.js'
import type { FaultKind, FaultTarget } from './command.js'

/**
 * A late link latency (ms) for `slow` / `slow-link` faults: large enough to exceed a discovery round budget
 * (so a "slow" link degrades delivery), yet under the 600_000 ms lift TTL (so it degrades without necessarily
 * expiring the lift). A module constant so the value is one place to tune against the compose tests.
 */
export const SLOW_LATENCY_MS = 120_000

/**
 * One injected fault, with its effective-from time already resolved to a concrete number (a `'atCursor'` dial
 * is resolved at inject time, so determinism never depends on the cursor position at replay). The `id` is a
 * World-assigned handle `removeFault` addresses.
 */
export interface Fault {
	id: string
	target: FaultTarget
	kind: FaultKind
	/** The simulated time (ms) the fault becomes active (`clock.now() >= fromTime`). */
	fromTime: number
}

/** The wiring {@link installFaults} produces: the link layer, the behaviour ports, and the non-relay book-keeping. */
export interface FaultWiring {
	/**
	 * The clock-reading per-link fault layer for {@link SimFaultWiring}, or `undefined` when no link faults are
	 * present. O(1) per call — it reads only precomputed per-fault link sets, never the graph.
	 */
	linkCondition?: (linkId: string, now: number) => LinkCondition | undefined
	/**
	 * A clock-gated resource port for the faulted entities (`refuse` / `vote-void`), or `undefined` for every
	 * other entity — the World composes this OVER its cooperative-for-all base so every entity still gets a
	 * resource (see {@link mergeFaultWiring}). `undefined` when no behaviour-resource fault is present.
	 */
	resourceFor?: (entityId: number) => TrxParticipantResource<LiftTerms, unknown> | undefined
	/** A clock-gated non-relayer predicate, or `undefined` when no `non-relay` fault is present. */
	refuseRelayFor?: (entityId: number) => boolean
	/**
	 * The entity ids carrying a `non-relay` fault — kept in step with the lift's `nonCooperating` exclusion (a
	 * non-relayer can never recover, so it is the honest completion-count denominator). In fault insertion order.
	 */
	nonCooperating: number[]
	/** Whether any `non-relay` fault is present (⇒ `proceed` passes `nonCooperating` + `contactPoints`). */
	hasNonRelay: boolean
}

/** Whether a fault kind targets a single tally (`cut-link` / `slow-link`) rather than an entity. */
export function isTallyTargetedKind(kind: FaultKind): boolean {
	return kind === 'cut-link' || kind === 'slow-link'
}

/** One compiled link fault: the active-from time, its precomputed target links, and whether it drops or slows. */
interface CompiledLinkFault {
	fromTime: number
	links: Set<string>
	/** `true` ⇒ `{ drop }`; `false` ⇒ `{ latencyMs: SLOW_LATENCY_MS }`. */
	drop: boolean
}

/**
 * Compile a fault set into its {@link FaultWiring}, reading `network` ONCE to resolve each link fault's target
 * links. The returned predicates are closed over `clock` and the precomputed sets; they never re-read the
 * graph at runtime (the node-isolation boundary). Pure given `(faults, network, clock)`.
 */
export function installFaults(faults: readonly Fault[], network: Network, clock: VirtualClock): FaultWiring {
	const linkFaults: CompiledLinkFault[] = []
	// entity id → earliest effective-from time for each behaviour fault kind (one entity may carry several).
	const refuseFrom = new Map<number, number>()
	const voteVoidFrom = new Map<number, number>()
	const nonRelayFrom = new Map<number, number>()

	for (const fault of faults) {
		switch (fault.kind) {
			case 'offline': {
				linkFaults.push({ fromTime: fault.fromTime, links: incidentLinks(network, entityOf(fault)), drop: true })
				break
			}
			case 'slow': {
				linkFaults.push({ fromTime: fault.fromTime, links: incidentLinks(network, entityOf(fault)), drop: false })
				break
			}
			case 'cut-link': {
				linkFaults.push({ fromTime: fault.fromTime, links: new Set([linkIdForTally(tallyOf(fault))]), drop: true })
				break
			}
			case 'slow-link': {
				linkFaults.push({ fromTime: fault.fromTime, links: new Set([linkIdForTally(tallyOf(fault))]), drop: false })
				break
			}
			case 'refuse': {
				keepEarliest(refuseFrom, entityOf(fault), fault.fromTime)
				break
			}
			case 'vote-void': {
				keepEarliest(voteVoidFrom, entityOf(fault), fault.fromTime)
				break
			}
			case 'non-relay': {
				keepEarliest(nonRelayFrom, entityOf(fault), fault.fromTime)
				break
			}
			case 'silent':
			case 'deadbeat': {
				// Record-medium behaviours only (`world/record-attempt.ts`); the gate refuses them on the message medium.
				break
			}
		}
	}

	// NOTE: nonCooperating lists EVERY non-relay-faulted entity, not time-filtered by fromTime — it must match the
	// network's injected refuseRelayFor set (the completion denominator). A non-relay fault with a far-future
	// fromTime that never fires is still excluded from the count; a minor metrics nuance, not an outcome bug.
	const wiring: FaultWiring = { nonCooperating: [...nonRelayFrom.keys()], hasNonRelay: nonRelayFrom.size > 0 }
	if (linkFaults.length > 0) {
		wiring.linkCondition = (linkId, now) => resolveLinkFault(linkFaults, linkId, now)
	}
	if (refuseFrom.size > 0 || voteVoidFrom.size > 0) {
		wiring.resourceFor = (id) => faultResource(clock, refuseFrom.get(id), voteVoidFrom.get(id))
	}
	if (nonRelayFrom.size > 0) {
		wiring.refuseRelayFor = (id) => {
			const from = nonRelayFrom.get(id)
			return from !== undefined && faultActive(clock, from)
		}
	}
	return wiring
}

/**
 * Merge a {@link FaultWiring} into a base {@link ConsensusConfig} (the World's cooperative-for-all config),
 * mutating and returning it. The fault resource port is composed OVER the base so EVERY entity still gets a
 * resource — `InMemoryNetwork` falls back to cooperative ONLY when `resourceFor` is entirely absent, so a
 * merged port that answered `undefined` for a non-faulted entity would strand it with no resource. The
 * non-relayer predicate is OR'd over any base one (the World's base config has none).
 */
export function mergeFaultWiring(consensus: ConsensusConfig, wiring: FaultWiring): ConsensusConfig {
	if (wiring.resourceFor !== undefined) {
		const faultResourceFor = wiring.resourceFor
		const baseResourceFor = consensus.resourceFor
		consensus.resourceFor = (id) => faultResourceFor(id) ?? baseResourceFor?.(id) ?? cooperativeResource()
	}
	if (wiring.refuseRelayFor !== undefined) {
		const faultRefuse = wiring.refuseRelayFor
		const baseRefuse = consensus.refuseRelayFor
		consensus.refuseRelayFor = (id) => faultRefuse(id) || (baseRefuse?.(id) ?? false)
	}
	return consensus
}

/** Whether `clock` has reached a fault's effective-from time. The one gate every behaviour predicate reads. */
function faultActive(clock: VirtualClock, fromTime: number): boolean {
	return clock.now() >= fromTime
}

/**
 * The fault condition for `linkId` at `now`: `{ drop }` if any active drop fault targets it, else
 * `{ latencyMs }` if any active slow fault targets it, else `undefined` (no fault ⇒ the compiled base applies).
 * Drop beats slow, matching the harness's `composeFaultCondition` precedence. O(number of link faults).
 */
function resolveLinkFault(linkFaults: readonly CompiledLinkFault[], linkId: string, now: number): LinkCondition | undefined {
	let slow = false
	for (const fault of linkFaults) {
		if (now < fault.fromTime || !fault.links.has(linkId)) {
			continue
		}
		if (fault.drop) {
			return { drop: true }
		}
		slow = true
	}
	return slow ? { latencyMs: SLOW_LATENCY_MS } : undefined
}

/**
 * A clock-gated resource for a faulted entity, or `undefined` when it carries neither a `refuse` nor a
 * `vote-void` fault. Before `fromTime` the gate passes (promise / commit as cooperative); at/after it the gate
 * signs `NP` (refuse) or `NC` (vote-void). `promise` / `release` are the cooperative no-ops — they run only
 * when `shouldPromise` passed, so a refusal never leaves value held.
 */
function faultResource(
	clock: VirtualClock,
	refuseFrom: number | undefined,
	voteVoidFrom: number | undefined,
): TrxParticipantResource<LiftTerms, unknown> | undefined {
	if (refuseFrom === undefined && voteVoidFrom === undefined) {
		return undefined
	}
	const resource: TrxParticipantResource<LiftTerms, unknown> = { promise: () => {}, release: () => {} }
	if (refuseFrom !== undefined) {
		resource.shouldPromise = () => !faultActive(clock, refuseFrom)
	}
	if (voteVoidFrom !== undefined) {
		resource.shouldCommit = () => !faultActive(clock, voteVoidFrom)
	}
	return resource
}

/** The `InMemoryNetwork` cooperative default (`{ promise(){}, release(){} }`): holds nothing, votes commit. */
function cooperativeResource(): TrxParticipantResource<LiftTerms, unknown> {
	return { promise: () => {}, release: () => {} }
}

/** The discovery link ids of every tally `entity` is party to (its incident links). Read at install only. */
function incidentLinks(network: Network, entity: number): Set<string> {
	const links = new Set<string>()
	network.tallies.forEach((tally, index) => {
		if (tally.stock === entity || tally.foil === entity) {
			links.add(linkIdForTally(index))
		}
	})
	return links
}

/** Keep the earliest effective-from time for `key` in `map` (a later fault never postpones an earlier one). */
function keepEarliest(map: Map<number, number>, key: number, fromTime: number): void {
	const existing = map.get(key)
	map.set(key, existing === undefined ? fromTime : Math.min(existing, fromTime))
}

/** The entity id of an entity-targeted fault (guaranteed by the World's inject-time pairing check). */
function entityOf(fault: Fault): number {
	if ('entity' in fault.target) {
		return fault.target.entity
	}
	throw new Error(`fault ${fault.id} (${fault.kind}) requires an entity target, got a tally target`)
}

/** The tally index of a tally-targeted fault (guaranteed by the World's inject-time pairing check). */
function tallyOf(fault: Fault): number {
	if ('tally' in fault.target) {
		return fault.target.tally
	}
	throw new Error(`fault ${fault.id} (${fault.kind}) requires a tally target, got an entity target`)
}
