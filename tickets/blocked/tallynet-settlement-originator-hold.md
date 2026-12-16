----
description: When a node begins a lift, it skips the step that reserves its own money for the duration — unlike every other party on the lift, and unlike the old code path. Decide whether that is correct.
files: packages/tallynet/src/settlement/node.ts, packages/tallynet/src/consensus/resource.ts, packages/tallynet/src/consensus/participant.ts
----

## The decision needed

In the settlement engine, the host (Taleus) owns the money. TallyNet drives the promise/commit
protocol and, at each party's promise step, calls back into the host through the **resource port**
(`packages/tallynet/src/consensus/resource.ts`):

- `acceptsProposal` / `shouldPromise` — may this party take part on these terms?
- `promise(ctx)` — **set the money aside** (the "hold") for as long as the lift is pending.
- `release(ctx, { success })` — called exactly once at the end to free the hold (committed or voided).

Every party reaches those callbacks the same way: its driver proposes the party's `promise`, and the
node runs it through an internal gate (`consensusGatePasses`) that calls the three hooks above in order.

**The new `SettlementNode.start(...)` entry point does not do this for the party that begins the lift
(the originator).** `start` signs the originator's own promise directly and seeds it, so the gate never
runs for it. The driver re-proposing that promise on the next step is skipped (the fact is already held),
so the hold hook **never fires for the originator's own promise**. The release hook, however, *does* still
fire for the originator's tally at the end — so a host sees a `release` with no matching `promise` hold for
the party that started the lift.

The old, pre-settlement code path (`TrxParticipant.proceed`, `packages/tallynet/src/consensus/participant.ts`)
did run the full gate — including the hold — for the originator. So this is a behavioural change from the
legacy engine, not a property it always had.

**Why a human decides this, not the review:** it is a contract question about the settlement design
(`packages/tallynet/docs/design.md`, developer-owned while the redesign is open), and the two readings are
both defensible:

- **The originator holds its own credit (keep `start` as built).** A party that calls `start` has already
  decided to proceed and can reserve its own money before/around the call; routing its promise back through
  the host's accept/should/hold gate would be redundant. If this is the intended contract, document it on
  the resource port — specifically that `release` may fire for the originator's tally with no prior
  `promise` hold — so a host implementer tolerates it.
- **`start` must route its promise through the hold (change `start`).** If the hold is TallyNet's job for
  *every* party, `start` should sign through the gated path (or call `resource.promise` explicitly) so the
  originator's money is reserved for the pending window exactly as every other party's is, and `release`
  always balances a prior `promise`. This reintroduces the gate the explicit-sign path deliberately skipped,
  and must preserve the current guarantees ("nothing stored or signed on any refusal"; the originator's
  seed promise is byte-identical to the hand-built one the suites assert on).

## Not observable in tests today

The test harness's `resource.promise` is a no-op (`packages/tallynet/src/settlement/test-harness.ts`), so
no current test catches the asymmetry. Whichever way this is decided, a test with a hold that actually
records (asserting the originator's tally is or is not held) should pin the chosen contract.

## State on entry

`start` is implemented, gates pass (lint, build, 1122 tests). The exact bypass site carries a `NOTE:`
comment pointing here (`packages/tallynet/src/settlement/node.ts`, in `start`, just before the promise is
signed). No code change is required to *keep* the current behaviour — only to change it, plus a
resource-port doc note either way.
