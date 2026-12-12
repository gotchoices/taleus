# Findings: late-commit rate

**This measures delivery timing only, and is rule-independent.** Every number below is read from *when* the
self-voting decider cast its commit and *when* each route seat first received it — never from which rule the
engine settled under. A **late commit** is a commit that reaches a seat at/after that seat's per-position release
deadline (`step · position` after the decision, `grace = 0`); a **dark party** is a seat the commit never
reaches. See [`README.md`](README.md) for the model and the spec grid, and
[`../../docs/design.md`](../../docs/design.md) § Late-commit rate. All numbers are drawn from the committed
[`late-commit-rate.jsonl`](late-commit-rate.jsonl) (`N = 100`, scale-free, 50 queries, seeds `[1, 2]`).

The two headline deadline settings:

- **`subFloor`** = `step = deliveryBound` — the strict same-tick boundary; every *waiting* seat (position ≥ 1)
  loses here.
- **`atFloor`** = `step = deliveryBound + 1` — the smallest integer `step` satisfying the formal `step >
  deliveryBound`. A forward-pushed commit is never late here; any lateness is a commit that took *more than one
  hop's delivery* (a contact-point pull), any shortfall is dark.

---

## 1. The clean anchor: late rate depends on `step/deliveryBound`, not on absolute latency

`latency` spec, fast entity, no faults. Every query commits (`committed = 50`), nothing is ever dark.

| latency = `deliveryBound` | committed | dark part. | `atFloor` late (lift / part.) | `subFloor` late (lift / part.) |
|---|---|---|---|---|
| 50  | 50 | 0 | 0 / 0 | 1.00 / 0.70–0.72 |
| 100 | 50 | 0 | 0 / 0 | 1.00 / 0.70–0.72 |
| 200 | 50 | 0 | 0 / 0 | 1.00 / 0.70–0.72 |

The `subFloor` participant-late fraction is **byte-identical across all three latencies** (0.7041 at seed 1,
0.7238 at seed 2, at *every* latency) — because the classifier compares the delay `recv − decision` against
`step · position`, and both scale with latency, so only the **ratio** `step/deliveryBound` matters. This is the
**`Expire`-invariance / absolute-scale-invariance** finding, shown directly: the late/dark rate is independent of
the absolute latency (and, analytically, of the absolute `expiry`), above the commit floor. No spec here
exercises a tight `consensus.ttlMs`; the point is established by the latency axis plus the analysis's
`Expire`-cancellation (the decision and the position-0 deadline share the `Expire` origin, so it drops out — see
`sim/late-commit.ts`).

- `atFloor` (step one tick above the per-hop bound): **0 late, 0 dark — the correctness anchor.** Each hop adds
  exactly `deliveryBound < step`, so seat `i`'s delay `i · deliveryBound` is strictly below its deadline
  `i · (deliveryBound + 1)`.
- `subFloor` (step = per-hop bound): **every committed lift is late** (`lateLiftFraction = 1`), and ≈ 0.71 of all
  participants — every seat at position ≥ 1 (the decider at position 0 is never late). The participant fraction is
  < 1 only because position-0 seats (one per lift) are, correctly, never late.

The commit proof walks one hop per delivery: the unit test and a live trace both confirm seat `i`'s delay is
*exactly* `i · deliveryBound`. Committed route lengths at `N = 100` are mostly 3–4 (distribution at latency 100,
seed 1: `len2:4 len3:25 len4:19 len5:2`).

## 2. Dropped links and offline nodes do **not** cause late/dark commits — they shrink the sample

`drop` and `sleeping` specs, fast entity, latency 100 (`deliveryBound = 100`), averaged over seeds.

| `drop` | attempted | committed | dark part. | `atFloor` late | `subFloor` late (lift / part.) |
|---|---|---|---|---|---|
| 0.0 | 50.0 | 50.0 | 0 | 0 | 1.00 / 0.71 |
| 0.1 | 49.5 | 46.5 | 0 | 0 | 1.00 / 0.72 |
| 0.2 | 48.5 | 40.0 | 0 | 0 | 1.00 / 0.72 |
| 0.3 | 45.0 | 34.5 | 0 | 0 | 1.00 / 0.71 |

| `sleeping` | attempted | committed | dark part. | `atFloor` late | `subFloor` late (lift / part.) |
|---|---|---|---|---|---|
| 0.0 | 50.0 | 50.0 | 0 | 0 | 1.00 / 0.71 |
| 0.1 | 43.5 | 38.5 | 0 | 0 | 1.00 / 0.72 |
| 0.2 | 39.0 | 29.5 | 0 | 0 | 1.00 / 0.73 |

**`darkParticipantFraction` is 0 at every drop and sleeping cell, and `atFloor` late is 0 everywhere.** The cost
is a **shrinking committed sample**: `committedLiftCount` falls (drops: 50 → 34.5; sleeping: 50 → 29.5) on two
fronts — discovery loses routes (`attemptedLiftCount` falls below 50), and some found routes void at the deadline
(`committedLiftCount` falls below `attemptedLiftCount`).

The mechanism is the load-bearing honesty of this experiment: **a dropped link (or a sleeping node) drops *both*
protocol phases — the promise *and* the commit.** A route that crosses such a link never completes its promise
set, so the self-voting originator votes `NC` at its deadline and the lift **voids** — it makes no commit
decision, so it is never in the committed denominator *with* a dark seat. The lifts that do commit are exactly
those whose every link delivered, so they behave identically to the clean anchor (no dark, `atFloor` late 0,
`subFloor` late ≈ 0.71). Offline nodes are therefore a **route-loss / void** failure mode (already the subject of
`found-vs-oracle` and `commit-vs-found`), **not** a late-commit mechanism.

