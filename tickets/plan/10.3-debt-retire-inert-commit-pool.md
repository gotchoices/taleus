description: A once-needed holding area for early commit votes is now never used, but its plumbing is still wired through the code and storage; remove the dead machinery so the next reader is not misled into thinking it still does something.
files: packages/tallynet/src/consensus/participant.ts, packages/tallynet/src/consensus/store.ts, packages/tallynet/src/consensus/types.ts, packages/tallynet/src/consensus/signature.ts, packages/tallynet/src/consensus/participant.test.ts, packages/tallynet/src/consensus/store.test.ts
difficulty: medium
----

Background: the record-digest cutover (`tallynet-record-digest-cutover`) removed the promise set from
the value a lift voter signs, so a commit vote (`C`) now verifies the instant it arrives — exactly as a
void (`NC`) always did. Before the cutover, a `C` could not be verified until every participant had
promised, so an early-arriving `C` was parked in a durable **side pool** (keyed by transaction code,
capped per voter) until the promise phase completed. That side pool is now **inert**: nothing is ever
pooled. The implementer deliberately left the machinery in place for store-shape stability and documented
it as separate cleanup. This ticket is that cleanup.

The inert surface (every piece is dead or unread today, each already carrying an `INERT`/`unreachable`
comment at its site):

- **`participant.ts`** — `drainPendingCommits` and `drainPendingFromStore` operate over an always-empty
  pool; `validateAndMerge` still does one `getPendingCommits` read per merge (a wasted store round-trip
  on every merge — negligible for the in-memory store, a real cost once a Quereus-backed store lands);
  the `maxPendingCommitsPerVoter` config option is accepted but no longer read.
- **`store.ts`** — the `getPendingCommits` / `savePendingCommits` interface methods and their in-memory
  implementations exist only to back the above.
- **`types.ts`** — the `'pool-full'` `SignatureRejectReason` is unreachable (nothing pools, so the cap is
  never hit).
- **`signature.ts`** (and the many participant call sites) — `signRecord` / `verifySignature` keep an
  unused `_hasher` parameter and the participant still threads `this.hasher` into them; the framing hash
  is the plugin's own and the injected hasher no longer influences any signed bytes.
- **Constant** — `MAX_PENDING_COMMITS_PER_VOTER` stays exported only because tests import it.

Expected behavior after the cleanup: a commit routes straight to promotion on arrival (unchanged
outcome); the store interface, the reject-reason union, the participant config surface, and the signing
functions carry no pool/hasher vestige; the per-merge empty pool read is gone; tests that imported the
removed symbols are updated. No consensus outcome changes — this is a pure removal of dead paths, so the
existing 457 tallynet tests (plus taleus-core / tallysim) must stay green.

Out of scope: the design-doc prose that still describes the side pool as live is handled by the separate
docs ticket `9.153-settlement-digest-docs` — don't duplicate it here.
