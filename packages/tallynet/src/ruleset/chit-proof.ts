/**
 * The data model a tally-level chit and its justifying proof travel in — the shapes the chit-proof
 * **authentic** layer is checked over (`docs/lift-rules.md` § Validity). A chit is one signed fact
 * (`release(e)`, `reverse(e)`, `reassert(e)`, `abandon(e)`, …) that moves a tally; the proof is the set
 * of other signed facts the chit's licence `requires` before that move is authorised. This module is
 * the **authentic layer's foundation**: the one canonical bundle a chit + proof travels in, hashed and
 * checked over the two framed preimages `recordDigest` / `chitFactDigest` build (`../consensus/digest.js`).
 * Nothing here flips a tally value — "do these facts satisfy the licence?" is the evaluator's
 * **sufficiency** job (`evaluator.ts`), and verifying the signatures themselves is the next ticket's
 * read-out.
 *
 * ── Why here, not `facts.ts` ───────────────────────────────────────────────────────────────────────
 * `facts.ts` owns a tight set-identity scope (`factId`/`mergeFacts`); a chit proof is a transport
 * bundle around those facts, not a member of the set. The `TrxRecord` reference below is a type-only
 * import — erased at runtime — so pulling the consensus record shape in here creates no runtime cycle
 * (consensus already depends on ruleset at runtime for `SignedFact`).
 *
 * ── One canonical encoding ─────────────────────────────────────────────────────────────────────────
 * A `ChitProof` must round-trip through TallyNet's DAG-CBOR `canonicalEncode` (`../digest.js`): every
 * field is a JSON-like scalar/array (no `undefined`, no `Date`, amounts as strings), following the
 * "omit, don't undefine" discipline the whole package uses. `signerKey` is therefore **omitted**, never
 * set to `undefined`, when it equals `fact.signer`.
 */

import type { TrxRecord } from '../consensus/types.js'
import type { SignedFact } from './facts.js'

/**
 * The immutable lift core a chit proof's preimages bind to — a superset of what each preimage family
 * reads: the full 7-field record core a consensus face signs via `recordDigest`, of which
 * `chitFactDigest` reads 4 (the codes, the rule-set CID and its values). The field set is the same
 * `Pick` `recordDigest` takes, so a `LiftRef` is passable straight to it.
 *
 * It is carried as context (handed to the next ticket's read-outs); the stored chit row keeps this core
 * in the strand's own columns, so a {@link ChitProof} need not duplicate it. The wire/observer form
 * bundles a `LiftRef` beside a `ChitProof` (see `docs/integration.md`).
 */
export type LiftRef = Pick<
	TrxRecord<unknown, unknown>,
	'transactionCode' | 'sessionCode' | 'topology' | 'method' | 'ruleSet' | 'ruleSetValues' | 'linksRoot'
>

/**
 * A signed fact as it travels in a chit proof: the evaluator's {@link SignedFact}, plus the signature
 * bytes and the public key that produced them.
 *
 * - `sig` is base64url, made over `recordDigest(face, liftRef)` when `consensusFace(fact.kind) !== null`
 *   (a consensus-face fact reuses the vote's own signature) or over `chitFactDigest(liftRef, fact)`
 *   otherwise (`../consensus/digest.js`). Which preimage applies is a pure function of `fact.kind`.
 * - `signerKey` is the public key `sig` verifies against: the node's routine key for a routine fact
 *   (= `fact.signer`), or the member's high key for a high fact (`fact.key === 'high'`). **Omit it**
 *   (never set `undefined`) when it equals `fact.signer`, so the common routine case carries no
 *   redundant key and the bundle stays canonically encodable.
 */
export interface ProofFact {
	fact: SignedFact
	sig: string
	signerKey?: string
}

/**
 * A tally-level chit and the proof that justified it — one canonical bundle, DAG-CBOR round-trippable.
 *
 * - `chit` is the tally-level fact being authorised (`release(e)`/`reverse(e)`/`reassert(e)`/
 *   `abandon(e)`/…).
 * - `proof` is the supporting signed facts the chit's licence `requires`. It **may be empty** — a
 *   licence whose `requires` is satisfied by the chit alone (or is trivially true) carries `proof: []`.
 */
export interface ChitProof {
	chit: ProofFact
	proof: readonly ProofFact[]
}
