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

*(Recorded from a spec since retired with the legacy real entity; not regenerable.)*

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

*(Retired spec; not regenerable.)* `dark-party-contact` spec — identical to §3 but `contactPoints: true`. Per seed.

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

---

# A network with a slow tail: keying the deadline to a *typical* delay (§13.71)

Sections 1–4 keyed every deadline to a **constant** per-link latency, so `deliveryBound` (the observed max per-link
latency) *was* the one link speed and every seat's delay was exactly `position · deliveryBound`. A real network
has a **spread** of link speeds with a slow tail, and nobody knows the maximum in advance. A deployment must set
the per-hop deadline allowance `step` from what it can *observe* — a **typical** delay — and the late rate then
falls out of the tail beyond that typical value. This section measures that rate. Still **delivery timing only,
rule-independent** (read from *when* the decider committed and *when* each seat received it). Still the same
ground rule as §1–4: **measure, do not decide — no recommended `step`.**

**The reference latencies.** Each cell now reports three *observable* per-link latencies, computed by nearest-rank
over the links that deliver (`drop`/sleeping links excluded; the heavy-tail late-node links are **in** the
population by design): **`median`** (50th percentile), **`p95`** (95th percentile) and **`max`** (= the old
`deliveryBound`). The deadline grid is keyed to each of `median` / `p95` across the multiples `step / reference ∈
{1, 1.5, 2, 3, 5, 10}` (the `max` grid of §1–4 is unchanged and still reported). A seat is late under `step =
multiple · reference` when its realised cumulative delay (the sum of the *actual* per-link latencies from the
decider to that seat) `≥ multiple · reference · position`. Position is 0 at the deciding payee, rising +1 per
tally **toward the payer**; the decider (position 0) is never late.

**Per-link, drawn once.** Each link's latency is drawn once per cell and held fixed for the whole run; the spread
is **between** links, not **within** a link over time. **Per-message jitter — redrawing a link's delay on every
delivery — is future work** (backlog `feat-tallysim-late-commit-per-message-jitter`): it is not a small additive
field (it needs the harness's per-delivery condition *function* and a dedicated jitter stream, and it muddies the
base-vs-realised reference definition), so it is deliberately out of scope here.

## 5. A widening uniform spread — `latency-uniform`

Fast entity, no faults; each link draws `uniform(50, max)` ms; `max` swept `{100, 200, 500}` (min/max ratio ≈ 2,
4, 10). Every query commits (`committed = 50`), nothing is dark. Late **participant** fraction, averaged over
seeds:

| `max` | median | p95 | late/part @ median ×{1, 1.5, 2} | late/part @ p95 ×{1, 1.5} |
|---|---|---|---|---|
| 100 | 76  | 98  | 0.36 / 0.00 / 0.00 | 0.03 / 0.00 |
| 200 | 126 | 193 | 0.34 / 0.02 / 0.00 | 0.02 / 0.00 |
| 500 | 278 | 477 | 0.33 / 0.08 / 0.00 | 0.02 / 0.00 |

- **Keying to the median leaves ≈ ⅓ of participants late at `×1`** — and that ≈ 0.33–0.36 is roughly *invariant*
  to how wide the spread is, because a seat's cumulative delay (a sum of `position` independent draws) concentrates
  near `position · mean ≈ position · median`, so about half the *waiting* seats land above the median-keyed
  deadline. The **width** of the spread shows up one notch higher: at `median ×1.5` the residual grows `0.00 → 0.02
  → 0.08` as the ratio widens to 10×. By `median ×2` it is 0 at every width.
- **Keying to p95 nearly erases it even at `×1`** (≈ 0.02–0.03 late/part), and to 0 by `×1.5` — p95 already sits
  near the top of a bounded uniform, so one p95's allowance per hop covers almost every realised hop.

Committed route lengths (uniform `max = 500`, both seeds pooled): `len2:5 len3:48 len4:39 len5:8` — mostly 3–4, as
on the clean anchor.

## 6. A fixed median, a heavier tail — `latency-lognormal`

Fast entity, no faults; each link draws `lognormal(mu = 4.60517, sigma)` ms, so the **median is pinned at ≈ 100**
(`exp(mu)`) while `sigma` sweeps `{0.25, 0.5, 1.0}` — a heavier and heavier tail. Every query commits, nothing is
dark. Late **participant** fraction, averaged over seeds:

