/**
 * The **capability gate**: the single source of truth for which {@link EntityCapability} a scenario (or a
 * World's injected faults) needs, and the up-front refusal when the chosen {@link SimEntity} cannot answer
 * one of them. Both sweep runners and the {@link import('./world.js').World} call it before any node is built,
 * so a fast stand-in that only does routing never silently produces wrong answers for a scenario that needs
 * real trading or bad actors (spec.md § *What is real*: an entity "declares which questions it can answer and
 * refuses a scenario that needs more rather than growing features to fit").
 *
 * This is **observer/setup** and platform-neutral: it reads only the plain-data {@link SimScenario} + the
 * entity's declared `capabilities` set, builds no nodes, and uses no Node globals. The scenario→capability
 * mapping lives HERE and nowhere else — the cross-check and fast-entity tickets assert against it rather than
 * re-deriving. See `docs/design.md` § The entity interface (Capability gate).
 *
 * NOTE: `deadbeat` now HAS a `SimScenario` knob — `consensus.deadbeatFraction` — so the scenario-derived
 * required set names it whenever that fraction is `> 0` (mapped below, to the `deadbeat` capability, NOT
 * `bad-actors`). `trading` now has a scenario field too — `scenario.trading` (the trading driver's block) —
 * but it deliberately does NOT trip the gate: no entity declares the `trading` capability, and the cooperative
 * trading economy runs on the fast entity, so the driver (`sim/trading-run.ts`) instead
 * asks the gate for `consensus-commit` via the `extra` parameter (knob `'trading'`). The `trading` capability
 * itself is reached only through the fault path (none maps to it yet) and the unit test's explicit reasons —
 * a future hostile-profile trading tier is where it would start gating. `bad-actors` and `voter-nomination`
 * DO have scenario knobs (below), and no entity declares any of these four — so a bad-actors, voter-nomination,
 * trading(-capability) or deadbeat scenario/fault is exactly what the gate refuses, until the record medium models
 * them.
 *
 * The medium is a capability too: `message-medium` (absent `medium`, or `'message'`) or `record-medium`. The fast
 * entity declares both; the real `taleus-core` entity declares `record-medium` only, so the gate refuses it any
 * message-medium scenario, naming `medium`.
 */

import type { EntityCapability, SimEntity } from '../sim/entity.js'
import type { Medium, SimScenario } from '../scenario.js'
import type { FaultKind } from './command.js'

/** One required capability and the scenario knob that needs it (carried through to the human-facing refusal). */
export interface RequiredCapability {
	/** The capability the scenario needs an entity to answer. */
	capability: EntityCapability
	/** The scenario knob (or fault) that required it — named verbatim in the refusal message. */
	knob: string
}

/**
 * The capabilities `scenario` needs, each tagged with the knob that requires it. The ONE place the
 * scenario→capability mapping lives. Order is stable (route-existence/capacity first, then the opt-in metrics,
 * then consensus, then conditions, then bad-actors, then deadbeat, then voter-nomination) so the refusal message
 * is deterministic.
 *
 * - **Always** (any payment/clearing workload): `route-existence` + `capacity` (knob `"workload"`).
 * - **discovery-reach / discovery-cost**: only when opted in via `workload.metrics` ids. No committed spec
 *   emits these today — they are the forward-compatible opt-in a future metrics ticket will produce — so the
 *   required set stays minimal and the pinned discovery sweeps are not spuriously refused.
 * - **consensus-commit**: when `scenario.consensus` is present (its presence is the "run consensus" switch;
 *   a discovery-only scenario must NOT require it).
 * - **settlement**: instead of consensus-commit when `consensus.path` is `'settlement'` (knob `consensus.path`)
 *   — the lifts run through TallyNet's `SettlementNode`, which only the fast entity declares.
 * - **record-medium**: in place of both when `medium` is `'record'` (knob `medium`) — search and settlement run
 *   as records on tallies (`sim/record-host.ts`), which both entities declare.
 * - **network-conditions**: when a scenario degrades nodes/links — `conditions.sleepingFraction`,
 *   `conditions.lateFraction`, or `conditions.dropFraction` `> 0`. Plain base `conditions.latency` alone does not.
 * - **bad-actors**: when `consensus` injects hostile behaviour — `refuserFraction`, `nonRelayerFraction`,
 *   `silentAfterPromiseFraction`, or `stackedVoters` `> 0`. (`stackedVoters` is the hostile discovery-time
 *   padding attack; a judgment call to include it here — the cross-check ticket can confirm or drop it.)
 * - **deadbeat**: when `consensus.deadbeatFraction` `> 0`. A deadbeat (promise-then-offline-until-past-deadline,
 *   then returns) is NOT a bad actor, so it maps to its own `deadbeat` capability, which no entity declares today.
 * - **voter-nomination**: when `consensus` nominates a non-self voter set (`voterNomination` present and ≠
 *   `'self'`) or overrides the default voting rule (a `consensusMethod` block present). The default self-vote
 *   (`'self'` / omitted, no `consensusMethod`) does NOT require it — that is the cooperative originator path.
 */
