/**
 * Lift-contract acceptance policy — the per-node rule for which written lift contract (named by its
 * Stroc content identifier, a CID) this node will take part in a lift under.
 *
 * TallyNet carries only a lift contract's CID, on the settled record (`TrxRecord.liftContract`) and on
 * the route query (`UniQuery.liftContract`); it never fetches or parses the document itself
 * (`packages/tallynet/docs/design.md` § Lift proposal and settlement — "Lift contract CID"). Whether to
 * take part under a given contract is pure host policy — principle 0, "no global rules; each node
 * decides" — so this module expresses that decision as a set of accepted CIDs plus a rule for the
 * no-contract case. Nothing here is a protocol constant: a node may accept several contracts, or refuse
 * one another node accepts.
 *
 * Consumed by (filled in `tallynet-agent-voter-settlement`, wired default-accept in
 * `tallynet-bind-engines`):
 *   - the promise-time gate `TrxParticipantResource.acceptsProposal` (reads `ctx.record.liftContract`)
 *     and its discovery-time mirror `DiscoveryHooks.acceptsQuery` (reads `query.liftContract`);
 *   - tally-settlement check (c), "the strand's host policy accepts the record's lift-contract CID"
 *     (design.md § Tally settlement verification — voters sign the record once).
 *
 * A refused CID must let the node decline **cleanly** — the gate returns `false`, the caller signs `NP`
 * and the lift voids — never throw. `accepts` is therefore a plain boolean predicate that never throws.
 */

/**
 * The default lift contract sereus.org publishes (`contracts/Lift_Contract.yaml`), by Stroc CID.
 *
 * PINNED to the committed document's computed CID. An edit to `Lift_Contract.yaml`'s own bytes moves
 * this CID directly; an edit to a clause it includes (`Lift_Settlement.yaml`, `Lift_Equivocation.yaml`)
 * moves the top CID only once the document is relinked to the clause's new CID, since the contract
 * embeds each clause by CID, not by content. The CID-parity test (`contract-policy.cid.test.ts`) covers
 * both: it recomputes the document CID and asserts it equals this constant, AND recomputes each clause
 * file's CID and asserts it matches the one the contract embeds — so either kind of drift (a moved top
 * CID, or a clause edited without a relink) fails the suite loudly rather than the node silently
 * rejecting every lift or publishing a stale include. To recompute by hand: `./draft.sh cid
 * Lift_Contract.yaml` from `contracts/`.
 */
export const DEFAULT_LIFT_CONTRACT_CID = 'baguqeerabogfgjptqivtths6vodssbwozfwdgtgznabbde57b3bsbqchiusa'

/** How a node's lift-contract policy is configured. Both fields optional; the omitted defaults are the reference node's. */
export interface LiftContractPolicyOptions {
	/**
	 * The CIDs this node will take part in a lift under. Defaults to `[DEFAULT_LIFT_CONTRACT_CID]`. A
	 * node may list several — e.g. a prior published version alongside the current one — or a different
	 * set entirely.
	 */
	accepted?: Iterable<string>
	/**
	 * Whether a lift that carries NO contract CID is accepted. Default `true`: accept, matching the
	 * protocol's current behaviour (`liftContract` is optional on both the record and the query, and a
	 * lift settles with or without one). Set `false` for a node that insists every lift it joins names a
	 * contract it recognises.
	 */
	acceptAbsent?: boolean
}

/**
 * A node's lift-contract acceptance policy: an accepted-CID set plus the no-contract decision.
 * `accepts(cid)` is the single gate both `acceptsProposal`/`acceptsQuery` and settlement check (c)
 * call. It never throws — an unrecognised CID returns `false`, so the caller declines cleanly (`NP`).
 */
export class LiftContractPolicy {
	private readonly accepted: ReadonlySet<string>
	private readonly acceptAbsent: boolean

	constructor(options: LiftContractPolicyOptions = {}) {
		this.accepted = new Set(options.accepted ?? [DEFAULT_LIFT_CONTRACT_CID])
		this.acceptAbsent = options.acceptAbsent ?? true
	}

	/**
	 * Whether this node takes part in a lift under `cid`. `undefined` means the lift named no contract
	 * (the field is omitted, never set to `undefined`, on the wire — DAG-CBOR rejects `undefined`); that
	 * case is decided by `acceptAbsent`. Any other value must be in the accepted set. Returns a plain
	 * boolean and never throws.
	 */
	accepts(cid: string | undefined): boolean {
		if (cid === undefined) {
			return this.acceptAbsent
		}
		return this.accepted.has(cid)
	}

	/** The accepted-CID set as a fresh array (for logging or display); mutating it does not affect the policy. */
	acceptedCids(): string[] {
		return [...this.accepted]
	}
}

/** The reference node policy: accept the default lift contract, and accept a lift that names none. */
export function defaultLiftContractPolicy(): LiftContractPolicy {
	return new LiftContractPolicy()
}
