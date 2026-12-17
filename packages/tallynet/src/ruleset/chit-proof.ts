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

import type { Verifier } from '../crypto.js'
import { consensusFace } from '../consensus/types.js'
import type { TrxRecord } from '../consensus/types.js'
import { chitFactDigest, recordDigest } from '../consensus/digest.js'
import { verifyPreimage } from '../consensus/signature.js'
import { mergeFacts } from './facts.js'
import type { FactSet, KeyClass, SignedFact } from './facts.js'
import { licenceValid } from './evaluator.js'
import type { LiftContext } from './evaluator.js'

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
 *   redundant key and the bundle stays canonically encodable. A **high fact MUST carry it**: the
 *   settlement ingest authenticates a high fact against its own claimed key alone
 *   ({@link proofFactSelfAuthentic}) — a bare high fact is unverifiable without resolving the
 *   signer's pledges, and resolve-at-ingest is exactly the arrival-order dependence the store-then-
 *   read split exists to remove, so it is dropped (`high-key-unclaimed`).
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

/* ── the authentic read-out: signatures + lift binding ────────────────────────────────── */

/**
 * The verdict of {@link chitProofAuthentic}: whether every fact in the bundle is really signed by the key
 * its signer resolves to, over a preimage bound to THIS lift.
 *
 * - `authentic` — true iff the chit and every proof fact passed.
 * - `reason` — a structured, greppable fault code on the first failing fact (`'forged:<kind> by <signer>'`,
 *   `'high-key-unresolved:<signer>'`, `'key-unresolved:<signer>'`, `'key-mismatch:<signer>'`). Absent when
 *   authentic.
 * - `signer` — the member whose fact failed: the attributable fault, always set on a not-authentic result
 *   (so the combined {@link chitVerdict} always has a signer to blame). Absent when authentic.
 */
export interface AuthenticResult {
	authentic: boolean
	reason?: string
	signer?: string
}

/**
 * Select the preimage one fact's signature is checked over — the authentic layer's single branch
 * (`docs/lift-rules.md` § Validity). A consensus-face fact (`promise`/`refuse`/`vote.commit`/`vote.void`,
 * {@link consensusFace} non-null) reuses the record preimage the vote itself signs; every other kind is
 * signed over {@link chitFactDigest}. `LiftRef` is exactly the field set each digest reads, so it passes
 * straight through.
 *
 * Exported as the ONE preimage selector: a `FactSigner` implementation (`../settlement/node.js`) signs
 * the bytes this returns, and the authenticity check verifies over the same bytes — never fork this
 * branch, or sign and verify could disagree on what a fact's signature covers.
 */
export function proofFactPreimage(liftRef: LiftRef, fact: SignedFact): Uint8Array {
	const face = consensusFace(fact.kind)
	return face !== null ? recordDigest(face, liftRef) : chitFactDigest(liftRef, fact)
}

/** Check one {@link ProofFact}: key resolves, claimed key matches, signature verifies. Never throws. */
async function checkProofFact(
	verifier: Verifier,
	liftRef: LiftRef,
	pf: ProofFact,
	resolveKey: (member: string, keyClass: KeyClass) => string | undefined,
): Promise<AuthenticResult> {
	const { fact, sig, signerKey } = pf
	const key = resolveKey(fact.signer, fact.key)
	if (key === undefined) {
		// No key for this (signer, class): a high fact whose signer has no resolvable `high-key`
		// pledge (none stored, or conflicting pledges — see chitProofAuthentic) stays unresolved; a
		// routine one is an unknown member.
		const code = fact.key === 'high' ? 'high-key-unresolved' : 'key-unresolved'
		return { authentic: false, reason: `${code}:${fact.signer}`, signer: fact.signer }
	}
	if (signerKey !== undefined && signerKey !== key) {
		// The bundle claims a key that is not the one the member resolves to for this class.
		return { authentic: false, reason: `key-mismatch:${fact.signer}`, signer: fact.signer }
	}
	const ok = await verifyPreimage(verifier, key, proofFactPreimage(liftRef, fact), sig)
	if (!ok) {
		return { authentic: false, reason: `forged:${fact.kind} by ${fact.signer}`, signer: fact.signer }
	}
	return { authentic: true }
}