export function requiredCapabilityReasons(scenario: SimScenario): RequiredCapability[] {
	const reasons: RequiredCapability[] = [
		{ capability: 'route-existence', knob: 'workload' },
		{ capability: 'capacity', knob: 'workload' },
	]

	const metrics = scenario.workload.metrics
	if (metrics?.includes('discovery-reach')) {
		reasons.push({ capability: 'discovery-reach', knob: 'workload.metrics (discovery-reach)' })
	}
	if (metrics?.includes('discovery-cost')) {
		reasons.push({ capability: 'discovery-cost', knob: 'workload.metrics (discovery-cost)' })
	}

	if (scenario.medium === 'record') {
		// The record medium runs search and settlement itself: it needs neither message-medium capability.
		reasons.push({ capability: 'record-medium', knob: 'medium' })
	} else {
		reasons.push({ capability: 'message-medium', knob: 'medium' })
	}
	if (scenario.medium !== 'record' && scenario.consensus !== undefined) {
		reasons.push(
			scenario.consensus.path === 'settlement'
				? { capability: 'settlement', knob: 'consensus.path' }
				: { capability: 'consensus-commit', knob: 'consensus' },
		)
	}

	const conditions = scenario.conditions
	if (conditions !== undefined) {
		if ((conditions.sleepingFraction ?? 0) > 0) {
			reasons.push({ capability: 'network-conditions', knob: 'conditions.sleepingFraction' })
		}
		if ((conditions.lateFraction ?? 0) > 0) {
			reasons.push({ capability: 'network-conditions', knob: 'conditions.lateFraction' })
		}
		if ((conditions.dropFraction ?? 0) > 0) {
			reasons.push({ capability: 'network-conditions', knob: 'conditions.dropFraction' })
		}
	}

	const consensus = scenario.consensus
	if (consensus !== undefined) {
		if ((consensus.refuserFraction ?? 0) > 0) {
			reasons.push({ capability: 'bad-actors', knob: 'consensus.refuserFraction' })
		}
		if ((consensus.nonRelayerFraction ?? 0) > 0) {
			reasons.push({ capability: 'bad-actors', knob: 'consensus.nonRelayerFraction' })
		}
		if ((consensus.silentAfterPromiseFraction ?? 0) > 0) {
			reasons.push({ capability: 'bad-actors', knob: 'consensus.silentAfterPromiseFraction' })
		}
		if ((consensus.stackedVoters ?? 0) > 0) {
			reasons.push({ capability: 'bad-actors', knob: 'consensus.stackedVoters' })
		}
		// A deadbeat maps to its OWN capability, not `bad-actors`: it is a cooperative party offline until past the
		// deadline, needing the real recovery/carried-pledge path rather than a hostile resource port.
		if ((consensus.deadbeatFraction ?? 0) > 0) {
			reasons.push({ capability: 'deadbeat', knob: 'consensus.deadbeatFraction' })
		}
		if (consensus.voterNomination !== undefined && consensus.voterNomination !== 'self') {
			reasons.push({ capability: 'voter-nomination', knob: 'consensus.voterNomination' })
		}
		// NOTE: any `consensusMethod` block trips voter-nomination, even one spelling out tallynet's exact
		// default (distinct-voter at a plain majority) — the fast entity would run that, so this over-refuses
		// the redundant-default corner. Intentional: specifying a method at all signals intent to configure
		// voting. If a real caller ever needs the explicit-default path, compare against the default here.
		if (consensus.consensusMethod !== undefined) {
			reasons.push({ capability: 'voter-nomination', knob: 'consensus.consensusMethod' })
		}
	}

	return reasons
}

/** The required capability SET for `scenario` (derived from {@link requiredCapabilityReasons}). */
export function requiredCapabilities(scenario: SimScenario): Set<EntityCapability> {
	return new Set(requiredCapabilityReasons(scenario).map((r) => r.capability))
}