| `sigma` | median | p95 | max | late/part @ median ×{1, 1.5, 2, 3, 5, 10} | late/part @ p95 ×{1, 1.5} |
|---|---|---|---|---|---|
| 0.25 | 101 | 147 | 222  | 0.37 / 0.02 / 0.00 / 0.00 / 0.00 / 0.00 | 0.02 / 0.00 |
| 0.5  | 102 | 215 | 495  | 0.39 / 0.11 / 0.02 / 0.00 / 0.00 / 0.00 | 0.02 / 0.00 |
| 1.0  | 104 | 466 | 2518 | 0.40 / 0.28 / 0.17 / 0.08 / 0.04 / 0.02 | 0.03 / 0.02 |

This is the clearest statement of the reference question. The **median is ≈ 100 at every `sigma`**, so a
median-keyed deadline is *blind to the tail*: at `sigma = 1` it still leaves ≈ 0.28 late/part at `×1.5` and ≈ 0.02
even at `×10` — a median-keyed `step`, however generous the multiple, never covers a long enough tail, because the
tail's realised delays have no finite ratio to the median. A **p95-keyed** deadline *tracks* the tail: ≤ 0.034
late/part at `×1` and ~0 by `×1.5` at every `sigma`. (`max` is wildly unstable — 222 → 2518 — which is exactly
why a deployment cannot key to it.)

## 7. A slow-node tail — `latency-latenode`

Fast entity (a late node is a `network-conditions` knob, not a bad actor); base link latency constant 100 ms, a
`lateFraction` of **nodes** made slow so both their incident links carry 1000 ms (a 10× tail); `lateFraction` swept
`{0, 0.1, 0.2}`. Every query commits, nothing is dark. Per seed (the median straddles a boundary — see below):

| `lateFraction` | median (s1 / s2) | p95 | late/part @ median ×2 (s1 / s2) | late/part @ p95 ×1 (s1 / s2) |
|---|---|---|---|---|
| 0.0 | 100 / 100   | 100  | 0.00 / 0.00 | 0.70 / 0.72 |
| 0.1 | 100 / 100   | 1000 | 0.30 / 0.20 | 0.17 / 0.07 |
| 0.2 | 1000 / 100  | 1000 | 0.00 / 0.29 | 0.33 / 0.11 |

- At `lateFraction = 0` the three references coincide at 100 (the constant anchor): `median ×1` = `p95 ×1` =
  0.70–0.72 late/part (the same strict same-tick boundary as §1), `×2` = 0.
- At `lateFraction = 0.1` the tail is < half the links, so the **median stays at 100** while **p95 jumps to 1000**.
  A median-keyed step can never cover the slow-node seats — ≈ 0.20–0.30 late/part *persists at `median ×2`* (and at
  every higher multiple). A p95-keyed step (1000 ms of allowance per hop) covers them: ≈ 0.07–0.17 at `×1`, 0 by
  `×1.5`.
- At `lateFraction = 0.2` the slow links straddle the 50 % mark, so **the median itself becomes seed-unstable** —
  1000 ms at seed 1, 100 ms at seed 2 — and a median-keyed deadline swings wildly with it. This is the sharpest
  argument in the whole section for reading a heavy-tailed network at **p95, not the median**: a percentile below
  the tail's mass is not just lossy, it is unstable.

Dark is 0 at every route length here (no fault); late concentrates away from position 0, e.g. at `lateFraction =
0.2`, `median ×1` late-by-position (both seeds pooled, `late/total`): `pos0 0/100, pos1 79/100, pos2 72/95, pos3
30/47, pos4 6/8` — the decider never late, lateness among the waiting seats toward the payer.

## 8. The combined cells — does the tail stack with a fault? `tail-nonrelayer` / `tail-contact`

*(Recorded from a spec since retired with the legacy real entity; not regenerable.)*

Real entity (`nonRelayerFraction` is a bad-actor knob the fast entity refuses); the **common heavy spread**
`uniform(50, 500)` (identical references to §5's `max = 500` cell — `median` 262–294, `p95` 475–479 — so this reads
apples-to-apples against it); `nonRelayerFraction = 0.2`; one cell, two seeds; without then with contact points.
All lifts commit (`committed = 50`).

