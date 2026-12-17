/**
 * The fact-set model the lift evaluator reads (`docs/lift-rules.md` § Facts, § Facts form a set).
 * A **signed fact** is one member's signature over the lift's immutable core plus the fact's own
 * fields; the facts a node holds form a **set** — arrival order is never recorded, and every
 * evaluation output is a function of the set alone (the convergence guarantee). This module carries
 * the set; what a fact *means* is the rule set's business (`evaluator.ts`).
 *
 * Signature bytes are out of scope here: callers verify signatures before building `SignedFact`s,
 * so a fact in a `FactSet` is one whose signature already checked out under `signer`'s `key`-class
 * key. What this module fixes is identity and merging, so two nodes exchanging facts converge.
 */

/**
 * Which signing key class produced the fact: `routine` is the node's everyday key, `high` a key the
 * person keeps apart from the always-on node (`docs/lift-rules.md` § Licences).
 */
export type KeyClass = 'routine' | 'high'

/**
 * One verified signed fact.
 *
 * The **binding fields** (`tally`/`arc`/`slot`) distinguish the scoped kinds that share a base name:
 * a fact of kind `'abandon'` with `tally` set IS the `abandon(e)` fact, with no binding the
 * lift-scoped `abandon`. A condition over the bare kind (`count(abandon, participant)`) therefore
 * never counts the tally-scoped facts, and vice versa.
 */
export interface SignedFact {
	/** The plain base kind: `'promise'`, `'vote.commit'`, `'release'`, `'abandon'`, `'link'`, `'secede'`, … */
	kind: string
	/** The member whose signature the fact carries. */
	signer: string
	/** Which key class signed it. */
	key: KeyClass
	/** The tally the fact is bound to — the `(e)` binding (`release(e)`, `abandon(e)`, …). */
	tally?: string
	/** The arc the fact is bound to — the `(arc)` binding (`secede(arc)`): the members, route order. */
	arc?: string[]
	/** The slot the fact is bound to — the `(i)` binding (`link(i)`). */
	slot?: number
	/** The {@link factId} of the predecessor this fact extends (chained facts, `link(i)` → `link(i-1)`). */
	extends?: string
	/**
	 * The named high public key (base64url) this fact pledges — set ONLY on a `high-key` fact, the
	 * carrier a member co-emits with its promise so others can check its `key: high` steps
	 * (`docs/lift-rules.md` § Licences). Bound into both {@link factId} and the signed bytes
	 * ({@link chitFactDigest}) so a member who names two DIFFERENT high keys yields two identities
	 * that both survive {@link mergeFacts} — the equivocation a resolver must still be able to see.
	 */
	highKey?: string
	/** An information-only member name; NEVER read by any condition (`docs/rule-language.md` § 4 rule 15). */
	names?: string
}

/** The facts a node holds: a set carried as a readonly array (order carries no meaning). */
export type FactSet = readonly SignedFact[]

/** Whether `f` carries no binding — the lift-scoped (bare) form of its kind, not `(e)`/`(arc)`/`(i)`. */
export function isUnbound(f: SignedFact): boolean {
	return f.tally === undefined && f.arc === undefined && f.slot === undefined
}

/** Whether `signer` signed a bare fact of `kind` in `facts`, under either key class. */
export function signedUnbound(facts: FactSet, kind: string, signer: string): boolean {
	return facts.some((f) => f.kind === kind && f.signer === signer && isUnbound(f))
}

/**
 * A fact's identity, for set membership and as the value an `extends` field points at. It is the
 * canonical JSON of `[kind, signer, tally, arc, slot, extends, highKey]` (absent fields as `null`) —
 * deliberately **excluding** `key` (the same statement under routine and high keys is two signings
 * of one fact: a licence may demand `high` while attribution still wants the real key, so both are
 * kept by {@link mergeFacts}) and `names` (information-only, no condition reads it, so it must never
 * split one fact into two identities). `highKey` IS part of identity, so a member naming two
 * different high keys is two facts that both survive the merge (the equivocation must stay visible).
 */
export function factId(f: SignedFact): string {
	return JSON.stringify([f.kind, f.signer, f.tally ?? null, f.arc ?? null, f.slot ?? null, f.extends ?? null, f.highKey ?? null])
}

/**
 * Every field in a fixed order — the total order merging sorts and tie-breaks by. Exported so the
 * settlement node's `ProofFact` merge (`../settlement/store.js` `mergeProofFacts`) orders and
 * tie-breaks by the SAME serialisation and provably agrees with {@link mergeFacts} on the
 * `SignedFact` projection — one source of truth for the canonical fact order.
 */
export function canonicalFactJson(f: SignedFact): string {
	return JSON.stringify([f.kind, f.signer, f.key, f.tally ?? null, f.arc ?? null, f.slot ?? null, f.extends ?? null, f.highKey ?? null, f.names ?? null])
}

/**
 * The distinct high public keys `member` has pledged in `facts` (its routine-signed `high-key`
 * facts). An empty set means no pledge yet; two or more is an equivocation — both pledges survive
 * the merge ({@link factId} binds `highKey`), so the conflict stays visible to every reader.
 */
export function pledgedHighKeys(facts: Iterable<SignedFact>, member: string): Set<string> {
	const pledged = new Set<string>()
	for (const f of facts) {
		if (f.kind === 'high-key' && f.signer === member && f.highKey !== undefined) {
			pledged.add(f.highKey)
		}
	}
	return pledged
}

/**
 * The ONE high key `member`'s pledges resolve to, or `undefined` when none resolves: no pledge yet,
 * or conflicting pledges (never a silent pick). This is the single source of truth for "does a
 * member's high key resolve" — the settlement node's read-time admission filter and `keyResolver`
 * (`../settlement/node.js`) and the status reading's `validlyPromisedBy` (`./status.js`) all apply
 * this rule, so they can never disagree. Pure in `facts`, so it is order-independent by
 * construction: two nodes holding the same fact set resolve identically.
 */
export function resolvedHighKey(facts: Iterable<SignedFact>, member: string): string | undefined {
	const pledged = pledgedHighKeys(facts, member)
	return pledged.size === 1 ? [...pledged][0] : undefined
}

/**
 * Merge two fact sets into one, de-duplicating on `factId + key` (two facts differing only in `key`
 * are two signings and both are kept — see {@link factId}). On a residual collision — same identity
 * and key, different `names` — the lexicographically least canonical serialisation is kept, and the
 * output is sorted by that serialisation, so the merge is **commutative, associative and idempotent
 * by construction**: however two nodes interleave their exchanges, they end with identical arrays.
 */
export function mergeFacts(a: FactSet, b: FactSet): FactSet {
	const byKey = new Map<string, { fact: SignedFact; json: string }>()
	for (const fact of [...a, ...b]) {
		const key = `${factId(fact)}|${fact.key}`
		const json = canonicalFactJson(fact)
		const prev = byKey.get(key)
		if (!prev || json < prev.json) {
			byKey.set(key, { fact, json })
		}
	}
	return [...byKey.values()]
		.sort((x, y) => (x.json < y.json ? -1 : x.json > y.json ? 1 : 0))
		.map((entry) => entry.fact)
}
