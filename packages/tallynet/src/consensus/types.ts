/**
 * The consensus data model: the promise/commit transaction record every node merges by union and
 * pushes toward settlement, plus the signature shape that carries a party's vote on it. Ported from
 * ChipNet's `transaction/record.ts` and `signature`, with the corrections docs/design.md
 * § Protocol design (Consensus) and docs/chipnet-review.md § Transaction module defects call for.
 *
 * This ticket builds the record, the signed preimage, the sign/verify helpers and the store. It does
 * **not** build the merge/advance/push state machine — that is `tallynet-consensus-participant`.
 *
 * Member and address types are **reused** from discovery (`../discovery/types.js`), not redefined: a
 * transaction-time route is the same membership model the search produced. Only the consensus-specific
 * shapes are new here.
 *
 * Nothing here carries a live promise, a function, or an explicit `undefined`-valued key: every record
 * must round-trip through JSON and through TallyNet's DAG-CBOR `canonicalEncode` so a durable (SQL)
 * store can persist it and so the digest is a safe preimage. Follow the discovery store's "omit, don't
 * undefine" discipline — leave an optional field absent, never set it to `undefined`.
 */

import type { ConsensusMethod, DependentMember } from '../discovery/types.js'
import type { ParamValue } from '../ruleset/model.js'

/**
 * The kind of a signature. A **promise** (`P`) / **no-promise** (`NP`) is cast by a participant; a
 * **commit** (`C`) / **no-commit** i.e. void (`NC`) is cast by a voter. The kind is bound INTO the
 * signed preimage (see `digest.ts`), so a signature cannot be relabelled from one kind to another
 * without failing verification — the fix for ChipNet's type-substitution hole.
 */
export type SignatureType = 'P' | 'NP' | 'C' | 'NC'

/** The signature-type constants, so call sites read `SignatureTypes.promise` rather than a bare `'P'`. */
export const SignatureTypes = { promise: 'P', noPromise: 'NP', commit: 'C', noCommit: 'NC' } as const satisfies Record<string, SignatureType>

/**
 * The consensus signature face a rule-set fact kind maps to, or `null` for a chit/lift fact. This is the
 * one branch the chit-proof **authentic** layer takes (`docs/lift-rules.md` § Validity): a fact
 * authenticates via the EXISTING record preimage {@link recordDigest} under this face iff
 * `consensusFace(fact.kind) !== null`, and via the new {@link chitFactDigest} otherwise.
 *
 * The four consensus-face facts are the vote itself (`docs/rule-language.md` § 3 Facts):
 *
 *   `promise` → `P`, `refuse` → `NP`, `vote.commit` → `C`, `vote.void` → `NC`
 *
 * So a chit's proof that cites these facts carries the *same bytes the consensus vote already signed* —
 * e.g. a `reverse(e)` whose proof is "the payee double-signed the vote" is literally the payee's `C` and
 * `NC` consensus signatures, the two faces the equivocation-proof path already retains
 * (`participant.ts` `retainEquivocationProof`). Every other fact a licence can authorise (`release`,
 * `reverse`, `reassert`, `abandon`, `convene`, `seal`, `link`, `secede`, `receipt`, `expired`, `timeout`,
 * `override`, `closed`, …) has no consensus face and is signed over `chitFactDigest`.
 */
export function consensusFace(kind: string): SignatureType | null {
	switch (kind) {
		case 'promise':
			return 'P'
		case 'refuse':
			return 'NP'
		case 'vote.commit':
			return 'C'
		case 'vote.void':
			return 'NC'
		default:
			return null
	}
}

/**
 * One signature on a record.
 *
 * - `address` is the signer's key, base64url-encoded — it equals a topology member's `address.key`.
 * - `value` is the base64url signature bytes over the canonical preimage (see {@link recordDigest}).
 * - `attachment` is OPAQUE host data a signer may ride alongside its signature on any face (see
 *   docs/design.md § The legacy voter-majority engine). TallyNet never inspects, digests, or validates
 *   `attachment`; it travels by
 *   union with the signature and is deliberately **not** part of the signed preimage. A promise may
 *   also carry one — Taleus rides a debtor's issuer-signed per-edge pledge on its phase-1 promise so a
 *   cooperating tally partner can write it (docs/design.md § The legacy voter-majority engine); the preimage binds no
 *   signature set at all (`digest.ts`), so neither a promise nor its `attachment` is ever signed. Omit the
 *   field rather than setting it to `undefined`.
 */
export interface Signature {
	type: SignatureType
	address: string
	value: string
	attachment?: unknown
}

/**
 * One directed edge of the transaction-time route. `source`/`target` are member keys (the same
 * base64url key an {@link Address} carries); `intents` maps each intent code to that code's terms on
 * this edge. In the topology these links are keyed by the edge's per-session nonce (see
 * {@link TrxTopology}), so DAG-CBOR's sorted map keys make the set of links order-independent.
 */
