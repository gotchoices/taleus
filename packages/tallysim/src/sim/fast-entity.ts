/**
 * The **fast entity**: today's simulated stand-in behind the {@link SimEntity} interface. It owns the
 * discovery/consensus **port construction** ({@link consensusHooks} / {@link consensusPorts}, lifted out of
 * `harness.ts` and now module-private, invoked only by {@link instantiate}) and assembles them plus the
 * {@link TallyStore} at {@link instantiate}. It is observer/setup:
 * the factory reads the whole-graph `Network` at setup; its ports delegate to the node-runtime producers
 * (`terms.ts`'s `makeCapacityHooks`, `identity.ts`'s `signerForSeed`), never inlining a node decision.
 *
 * `tallysim-fast-entity` has now reshaped it into the deliberately-dumbed-down stand-in: its declared capability
 * set is trimmed (it no longer claims `bad-actors` or `voter-nomination`) and its tally store books only
 * fully-cooperative commits (`ledger.ts`'s `bookInto` throws loudly on a partial). The hostile / voter port
 * wiring below stays — the hand-driven protocol-defence tests god-mint those records through `buildSimNetwork`,
 * bypassing the capability gate — but the gate now refuses any scenario or fault that needs those capabilities on
 * the fast entity, deferring it to the real `taleus-core` entity (`real-entity.ts`).
 */

import type { DiscoveryHooks } from 'tallynet'
import type { Network } from '../model.js'
import { signerForSeed, simVerifier } from './identity.js'
import { buildTallyStore } from './ledger.js'
import { entityId } from './naming.js'
import { fastRecordPopulation } from './record-fast.js'
import { makeCapacityHooks, type LiftTerms } from './terms.js'
import type { ConsensusConfig } from './harness.js'
import type { ConsensusPorts, EntityCapability, EntityPopulation, EntitySetup, SimEntity } from './entity.js'

/**
 * The discovery hooks for the harness. Without a `negotiatePlanFor` gate (the common case) this is the single
 * shared {@link makeCapacityHooks} object — byte-for-byte what the harness passed before consensus existed, so
 * the pinned discovery sweep never moves. When at least one node supplies a gate it becomes a per-node factory.
 */
function consensusHooks(
	consensus: ConsensusConfig | undefined,
): DiscoveryHooks<LiftTerms, unknown> | ((nodeId: string) => DiscoveryHooks<LiftTerms, unknown>) {
	const base = makeCapacityHooks()
	const negotiatePlanFor = consensus?.negotiatePlanFor
	if (!negotiatePlanFor) {
		return base
	}
	return (name: string) => {
		const negotiatePlan = negotiatePlanFor(entityId(name))
		return negotiatePlan ? { ...base, negotiatePlan } : base
	}
}

/**
 * The harness ports that turn consensus on, or `{}` when `consensus` is omitted. `signerFor` + `verifier`
 * switch {@link InMemoryNetwork} from discovery-only to consensus; the entity-id-keyed ports are each adapted to
 * the node-name key the harness calls with. Byte-for-byte the harness's old private helper.
 */
function consensusPorts(consensus: ConsensusConfig | undefined): ConsensusPorts | Record<string, never> {
	if (!consensus) {
		return {}
	}
	const { resourceFor, scorePlanFor, nomineesFor, selfVotesFor, refuseRelayFor, silentAfterPromiseFor } = consensus
	return {
		signerFor: signerForSeed(consensus.identitySeed),
		verifier: simVerifier,
		...(resourceFor ? { resourceFor: (name: string) => resourceFor(entityId(name)) } : {}),
		...(scorePlanFor ? { scorePlanFor: (name: string) => scorePlanFor(entityId(name)) } : {}),
		...(nomineesFor ? { nomineesFor: (name: string) => nomineesFor(entityId(name)) } : {}),
		...(selfVotesFor ? { selfVotes: (name: string) => selfVotesFor(entityId(name)) } : {}),
		...(refuseRelayFor ? { refuseRelay: (name: string) => refuseRelayFor(entityId(name)) } : {}),
		...(silentAfterPromiseFor ? { silentAfterPromise: (name: string) => silentAfterPromiseFor(entityId(name)) } : {}),
	}
}

/**
 * The fast stand-in. Its capability set is only what it can honestly answer: routing, capacity, the discovery
 * metrics, cooperative consensus-commit, network-conditions degradation, and `settlement` (the settlement host
 * drives TallyNet's `SettlementNode` over this entity's discovery hooks and keeps its own tally store; the real
 * entity's booking reads legacy records, so only this one declares it). It does NOT declare `bad-actors`
 * (hostile resource ports), `voter-nomination` (nominated / non-default voter policy), `deadbeat` (needs the
 * real recovery loop) or `trading` (the long-run balance model) — the capability gate refuses any scenario or
 * fault that needs one, deferring it to the real entity (`real-entity.ts`).
 */
export const fastEntity: SimEntity = {
	name: 'fast',
	capabilities: new Set<EntityCapability>([
		'route-existence',
		'capacity',
		'discovery-reach',
		'discovery-cost',
		'consensus-commit',
		'network-conditions',
		'settlement',
		'record-medium',
		'message-medium',
	]),
	instantiate(setup: EntitySetup): EntityPopulation {
		// Annotated to document (and to the isolation guard, anchor) that the factory reads the whole graph at setup.
		const network: Network = setup.network
		return {
			hooks: consensusHooks(setup.consensus),
			consensusPorts: setup.consensus ? consensusPorts(setup.consensus) : undefined,
			store: buildTallyStore(network),
		}
	},
	records: (setup) => Promise.resolve(fastRecordPopulation(setup)),
}
