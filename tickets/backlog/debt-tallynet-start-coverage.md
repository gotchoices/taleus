----
description: Add tests that begin a lift through the new "start" call for more lift shapes, so the proof that a real start produces a byte-identical lift covers circular and payee-originator cases, not just the simple linear one.
prereq: tallynet-settlement-originator-hold
files: packages/tallynet/src/settlement/settlement.e2e.test.ts, packages/tallynet/src/settlement/node.test.ts, packages/tallynet/src/settlement/test-harness.ts
difficulty: easy
----

`SettlementNode.start(...)` (the originator entry point) and its `startLift` harness helper landed with
`13.893-tallynet-settlement-start`. `start` is additive, so the existing suites still pass seeding lifts by
hand; only the happy-path linear commit case was converted to begin through `startLift`, plus one new
refusal case. This ticket widens the coverage so `start` is exercised across the lift shapes it must handle.

## Why it is debt, not a bug

`start` is covered for the linear, payer-originator path (the converted happy-path case + five refusal unit
tests + the route-illegal refusal). The gaps below are *untested interactions*, not known-broken behaviour —
hence a hardening ticket, not a fix.

## What to add

- **Circular `startLift` case.** The circular e2e lift (`settlement.e2e.test.ts`, "circular lift (each
  member on two tallies)", ~line 319) still seeds the originator's promise by hand
  (`signFact(...) + ingest(...)`). Convert it to `startLift(net, ringC, members, links)`. On a circular lift
  the origin is payer **and** payee, so this also exercises the **payee-originator** interaction the linear
  cases cannot: the originator is a `['P','V']` member, so on the ensuing advance its driver should also
  propose its own `vote.commit` (gated normally through `consensusGatePasses` — only the *promise* uses the
  explicit-sign path). Assert the lift still commits with the same per-tally releases the hand-built version
  asserts, proving `start` is byte-identical for this shape too.

- **Payee-originator no-duplicate-promise unit test.** The existing no-duplicate-promise test
  (`node.test.ts`, "start seeds exactly one originator promise") uses a *payer*-originator. Add the mirror
  where the originator is also the payee/voter, asserting exactly one `promise@origin` fact *and* that its
  own `vote.commit` is signed once on advance (no duplicate of either).

- **Remaining e2e conversions (optional, mechanical).** The void path, and the three production-driver
  cases (payee-decides, escalation-ladder `{ abandonNeed: 2 }`, repairable-release) still seed by hand. The
  original implement ticket asked for these to be converted to `startLift`; they are low-risk two-line swaps
  (replace the `signFact(...) + ingest(...)` seed with a `startLift(...)` that reads `tx` off the return).
  Convert the ones where origination is what the test models; leave the restart/takeover/order-independence
  cases hand-seeded (they ingest into a specific member over a specific store and `start` would change what
  they prove).

## Ordering note

`prereq`-chained after `tallynet-settlement-originator-hold`: whichever way that decision lands may change
how the originator's promise is signed (gated vs explicit), which the new tests should assert against. If
that ticket is resolved as "keep as built", this ticket can proceed as written.