export interface TrxLink<TTerms> {
	source: string
	target: string
	intents: Record<string, TTerms>
}

/**
 * The transaction-time view of the route.
 *
 * - `members` is an **array** whose order the originator fixes once; it is part of the immutable core,
 *   so a reordering reads as a core mismatch (checked in the participant ticket). Each member carries
 *   its `types` (`'P'` participant / `'V'` voter) and may nominate voters/relays via `dependsOn`.
 * - `links` is a **map keyed by the edge's per-session nonce**, so link order is irrelevant under
 *   DAG-CBOR's sorted map keys.
 */
export interface TrxTopology<TTerms> {
	members: DependentMember[]
	links: Record<string, TrxLink<TTerms>>
}

/**
 * The self-describing transaction record — the single object every node merges by union and pushes to
 * reachable members until it settles.
 *
 * - `transactionCode` and `sessionCode` are self-expiring codes in `session-code.ts` format (reuse
 *   `isValid` / `isExpired` / `expiresAt` for **both**): the transaction code bounds the whole lift,
 *   the session code salts the edge nonces.
 * - `payload` is the opaque Taleus value. It is NO LONGER bound by the record digest (its settlement
 *   terms ride `linksRoot`), but it must still canonically encode so the durable store can persist it —
 *   the participant's `CoreEncodable` rule checks this via `canonicalEncode` (see {@link recordDigest}).
 * - `method`, `ruleSet`, `ruleSetValues` (via `valuesRoot`), the voter set (via `votersRoot`) and
 *   `linksRoot` are the immutable, signed core: every signature binds them (see {@link recordDigest}),
 *   so a peer cannot alter the win condition, the rule set or its parameter values, the voter set, or
 *   the settlement terms. `method` carries the vote weighting and threshold settlement reads (kept as a
 *   transition field until the drivers ticket makes the rule set's `deciders` the settlement engine).
 * - `linksRoot` is the Taleus-computed `set_commit` over the route legs' settlement terms, bound
 *   OPAQUELY by `recordDigest` (Approach A): TallyNet never recomputes it. A record with no Taleus
 *   payload uses `''`.
 * - `promises` and `commits` each accumulate by **union** as the record propagates; the signed preimage
 *   binds enough of the record that a merge can detect a forged, replayed, or equivocating signature (see
 *   {@link SignatureRejectReason}). The preimage NO LONGER binds the promise set (a db-recomputable digest
 *   cannot — the tally database holds no promise set), so a commit (`C`) verifies the instant it arrives,
 *   exactly as a void (`NC`) already did.
 */
export interface TrxRecord<TTerms, TPayload> {
	transactionCode: string
	sessionCode: string
	payload: TPayload
	topology: TrxTopology<TTerms>
	/** The vote weighting + threshold the lift settles under (part of the immutable, signed core). */
	method: ConsensusMethod
	/**
	 * The CID of the lift rule set this lift runs under (`docs/lift-rules.md`). Required — every lift
	 * runs under a rule set — and part of the immutable, signed core. The rule set's own `prose` field
	 * names the written lift contract, so no separate contract CID rides the record.
	 */
	ruleSet: string
	/**
	 * The proposer's lift- and hop-scoped parameter values for `ruleSet` (`node`-scoped values are each
	 * node's own, supplied locally, NEVER signed into the record). A hop value may be a scalar or
	 * one-per-position array. Bound into the signed core via `valuesRoot` (see {@link recordDigest}).
	 * Empty map for a rule set with no lift/hop parameters.
	 */
	ruleSetValues: Record<string, ParamValue | ParamValue[]>
	/**
	 * The Taleus-computed `set_commit` (base64url) over the route legs' settlement terms, bound opaquely by
	 * {@link recordDigest} (Approach A); TallyNet never recomputes it — the Taleus layer computes it from
	 * `payload.edges` + per-edge salts and stamps it here. A record with no Taleus settlement payload uses `''`.
	 */
	linksRoot: string
	promises: Signature[]
	commits: Signature[]
}

/**
 * Why a signature was refused when merging or verifying a record. Carried on the `signature-rejected`
 * trace event (`../trace.js`). Defined here so the participant ticket inherits one vocabulary.
 */
export type SignatureRejectReason =
	| 'forged'        // verification failed against a determined preimage (covers type-substitution)
	| 'non-member'    // signer address is not in topology.members
	| 'wrong-role'    // a non-P member signed P/NP, or a non-V member signed C/NC
	| 'replay'        // a valid signature for a DIFFERENT (tx, session) with the same topology
	| 'changed'       // the signer already contributed a different value for this phase
	| 'equivocation'  // the signer contributed both faces of a phase (P&NP, or C&NC)
	| 'core-mismatch' // the record's immutable core differs from the stored copy
	| 'invalid-record' // a brand-new record failed the new-record RuleEngine (see `validateAndMerge`)
	| 'expired'       // transaction or session code expired
