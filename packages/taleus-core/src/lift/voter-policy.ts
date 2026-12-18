/**
 * A Taleus node's **voter-set policy** — the per-node rules it applies when deciding whether to take
 * part in a lift, what voter it offers up, and how it ranks competing routes. It lets a node quietly
 * decline a thin or padded quorum instead of blindly going along with whatever set a search assembles.
 *
 * None of this is protocol. TallyNet settles a lift purely on verified signatures, the
 * strict-majority+threshold invariant, and the deadline — it will settle even a lone-voter set per the
 * method's threshold. "Refuse a thin set" and "refuse a set stacked with voters I don't recognise" are
 * HOST POLICY (principle 0 — "no global rules; each node decides"). This module expresses that policy
 * and produces the five host-policy seams TallyNet exposes, all wired default-accept until filled here:
 *
 *   - {@link VoterPolicy.acceptsProposal} — the promise-time gate ({@link TrxParticipantResource.acceptsProposal}):
 *     reads the record's voter set + rule set and refuses a set the node dislikes by returning `false`,
 *     which signs `NP` and voids the lift. Never throws.
 *   - {@link VoterPolicy.shouldCommit} — the voter's own vote gate ({@link TrxParticipantResource.shouldCommit}):
 *     default accept; a hook point for future per-edge checks.
 *   - {@link VoterPolicy.acceptsQuery} — the discovery-time mirror ({@link DiscoveryHooks.acceptsQuery}):
 *     a node that will later refuse a rule set declines the search up front rather than relay one it
 *     will not honour.
 *   - {@link VoterPolicy.negotiatePlan} — the return-trip hook ({@link DiscoveryHooks.negotiatePlan}):
 *     either folds in the `V`-only voters this node nominates, or drops a plan whose partial voter set
 *     it refuses (returns `undefined`).
 *   - {@link VoterPolicy.scorePlan} — the originator's route ranking ({@link ScorePlan}): a refused set
 *     scores `-Infinity` (dropped); otherwise it defers to TallyNet's {@link defaultScorePlan} (fewer
 *     voters, then shorter path).
 *
 * The rule-set half is delegated to {@link LiftRuleSetPolicy} (`contract-policy.ts`); the voter-set
 * half ({@link VoterPolicy.refusesVoterSet}) mirrors the simulator's proven `StackedVoterPolicy`
 * (`packages/tallysim/src/sim/consensus-resource.ts`).
 *
 * ── Keying note ────────────────────────────────────────────────────────────────────────────────────
 * Recognition is on `member.address.key`, but that key lives in two spaces: in a **discovery** plan it
 * is the node NAME; in a settled **consensus** record it is the member's ed25519 key. The caller
 * configures {@link VoterPolicyOptions.recognizedVoters} / {@link VoterPolicyOptions.nominate} in the
 * right space for the context the policy instance serves (the same split the simulator's
 * `memberEntity` resolver handles). One policy instance is therefore usually scoped to one of the two
 * contexts, not shared across both.
 */

import {
	defaultScorePlan,
	MemberTypes,
	type DependentMember,
	type Plan,
	type ResourceContext,
	type TrxParticipantResource,
	type UniQuery,
} from 'tallynet'

import { defaultLiftRuleSetPolicy, type LiftRuleSetPolicy } from './contract-policy.js'

