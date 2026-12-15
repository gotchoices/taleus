# TallyNet ↔ Taleus integration: the lift's hand-off to the engine

The consumer hand-off for lift integration. TallyNet is platform-neutral and holds no database; Taleus
(`taleus-core` on Sereus) is the party that persists chits on tally strands and runs a real Quereus schema.
This file is what that consumer **transcribes** — the exact byte conventions it must reproduce so that what a
signer signs off-database is byte-for-byte what the tally schema rebuilds and checks.

Scope here is the **authentic layer** of chit validity (`docs/lift-rules.md` § Validity): *is each signed fact
actually signed by the key it names, bound to this lift?* The **sufficiency** layer (do the facts satisfy the
licence's `requires`?) is the evaluator's, specified in `docs/rule-language.md` §§ 5, 8.

## § Chit proof encoding

A chit and its proof travel as one canonical bundle, `ChitProof` (`src/ruleset/chit-proof.ts`):

- `chit: ProofFact` — the tally-level fact being authorised (`release(e)`, `reverse(e)`, `reassert(e)`,
  `abandon(e)`, …).
- `proof: readonly ProofFact[]` — the supporting signed facts the chit's licence `requires` (may be empty).
- Each `ProofFact` = `{ fact: SignedFact; sig: string; signerKey?: string }`: the evaluator's fact, its
  base64url signature, and the public key that produced it. `signerKey` is **omitted** (never set to
  `undefined`) when it equals `fact.signer` — the common routine-key case. The bundle round-trips through
  TallyNet's DAG-CBOR `canonicalEncode` (`src/digest.ts`): no `undefined`, no `Date`, amounts as strings.

### The two signed-fact preimages

Every `sig` is verified over one of **two** framed preimages, both built with the storage stack's own
`digest()` (`@optimystic/quereus-plugin-crypto`) — NOT DAG-CBOR — so a Quereus CHECK can rebuild them from the
chit row's columns. **Which preimage applies is a pure function of `fact.kind`**, via `consensusFace(kind)`
(`src/consensus/types.ts`):

| fact kind | `consensusFace(kind)` | preimage the `sig` is checked over |
|---|---|---|
| `promise` | `P` | `recordDigest(P, record)` |
| `refuse` | `NP` | `recordDigest(NP, record)` |
| `vote.commit` | `C` | `recordDigest(C, record)` |
| `vote.void` | `NC` | `recordDigest(NC, record)` |
| any other kind | `null` | `chitFactDigest(liftRef, fact)` |

A consensus-face fact reuses the **12-field record preimage the lift's voters already sign** — so its `sig` is
literally the voter's own `P`/`NP`/`C`/`NC` signature, byte-identical. Every other kind is signed over
`chitFactDigest`.

### `chitFactDigest` — the chit/lift-fact preimage to transcribe

`src/consensus/digest.ts` builds the field list below, in order. The schema's chit-row CHECK is a faithful
**transcription** of it: bind every field as **TEXT affinity except `slotField`, which is INTEGER**.

```
[ CHIT_FACT_DOMAIN, transactionCode, sessionCode, ruleSet, valuesRoot(ruleSetValues),
  kind, keyClass, tally, slotField, extends, arcRoot ]
```

- `CHIT_FACT_DOMAIN` — the literal `'taleus/lift-chit-fact/v1'` (the schema bumps the same literal to re-key).
- `transactionCode`, `sessionCode` — the lift's codes (replay / cross-lift-reuse defence).
- `ruleSet` — the rule-set CID.
- `valuesRoot(ruleSetValues)` — the **same** salted `set_commit` the record preimage binds (see the record
  parity test's `dbValuesRoot`: `JSON.stringify(value)` leaf values committed VERBATIM as TEXT via the
  `set_commit(cast(... as text))` convention; the empty map is a real root over zero leaves, not `''`).
- `kind` — TEXT (type-substitution defence).
- `keyClass` — `'routine'` or `'high'` (= `fact.key`), TEXT.
- `tally` — the `(e)` binding; `''` for a lift-scoped fact (`convene`/`abandon`/`seal`).
- `slotField` — the `link(i)` slot, **INTEGER affinity** (a JS number → `TAG_INT`, exactly as the record
  preimage binds `thresholdNum`/`thresholdDen`). The "no slot" sentinel is the integer `-1`.
- `extends` — the predecessor `factId` (chained `link(i)` → `link(i-1)`); `''` when absent, TEXT.
- `arcRoot` — the `secede(arc)` binding: an **order-preserving**, length-framed `digest([...arc], 'sha256',
  'base64url')` (NOT a sorting `set_commit` — route order carries meaning, so `[a,b,c]` ≠ `[c,b,a]`); `''`
  (empty string, TEXT) when the fact has no arc.
  - **Reproduce arcRoot as a disclosed column, not inside a static CHECK.** Unlike the `set_commit` roots
    (`valuesRoot`/`votersRoot`/`linksRoot`), which take ONE json-text argument and so can be rebuilt from a
    `json_group_array` column *inside* a fixed CHECK, `arcRoot` is a **variadic** `digest(...members)` — a
    static CHECK cannot spread a runtime-variable member count into positional `digest` arguments. So store
    `arcRoot` as a disclosed column (Approach A, like the record's roots) and let the outer chit-digest
    CHECK bind that column; the DB-parity test below proves the stored root by building the `digest(...)`
    call with the right arity *dynamically* in test SQL. If a future schema must re-derive `arcRoot` from
    stored arc members *inside* a CHECK, the crypto plugin has no order-preserving aggregate for it yet —
    that is new plugin work, not a transcription.

The signer is NOT in the preimage: `verify()` uses the signer's key, and the engine checks the signing key
against the claimed signer separately (see § What the engine must build).

### The chit-digest DB-parity test the consumer must add

`recordDigest` byte-parity against a real Quereus database is already gated by
`packages/taleus-core/src/lift/digest-parity.test.ts` (the 12-field record preimage). The consumer must add a
**sibling** test for the chit-fact preimage — the same gate for chits:

- Mirror `digest-parity.test.ts`: register the crypto plugin on a real `Database`, then for each fixture
  rebuild the digest through SQL and assert equality.
- Import the frozen golden vectors from this package — `import { chitDigestFixtures } from 'tallynet'`
  (`src/consensus/chit-digest-fixtures.ts`) — and for each fixture rebuild `expectedDigest` by calling the
  database `digest(...)` over the **same field list above**: `slotField` bound as an INTEGER (sentinel `-1`),
  every other field as TEXT, and `valuesRoot` recomputed with the same `set_commit` cast-to-text convention
  the record parity test already pins (`dbValuesRoot`). Assert the database digest equals `expectedDigest`.
- The consensus-face family (`consensusFaceFixtures`) needs **no new digest SQL**: those `expectedDigest`s are
  `recordDigest` outputs, already covered by the existing record `digest-parity.test.ts`. The consumer need
  only show that `consensusFace(kind)` picks the right face (so the right, already-gated preimage is used).

This is the same load-bearing guarantee the record parity test states: if the off-database bytes and the
database bytes differ by one byte, signer and schema check different values and every chit-append silently
fails.

### The wire / observer bundle

A chit does not travel alone: on the wire (and to any observer that re-checks authenticity), a `ChitProof` is
bundled **beside a `LiftRef`** — the immutable lift core (`src/ruleset/chit-proof.ts`: the 7-field record core,
of which `chitFactDigest` reads 4). The stored chit row keeps that core in the strand's own columns, so the
persisted form need not duplicate it; the transport form carries it so the receiver can rebuild both
preimages. TallyNet defines the shapes only — it builds no transport here.

## § What the engine must build

TallyNet ships the three pure, never-throwing read-outs over this data model (`src/ruleset/chit-proof.ts`,
re-exported from the package root). The engine and the schema **re-check every incoming chit with them** and
raise an alarm + dispute-file entry on an `ok: false` verdict; neither read-out moves a tally value.

- **`chitProofAuthentic(verifier, liftRef, bundle, resolveKey)`** — the authentic gate. For the chit and
  each proof fact it selects the preimage by `consensusFace(kind)` (a consensus face → `recordDigest`, else
  `chitFactDigest`), resolves the signer's key, rejects a `signerKey` that disagrees with it, and verifies
  the signature. The first failing fact short-circuits with a greppable `reason`
  (`forged:<kind> by <signer>`, `high-key-unresolved:<signer>`, `key-unresolved:<signer>`,
  `key-mismatch:<signer>`) and the attributable `signer`.
- **`chitProofSufficient(ctx, chit, proof, tallyFacts?)`** — the sufficiency gate: `licenceValid` for the
  chit over `proof ∪ tallyFacts`. The key-class demand (`key: high`) lives inside the evaluator, so this gate
  is fully independent of authenticity.
- **`chitVerdict(verifier, liftRef, ctx, bundle, resolveKey, tallyFacts?)`** — authentic then sufficient,
  combined into one `{ ok, authentic, sufficient, reason, signer }`. `sufficient` is `null` when the chit was
  not authentic (the verdict short-circuited). This is the record an app shows a person; a caller turns an
  `ok: false` into the engine's existing `Alarm` shape (`src/ruleset/evaluator.ts`) — the read-outs do not
  duplicate `alarms()`.

### `resolveKey` — the key the engine must supply

`chitProofAuthentic` takes `resolveKey(member, keyClass) → base64url key | undefined`, the one seam between
this generic check and the engine's knowledge of the lift:

- **routine** facts resolve to the member's node (topology) key — the key at that member's topology
  `address`.
- **high** facts resolve to the key the signer's **promise named**. A promise carrying a high key is **not
  yet in the promise (`P`) face** and is the engine's to build (do not change the promise shape to add it).
  Until a high key is resolvable, a high-keyed chit reads `high-key-unresolved` — never a guess.

Returning `undefined` is a clean "no such key": the fact is not authentic, attributed to its signer.

### What the schema transcribes

The tally-strand schema (`packages/taleus-core/schema/`) re-checks both gates at chit-append time so a partner
**cannot append a chit the engine would reject**:

- the **authentic** check — the two preimage families above (§ Chit proof encoding), rebuilt from the chit
  row's columns with the platform's generic `digest(...)`/`verify(...)`;
- the **sufficiency** subset — the licence `by` + key class + `requires` operator subset
  (`docs/rule-language.md` § 8), evaluated over the chit's carried proof.