/**
 * The capabilities a World's injected `faults` need: `refuse`/`vote-void`/`non-relay` ⇒ `bad-actors`;
 * `offline`/`slow`/`cut-link`/`slow-link` ⇒ `network-conditions`. Keeps the World's fault path on the same
 * source of truth as the scenario path, and is where a future `deadbeat` fault kind would map in.
 */
export function capabilitiesForFaults(faults: readonly { kind: FaultKind }[]): RequiredCapability[] {
	return faults.map((fault) => ({ capability: capabilityForFaultKind(fault.kind), knob: `${fault.kind} fault` }))
}

/** Map one {@link FaultKind} to the capability it needs an entity to answer. */
function capabilityForFaultKind(kind: FaultKind): EntityCapability {
	switch (kind) {
		case 'refuse':
		case 'vote-void':
		case 'non-relay': {
			return 'bad-actors'
		}
		case 'offline':
		case 'slow':
		case 'cut-link':
		case 'slow-link': {
			return 'network-conditions'
		}
		// NOTE: no `deadbeat` fault KIND exists in `FaultKind` yet (the `consensus.deadbeatFraction` scenario knob
		// is the only surface this ticket adds). When a `deadbeat` fault kind lands, it maps HERE → `'deadbeat'`
		// (not `'bad-actors'`), mirroring the scenario-knob mapping in `requiredCapabilityReasons` above.
	}
}

/**
 * The required `reasons` that `entity` cannot satisfy on `medium` (its capability set there lacks them; a medium it
 * does not run on meets only nothing). Empty ⇒ runnable.
 */
export function missingCapabilities(entity: SimEntity, reasons: readonly RequiredCapability[], medium: Medium = 'message'): RequiredCapability[] {
	const on = entity.capabilities[medium]
	return reasons.filter((reason) => {
		if (reason.capability === 'message-medium') return entity.capabilities.message === undefined
		if (reason.capability === 'record-medium') return entity.capabilities.record === undefined
		return on !== undefined && !on.has(reason.capability)
	})
}

/**
 * The human-facing refusal message, or `undefined` when `missing` is empty. Groups the missing reasons by
 * capability and joins their knobs, so the message names ALL three of {entity, every missing capability, the
 * knob(s) that needed it} — not just the first.
 */
export function capabilityRefusal(entityName: string, missing: readonly RequiredCapability[]): string | undefined {
	if (missing.length === 0) {
		return undefined
	}
	// Group by capability, preserving first-seen order, collecting the distinct knobs that required each.
	const groups = new Map<EntityCapability, string[]>()
	for (const reason of missing) {
		const knobs = groups.get(reason.capability)
		if (knobs === undefined) {
			groups.set(reason.capability, [reason.knob])
		} else if (!knobs.includes(reason.knob)) {
			knobs.push(reason.knob)
		}
	}
	const clauses = [...groups.entries()].map(([capability, knobs]) => `"${capability}" (required by ${knobs.join(', ')})`)
	return `entity "${entityName}" cannot run this scenario — missing ${describeCount(groups.size)}: ${clauses.join('; ')}`
}

/** `1 capability` / `n capabilities`. */
function describeCount(n: number): string {
	return n === 1 ? '1 capability' : `${n} capabilities`
}

/**
 * The refusal message when `entity` cannot run `scenario` (optionally with `extra` reasons, e.g. a World's
 * faults), or `undefined` when runnable. The one composition of {reasons → gap → message}; both the throwing
 * front door ({@link assertScenarioRunnable}, for the sweep runners) and the World's `fail(...)` path use it.
 */
export function scenarioRefusal(entity: SimEntity, scenario: SimScenario, extra: readonly RequiredCapability[] = []): string | undefined {
	const reasons = [...requiredCapabilityReasons(scenario), ...extra]
	return capabilityRefusal(entity.name, missingCapabilities(entity, reasons, scenario.medium ?? 'message'))
}

/**
 * The throwing front door the sweep runners call: throw {@link scenarioRefusal} as an `Error` when `entity`
 * cannot run `scenario` (optionally with `extra` reasons, e.g. a World's faults). A no-op when runnable.
 */
export function assertScenarioRunnable(entity: SimEntity, scenario: SimScenario, extra: readonly RequiredCapability[] = []): void {
	const refusal = scenarioRefusal(entity, scenario, extra)
	if (refusal !== undefined) {
		throw new Error(refusal)
	}
}
