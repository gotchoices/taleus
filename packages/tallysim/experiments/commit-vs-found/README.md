# Experiment: commit vs. found

**Question.** Of the payment routes the decentralised protocol actually *finds* (the
[`found-vs-oracle/`](../found-vs-oracle/) experiment's subject), how many go on to **commit** when driven
through the real `tallynet` sign-and-settle lift — and when they don't, *why not*?

This is the tallysim **consensus** tier's first checked-in result. Where `found-vs-oracle` stops at discovery
(*did the protocol find a route?*), this one takes each found route, drives the actual promise/commit engine
over it on compressed, deterministic time, moves money on commit, and records the outcome. The headline metric
is **`pCommitGivenFound`** = P(commit | a route was found and a lift attempted) — the consensus complement of
`found-vs-oracle`'s `pFoundGivenExists`. The three outcomes are **commit** (settled, balances moved), **void**
(the lift was abandoned without committing — here, a reachable voter cast `NC` at its deadline because the
promise set never completed) and **pending** (the lift settled nowhere and still holds credit — the *dead-voter*
case, where no voter could even reach a deadline vote). With the default self-voting originator this sweep
produces no permanent `pending`: a lost message to the payee voids the lift at the deadline rather than
stranding it.

**Scope: cooperative only.** This experiment runs on the **fast entity**, which declares no `bad-actors`
capability — so it measures only *cooperative* degradation, where routes fail because the **network** drops
messages, not because a participant misbehaves. The earlier **refuser sweep** (`consensus.refuserFraction` — the
fraction of nodes that decline to promise, a `bad-actors` scenario) is now refused up front by the capability
gate and moves to the real-entity ticket, `feat-tallysim-taleus-tier`, which will carry the hostile actors. What
remains here is the one cooperative failure mode: dropped links.

## Specs (`specs/*.json`)

One committed consensus-sweep spec (a `SimSweepSpec` file with a `consensus` block) at one **fixed mid-degree
topology** — `scale-free` (Barabási–Albert), `edgesPerNode = 3` (mean degree ≈ 6), **unlimited** capacity, 50
queries, `N = 100`, depth `D = 6`, seeds `[1, 2]` — one-dimensional, isolating a single cooperative failure
mode:

| spec | varies | what fails | measures |
|---|---|---|---|
| `drop-sweep` | `conditions.dropFraction ∈ {0,.1,.2,.3,.4,.5}` | dropped links (→ fewer routes **found**, and found routes **void at the deadline**) | `pCommitGivenFound`, `liftCount`, `voidReasons.voted-no-commit` |

Unlimited capacity is deliberate: it keeps the swept failure mode clean of any capacity gating (every found
route *could* settle on capacity grounds, so a non-commit is always a failure-injection effect, never a
depleted tally). The `_note` field in the spec is a human comment; the runner ignores unknown keys.

**A shared-conditions dial.** `dropFraction` lives in the shared `conditions` block and so degrades **both**
phases through the one per-link condition map: a dropped link severs some discovery routes **and** drops the
consensus record push across it. (The former refuser dial, by contrast, was a consensus-only `bad-actors` dial
on its own `consensusSeed` stream; it moves to the real entity with the rest of the hostile scenarios.) See
[`../../docs/design.md`](../../docs/design.md) § *Failure injection in the consensus phase*.

### The latency / code-TTL ceiling (read before adding latency)

The spec runs with **instant** delivery (no `latency`), so settle time is 0 virtual ms and no code ever
expires. If you add latency, keep it **well under the session/transaction code TTL of 600 000 ms** of virtual
time (the `VirtualClock` starts at 0; the default minting TTL is `600_000` ms — see `tallynet`'s
`InMemoryNetwork.buildLift`). A push delayed past a code's expiry makes verification reject the record, which
voids the lift with reason `expired` — a *different* outcome than the one a latency sweep means to measure. For
a `D = 6` route the deepest settle is a handful of round-trips, so any per-link latency up to a few thousand ms
is safe; it is only pathological latencies that trip the ceiling.

## Regenerating

```
./regenerate.sh          # rebuilds tallysim, runs the drop-sweep, writes out/ + commit-vs-found.jsonl
```

It writes per-spec `out/<name>.jsonl` and `out/<name>.csv`, then copies the drop-sweep JSON-lines into
**`commit-vs-found.jsonl`** — one self-describing artifact (every record carries its generator, capacity kind,
swept coordinates and consensus metrics), each record keyed by its `conditions.dropFraction` coordinate. The
sweep is fully deterministic: `regenerate.sh` reproduces the committed output **byte-identically** (seeded
network / workload / conditions / identity streams). The grid runs in ≈ 1 minute.

The spec list lives in [`manifest.json`](manifest.json) — the single source `regenerate.sh` reads, so the two
can never drift. `yarn test` (`src/experiments-manifest.test.ts`) enforces at commit time that `specs/`,
`out/` and `commit-vs-found.jsonl` stay consistent (spec↔out↔combined); it does **not** re-run the engine.

The strong guard that *does* re-run the engine is [`../verify.sh`](../verify.sh) (Layer 2): it regenerates
every byte-stable experiment into a throwaway temp dir and fails on any byte drift from the committed data —
catching the case where a code change moved the output but `out/` was never regenerated. It is **out-of-band**
(rebuilds the workspace and drives the real engine; ~5-7 min total across all experiments) and is **not** part
of `yarn test`; run it deliberately after a change that could move simulator output.

## Keep the grid modest (cost ceiling)

The consensus phase is **costlier than discovery alone**: it drives the real sign-and-settle lift for every
found route *and* mints a fresh ed25519 transaction identity per node per query. The node set is built **once**
per run and kept alive across queries (persistent nodes + ledger projection — see
[`../../docs/design.md`](../../docs/design.md) § *The sequential consensus sweep runner*), so each lift still
sees the previous commit's changed capacity without a per-query rebuild. So this grid is kept small on purpose:
one entity count (`N = 100`), two seeds, 50 queries, six cells — ≈ 1 minute total, comfortably agent-runnable
(well under ~10 min). If you grow it, prefer more seeds or finer sweep steps at small `N` over large `N`.

## Finding

Recorded in [`../../docs/design.md`](../../docs/design.md) § Consensus simulation. In short, the cooperative
dropped-link failure mode drives `pCommitGivenFound` down by **two routes through the metrics at once** (values
averaged over seeds `[1, 2]`):

- **Dropped links cost twice: fewer routes found, and found routes void at the deadline.** As `dropFraction`
  climbs, `liftCount` (routes found) falls `50 → 49.5 → 48.5 → 45 → 38.5 → 33.5` (discovery loses relays), and
  of the routes still found a growing share fail to settle: `void` rises `0 → 3 → 7.5 → 11 → 13.5 → 15.5`, every
  one tallied as `voidReasons.voted-no-commit`. `pCommitGivenFound` therefore falls `1.00 → 0.94 → 0.85 → 0.76 →
  0.65 → 0.54`. The failures are the **sleeping/dropped-target asymmetry** in action: discovery peer-matches a
  dark terminus (or crosses what later becomes a dropped needed edge) and still *finds* the route, but the
  consensus record push over that link is lost, so the payee never promises and the promise set never completes.
  The default voter is the **self-voting originator** (`voterNomination: 'self'`), which is always reachable — so
  rather than stranding the lift as permanent `pending`, its reachable voter casts `NC` on the incomplete set at
  its own deadline and the lift reads `void` (`voted-no-commit`), freeing the held promises. These are
  **deadline voids that recover** (`recoveredTotal` tracks `voidCount`), not stalls: `permanentlyPendingCount` is
  0 at every cell, and no record voids by refusal (`refused-promise` = 0). The one cost beyond the lost routes is
  *time* — a deadline void holds its credit until the code's 600 000 ms TTL fires (`timeToSettleMs` maxes at
  ≈ 605 000 virtual ms) before releasing.

The headline for Taleus: a found route is **not** a committed payment. A cooperative, reliable network commits
every route it finds (`pCommitGivenFound` = 1 at zero failure injection, the correctness floor), but a dropped
edge to the payee leaves the promise set incomplete; because the self-voting originator is always a reachable
voter, the lift **voids itself at its deadline** (`voted-no-commit`) rather than hanging — credit is freed, just
late. A lift stays *permanently* `pending` only when the needed **voter** is also cut off (the dead-voter case),
which this self-voting sweep never hits. The self-*re-routing* that would let a dropped-target lift **commit**
instead of deadline-voiding (choosing an alternate path to the evidence when the direct one is dark) is the
still-deferred `tallynet-propagation-timeouts` work. The hostile counterpart — nodes that *refuse* to promise,
voiding a found route cleanly with `refused-promise` — moves to the real-entity ticket,
`feat-tallysim-taleus-tier`.
</content>
</invoke>