/**
 * The **authentic** read-out (`docs/lift-rules.md` § Validity): is every fact in `bundle` really signed by
 * the key its signer resolves to, over a preimage bound to THIS lift (`liftRef`)? This is the first of the
 * two independent gates a chit must pass; the other is {@link chitProofSufficient}. **Pure and never
 * throwing** — a non-canonical base64url key or signature is a failed check with a reason, never an
 * exception.
 *
 * For the chit first, then each proof fact in order, it: picks the preimage ({@link proofFactPreimage}),
 * resolves the signer's key for the fact's key class, rejects a `signerKey` that disagrees with it, and
 * verifies the signature over the preimage. The first failing fact sets `reason`/`signer` and
 * short-circuits; all passing yields `{ authentic: true }`.
 *
 * **`resolveKey` is the clean seam between this generic check and its callers.** It maps a member + key
 * class to the base64url public key the signature must verify against. For a routine fact that is the
 * member's node (topology) key; for a **high** fact it is the key the signer's *promise named* — carried
 * as a companion routine-signed `high-key` pledge fact, from which the settlement node's resolver reads
 * it (`../settlement/node.js` `keyResolver`: exactly one distinct pledged `highKey` resolves; none, or
 * conflicting pledges, resolve nothing). Tests may still pass high keys directly; this read-out never
 * guesses, so a high signer with no resolvable high key is `high-key-unresolved`.
 */
export async function chitProofAuthentic(
	verifier: Verifier,
	liftRef: LiftRef,
	bundle: ChitProof,
	resolveKey: (member: string, keyClass: KeyClass) => string | undefined,
): Promise<AuthenticResult> {
	// NOTE: verifies facts sequentially and short-circuits on the first failure — deliberate, so the
	// reason/signer name the FIRST faulty fact (the attributable fault). Fine at lift scale (a bundle
	// carries tens of facts, not thousands); if a design ever carries very large proofs, verify in
	// parallel but preserve first-fault attribution (sort results by bundle order before picking).
	for (const pf of [bundle.chit, ...bundle.proof]) {
		const result = await checkProofFact(verifier, liftRef, pf, resolveKey)
		if (!result.authentic) {
			return result
		}
	}
	return { authentic: true }
}

/**
 * The resolver-free authenticity check for a **high** fact: does `pf.sig` verify against the fact's
 * OWN claimed `signerKey`, over the lift-bound preimage? This is what lets the settlement ingest
 * store a high fact unconditionally (order-independently) and leave "does it count" to a pure read
 * over the stored set: self-authentication needs no pledge resolution, so its answer can never flip
 * as more pledges arrive. **Pure and never throwing** — a malformed key or signature is a failed
 * check with a reason.
 *
 * What it does NOT prove: that `signerKey` actually belongs to `fact.signer`. That binding comes
 * from the member's routine-signed `high-key` pledge and is checked at read time (the settlement
 * node's `liftContext` admission filter, over `resolvedHighKey`). A self-authentic high fact whose
 * claimed key the signer never pledged is stored and relayed but never counts — inert evidence.
 *
 * - no `signerKey` → `high-key-unclaimed:<signer>` (a well-formed high fact must name its key — see
 *   the {@link ProofFact} contract);
 * - signature does not verify against the claimed key → `forged:<kind> by <signer>`.
 */
export async function proofFactSelfAuthentic(verifier: Verifier, liftRef: LiftRef, pf: ProofFact): Promise<AuthenticResult> {
	const { fact, sig, signerKey } = pf
	if (signerKey === undefined) {
		return { authentic: false, reason: `high-key-unclaimed:${fact.signer}`, signer: fact.signer }
	}
	const ok = await verifyPreimage(verifier, signerKey, proofFactPreimage(liftRef, fact), sig)
	if (!ok) {
		return { authentic: false, reason: `forged:${fact.kind} by ${fact.signer}`, signer: fact.signer }
	}
	return { authentic: true }
}

/* ── the sufficient read-out: the proof meets the licence ─────────────────────────────── */

/**
 * A {@link LiftContext} without its `facts` — the immutable lift context {@link chitProofSufficient} and
 * {@link chitVerdict} take, into which the caller's proof (and any tally-held facts) are merged as the fact
 * set the licence's `requires` is evaluated over.
 */
export type ChitLiftContext = Omit<LiftContext, 'facts'>

