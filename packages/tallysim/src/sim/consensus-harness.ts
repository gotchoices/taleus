/**
 * The consensus phase of the discovery+consensus simulation: take a settled discovery {@link QueryOutcome},
 * pick one found plan, drive the real `tallynet` sign-and-settle protocol over that exact route on the
 * virtual clock, read whether it committed / voided / stalled, and — on commit — move each tally's balance
 * along the route in the network model so the next query sees the changed capacity.
 *
 * It composes the pieces this ticket builds on: {@link selectPlan} (the originator's route preference),
 * {@link reconstructRoute} (invert the plan's anonymised nonces back to a concrete tally route — now the
 * manager/observer's booking helper, no longer the record builder), and `InMemoryNetwork.proceed` — the
 * node-driven mint the originator signs for itself. See `docs/design.md` § Consensus simulation.
 *
 * ── The node builds its own record (no god-view mint) ──────────────────────────────────────────────────
 * The originator **node** mints and signs its own lift record from the plan it chose, via `net.proceed`
 * (which calls the real `ConsensusNode.proceed`): the node mints the self-expiring transaction code off its
 * OWN per-node clock+random, folds the chosen `plan.members` into the record, signs its `P`, and pushes. The
 * harness no longer hands the node a finished record built from the whole graph (`buildLift` minted from
 * global adjacency; that path is gone from here). The two god-view stand-ins this harness still owns are
 * narrow and documented: picking the plan for the node (until a node-local scorer is wired) and, below,
 * stamping the chosen plan's contact points. The voter set is no longer a stand-in: it comes straight out of
 * discovery (the plan's `['V']` members), folded organically now that nodes self-vote and nominate referees.
 *
 * ── Two details that are easy to get wrong ─────────────────────────────────────────────────────────────
 * - **Members & voters.** A discovered plan's members are the route participants (`['P']`), origin-first, and
 *   its voters are the `['V']` members DISCOVERY folded in — the originator's own self-vote (wired per query in
 *   `consensus-runner.ts`), any self-voting route member, and any nominated referee. The harness reads the voter
 *   set straight off the plan; it no longer marks voters after discovery. So a default lift settles on the
 *   originator's own vote (a voter set of one). `mintRecord` throws on an empty voter set, so a plan that folded
 *   no voter is a misconfiguration. A circular lift lists the originator **once** in `members` though it sits on
 *   two links; `mintRecord`'s modular link formula resolves the ring regardless.
 * - **Contact points are a caller choice.** With `contactPoints`, the origin and every voter are stamped a
 *   `physical` dial address (in name space, before `net.proceed` translates to keys) so a member stranded by
 *   an interior non-relayer can pull the settled record from one of them. The origin is ALSO stamped (without
 *   `contactPoints`) when the plan carries an off-route `['V']` referee, whose vote rides no link and can only
 *   return over a contact point — matching the god-view `mintFromPlan`, which stamped the origin physical
 *   unconditionally for that reason. WITHOUT either, no member is physical, so a straight line cannot route
 *   around a refuser and the cut-off members stay `pending` — the behaviour the abandonment tests pin.
 *   `net.proceed`'s own translation adds NO originator contact, so this stamping is the only source of contact
 *   points on the node-driven path.
 * - **`pending` is now only the dead-voter outcome.** A lift stays `'pending'` only when a voter majority never
 *   hears the record: the sole/needed voter is cut off (a dropped push to it, a sleeping voter), so it never
 *   votes, and the one reachable member is a pure participant that never self-voids on an incomplete set. Its
 *   recovery loop backs off, abandons past its give-up ceiling, and the lift is surfaced as `'pending'` with
 *   credit still held, not thrown. This is distinct from an incomplete set whose voter IS reachable: that voter
 *   votes `NC` at its own deadline on the incomplete set (`castCommit`'s expired path), so the lift `'void'`s,
 *   not pends — the same way a late-but-*completing* lift self-voids once its completed set reaches the voter
 *   post-expiry. A split voter set that clears no threshold is also `'pending'`. A clean run leaves
 *   `net.deliveryErrors === []` even when a participant refuses (the engine catches it and signs `NP`) or a
 *   needed push is dropped.
 * - **Self-recovery (no manual pull).** The protocol's own deadline + recovery timers fire inside the single
 *   `net.clock.runUntilIdle()`: `VirtualClock.runUntilIdle` fires every live timer until the heap empties, so
 *   the deadline one-shot and the periodic recovery-loop ticks run there. A member an interior non-relayer cut
 *   off from the commit push still holds the record (it promised) but lacks the commit evidence, and its
 *   recovery loop pulls that evidence from a reachable contact point (`contactPoints`) or link-neighbour; a
 *   silent or split lift voids by its own deadline. So the simulator drives no pull itself —
 *   `tallynet-stalled-recovery` moved recovery into the protocol. The recovery counters a manual pass once
 *   returned are therefore gone from {@link LiftResult}; `consensus-metrics.ts` now derives them from the
 *   protocol's own `record-pulled` / `recovery-tick` trace events instead.
 */

