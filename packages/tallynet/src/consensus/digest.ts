/**
 * The one canonical preimage a transaction-record signature is made and checked over, for EVERY face
 * (`P`/`NP`/`C`/`NC`). Exported for the Taleus voter too: `packages/taleus-core/src/lift/commit.ts`
 * verifies the voter majority over this exact preimage, so a vote signs precisely what the strand later
 * checks.
 *
 * This is the heart of the two-bug fix from docs/chipnet-review.md § Transaction module defects. In
 * ChipNet:
 *   - `verifyDigest` returned an un-awaited promise (always truthy), so **no signature was ever
 *     verified** (`participant.ts:224,255`); and
 *   - sign hashed the signature type into the preimage while verify did not (`:159,173` vs
 *     `:222,253`), so once verification were awaited every signature would fail.
 * The two masked each other. Here there is ONE preimage, used by both `signRecord` and
 * `verifySignature`, and it **binds the signature kind into the signed bytes**.
 *
 * ── Why the plugin's framed `digest`, not DAG-CBOR ─────────────────────────────────────────────────
 * The preimage is a flat, ordered field list run through the storage stack's `digest()`
 * (`@optimystic/quereus-plugin-crypto` — an injective, type-tagged, length-framed encoding, then
 * sha256), NOT TallyNet's DAG-CBOR `canonicalEncode`. That is the whole point of this cutover: a
 * Quereus `check` on a tally strand can recompute exactly these bytes from table columns, so the
 * database itself can rebuild what the lift's voters signed (the byte-parity test is the next ticket,
 * `tallynet-db-recomputable-record-digest`). DAG-CBOR cannot be reproduced from SQL columns, so it is
 * retired as the signed preimage (it survives in `../digest.js` for nonces and the payload-encodability
 * guard).
 *
 * ── What the preimage binds, and why ───────────────────────────────────────────────────────────────
 * The fields, in order:
 *
 *     [ RECORD_DIGEST_DOMAIN, kind, transactionCode, sessionCode,
 *       method.weighting, method.thresholdNum, method.thresholdDen, equivocationRule(method),
 *       ruleSet, valuesRoot(ruleSetValues), votersRoot(voterKeys), linksRoot ]
 *
 *   - **`RECORD_DIGEST_DOMAIN` first** — a version/domain tag. Bumping it re-keys every signature in one
 *     move (the schema side bumps the same literal).
 *   - **`kind` is inside the signed bytes.** A `P` relabelled `NP`, or a `C` relabelled `NC`, fails
 *     verification because the verifier recomputes the preimage with the *claimed* type and gets different
 *     bytes — the type-substitution defence, unchanged.
 *   - **`transactionCode` + `sessionCode` bind the signature to this transaction** — the replay defence. A
 *     signature valid under one `(tx, sc)` with topology T fails under a different `(tx, sc)` with the same T.
 *   - **`method` (weighting + threshold) and `equivocationRule(method)`** bind the win condition, so a peer
 *     cannot alter how the lift settles. `equivocationRule` resolves an absent key to its default `'neither'`,
 *     so an omitted and an explicit `'neither'` hash identically (the schema reads the same resolved value).
 *   - **`ruleSet`** binds the lift rule set's CID (required — every lift runs under a rule set; its
 *     `prose` field names the written contract, so no separate contract CID is bound).
 *   - **`valuesRoot(ruleSetValues)`** = a `set_commit` over the proposer's lift/hop parameter values
 *     (one leaf per `(name, JSON.stringify(value))` entry, key-as-salt — see `commitments.ts`),
 *     computed here from `record.ruleSetValues` exactly as `votersRoot` is computed from the topology.
 *     The schema takes the root as a disclosed `ValuesRoot` column (Approach A, like `linksRoot`) and
 *     never re-derives the map. An empty map binds `setCommit([])`.
 *   - **`votersRoot`** = a `set_commit` over one leaf per voter key (the `V` members of the topology),
 *     computed here from `topology.members`. The schema recomputes the identical root from its `VoterKeys`
 *     column, which is why this is a set commitment and not the raw member array.
 *   - **`linksRoot`** = the Taleus-computed `set_commit` over the route legs' settlement terms, bound
 *     OPAQUELY (Approach A): TallyNet never recomputes it, it only hashes the disclosed string. The Taleus
 *     layer computes it from `payload.edges` + per-edge salts; a record with no Taleus payload carries `''`.
 *     The schema takes `linksRoot` as a disclosed value exactly the same way.
 *
 * ── What the preimage NO LONGER binds (the forced consequences of db-recomputability) ──────────────
 *   - **The promise set is gone.** A tally database cannot hold the promise set, so a db-recomputable
 *     digest cannot include it. Every face — `C` included — now binds the same stable core and no promise
 *     set. Consequence: a `C` verifies and is counted the instant it arrives (as an `NC` already did).
 *     Settlement still needs a *majority* of the voter set, so no single early `C` settles anything
 *     (containment holds — docs/design.md principle 5). This is a deliberate consensus simplification.
 *   - **`payload` is not bound here.** Its settlement terms ride `linksRoot` (which the Taleus layer
 *     computes over them), so the opaque payload itself is never hashed. The payload-encodability guard
 *     that used to be a side effect of hashing `payload` moved to the participant's `CoreEncodable` rule.
 *   - **Arbitrary topology (member `dependsOn`/`physical`, link `intents`) is not bound.** Only the voter
 *     set (via `votersRoot`) and the settlement terms (via `linksRoot`) are signed; the rest is discovery
 *     metadata, never settled on.
 */

