description: A clearing lift that pays value around a loop back to the originator finds no route yet — the adapter only knows how to search for a payment to someone else, so circular lifts come back empty.
prereq:
files: packages/taleus-core/src/lift/discovery-adapter.ts, packages/taleus-core/src/lift/discovery-adapter.test.ts, packages/tallynet/src/discovery/originator.ts, packages/tallynet/src/discovery/participant.ts
difficulty: medium
----

## What this is

Taleus supports two kinds of lift (`LiftQuery.kind`): a **payment** (send value to another
party) and a **circular** (a clearing lift that sends value around a loop and back to the
originator). The TallyNet discovery adapter (`TallynetDiscoveryAdapter`, landed in
`9.206-tallynet-bind-discovery-adapter`) handles payments. It does **not** yet find a real
circular route — a circular lift currently returns no candidates (`found: false`).

### Why

For a circular lift the adapter sets the search target to the originator's own key
(`targetFor` → `{ address: { key: this.selfKey } }`). TallyNet's search then self-matches at
**round 0**: the originator is already the target, so it returns a degenerate zero-hop plan
with an **empty path** before the search ever leaves the node. That empty plan is not a usable
route — a clearing lift needs a genuine loop `O → … → O`, not a zero-length one.

The review pass added a guard so this empty plan is dropped instead of crashing (it used to
throw `accumulateRoute: empty route`, breaking the port's "never throw for not-found"
contract — see the `plan.path.length > 0` filter in `discover`). With the guard in place a
circular lift is safe but **unproductive**: it always returns `[]`.

### What real circular-lift discovery needs

Making circular lifts actually route requires suppressing (or deferring) the originator's
round-0 self-match so the search fans out and only concludes when it arrives back at the
originator via a real path of one-or-more hops. That is a TallyNet-side question as much as a
Taleus-side one:

- Decide where the round-0 self-match is suppressed for a circular search — in the adapter
  (e.g. the originator's `findAddress` reports `selfIsMatch: false` on the entrance round and
  `true` only when reached over an inbound link), or in TallyNet's originator/participant loop
  (`packages/tallynet/src/discovery/originator.ts`, `participant.ts` `buildMatchPlans`).
  Confirm which layer owns this before coding — the engine doc-comment
  (`packages/tallynet/src/discovery/engine.ts`) currently asserts circular "is already handled
  (the local participant's entrance self-matches at round 0)", which is exactly the degenerate
  behaviour; that note needs reconciling with whatever this ticket decides.
- Once a real loop can be returned, confirm the adapter's path→edge conversion and the Taleus
  backward accumulation cost it correctly (the closing edge back to the originator is owned, so
  `owned[nonce]` should resolve a `linkId` for both the first and the last edge of the loop).

### Acceptance

- A circular `LiftQuery` over a looped graph (`O → M → … → O`) returns a costed
  `CandidateRoute` whose path is a real loop, with the originator's owned edges carrying their
  `linkId`s.
- The `discover` empty-path guard stays (self-pay and any other degenerate self-match must
  never throw), with its regression test.
- The `engine.ts` circular note is corrected to describe the real mechanism.

### Scope note

Dormant today: nothing in production constructs a circular `LiftQuery` or wires
`TallynetDiscoveryAdapter` into a live agent yet (the consensus slice `tallynet-bind-engines`
and downstream tickets do the wiring). So this is hardening a supported-but-unexercised path,
not fixing a live break — hence `debt-`, not `bug-`.
