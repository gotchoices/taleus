description: Three settlement test files each keep their own private copy of the same test-setup helpers (fake keys, signing, a tiny simulated network); pull that shared scaffolding into one module so the copies stop drifting.
prereq:
files: packages/tallynet/src/settlement/node.test.ts, packages/tallynet/src/settlement/settlement.e2e.test.ts, packages/tallynet/src/settlement/drivers/payee-decides.test.ts
difficulty: medium
----

## Why

Three settlement test files now hold near-identical copies of the same test fixtures:

- `packages/tallynet/src/settlement/node.test.ts` — `makeSigner`, `keyring`, `liftRefFor`, `signFact`
- `packages/tallynet/src/settlement/settlement.e2e.test.ts` — the above **plus** `liveCodes`, `buildNet`
  (the clocked peers-map network harness)
- `packages/tallynet/src/settlement/drivers/payee-decides.test.ts` — the full set again (added in
  ticket 13.8611; the ticket explicitly sanctioned lifting the fixtures rather than extracting under
  budget)

These are the scaffolding every settlement test needs: a keyring of fake ed25519 identities, a helper
that signs a fact the way a real node would, a builder for the lift's immutable description, and a tiny
in-memory network of nodes that pass signed facts to each other on one shared virtual clock. Each copy
is a chance for the three to drift apart, and any real change to how a node is wired has to be made three
times.

## What to do

Extract the shared fixtures into one module (e.g. `packages/tallynet/src/settlement/settlement-test-harness.ts`
or a `__fixtures__` sibling — match whatever convention the package already uses for test-only helpers)
and re-point all three test files at it. The `NodeSpec`/`NetNode`/`Net` types and the `buildNet` network
harness are the bulk of the value; the per-file bits that genuinely differ (the specific topologies, the
`referenceDriver` in the e2e file, the `payeeDecidesDriver` wiring in the drivers test) stay in their own
files.

This is mechanical test-only debt, no production code involved — but it re-points three **passing**
suites, so do it deliberately and re-run `yarn build && yarn lint && yarn test` from `packages/tallynet`
to confirm the full suite (41 suites / 1007 tests at time of filing) stays green and byte-for-byte
behaviour is unchanged.

## While here

Decide where the two network-level `payee-decides` happy-path proofs belong. Ticket 13.8611 was asked to
extend `settlement.e2e.test.ts` with concrete-driver commit/void cases but instead proved them in
`drivers/payee-decides.test.ts` through the copied harness. Once the harness is shared, either home is
cheap; pick one and note the choice so a future reader is not surprised to find network proofs split
across two files.
