/**
 * Who the network **recognises**, derived purely from structure — the first input the simulator's
 * voter-model policy needs. A payer that prefers (or demands) well-known voters first has to be able to
 * say which nodes are well-known; this module answers that, plus builds the referee nominations a run
 * wires onto the discovery harness.
 *
 * ── "Well-known" = high-degree hub (a deliberate choice) ───────────────────────────────────────────
 * There is no "well-known" flag in the {@link Network} model, and we do not add one: baking a flag into
 * the model would ripple through serialisation and perturb the pinned, byte-identical discovery sweep.
 * Instead "well-known" is **measured from the graph**: the highest-degree nodes are the ones the rest of
 * the network is most likely to recognise, so {@link wellKnownEntities} returns the top fraction of
 * entities by degree. This keeps the model untouched, stays fully deterministic (ties broken by lower
 * id), and makes "trusted voter" an observable property (a hub) rather than an injected label. If an
 * experiment ever needs *explicit* marking, that is a separate model change.
 *
 * {@link wellKnownEntities} and {@link highestDegreeEntity} are **pure degree math** (network + fraction/set
 * in, data out) — the one home for the "ties → lower id" determinism. They run at **world setup**:
 * `trustedVotersForNetwork` (in `scenario.ts`) calls them once per run to build each node's trusted-voter
 * list, which the consensus wiring then hands to each node. {@link makeNomineesFor} builds the per-node
 * **runtime** nomination from a pre-resolved hub accessor — it never reads the graph, so a node's nomination
 * is a node-local decision (docs/design.md § Node / manager boundary), not a payment-time whole-graph lookup.
 */

import type { RefereeNomination } from 'tallynet/testing'
import type { Network } from '../model.js'
import { degreeSequence } from '../structure.js'
import { entityName } from './naming.js'

/**
 * The `round(fraction · entityCount)` highest-degree entities, as a `Set` of entity ids. Degree is the
 * count of incident tally endpoints ({@link degreeSequence}); ties are broken by **lower id**, so the
 * set is deterministic for a given network. `fraction ≤ 0` (or a network with no entities) ⇒ the empty
 * set; `fraction ≥ 1` ⇒ every entity. The count is rounded (`round`, not floor/ceil), so e.g. a
 * fraction of `0.4` over `5` entities marks exactly the top `2`.
 */
export function wellKnownEntities(network: Network, fraction: number): Set<number> {
	const count = Math.round(fraction * network.entityCount)
	if (count <= 0) {
		return new Set()
	}
	const degrees = degreeSequence(network)
	const ranked = degrees.map((degree, id) => ({ degree, id }))
	// Highest degree first; a degree tie keeps the lower id first (stable, id-ordered tiebreak).
	ranked.sort((a, b) => b.degree - a.degree || a.id - b.id)
	return new Set(ranked.slice(0, count).map((entry) => entry.id))
}

/**
 * The highest-degree entity among `candidates` (ties → lowest id), or `undefined` when the set is empty. The
 * hub-ranking primitive: a **world-setup** read of the graph's degree, called by `trustedVotersForNetwork`
 * (`scenario.ts`) to resolve the one hub a node nominates. Exported so the degree math (and its tie-break)
 * stays in this one module rather than being re-derived at the setup site.
 */
export function highestDegreeEntity(network: Network, candidates: Set<number>): number | undefined {
	if (candidates.size === 0) {
		return undefined
	}
	const degrees = degreeSequence(network)
	// Iterate ids ascending so a strict `>` keeps the lowest id on a degree tie (Set order is insertion,
	// not sorted, so it cannot be relied on for the tiebreak).
	const ids = [...candidates].sort((a, b) => a - b)
	let best = ids[0]
	for (const id of ids) {
		if ((degrees[id] ?? 0) > (degrees[best] ?? 0)) {
			best = id
		}
	}
	return best
}

/**
 * Which voter a participant nominates as a referee:
 *
 * - `self` — the participant votes its **own** leg. This is NOT a referee nomination: a node votes for itself
 *   through the `selfVotes` setup knob (its own member comes out of discovery as `[P,V]`), so the `self` policy
 *   nominates nobody. The voter-set-of-one default is wired this way (per query, in `consensus-runner.ts`).
 * - `well-known` — every participant nominates the one **most well-known hub** in `wellKnown` (highest
 *   degree, ties → lowest id): a single trusted third-party voter the whole route recognises.
 */
export type NominationPolicy = 'self' | 'well-known'

/**
 * Build the per-node **runtime** nomination `nomineesFor(entityId) => RefereeNomination[]` the consensus
 * wiring hands the harness (which adapts the entity-id key to the harness's node-name key). The output is
 * `tallynet`'s {@link RefereeNomination} shape, keyed by node **name** (`entityName(id)`), so a nominee folds
 * into a discovered plan as a `V` member exactly as a real participant nominating a referee would.
 *
 * It takes `hubFor`, a **pre-resolved** per-node hub accessor (built at world setup by
 * `trustedVotersForNetwork`), rather than the graph itself — so the returned closure never reads the global
 * `Network` at runtime: a node's nomination is a node-local decision. Returns a fresh array per call.
 *
 * - `self` ⇒ `() => []` (no referee; the node self-votes via the `selfVotes` knob, not via nomination). `hubFor`
 *   is ignored.
 * - `well-known` ⇒ node `id` nominates the one hub `hubFor(id)` names (its own set's highest-degree entity);
 *   when that node's trusted set is empty `hubFor(id)` is `undefined`, so it nominates **nobody** (`[]`).
 *
 * `physical` is left to the harness default (a nominee gets a dial address so its vote can return), which
 * a `well-known` referee off the money path needs.
 */
export function makeNomineesFor(
	hubFor: (entityId: number) => number | undefined,
	policy: NominationPolicy,
): (entityId: number) => RefereeNomination[] {
	// NOTE: a node's own self-vote is canonically the `selfVotes` setup knob, which makes the node's own member
	// come out of discovery as `[P,V]` (wired per query in `consensus-runner.ts`). So `self` nominates NOBODY
	// here (`() => []`): self-voting is that knob's job, not a referee nomination. `well-known` nominates a
	// high-degree hub as a `[V]` referee: OFF the route it folds as its own separate `[V]` member; ON the route
	// `prependMatch` unions it to one `[P,V]` member (the on-path composition gap is closed), so the vote is
	// dropped neither way. When the hub IS the nominating node (an on-route hub nominating ITSELF), that is a
	// self-nomination `prependMatch` now folds into the hub's own `[P,V]` member. And when a node nominates an
	// on-route hub that sits EARLIER on the route than itself — most notably the originator/payer, which every
	// node nominates when the payer is the busiest hub — `prependMatch` folds that upstream hub into its own
	// `[P,V]` member too (the hub prepends itself last and absorbs the earlier stray copy). All three cases
	// yield ONE member, never a duplicate (the bug `tallynet`'s NoDuplicateMembers used to throw on). An
	// off-route hub still makes the cleanest third-party voter.
	switch (policy) {
		case 'self': {
			return () => []
		}
		case 'well-known': {
			// hubFor is resolved from the node's OWN trusted set at setup, so this reads a captured id, not the graph.
			return (id) => {
				const hub = hubFor(id)
				return hub === undefined ? [] : [{ name: entityName(hub) }]
			}
		}
		default: {
			// Exhaustiveness guard: a new NominationPolicy value must add its own case here.
			throw new Error(`makeNomineesFor: unknown nomination policy ${String(policy)}`)
		}
	}
}