## 3. Interior non-relayers are the dark-party generator (committed lifts, commit forwarded to nowhere)

`dark-party` spec, **real entity**, latency 100, no contact points. Per seed (the non-relayer id set comes from a
seeded shuffle, so seeds differ).

| `nonRelayerFraction` | committed | dark part. (s1 / s2) | dark lift (s1 / s2) | `atFloor` late | `subFloor` late lift (s1 / s2) |
|---|---|---|---|---|---|
| 0.0 | 50 | 0 / 0 | 0 / 0 | 0 | 1.00 / 1.00 |
| 0.1 | 50 | 0.083 / 0.160 | 0.12 / 0.34 | 0 | 0.92 / 0.94 |
| 0.2 | 50 | 0.178 / 0.188 | 0.30 / 0.34 | 0 | 0.86 / 0.86 |

Unlike a dropped link, a **non-relayer promises normally** (phase 1 still propagates, so the promise set completes
and the originator commits — `committedLiftCount` stays 50) and then **drops only the commit-phase forward it
would relay.** The seats **beyond it, toward the payer,** never receive the commit → they go **dark**. `darkParticipantFraction`
rises with `nonRelayerFraction` (to ≈ 0.18 of all participants at 0.2), and up to a third of committed lifts carry
at least one dark seat (`darkLiftFraction` 0.30–0.34 at 0.2).

**`atFloor` late stays exactly 0** at every cell: the harm above the floor is *purely dark*, never late. The seats
that *did* receive the forward got it on time (one hop per delivery); the cut-off seats got it never. (`subFloor`
late *lift* fraction even drops slightly, 1.00 → 0.86, because a dark seat is counted dark, not late, so it
displaces a would-be-late seat.)

Dark concentrates in **longer routes**, which have more interior positions for a non-relayer to occupy
(`nonRelayerFraction = 0.2`, both seeds pooled, dark-seat fraction by route length):

| route length | dark-seat fraction (no contact) | dark-seat fraction (contact) |
|---|---|---|
| 2 | 0.000 | 0.000 |
| 3 | 0.090 | 0.076 |
| 4 | 0.269 | 0.160 |
| 5 | 0.225 | 0.100 |

A length-2 route (payer → payee, no interior seat) is never dark; the risk climbs through length 3–4.

## 4. Contact points convert dark parties into (merely) late commits

`dark-party-contact` spec — identical to §3 but `contactPoints: true`. Per seed.

| `nonRelayerFraction` | dark part. (s1 / s2) | `atFloor` late lift (s1 / s2) | `atFloor` late part. (s1 / s2) |
|---|---|---|---|
| 0.0 | 0 / 0 | 0 / 0 | 0 / 0 |
| 0.1 | 0.065 / 0.044 | 0.06 / 0.24 | 0.018 / 0.099 |
| 0.2 | 0.118 / 0.110 | 0.10 / 0.24 | 0.047 / 0.110 |

With a contact point published on the originator and every voter, a seat the forward push missed can **pull** the
settled record from a reachable record-holder. Two things change versus §3 at the same cells:

- **Dark drops sharply** (e.g. at 0.2: 0.178 / 0.188 → 0.118 / 0.110; the per-route-length table above shows the
  reduction at every length). A residual dark fraction remains where even the pull path is cut (a non-relayer
  astride the only route to a contact point), so the conversion is a **sharp reduction, not full elimination**.
- **`atFloor` late becomes non-zero** (0 → up to 0.24 of lifts, ≈ 0.10 of participants). This is the signature of
  the conversion: a pulled commit takes *extra* round-trips to arrive, which can exceed even a `step` one tick
  above the per-hop forward bound. So the recovered seats re-appear as **late** rather than as on-time. Formally,
  above the per-hop floor a forward-pushed commit always beats its deadline, but a detour (pull) of length `d`
  beats a position-`p` deadline only while `d · deliveryBound < p · step` — a pull far enough back from its
  contact point violates it, which is the lateness seen here.

This is the design trade-off, stated in delivery terms: **contact points swap a permanent shortfall (dark — the
commit never arrives and the released credit is lost) for a recoverable-but-late one (late — the commit arrives,
just after the seat would have released).** Which of those a settlement rule can tolerate is the formal studies'
question; this experiment supplies the rates.

## Headline for the formal settlement studies

- **Above the per-hop floor (`step > deliveryBound`), a reliable network commits every seat on time** —
  `atFloor` late and dark are 0 across the entire latency / drop / sleeping surface, *and the rate is invariant to
  the absolute latency and expiry* (§1). The only way to be late or dark above the floor is a fault that strikes a
  route **after** the commit decision.
- **Two such faults exist, and only two:** an interior **non-relayer** on a committed route (→ **dark**, §3), and
  a **contact-point pull** recovering such a seat (→ **late**, §4). Both require the lift to have *committed* (the
  promise set completed) yet the commit delivery to fail past an interior seat — which a dropped link or sleeping node cannot
  produce, because they kill the promise phase too and the lift simply voids (§2).
- **Rates to cite** (`N = 100`, scale-free, 50 queries): dark participants up to ≈ 0.18 at 20 % interior
  non-relayers with no recovery; contact points cut that to ≈ 0.11 while introducing ≈ 0.05–0.11 late
  participants at the formal floor. Dark/late risk rises with route length (≈ 0.27 dark at length 4 vs 0 at length
  2). At the sub-floor (`step = deliveryBound`) every waiting seat is late on a clean network — the strict
  same-tick boundary is not a viable deadline spacing.
