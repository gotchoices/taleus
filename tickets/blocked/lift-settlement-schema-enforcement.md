description: When a lift settles, a user's tally database must independently confirm a majority of the agreed voters approved it; the way the ticket said to do that turns out not to be expressible in the database's rule language, so we need a decision on which of two workable alternatives to use.
files: packages/taleus-core/schema/draft1.qsql (PendingLift, Ledger LiftFinalize, LiftVoid), packages/tallynet/src/consensus/digest.ts, packages/tallynet/src/digest.ts, node_modules/@optimystic/quereus-plugin-crypto/dist/index.d.ts
----

## Plain-language summary

A **lift** is a multi-party credit-clearing transaction. It settles when a majority
of its agreed **voters** (the members nominated to arbitrate it) sign off. Each party's
tally is a separate shared database (a Sereus *strand*), and each database enforces its
own rules: a settlement row is only accepted if the database can itself verify the voters
approved it — there is no trusted server, so the database constraint *is* the safety
boundary (`docs/architecture.md` § Why constraints instead of a consensus protocol).

The plan ticket `9.1-feat-tallynet-bind-taleus-core` said each tally settles its edge by
verifying, in the schema, that *"a deciding majority of the record's voter set signed `C`
over TallyNet's record digest."* **That specific instruction cannot be carried out as
written**, and the alternatives differ enough that a human should choose. This is the one
decision in that binding that is not ours to make by default.

## Why the stated design does not work

"TallyNet's record digest" is computed one specific way: deterministic **DAG-CBOR**
encoding of the lift record, then SHA-256 (`packages/tallynet/src/digest.ts`,
`packages/tallynet/src/consensus/digest.ts`). A voter's `C` signature is over *those*
bytes.

The tally database verifies signatures with the Quereus crypto plugin's `verify(digest, sig,
key)`. But that plugin's `digest()` is a **different** encoding — an injective framed-tuple
format (`encodeFields`), not DAG-CBOR (`node_modules/@optimystic/quereus-plugin-crypto`).
The plugin offers **no** DAG-CBOR structured-encode function. So a schema `CHECK` constraint
has no way to recompute the bytes the voters actually signed, and every settlement would
fail to verify.

Even setting the encoding aside, recomputing the record digest inside a `CHECK` would mean
reconstructing the *entire* nested lift record (topology, payload, the canonically-sorted
promise set) in SQL and encoding it byte-for-byte like TallyNet does — impractical and
fragile.

**Important scope note:** this blocks only the **live Quereus schema** enforcement. The
**agent layer** (`taleus-core`) runs TallyNet itself, so it *can* compute the real record
digest and verify the voter majority directly. The binding proceeds now at the agent layer
(decided: see `9.2-tallynet-bind-and-settle`), exercised by the in-memory strand and the
simulator. No live Quereus runner is wired in this repo yet
(`packages/taleus-core/src/lift/commit.ts` port NOTE), so the live schema is not on the
critical path for the simulator work this binding unblocks — but it must be settled before
real tally strands can settle lifts.

## The two workable options

Both need the schema to count a **variable-size voter majority** over a passed-in set of
signatures (a correlated `verify()` per voter, `count ≥ threshold`). Confirming that
in-`CHECK` counting is expressible in Quereus (e.g. via `json_each` table expansion) is part
of whichever option is chosen; if it is **not** expressible, that itself is a finding for
this decision.

**Option A — teach the schema TallyNet's digest (keeps "voters sign once, over the record").**
Register a `tallynet_record_digest(record)` SQL function in the Taleus schema runner
(`taleus-sereus` / `taleus-node` compose the plugins, so they can register one that reuses
`tallynet`'s own canonical encoder — the schema `.qsql` only names the function, staying
layering-clean). The finalize row carries the full record; the `CHECK` calls
`verify(tallynet_record_digest(New.Record), voterSig_i, voterKey_i)` for a majority, and
separately confirms this edge appears in `New.Record.topology.links[myNonce]` with matching
terms.
- *Pro:* matches the ticket's stated model exactly — voters sign only their one `C`, no extra
  signature, graph privacy preserved (the record's links are keyed by per-session nonce, not
  tally CID).
- *Con:* a new cross-primitive digest function to register and pin byte-identical to
  `tallynet`; the full record travels in the finalize row.

**Option B — voters additionally sign a schema-computable settlement digest (uses the existing
plugin digest).** Each voter signs, *once per lift* (not per edge), a Taleus settlement digest
= the stack's `digest()` over the route's settlement tuple `[sessionCode, transactionCode,
liftContract, <each edge's (nonce, issuer, units, date, expiry) in canonical nonce order>]`.
It rides as the opaque `attachment` on the voter's `C` signature (the seam already exists:
`TrxParticipantResource.resolveAttachment`, `Signature.attachment`). The schema recomputes it
with its own `digest()` and verifies the majority.
- *Pro:* no new digest function; uses primitives the schema already has.
- *Con:* voters sign twice (their `C` plus the settlement attachment); contradicts the ticket's
  "this retires the per-edge `attachment` seam" — it repurposes the attachment for a
  per-*route* (not per-edge) settlement proof, which is cheap (voters × 1) but still a second
  signature.

## Recommendation

**Option A.** It honors the decided voter model literally (one signature per voter, over the
record), keeps the attachment seam retired as the ticket intends, and the runner-registered
function is a clean place to reuse `tallynet`'s canonical encoder. Option B is the fallback if
registering a cross-primitive digest function proves undesirable or if in-`CHECK` majority
counting forces a simpler preimage.

## What a decision unblocks

Resolving this produces one implement ticket: **update `draft1.qsql`** — generalise
`PendingLift` / `Ledger` `LiftFinalize` / `LiftVoid` from the single-referee shape
(`RefereeKey`, `RefereeSignature`, per-edge digest) to voter-set settlement per the chosen
option. The agent-layer behaviour in `9.2-tallynet-bind-and-settle` is the authoritative
behavioural spec the schema must match. Until then the `.qsql` keeps its single-referee shape
with a NOTE pointing here.

## Decision needed

1. Option A or Option B?
2. Confirm (or refute) that a variable-size voter-majority count is expressible in a Quereus
   `CHECK`. If not expressible, settlement verification cannot live in the schema at all and a
   different enforcement point is needed — escalate that here.
