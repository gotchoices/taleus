description: Let the tally-network simulator vary a link's delivery time from one message to the next (jitter), instead of giving each link a single fixed speed, so timing experiments can see what a bursty, variable network does — not just one with a steady slow tail.
prereq:
files: packages/tallysim/src/sim/conditions.ts, packages/tallysim/src/sim/late-commit-runner.ts, packages/tallynet/src/testing/network.ts
----

## What and why

Today the simulator's conditions layer draws each link's latency **once** and fixes it for the whole run: a link
is "a 120 ms link" for every message it carries. The late-commit timing experiment (13.69 / 13.71) therefore sees
a *static* spread of link speeds — a slow tail, but a **steady** one. A real network also jitters: the *same* link
delivers fast now and slow a moment later (queueing, retransmits, GC pauses). Per-message jitter would let the
experiments measure the late/dark rate a bursty network produces, which can differ from a static-spread network at
the same median/p95.

This was the optional "smallest change" item in ticket 13.71 and was deferred from it, because it is **not** a
small additive field — see below.

## Why it is more than a one-liner (the shape of the work)

`compileConditions(network, spec, seed)` currently returns a **static** `Record<string, LinkCondition>` — one
`latencyMs` per link. The tallynet test harness (`packages/tallynet/src/testing/network.ts`) already supports a
**function** form of conditions, `(linkId) => LinkCondition | undefined`, and already calls it **per delivery**
(`resolveCondition` at ~line 1009, reached from both the discovery push at ~line 995 and the consensus push via
`pushCondition` at ~line 831). So jitter needs **no change to tallynet**: it is a conditions-layer change that
returns the function form, where each call draws a fresh `latencyMs = base ± jitter` from a **dedicated seeded
stream** (independent of the network / workload / consensus / conditions-selection streams, so it never perturbs
them). Mechanically:

- A new optional `jitter` field on `ConditionsSpec` (default off ⇒ current static behaviour exactly, byte-for-byte).
- When set, `compileConditions` returns (or additionally exposes) a function form whose per-call draw comes from a
  dedicated `SeededRandom`, with a **defined, reproducible draw order**. The order of `resolveCondition` calls is
  deterministic under the single-threaded VirtualClock, so a single seeded stream replays — but this must be
  pinned and tested, because draw order is the fragile part.

## Open questions for whoever plans this

- **Reproducibility / byte-stability.** The late-commit experiment is `byteStable: true`. A per-delivery draw off
  one stream is deterministic *in principle*, but the draw order couples to scheduling; confirm it survives
  `verify.sh` before marking any jitter spec byte-stable, or keep jitter specs **out** of the byte-stable set.
- **Reference-latency definition.** 13.71 keys the deadline allowance to a per-link reference (median / p95 of the
  *static* per-link latencies). With jitter there are two candidate populations — the base per-link latencies vs.
  the realized per-delivery delays. Decide which the reference is computed over and say so.
- **Scope.** Does jitter belong only in the late-commit timing experiment, or should it be a general conditions
  capability other experiments can use? If general, the capability gate / entity interface may need a say.

**Why:** a static spread understates (or overstates) the late/dark rate a variable network produces; the formal
settlement studies cite that rate, so the gap is worth knowing.
**How to apply:** when a planner picks this up, start from the function-form conditions path already in
`network.ts` (no tallynet change needed), add a default-off `jitter` field to `ConditionsSpec`, and resolve the
three open questions above before emitting an implement ticket.