import { DEFAULT_CONSENSUS_METHOD, defaultOriginatorOptions, MemberTypes, type ConsensusMethod, type DependentMember, type MemberType, type Plan, type UniQuery } from 'tallynet'
import { applyLiftToBalance } from '../capacity.js'
import type { Network } from '../model.js'
import type { QueryOutcome, QuerySpec, SimNetwork } from './harness.js'
import { entityName } from './naming.js'
import { type PlanPolicy, selectPlan } from './plan-select.js'
import { reconstructRoute } from './route.js'
import type { BuildPayload } from './entity.js'
import type { LiftTerms } from './terms.js'

const VOTER: MemberType = MemberTypes.voter

/** The settled result of driving one lift: the codes, the concrete route, the amount, and the outcome. */
export interface LiftResult {
	transactionCode: string
	sessionCode: string
	/** Entity ids the lift traversed, `[from, …, to]` (circular ⇒ `route[0] === route[last]`). */
	route: number[]
	/** The tally index of each hop, in order (`route.length − 1` entries). */
	tallyPath: number[]
	amount: number
	/** `commit` moved balances; `void` and `pending` left them unchanged. */
	outcome: 'commit' | 'void' | 'pending'
	/**
	 * Distinct route entities **not** in `options.nonCooperating` — the members that are allowed to reach
	 * commit. A non-relayer/silent node is excluded (it can never recover), so this is the honest denominator
	 * of the completion fraction.
	 */
	cooperatingMembers: number
	/** How many {@link LiftResult.cooperatingMembers} have `commit` outcome after settlement + recovery. */
	cooperatingCommitted: number
}

