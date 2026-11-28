description: With the "well-known hub" voting policy, if the busiest hub happens to be the payer (or any node earlier on the payment's route than a node that names it), record-building still crashes and aborts the whole payment sweep — the same crash a sibling fix only partly closed.
prereq:
files: packages/tallynet/src/discovery/participant.ts, packages/tallynet/src/testing/consensus.test.ts, packages/tallysim/src/sim/voter-harness.test.ts, packages/tallysim/src/sim/well-known.ts, packages/tallynet/docs/STATUS.md
difficulty: medium
----

## What's wrong

The sibling fix `bug-well-known-on-route-voter-duplicate` (now complete) closed the case where the
`voterNomination: 'well-known'` hub sits on the route and nominates **itself**: `prependMatch` now folds
that self-nomination into the hub's own `[P, V]` member instead of appending a duplicate.

But the `well-known` policy makes **every** node on the route nominate the one hub. The fix only handles the
hub nominating *itself* (and hubs that are *downstream* of whoever names them, which fold via the existing
"upgrade" path). It does **not** handle a hub that is **upstream** on the route of a node that nominates it —
most importantly **the hub being the originator** (the payer). When the busiest node in the graph is the one
starting the payment, every downstream node nominates it, and the record still carries it twice:

```
Error: Duplicate member entry in topology
```

Same hard throw, same uncaught abort of the whole consensus sweep (`runConsensusQueries` does not try/catch
the per-query `runLiftForOutcome`) as the original bug — just at a different route position.

### Why it happens (mechanism)

Members are prepended on the discovery return trip, from the terminus back toward the originator; the
originator prepends **itself last**. Consider a line `O—A—Z`, originator `O`, where the hub is `O`:

- `A` prepends itself carrying `dependsOn: [O]` (A nominates the hub O). At that moment `O` is **not yet** in
  `plan.members` (O prepends itself last), so O lands in `prependMatch`'s `missing` branch and is **appended
  as a stray `[V]`-only member** with O's key.
- `O` then prepends itself as `[P, V]` (its own self-nomination folds in fine).
- The plan now holds **two** members with O's key — the stray `[V]` from A's nomination and O's own
  `[P, V]` — and `mintRecord` / the `NoDuplicateMembers` consensus rule throws.

This is precisely the `NOTE:` already standing in `prependMatch` (search for "UPSTREAM of its nominator").
That note calls the case "not reachable today" — but it **is** reachable under the `well-known` policy, which
is the whole point of this family of tickets: `well-known` can and does nominate an upstream on-route node
(the originator) whenever the highest-degree node is the payer.

### Reproduced

Direct call to the exported `prependMatch` (built `tallynet`), simulating line `O—A—Z` with the hub = `O`
(every node nominates O; A's nomination of O is upstream):

```
after A: [ {P, key:A, dependsOn:[O]}, {P, key:Z}, {V, key:O, physical:dial:O} ]   ← O appended as stray [V]
after O: [ {P,V, key:O, physical:dial:O}, {P, key:A, dependsOn:[O]}, {P, key:Z}, {V, key:O, physical:dial:O} ]
COUNT of O members: 2   → mint throws "Duplicate member entry in topology"
```

## Why it is dormant today (but reachable)

Same posture as the original bug: no committed scenario runs a **linear** `well-known` sweep, so nothing
trips it yet. The likely first caller is the backlog feature `tallysim-multivoter-and-vote-no` (top-`k`
hubs, linear sweeps) — any sweep query whose originator is the chosen hub hits this. It is reachable purely
from the public `voterNomination: 'well-known'` config knob plus a graph where a high-degree node is the
payer; no new code needed to trip it.

## What a fix needs to address

- **Dedup the self-prepend against an already-present same-key member.** When `prependMatch` builds
  `asDependent` (the member it prepends), if `plan.members` already contains a member with the same address
  (an upstream nominee appended earlier by a downstream nominator's `missing` branch), union that member's
  roles/physical/secret into `asDependent` and **drop the earlier copy** instead of prepending a second one.
  This is the symmetric counterpart of the self-nomination fold already in place, and it also retires the
  standing `NOTE:` in `prependMatch`.
- **Mind the DAG-CBOR digest.** The folded member's role order and position are part of the signed member
  record (`unionMemberTypes` keeps `a`'s order deliberately). Keep the folded member minted once at the
  originator with a deterministic shape so every node's digest still agrees — mirror the ordering discipline
  the existing self-nomination fold uses.
- **Add tests at both layers** (the floor): a `tallynet` `consensus.test.ts` case "an upstream on-route
  nominee folds to ONE `[P,V]`" (hub = originator, asserts one `[P,V]`, sole voter, committing lift, no
  throw), and a `tallysim` `voter-harness.test.ts` case driving `makeNomineesFor(..., 'well-known')` on a
  small graph whose highest-degree node is the originator.
- **Decide whether `missing` should ever carry the originator at all**, or whether the cleaner fix is to
  recognise at fold time that any `[P]` participant will self-prepend and so must never be materialised from
  a `dependsOn` nomination. Either way the invariant is: a route participant appears exactly once, as a
  single `[P,...]` member, regardless of who nominates it or in what order.

## Relationship to the other remaining gap

Separate from the pre-existing "terminus's own nomination is lost" limitation (a target node's `dependsOn`
is not conveyed through its neighbour's `peerMatch`; see `makeFindAddress` in `tallynet` `network.ts`). That
one **drops** a vote (no crash); this one **crashes**. A complete `well-known`-on-route story eventually
wants both closed, but they are independent.