import { digest as framedDigest } from '@optimystic/quereus-plugin-crypto'
import { equivocationRule, MemberTypes } from '../discovery/types.js'
import type { SignedFact } from '../ruleset/facts.js'
import { valuesRoot, votersRoot } from './commitments.js'
import type { SignatureType, TrxRecord } from './types.js'

/** The version/domain tag bound first into every record preimage (bump to re-key all signatures). */
export const RECORD_DIGEST_DOMAIN = 'taleus/lift-record/v1'

/**
 * Compute the canonical preimage digest a signature of `kind` is made/checked over for `record`, the one
 * value every face signs (differing only by `kind`).
 *
 * Framed with the storage stack's `digest` (NOT DAG-CBOR) so a Quereus `check` can recompute it from
 * columns. Reads only the immutable, db-expressible core — never `promises`/`commits`, never `payload`
 * (its settlement terms are bound via `record.linksRoot`, which the Taleus layer computes).
 *
 * Takes NO `hasher`: the framing hash is the plugin's own (non-injectable), and it must stay
 * byte-identical to the schema's `set_commit`/`digest`, so an injected TallyNet `Hasher` must never
 * influence these bytes.
 *
 * @param kind   the signature kind, bound into the bytes (the type-substitution defence).
 * @param record the immutable, digest-covered core: `transactionCode`, `sessionCode`, `topology` (for the
 *               voter set), `method`, `ruleSet`, `ruleSetValues` (via `valuesRoot`), and the
 *               Taleus-computed `linksRoot`.
 */
export function recordDigest<TTerms, TPayload>(
	kind: SignatureType,
	record: Pick<TrxRecord<TTerms, TPayload>, 'transactionCode' | 'sessionCode' | 'topology' | 'method' | 'ruleSet' | 'ruleSetValues' | 'linksRoot'>,
): Uint8Array {
	const voterKeys = record.topology.members
		.filter((member) => member.types.includes(MemberTypes.voter))
		.map((member) => member.address.key)
	const fields = [
		RECORD_DIGEST_DOMAIN,
		kind,
		record.transactionCode,
		record.sessionCode,
		record.method.weighting,
		record.method.thresholdNum,
		record.method.thresholdDen,
		equivocationRule(record.method),
		record.ruleSet,
		valuesRoot(record.ruleSetValues),
		votersRoot(voterKeys),
		record.linksRoot,
	]
	return framedDigest(fields, 'sha256', 'bytes') as Uint8Array
}

/** The version/domain tag bound first into every chit-fact preimage (bump to re-key every chit-fact signature). */
export const CHIT_FACT_DOMAIN = 'taleus/lift-chit-fact/v1'