/** Tuning for {@link runLiftForOutcome}: plan policy, contact points, and the non-cooperating set. */
export interface RunLiftOptions {
	/** The originator's plan-selection policy (default `shortest`). */
	policy?: PlanPolicy
	/**
	 * Settle a **caller-chosen** plan by its discovery-order index instead of the policy's own pick. When set,
	 * `policy`/`wellKnown` are ignored and `outcome.plans[planIndex]` is driven. The caller must validate the
	 * index is in range before calling (the {@link World} does); an out-of-range index yields `undefined` here.
	 * Omitted ⇒ the policy chooses, byte-identical to the pre-existing callers (none pass `planIndex`).
	 */
	planIndex?: number
	/**
	 * Give the originator and every voter a `physical` contact point (a dial address every record-holder can
	 * reach), so a member the commit push could not reach can still pull the settled record from one of them.
	 * Default `false` (no contact points — only link-neighbours and existing physical members are reachable).
	 */
	contactPoints?: boolean
	/**
	 * Entity ids that never relay or serve the commit phase (the network's `refuseRelayFor` /
	 * `silentAfterPromiseFor` nodes). They are **excluded from the completion count**: a non-relayer serves no
	 * pull, so it can never recover and must not count as stranded. MUST match the network's injected set.
	 */
	nonCooperating?: number[]
	/** The well-known entity set for the `voter-aware` policy (passed to {@link selectPlan}). Default: none. */
	wellKnown?: Set<number>
	/**
	 * The {@link ConsensusMethod} this lift settles under, threaded onto `buildLift`. Omitted ⇒ `buildLift`'s
	 * own default (`DEFAULT_CONSENSUS_METHOD`, a plain strict-majority `1/2`), byte-identical to not passing it.
	 * A raised threshold (e.g. `2/3`) can leave a split voter set settling nowhere (`pending`).
	 */
	consensusMethod?: ConsensusMethod
	/**
	 * The lift code lifetime in ms → the deadline (the session + transaction code expiry minted by `buildLift`),
	 * and so the point its recovery loop anchors on. Omitted ⇒ `buildLift`'s own `600_000` default, byte-identical
	 * to not passing it. Must exceed the happy-path settle time but stay inside a stalled scenario's run budget,
	 * so a genuinely-stuck lift reaches its deadline and abandons well before the test timeout.
	 */
	ttlMs?: number
	/**
	 * Build the opaque mint payload the originator signs into its record. Supplied by the **real** entity (it
	 * returns the taleus-core `{ edges }` the shared strands finalize from); omitted ⇒ the harness mints its own
	 * placeholder `{ amount }`, byte-identical to the pre-existing fast path. The closure is the entity's, so the
	 * taleus-core types stay out of this neutral module (the payload is typed `unknown` here).
	 */
	buildPayload?: BuildPayload
}

/**
 * Pick a plan from `outcome`, drive its lift to settlement, and return the {@link LiftResult} (or `undefined`
 * when the query found no plan — the consensus phase is skipped). This **reads** `network.tallies` to
 * reconstruct the concrete route from the plan's anonymised nonces, but no longer mutates any balance: a
 * committed lift is booked per-node by the caller (the consensus runner books the endpoint ledgers and
 * projects the changed capacity; see `sim/ledger.ts`), so this harness drives the protocol and reports the
 * outcome only. The `sim` must have been built from `network` with consensus enabled
 * (`buildSim(network, …, { identitySeed })`, or `buildSimNetwork` with the entity's `consensusPorts`).
 */
