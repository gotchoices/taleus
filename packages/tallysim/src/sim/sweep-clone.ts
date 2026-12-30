/**
 * The shared sweep "plumbing" for the two tally-network sweep runners that run over a {@link SimScenario} —
 * the discovery runner (`sim-runner.ts`) and the consensus runner (`consensus-runner.ts`). Both clone a base
 * scenario once per swept cell (so setting a varied leaf never touches the base) and both validate their sweep
 * spec the same way; those two steps live here, singly, instead of in a private copy in each runner.
 *
 * ── Why one clone for both runners ──────────────────────────────────────────────────────────────────────
 * The hazard this module closes: when {@link SimScenario} gains a field that needs cloning (as `consensus`
 * recently did), a contributor who updates only one runner's copy of the clone leaves the other silently
 * dropping that field for every cell of a sweep — a quiet determinism/correctness bug, not a compile error.
 *
 * {@link cloneSimScenario} clones **every** optional {@link SimScenario} field unconditionally. For the
 * discovery runner that is harmless and, for `entity`, a fix: `consensus`/`consensusSeed`/`trading` are absent
 * on its scenarios (and ignored by its `runOne` even if present), and copying `entity` means a discovery sweep
 * whose base set a non-default `entity` no longer silently reverts to the fast default for every cell (that
 * revert was a dormant latent divergence — harmless today only because real-entity discovery is byte-identical
 * to fast-entity discovery and no discovery spec sets `entity`). The consensus runner already cloned every
 * field, so for it this is its current behaviour verbatim.
 *
 * The per-field clone helpers (`cloneConditions`, `cloneConsensus`) stay module-private. The runners import
 * only {@link applyVary} and {@link validateSweepSpec} — their two entry points; {@link cloneSimScenario} is
 * exported as well, solely so `sweep-clone.test.ts` can exercise the clone directly (no runner imports it).
 *
 * NOTE: the oracle sweep runner (`runner.ts`) keeps its OWN third copy of this plumbing over the simpler
 * `ScenarioSpec` type (no conditions/consensus/entity/trading). It is a different type and lives one directory
 * up, so it is deliberately not folded in here.
 */

import { cloneNetworkSource, type ConsensusSpec, type ScenarioRuleSet, type SimScenario, type SimSweepSpec, type WorkloadSpec } from '../scenario.js'
import type { ConditionsSpec } from './conditions.js'
import { requireNonEmptyValues, setByPath, type VaryAssignment } from '../sweep-vary.js'

/** Clone the base scenario and set each cell's varied values; a materialised network stays by reference. */
export function applyVary(base: SimScenario, assignment: readonly VaryAssignment[]): SimScenario {
	const scenario = cloneSimScenario(base)
	for (const { path, value } of assignment) {
		setByPath(scenario, path, value)
	}
	return scenario
}

/**
 * A SimScenario clone deep enough to set varied leaves without touching the base. A materialised network is
 * kept BY REFERENCE (vary paths for a materialised base must target an allowed prefix, so setByPath throws
 * before it could reach into the shared network). Every optional field is cloned unconditionally — see the
 * module header on why that is correct for both runners.
 */
export function cloneSimScenario(scenario: SimScenario): SimScenario {
	const network = cloneNetworkSource(scenario.network)
	const workload: WorkloadSpec = {
		...scenario.workload,
		amount: { dist: scenario.workload.amount.dist, params: { ...scenario.workload.amount.params } },
		metrics: scenario.workload.metrics ? [...scenario.workload.metrics] : undefined,
	}
	const clone: SimScenario = { network, workload }
	if (scenario.conditions !== undefined) {
		clone.conditions = cloneConditions(scenario.conditions)
	}
	if (scenario.budget !== undefined) {
		clone.budget = { ...scenario.budget }
	}
	if (scenario.conditionsSeed !== undefined) {
		clone.conditionsSeed = scenario.conditionsSeed
	}
	if (scenario.consensus !== undefined) {
		clone.consensus = cloneConsensus(scenario.consensus)
	}
	if (scenario.consensusSeed !== undefined) {
		clone.consensusSeed = scenario.consensusSeed
	}
	if (scenario.entity !== undefined) {
		clone.entity = scenario.entity
	}
	if (scenario.medium !== undefined) {
		clone.medium = scenario.medium
	}
	if (scenario.trading !== undefined) {
		clone.trading = { ...scenario.trading, ...(scenario.trading.callDue ? { callDue: { ...scenario.trading.callDue } } : {}) }
	}
	return clone
}

/** Clone a conditions spec one level deep (its nested `latency` too), so a varied leaf is isolated. */
function cloneConditions(conditions: ConditionsSpec): ConditionsSpec {
	const clone: ConditionsSpec = { ...conditions }
	if (conditions.latency !== undefined) {
		clone.latency = { ...conditions.latency }
	}
	return clone
}

/**
 * Clone a consensus spec one level deep, plus its `consensusMethod` and `ruleSet` (and the rule set's `values`),
 * so a varied leaf (e.g. `consensus.refuserFraction`, `consensus.ruleSet.values.abandonNeed`) is isolated.
 */
function cloneConsensus(consensus: ConsensusSpec): ConsensusSpec {
	const clone: ConsensusSpec = { ...consensus }
	if (consensus.consensusMethod !== undefined) {
		clone.consensusMethod = { ...consensus.consensusMethod }
	}
	if (consensus.ruleSet !== undefined) {
		clone.ruleSet = cloneRuleSet(consensus.ruleSet)
	}
	return clone
}

/** Name-agnostic, so a misspelt name (read from JSON) survives the clone for the validator to report. */
function cloneRuleSet<R extends ScenarioRuleSet>(ruleSet: R): R {
	return ruleSet.values === undefined ? { ...ruleSet } : { ...ruleSet, values: { ...ruleSet.values } }
}

/**
 * Reject a malformed sweep spec fast. `allowedVaryPrefixes` are the vary-path prefixes a materialised-network
 * base may target (a materialised network is shared by reference across cells, so a path reaching outside
 * these would mutate the shared object). `label` prefixes the error messages.
 */
export function validateSweepSpec(spec: SimSweepSpec, opts: { label: string; allowedVaryPrefixes: readonly string[] }): void {
	if (!Array.isArray(spec.seeds) || spec.seeds.length === 0) {
		throw new Error(`${opts.label}: \`seeds\` must be a non-empty array`)
	}
	requireNonEmptyValues(spec.vary)
	if ('materialized' in spec.base.network) {
		const display = `${opts.allowedVaryPrefixes.join('/')}*`
		for (const dim of spec.vary) {
			if (!opts.allowedVaryPrefixes.some((prefix) => dim.path.startsWith(prefix))) {
				throw new Error(`${opts.label}: vary path "${dim.path}" must target ${display} for a materialized network`)
			}
		}
	}
}