/**
 * The canonical preimage one **chit / lift fact**'s signature is made and checked over — the authentic
 * layer's new preimage, the sibling of {@link recordDigest} (`docs/lift-rules.md` § Validity). A fact
 * uses THIS preimage iff {@link consensusFace} returns `null` for its kind; a consensus-face fact
 * (`promise`/`refuse`/`vote.commit`/`vote.void`) reuses `recordDigest(face, liftRef)` instead, because
 * those are the vote's own signatures and their bytes must stay byte-identical to what consensus signs.
 *
 * ── Why the plugin's framed `digest`, not DAG-CBOR (same as recordDigest) ──────────────────────────
 * Built exactly like `recordDigest`: a flat, ordered field list through the storage stack's framed
 * `digest()` (`@optimystic/quereus-plugin-crypto`), NOT TallyNet's DAG-CBOR `canonicalEncode`, so a
 * Quereus `check` on a tally strand can recompute these bytes from the chit row's columns — the schema
 * rebuilds exactly what the signer signed. Takes **no hasher**: the framing hash is the plugin's own,
 * non-injectable, and must stay byte-identical to the schema's `digest()`/`set_commit`. The byte parity
 * against a real Quereus DB is a consumer test in `taleus-core` (mirror `digest-parity.test.ts`); this
 * package pins the preimage with `chit-digest-fixtures.ts` + `chit-digest.test.ts`.
 *
 * ── The fields, in order (every field TEXT except `slotField`, which is a JS number → INTEGER) ───────
 *
 *   [ CHIT_FACT_DOMAIN, transactionCode, sessionCode, ruleSet, valuesRoot(ruleSetValues),
 *     kind, keyClass, tally, slotField, extends, arcRoot, confirmsRoot ]
 *
 *   - **`CHIT_FACT_DOMAIN` first** — bumping it re-keys every chit-fact signature in one move (the schema
 *     side bumps the same literal).
 *   - **`transactionCode` + `sessionCode`** bind the signature to THIS lift — the replay / "proof from
 *     another lift" defence. The same fact under a different `(tx, session)` yields different bytes.
 *   - **`ruleSet`** (the rule-set CID) binds the chit to this rule set: a chit cannot be re-used under
 *     another rule set.
 *   - **`valuesRoot(ruleSetValues)`** — the SAME salted set-commitment `recordDigest` binds
 *     (`commitments.ts`), reused verbatim, so the schema rebuilds it with the SQL it already has for the
 *     record. Binds the proposer's parameter values: the same chit under different values differs.
 *   - **`kind`** — the type-substitution defence: a `release` relabelled `reverse` yields other bytes.
 *   - **`keyClass`** (`'routine'` | `'high'`, = `fact.key`) — bound so a routine fact cannot be
 *     relabelled a high fact (a licence may demand `high`; the stronger claim must not be forgeable).
 *   - **`tally`** — the `(e)` binding (`release(e)`, `abandon(e)`, …); `''` for a lift-scoped fact
 *     (`convene`/`abandon`/`seal`).
 *   - **`slotField`** — the `link(i)` slot as a JS **number** (INTEGER affinity → `TAG_INT`, exactly as
 *     `recordDigest` binds `thresholdNum`/`thresholdDen`); `-1` is the "no slot" sentinel. A schema that
 *     bound it as TEXT would diverge — guarded on the consumer side like the thresholds.
 *   - **`extends`** — the chained-fact predecessor `factId` (`link(i)` → `link(i-1)`); `''` when absent.
 *   - **`arcRoot`** — the `secede(arc)` binding: an **order-preserving**, length-framed `digest` of the
 *     arc members (NOT a sorting `set_commit` like `votersRoot` — an arc is a route-ordered member list,
 *     so `[a,b,c]` and `[c,b,a]` must differ); `''` when the fact has no arc.
 *   - **`confirmsRoot`** — for a `confirm` fact, a length-framed `digest` of the confirmed statement's
 *     `[signer, kind, key, tally, slotField, extends, arcRoot]` (the same field encodings as above), bound
 *     so a partner's confirmation cannot be re-pointed at another statement after signing; `''` on every
 *     other fact kind (which carry no `confirms`). The 12th and last field.
 *
 * The signer is NOT in the preimage (as in `recordDigest`): `verify()` uses the signer's key, and the
 * model checks the signing key against the claimed signer separately (the authentic read-out, next ticket).
 *
 * @param liftRef the immutable lift core the chit binds: codes, rule-set CID and values (a subset of a
 *                {@link LiftRef}; the same object also feeds `recordDigest` for a consensus face).
 * @param fact    the fact's digest-covered fields: `kind`, `key` (the key class), and the `tally`/`slot`/
 *                `extends`/`arc` bindings.
 */
export function chitFactDigest(
	liftRef: Pick<TrxRecord<unknown, unknown>, 'transactionCode' | 'sessionCode' | 'ruleSet' | 'ruleSetValues'>,
	fact: Pick<SignedFact, 'kind' | 'key' | 'tally' | 'slot' | 'extends' | 'arc' | 'confirms'>,
): Uint8Array {
	const fields = [
		CHIT_FACT_DOMAIN,
		liftRef.transactionCode,
		liftRef.sessionCode,
		liftRef.ruleSet,
		valuesRoot(liftRef.ruleSetValues),
		fact.kind,
		fact.key,
		fact.tally ?? '',
		fact.slot ?? -1, // a JS number → INTEGER affinity (TAG_INT); -1 is the "no slot" sentinel
		fact.extends ?? '',
		arcRootOf(fact.arc),
		confirmsRootOf(fact.confirms),
	]
	return framedDigest(fields, 'sha256', 'bytes') as Uint8Array
}

// An order-preserving, length-framed digest over the arc members (base64url text, so it rides as a
// TEXT field), NOT the sorting votersRoot: route order carries meaning for an arc. '' when no arc.
// NOTE: this uses variadic `digest(...members)`, so unlike the `set_commit` roots (votersRoot /
// valuesRoot / linksRoot — ONE json-text arg, reproducible from a json_group_array column by a STATIC
// SQL CHECK) arcRoot is NOT recomputable-from-members in a fixed CHECK. The consumer must therefore
// treat arcRoot like the record's disclosed roots (store the root as a column, Approach A) — the
// chit-digest DB-parity test proves it via dynamically-built SQL, not a static CHECK. If a future
// schema ever needs to re-derive arcRoot from the stored arc members, it needs an order-preserving
// aggregate the crypto plugin does not yet expose. See docs/integration.md § Chit proof encoding.
function arcRootOf(arc: readonly string[] | undefined): string {
	return arc !== undefined ? (framedDigest([...arc], 'sha256', 'base64url') as string) : ''
}

/** The confirmed statement's binding root (see {@link chitFactDigest} `confirmsRoot`); `''` when there is none. */
function confirmsRootOf(c: SignedFact | undefined): string {
	if (c === undefined) return ''
	return framedDigest([c.signer, c.kind, c.key, c.tally ?? '', c.slot ?? -1, c.extends ?? '', arcRootOf(c.arc)], 'sha256', 'base64url') as string
}