/** How a node's voter-set policy is configured. Every field optional; the omitted defaults are the reference node's. */
export interface VoterPolicyOptions {
	/**
	 * The lift rule-set acceptance policy (the rule-set half of {@link VoterPolicy.acceptsProposal} and
	 * {@link VoterPolicy.acceptsQuery}). Default: {@link defaultLiftRuleSetPolicy} (accept the three
	 * rule sets tallynet ships a settlement driver for, resolved from the catalog).
	 */
	ruleSets?: LiftRuleSetPolicy
	/**
	 * The member keys this node recognises as trusted voters. A `V`-only referee (a voter off the money
	 * path) whose key is NOT here is "obscure"; too many obscure referees make a set "stacked" (see
	 * {@link VoterPolicy.refusesVoterSet}). Default: empty — every referee is obscure, so the default
	 * policy refuses any lift carrying one. Keyed in the space of the context this policy serves (node
	 * name in discovery, ed25519 key in a consensus record — see the module doc's keying note).
	 */
	recognizedVoters?: Iterable<string>
	/**
	 * How many obscure referees to tolerate before refusing the set. Default `0` (any obscure referee
	 * refuses). Raise it for a node willing to ride alongside a bounded number of unrecognised referees.
	 */
	obscureTolerance?: number
	/**
	 * The minimum number of voters (members whose `types` include `'V'`) the node insists on. Default `1`
	 * — a set with no voter can never settle, so the floor is one. The protocol permits a lone-voter set;
	 * a node that wants more consensus raises this (e.g. `2`), which is a pure policy choice, not a
	 * protocol rule.
	 */
	minVoters?: number
	/**
	 * The `V`-only voters this node nominates, folded into every plan it rides on the discovery return
	 * trip ({@link VoterPolicy.negotiatePlan}). Each should be voter-only (`types: ['V']`); a self-vote
	 * is NOT expressed here (that is the discovery `self` member coming out as `[P, V]`). Default: none.
	 */
	nominate?: DependentMember[]
}

/** A `V`-only member: a voter that is not also a participant — a referee that votes off the money path. */
function isReferee(member: DependentMember): boolean {
	return member.types.includes(MemberTypes.voter) && !member.types.includes(MemberTypes.participant)
}

/** The number of members whose `types` include `'V'` (participants that self-vote AND referees). */
function voterCount(members: DependentMember[]): number {
	return members.filter((member) => member.types.includes(MemberTypes.voter)).length
}

/**
 * A node's voter-set acceptance policy plus the five host-policy seams built from it. Construct one per
 * node (per context — see the module doc's keying note); the seams never throw.
 */
export class VoterPolicy {
	private readonly ruleSets: LiftRuleSetPolicy
	private readonly recognizedVoters: ReadonlySet<string>
	private readonly obscureTolerance: number
	private readonly minVoters: number
	private readonly nominate: readonly DependentMember[]

	constructor(options: VoterPolicyOptions = {}) {
		this.ruleSets = options.ruleSets ?? defaultLiftRuleSetPolicy()
		this.recognizedVoters = new Set(options.recognizedVoters ?? [])
		this.obscureTolerance = options.obscureTolerance ?? 0
		this.minVoters = options.minVoters ?? 1
		this.nominate = options.nominate ? [...options.nominate] : []
	}

	/**
	 * The count of **obscure referees** in `members`: `V`-only members whose key is not in
	 * {@link VoterPolicyOptions.recognizedVoters}.
	 */
	obscureRefereeCount(members: DependentMember[]): number {
		return members.filter((member) => isReferee(member) && !this.recognizedVoters.has(member.address.key)).length
	}

	/**
	 * Whether this node's policy refuses `members` as a voter set. A set is refused when it is **thin**
	 * (fewer than {@link VoterPolicyOptions.minVoters} voters) OR **stacked** (more than
	 * {@link VoterPolicyOptions.obscureTolerance} obscure referees). A lean, well-known set returns
	 * `false`. The single predicate behind both the promise-time gate ({@link acceptsProposal}) and the
	 * discovery-time hooks ({@link negotiatePlan}, {@link scorePlan}), so a node refuses the same sets at
	 * discovery time that it would later refuse at promise time.
	 */
	refusesVoterSet(members: DependentMember[]): boolean {
		return voterCount(members) < this.minVoters || this.obscureRefereeCount(members) > this.obscureTolerance
	}

	/**
	 * Promise-time proposal gate: accept this record's proposal parameters for OUR participation — its
	 * rule set + values AND its voter set, weighed together. `false` ⇒ the caller signs `NP` and the
	 * lift voids. Reads `ctx.record.ruleSet`/`ruleSetValues` (the rule-set half) and
	 * `ctx.record.topology.members` (the voter-set half). Never throws.
	 */
	acceptsProposal<TTerms, TPayload>(ctx: ResourceContext<TTerms, TPayload>): boolean {
		// NOTE: `method` and `ruleSet` are proposed independently until ticket 13.86 folds settlement
		// under the rule set — a proposer can today pair any method with any rule set, and this gate
		// judges each on its own. Harmless under lift containment (a node that dislikes the pairing
		// refuses and only its own lift voids), but revisit when 13.86 lands.
		return this.ruleSets.accepts(ctx.record.ruleSet, ctx.record.ruleSetValues).accepted && !this.refusesVoterSet(ctx.record.topology.members)
	}