export async function runLiftForOutcome(
	sim: SimNetwork,
	network: Network,
	outcome: QueryOutcome,
	q: QuerySpec,
	options?: RunLiftOptions,
): Promise<LiftResult | undefined> {
	const plan = options?.planIndex !== undefined ? outcome.plans[options.planIndex] : selectPlan(outcome.plans, options?.policy ?? 'shortest', options?.wellKnown)
	if (!plan) {
		return undefined
	}
	const { tallyPath, route } = reconstructRoute(network, outcome.sessionCode, q.from, plan)
	const net = sim.net

	// The voter set is whatever DISCOVERY folded into the plan — its `['V']` members: the originator's own
	// self-vote (wired per query in `consensus-runner.ts`), any self-voting route member, and any nominated
	// referee. The harness no longer marks voters after the fact; `mintRecord` throws on an empty voter set, so a
	// plan that folded no voter is a misconfiguration (the sweep always self-votes the originator).
	const originName = entityName(route[0])
	const voterNames = new Set(plan.members.filter((member) => member.types.includes(VOTER)).map((member) => member.address.key))
	const contactPoints = options?.contactPoints ?? false
	// Contact points are orthogonal to who votes. With `contactPoints`, stamp the origin + every voter a
	// `physical` dial address so a member stranded by an interior non-relayer can pull the settled record from one
	// of them. The origin is ALSO stamped when the plan carries an off-route `['V']` referee, whose vote rides no
	// lift link and can only return to the originator over a contact point — mirroring the god-view `mintFromPlan`,
	// which stamped the originator physical unconditionally for exactly this reason. The referee-free abandonment
	// tests (`contactPoints: false`, no referee) keep an unreachable originator, so their stranded members stay
	// pending. The members stay NAME-keyed (`net.proceed` translates to keys); an already-`physical` member (e.g.
	// a nominated referee) is left untouched.
	const hasReferee = plan.members.some((m) => m.types.includes(VOTER) && !m.types.includes(MemberTypes.participant))
	const originContact = contactPoints || hasReferee
	const planToDrive: Plan<LiftTerms, unknown> = {
		...plan,
		members: plan.members.map((member) => stampContact(member, originName, voterNames, originContact, contactPoints)),
	}

	// Reconstruct the originator's query: `net.proceed`/`mintRecord` read only `sessionCode`, `method` and
	// `ruleSet`/`ruleSetValues` off it; the target/intents/maxDepth round-trip the discovery shape for realism.
	const query: UniQuery<LiftTerms> = {
		target: { address: { key: entityName(q.to) } },
		sessionCode: outcome.sessionCode,
		intents: { L: { capFwd: 0, capBack: 0, amount: q.amount } },
		maxDepth: q.depth,
		// Omitted ⇒ DEFAULT_CONSENSUS_METHOD (1/2); a raised threshold can leave a split voter set pending.
		method: options?.consensusMethod ?? DEFAULT_CONSENSUS_METHOD,
		// The zero-config rule-set pair (payee-decides, {}): the sim proposes no rule-set variation yet.
		ruleSet: defaultOriginatorOptions.ruleSet,
		ruleSetValues: defaultOriginatorOptions.ruleSetValues,
	}

	// The originator NODE mints + signs its own record (self-expiring code off its own clock+random) and pushes.
	// The one drive to idle then fires EVERY live timer — the protocol's own deadline one-shot and its periodic
	// recovery-loop ticks included — so the protocol self-recovers here: a member an interior non-relayer cut
	// off from the commit push pulls the evidence from a reachable contact point/link-neighbour on its recovery
	// loop, and a silent or split lift voids by its own deadline. The simulator drives no pull of its own.
	// The payload rides UNHASHED into the record (opaque to tallynet). The real entity supplies the taleus-core
	// `{ edges }` its strands finalize from; without a builder the harness mints its placeholder (the fast path).
	const payload =
		options?.buildPayload?.({ route, tallyPath, sessionCode: outcome.sessionCode, amount: q.amount, network }) ?? { amount: String(q.amount) }
	const record = await net.proceed(originName, query, planToDrive, payload, options?.ttlMs !== undefined ? { ttlMs: options.ttlMs } : undefined)
	await net.clock.runUntilIdle()
	const transactionCode = record.transactionCode

	// Read the settlement off the originator. The money-move is NOT done here any more: on a commit the
	// consensus runner books each hop into the two endpoints' own ledgers (gated on both endpoints
	// committing) and projects the changed capacity back into discovery — this harness only reports.
	const settled = await net.consensusNode(originName).outcome(transactionCode)
	// The principle-3 completion count: of the cooperating members (those not cut out as non-relayers/silent,
	// which can never recover), how many actually reached commit — the honest completion numerator. The
	// `nonCooperating` set is the network's injected non-relayer/silent set, excluded from the denominator.
	const nonCooperating = options?.nonCooperating ?? []
	const { members: cooperatingMembers, committed: cooperatingCommitted } = await countCommitted(net, route, transactionCode, nonCooperating)
	return {
		transactionCode,
		sessionCode: outcome.sessionCode,
		route,
		tallyPath,
		amount: q.amount,
		outcome: settled,
		cooperatingMembers,
		cooperatingCommitted,
	}
}