| spec | dark/part (s1 / s2) | dark/lift (s1 / s2) | late/part @ median ×1 (s1 / s2) | late/part @ p95 ×1 (s1 / s2) | late floor @ ×2…×10 |
|---|---|---|---|---|---|
| `tail-nonrelayer` | 0.20 / 0.22 | 0.32 / 0.36 | 0.23 / 0.19 | 0.01 / 0.02 | → 0 (vanishes) |
| `tail-contact`    | 0.12 / 0.12 | 0.16 / 0.18 | 0.30 / 0.33 | 0.05 / 0.15 | ≈ 0.04 / 0.12 (persists) |

Dark-seat fraction by route length (both seeds pooled):

| route length | `tail-nonrelayer` dark | `tail-contact` dark |
|---|---|---|
| 2 | 0.00 | 0.00 |
| 3 | 0.09 | 0.08 |
| 4 | 0.29 | 0.17 |
| 5 | 0.38 | 0.10 |

**The tail and the fault act on *different* seats, so they add rather than overlap.** On `tail-nonrelayer`, the
dark seats are those downstream of (toward the payer from) an interior non-relayer — concentrated in longer routes,
exactly as on the constant-latency §3 — while the late seats are those the commit *did* reach, late purely from
the latency tail. Keyed to p95 the tail late is ≈ 0.01–0.02 and the dark is ≈ 0.20; the two sit side by side on the
route, not on top of each other.

**Contact points convert dark into a late *floor* that the spread cannot wash out.** Turning on `contactPoints`
halves dark (≈ 0.20 → ≈ 0.12) and, unlike the pure-tail lateness of §5–7 (which vanishes by `×1.5`–`×2`), the
converted seats re-appear as a late rate that **does not fall with the step multiple**: ≈ 0.04 (seed 1) / 0.12
(seed 2) late/part at *every* multiple from `×2` to `×10`, at both references. A pull travels extra hops to reach
its contact point, so its arrival is late by an amount set by the *detour length*, not by one hop's latency — no
per-hop allowance, however large, covers a multi-hop detour. The pull-detour lateness concentrates at the deeper
positions toward the payer (`tail-contact`, `p95 ×1` late-by-position pooled: `pos1 6/100, pos2 12/95, pos3 14/47,
pos4 3/8`). This is the design trade-off of §4 restated on a spread network: **a contact point swaps a permanent
shortfall (dark) for a recoverable-but-late one (late) — and that lateness is a floor independent of the deadline
spacing, stacking on top of whatever the latency tail already costs.**

## For the formal settlement studies (§13.71)

Delivery timing only, rule-independent. On a network with a slow tail, the late rate a settlement rule's costs
multiply against depends entirely on **which observable the deadline `step` is keyed to**:

- **Keyed to the median per-link latency**, a payment on a *spread* network is late on ≈ ⅓ of its waiting
  participants at `step = median` (`median ×1`), roughly regardless of spread width (uniform 50→100/200/500:
  0.36 / 0.34 / 0.33 late/part; lognormal median ≈ 100: 0.37–0.40). Widening the spread pushes the residual up one
  multiple (uniform `median ×1.5`: 0.00 / 0.02 / 0.08). A median-keyed step is **blind to a heavy tail**: a
  lognormal `sigma = 1` (p95 ≈ 466, max ≈ 2518) keeps ≈ 0.02 late/part even at `median ×10`, and a 10 %
  slow-node tail keeps ≈ 0.20–0.30 at every median multiple.
- **Keyed to the 95th-percentile**, the same spreads are late on only ≈ 0.02–0.03 of participants at `p95 ×1`,
  reaching 0 by `p95 ×1.5` for the uniform and lognormal spreads; the slow-node tail is ≈ 0.07–0.33 at `p95 ×1` and
  0 by `p95 ×1.5`. Where the median straddles the tail's mass (20 % slow nodes) the median reference is itself
  seed-unstable (100 vs 1000 ms), while p95 is not.
- **A fault on top of the spread adds a reference-independent cost.** At `uniform(50, 500)` with 20 % interior
  non-relayers, dark participants are ≈ 0.20 (unchanged by any `step`); contact points cut dark to ≈ 0.12 but add
  a **pull-detour late floor** of ≈ 0.04–0.12 participants that **persists at every step multiple** (it is set by
  the detour length, not the per-hop latency), stacking on the tail's own lateness.

These are the rates the formal candidates' per-event costs (a short, an overlift, a failed sale, a stall, a roll
call) multiply against on a network with a slow tail. **No `step` or reference is recommended here** — the choice
is a settlement-rule question, and this experiment supplies only the delivery-timing numbers each choice would
incur.
