description: Add a test in the Taleus engine that re-derives each chit's signing fingerprint using the real database engine and checks it matches what TallyNet computed, so the two can never silently drift apart.
files: packages/taleus-core/src/lift/digest-parity.test.ts, packages/tallynet/src/consensus/chit-digest-fixtures.ts, packages/tallynet/src/consensus/digest.ts, packages/tallynet/docs/integration.md
difficulty: medium
----

# Add the chit-fact digest database-parity test in `taleus-core`

## Why this exists

TallyNet now computes the exact byte preimage each tally-level chit fact is signed over
(`chitFactDigest`, `packages/tallynet/src/consensus/digest.ts`). The whole reason that preimage is built
with the storage stack's framed `digest()` (not DAG-CBOR) is so a real Quereus database can rebuild the
**same bytes** from its own columns — the signer signs off-database exactly what the tally schema later
recomputes and checks. TallyNet holds no database, so it can only pin the preimage against itself (frozen
golden vectors in `chit-digest-fixtures.ts`). The genuine guarantee — that TallyNet's off-database bytes
equal what the database's own `digest()`/`set_commit()` produce — can only be proven in `taleus-core`,
which runs a real Quereus `Database` with the crypto plugin registered.

That proof does **not** exist yet. `packages/taleus-core/src/lift/digest-parity.test.ts` already does
exactly this for the *record* preimage (`recordDigest`, the 12-field vote preimage). There is no sibling
test for the *chit-fact* preimage. Until there is, a one-byte divergence between the two sides (a field
bound as TEXT on one side and INTEGER on the other, a changed sentinel, a drifted domain tag) would go
completely uncaught until chit-append silently fails against the schema in production — the single most
load-bearing follow-through from ticket `tallynet-chit-fact-digest`.

This is tracked as `debt-` because nothing consumes the chit-fact path yet (no engine read-out, no chit
persistence); it guards a dormant path. But it can be written **now** — it needs only a real `Database` +
the crypto plugin (already how `digest-parity.test.ts` works) and the fixtures TallyNet already exports.
It does **not** need the chit-row table or its CHECK to exist first.

## What to build

A new test (mirror `digest-parity.test.ts`'s structure: `registerCrypto(new Database())`, then rebuild
each fixture's digest through SQL and assert equality):

- Import the frozen golden vectors from TallyNet: `import { chitDigestFixtures, consensusFaceFixtures, arcReversedFixture } from 'tallynet'`
  (source: `packages/tallynet/src/consensus/chit-digest-fixtures.ts`).
- For each `chitDigestFixtures` entry, rebuild `chitFactDigest`'s field list via the database `digest(...)`,
  following the transcription in `packages/tallynet/docs/integration.md` § Chit proof encoding **exactly**:
  - field order: `[ CHIT_FACT_DOMAIN, transactionCode, sessionCode, ruleSet, valuesRoot(ruleSetValues), kind, keyClass, tally, slotField, extends, arcRoot ]`;
  - **`slotField` bound as INTEGER** (sentinel `-1`), every other field as TEXT;
  - `valuesRoot` recomputed with the same `set_commit` cast-to-text convention the record parity test
    already pins (`dbValuesRoot` in `digest-parity.test.ts`);
  - `arcRoot` rebuilt by building the `digest(...)` call with the arc's arity **dynamically in test SQL**
    (the arc is variable-length; a static CHECK cannot do this — see the `arcRoot` NOTE in `digest.ts` and
    the integration.md bullet). The reversed-arc vector (`arcReversedFixture`) must produce a *different*
    root than its forward form.
  - Assert the database digest base64url-equals the fixture's frozen `expectedDigest`.
- For `consensusFaceFixtures`: no new digest SQL is needed — those `expectedDigest`s are `recordDigest`
  outputs already gated by the record `digest-parity.test.ts`. Only assert that `consensusFace(kind)`
  (exported from `tallynet`) picks the right face, so the already-gated preimage is the one used.

## Note for whoever designs chit persistence later

When the tally-strand chit-row schema + CHECK are actually built, revisit `arcRoot`: store it as a
disclosed column (Approach A, as the record stores `valuesRoot`/`votersRoot`/`linksRoot` roots) and let
the outer chit-digest CHECK bind that column — do **not** try to re-derive `arcRoot` from the stored arc
members inside a static CHECK. The `set_commit` roots can be rebuilt from a `json_group_array` column
inside a CHECK (one json-text argument); `arcRoot`'s variadic `digest(...members)` cannot, and the crypto
plugin exposes no order-preserving aggregate for it. That gap is new plugin work if it is ever needed, not
a transcription.