	/**
	 * Voter vote gate: the node's own commit decision for a lift it already promised on. Default accept
	 * (`true`) — a hook point for future per-edge checks. The voter-set refusal happens earlier, at
	 * {@link acceptsProposal}; by commit time the node has already chosen to take part.
	 */
	shouldCommit(): boolean {
		return true
	}

	/**
	 * Discovery-time mirror of {@link acceptsProposal}: accept this search's proposal parameters before
	 * joining it. Reads `query.ruleSet`/`ruleSetValues` and runs the same pure `accepts(cid, values)` as
	 * the promise-time gate, so the two verdicts agree. `false` ⇒ the node answers
	 * no-plans/no-reentrance and the route through it dies. The voter set is not final at query time, so
	 * only the rule set is gated here — the voter-set refusal lands on the return trip
	 * ({@link negotiatePlan}) and at promise time.
	 */
	acceptsQuery<TTerms>(query: UniQuery<TTerms>): boolean {
		return this.ruleSets.accepts(query.ruleSet, query.ruleSetValues).accepted
	}

	/**
	 * Return-trip hook: given the partial voter set folded in so far (`plan.members`), either refuse the
	 * plan (return `undefined`, dropping just this one) when {@link refusesVoterSet} rejects it, or fold
	 * in the `V`-only voters this node nominates ({@link VoterPolicyOptions.nominate}). A plan with no
	 * nominations and an acceptable set passes through unchanged.
	 */
	negotiatePlan<TTerms, TPayload>(plan: Plan<TTerms, TPayload>): Plan<TTerms, TPayload> | undefined {
		// NOTE: refusal is judged on the INCOMING members, then nominees are appended without re-checking
		// the result — a node trusts the voter it itself nominates even though it is obscure to everyone
		// else. Two consequences, both dormant until `nominate` is actually used (default nominates nobody):
		// (1) a thin/stacked incoming set is dropped even when this node's nominee would have fixed it;
		// (2) nominees are appended without dedup, so if several nodes on a path nominate the same key (or
		// a nominee is already present) the record's voter set carries a duplicate member. Revisit both if
		// nomination gains a production consumer.
		if (this.refusesVoterSet(plan.members)) {
			return undefined
		}
		if (this.nominate.length === 0) {
			return plan
		}
		return { ...plan, members: [...plan.members, ...this.nominate] }
	}

	/**
	 * Originator route ranking (**higher is better**). A plan whose voter set this policy refuses scores
	 * `-Infinity` — the originator drops it entirely rather than drive a padded or thin route. Any other
	 * plan defers to TallyNet's {@link defaultScorePlan} (prefer fewer voters, then a shorter path), so a
	 * lean route outranks a heavier one without being dropped.
	 */
	scorePlan<TTerms, TPayload>(plan: Plan<TTerms, TPayload>, query: UniQuery<TTerms>): number {
		if (this.refusesVoterSet(plan.members)) {
			return Number.NEGATIVE_INFINITY
		}
		return defaultScorePlan(plan, query)
	}

	/**
	 * Build a {@link TrxParticipantResource} from a `base` holder (the value hold/release — e.g. the
	 * SEAM 3 no-op, since the authoritative hold is `LiftCommit.pledgeEdge`), layering this policy's
	 * {@link acceptsProposal} and {@link shouldCommit} on top. The spread keeps whatever `promise` /
	 * `release` / other hooks the base supplies; only the two policy gates are added.
	 */
	resource<TTerms, TPayload>(
		base: TrxParticipantResource<TTerms, TPayload>,
	): TrxParticipantResource<TTerms, TPayload> {
		return {
			...base,
			acceptsProposal: (ctx) => this.acceptsProposal(ctx),
			shouldCommit: () => this.shouldCommit(),
		}
	}
}

/** The reference node policy: the default contract policy, no recognised voters, tolerate no obscure referee, demand one voter, nominate nobody. */
export function defaultVoterPolicy(): VoterPolicy {
	return new VoterPolicy()
}
