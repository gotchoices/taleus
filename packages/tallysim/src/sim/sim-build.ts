/**
 * The shared instantiate→build convenience. One wiring path the harness/voter/hostile tests, the discovery
 * sweep, the trace recorder and the World share, so a run and a test build the ports identically (byte-identity).
 * The `ConsensusConfig → ConsensusPorts` build lives behind the chosen entity's `instantiate`; this helper calls
 * it and feeds the result to {@link buildSimNetwork}.
 *
 * Classified **observer/setup** (it reads the whole-graph {@link Network} at setup and calls
 * `resolveEntity().instantiate`, both manager concerns).
 */

import type { OriginatorOptions, ParticipantOptions, TraceSink } from 'tallynet'
import type { Network } from '../model.js'
import type { ConditionsSpec } from './conditions.js'
import { messagePopulation, resolveEntity, type SimEntity } from './entity.js'
import { buildSimNetwork, type ConsensusConfig, type SimFaultWiring, type SimNetwork } from './harness.js'

/**
 * Build a {@link SimNetwork} the way a run does: instantiate the chosen entity's population from the (optional)
 * {@link ConsensusConfig} and feed its hooks + consensus ports to {@link buildSimNetwork}. The one wiring path
 * the harness/voter/hostile tests, the discovery sweep, the trace recorder and the World share, so a run and a
 * test build the ports identically (byte-identity). `entity` defaults to the registered default (the fast
 * stand-in). A caller that also books commits instead calls `entity.instantiate(...)` itself to read
 * `population.store` from the SAME instantiate (see `consensus-runner.ts`).
 */
// NOTE: `entity` is the 8th positional arg so the first 7 match the old buildSimNetwork order (a run or a test
// that names no entity gets the registered default). `sim-runner.ts` now passes it positionally when a scenario
// names a non-default entity (`resolveEntity(scenario.entity)`) — the one discovery-path caller that needs it.
// The World no longer calls buildSim at all: it inlines its own single `instantiate` + `buildSimNetwork` so it can
// capture the population's `store` + `buildPayload` from ONE instantiate (see `world/world.ts` discover()).
// The trailing-options-object refactor the earlier note floated is therefore deferred as a pure-cosmetic cleanup
// (a tripwire, not a task): do it only if a future caller must pass BOTH a non-default entity AND several of the
// middle positional args and the call reads badly.
export function buildSim(
	network: Network,
	conditions: ConditionsSpec,
	conditionsSeed: number,
	trace?: TraceSink,
	options?: Partial<OriginatorOptions & ParticipantOptions>,
	consensus?: ConsensusConfig,
	faults?: SimFaultWiring,
	entity: SimEntity = resolveEntity(),
): SimNetwork {
	// NOTE: instantiate also builds the population's TallyStore, which a discovery-only buildSim (no consensus)
	// discards — negligible for the fast entity (a Map over tallies). If the real entity (`real-entity.ts`)
	// backs the store with something expensive, split instantiate or make the store lazy so discovery-only sweeps
	// don't pay for a store they never read. The store-consuming path (consensus-runner) calls instantiate itself.
	const { hooks, consensusPorts } = messagePopulation(entity, { network, consensus })
	return buildSimNetwork(network, conditions, conditionsSeed, hooks, consensusPorts, trace, options, consensus?.recoveryGiveupMs, faults)
}