/**
 * The distinct route entities that are allowed to reach commit: each entity on `route` once (a circular
 * route's repeated origin deduped), minus the `nonCooperating` set (non-relayers / silent nodes, which can
 * never recover). The one place this member set is derived — the honest denominator of the completion count.
 */
function cooperatingRoute(route: number[], nonCooperating: number[]): number[] {
	const nonCoop = new Set(nonCooperating)
	return [...new Set(route)].filter((entity) => !nonCoop.has(entity))
}

/**
 * Count the cooperating members (see {@link cooperatingRoute}) and how many of them read `commit` for
 * `transactionCode`. Used once at the end of a lift to fill {@link LiftResult.cooperatingMembers} /
 * {@link LiftResult.cooperatingCommitted} — the numerator and denominator of the completion fraction.
 */
async function countCommitted(
	net: SimNetwork['net'],
	route: number[],
	transactionCode: string,
	nonCooperating: number[],
): Promise<{ members: number; committed: number }> {
	const members = cooperatingRoute(route, nonCooperating)
	let committed = 0
	for (const entity of members) {
		if ((await net.consensusNode(entityName(entity)).outcome(transactionCode)) === 'commit') {
			committed++
		}
	}
	return { members: members.length, committed }
}

/**
 * Stamp one NAME-keyed plan member a `physical` dial address for the node-driven mint, when it lacks one and is
 * either the origin with `originContact` or a voter with `voterContact` (`voterNames` are the plan's `['V']`
 * members, by node name). Voter roles are NOT touched here — the voter set comes from discovery, not a post-hoc
 * mark; this helper is contact-point stamping only. Returns the member unchanged (same reference) when nothing
 * applies, and a shallow copy otherwise. An already-`physical` member (e.g. a nominated referee, which carries
 * its own dial address) rides through untouched. The keys are still names here — `net.proceed` translates them.
 */
function stampContact(
	member: DependentMember,
	originName: string,
	voterNames: Set<string>,
	originContact: boolean,
	voterContact: boolean,
): DependentMember {
	const isOrigin = member.address.key === originName
	const isVoter = voterNames.has(member.address.key)
	const wantPhysical = (isOrigin && originContact) || (isVoter && voterContact)
	if (!wantPhysical || member.physical) {
		return member
	}
	return { ...member, physical: `dial:${member.address.key}` }
}

/**
 * Move each hop's tally balance for a committed lift: value flows `route[i] → route[i+1]` across tally
 * `tallyPath[i]`. The payer `route[i]` is the tally's stock or foil; `applyLiftToBalance` moves the balance
 * accordingly. Asserts the payer is actually an endpoint of the tally and that the balance stays within
 * `[-foilCreditLimit, stockCreditLimit]` after each hop — a violation is a route-reconstruction or
 * direction bug (discovery already guaranteed enough capacity for a single lift over the found route).
 *
 * Exported so a **hand-driven** lift (one that cannot go through {@link runLiftForOutcome} — e.g. the
 * network-split/rejoin scenario in `voter-harness.test.ts`, which flips a link mid-drive) can apply the same
 * on-commit money-move once its route has fully converged, rather than copying the arithmetic.
 */
export function settleRoute(network: Network, route: number[], tallyPath: number[], amount: number): void {
	for (let i = 0; i < tallyPath.length; i++) {
		const payer = route[i]
		const tally = network.tallies[tallyPath[i]]
		if (tally.stock !== payer && tally.foil !== payer) {
			throw new Error(`settleRoute: hop ${i} payer ${payer} is neither stock nor foil of tally ${tallyPath[i]}`)
		}
		applyLiftToBalance(tally, tally.stock === payer, amount)
		if (tally.balance < -tally.foilCreditLimit || tally.balance > tally.stockCreditLimit) {
			throw new Error(
				`settleRoute: tally ${tallyPath[i]} balance ${tally.balance} out of bounds ` +
					`[${-tally.foilCreditLimit}, ${tally.stockCreditLimit}] after hop ${i}`,
			)
		}
	}
}
