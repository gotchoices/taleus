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