/**
 * The **sufficiency** read-out (`docs/rule-language.md` §§ 5, 8): do the presented facts satisfy the
 * chit's own licence `requires`, over the rule set and route in `ctx`? The second of the two independent
 * gates — it reasons over facts whose *signatures* {@link chitProofAuthentic} is the one to check, so here
 * only the facts matter, never the sigs.
 *
 * It evaluates `licenceValid` for `chit` over `facts = mergeFacts(proof, tallyFacts ?? [])` — the signed
 * facts the chit presents as its proof, unioned with any facts the tally already holds. `chit` is the fact
 * being checked and need NOT be a member of that set (the evaluator binds `e`/`self`/… from `chit` itself).
 *
 * **Pure and never throwing**: the evaluator throws only on a genuinely malformed expression (wrong arity,
 * a non-boolean `and` operand, a `decided` cycle); sufficiency degrades every such case to `false`, so a
 * malformed chit, a proof fact bound to an unknown tally, or a missing parameter value is an insufficient
 * proof, never an exception. The key-class demand is the evaluator's own (`singleLicenceValid` rejects a
 * routine-signed fact under a `key: high` licence), so authenticity and sufficiency stay independent gates.
 */
export function chitProofSufficient(
	ctx: ChitLiftContext,
	chit: SignedFact,
	proof: FactSet,
	tallyFacts?: FactSet,
): boolean {
	try {
		const facts = mergeFacts(proof, tallyFacts ?? [])
		return licenceValid({ ...ctx, facts }, chit)
	} catch {
		return false
	}
}

/* ── the combined verdict: for the alarm / dispute file ───────────────────────────────── */

/** Why a {@link ChitVerdict} landed where it did — a tagged union over the two gates. */
export type ChitReason =
	| { code: 'valid' }
	| { code: 'not-authentic'; detail: string; signer: string }
	| { code: 'insufficient'; detail: string; signer: string }

/**
 * The combined authentic-then-sufficient verdict on a chit proof — the record an app shows a person and the
 * entry a dispute file keeps. **It moves no value** (`docs/lift-rules.md` § Validity: "a failure is an alarm
 * with attributable evidence; nothing flips a value").
 *
 * - `ok` — authentic AND sufficient.
 * - `authentic` / `sufficient` — the two gates' outcomes; `sufficient` is `null` when it was not evaluated
 *   (the chit was not authentic, so the verdict short-circuited).
 * - `reason` — the tagged {@link ChitReason}.
 * - `signer` — the faulty fact's signer when not authentic; otherwise (insufficient or valid) the chit's
 *   own signer. Always present, so a caller always has a member to attribute the verdict to.
 *
 * A caller turns an `ok: false` verdict into the engine's existing {@link Alarm} shape (`evaluator.ts`):
 * `{ kind: 'double-signer' | 'two-agreed', signers: [verdict.signer], detail: verdict.reason.detail }` is
 * the shape — this read-out does not duplicate `alarms()`, it supplies the attributable signer + detail an
 * alarm/dispute-file entry is built from.
 */
export interface ChitVerdict {
	ok: boolean
	authentic: boolean
	sufficient: boolean | null
	reason: ChitReason
	signer: string
}

/**
 * Run both gates and combine them (`docs/lift-rules.md` § Validity). Authenticity first; if it fails, the
 * verdict short-circuits with `sufficient: null` and the faulty fact's signer. Otherwise sufficiency is
 * evaluated over `bundle.proof.map(pf => pf.fact)` (the proof facts, authenticity already established) plus
 * any `tallyFacts`; an unmet `requires` yields `insufficient` attributed to the chit's signer. Both passing
 * yields `{ ok: true, reason: { code: 'valid' } }`. **Pure and never throwing** — both gates are.
 */
export async function chitVerdict(
	verifier: Verifier,
	liftRef: LiftRef,
	ctx: ChitLiftContext,
	bundle: ChitProof,
	resolveKey: (member: string, keyClass: KeyClass) => string | undefined,
	tallyFacts?: FactSet,
): Promise<ChitVerdict> {
	const auth = await chitProofAuthentic(verifier, liftRef, bundle, resolveKey)
	if (!auth.authentic) {
		return {
			ok: false,
			authentic: false,
			sufficient: null,
			reason: { code: 'not-authentic', detail: auth.reason!, signer: auth.signer! },
			signer: auth.signer!,
		}
	}
	const proof = bundle.proof.map((pf) => pf.fact)
	const sufficient = chitProofSufficient(ctx, bundle.chit.fact, proof, tallyFacts)
	if (!sufficient) {
		return {
			ok: false,
			authentic: true,
			sufficient: false,
			reason: { code: 'insufficient', detail: 'requires not met', signer: bundle.chit.fact.signer },
			signer: bundle.chit.fact.signer,
		}
	}
	return {
		ok: true,
		authentic: true,
		sufficient: true,
		reason: { code: 'valid' },
		signer: bundle.chit.fact.signer,
	}
}
