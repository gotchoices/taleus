description: When a tally advertises how much a lift can move through it, two lifts running opposite ways cancel out in the figure, so it advertises more room than really exists. Advertise each direction's worst case instead.
files: packages/taleus-core/schema/draft1.qsql
----

> **Audit (2026-12-09):** the "parked because the lift is stubbed" reason is stale; the problem (netted figure overstates room) still stands.
## What this is

`LiftLading` (`draft1.qsql:1320`) is the view a lift agent reads to size and price a lift through a
tally. It computes free capacity from `ReservedPerspectiveBalance` — the party's settled balance plus
**every** open pending-lift delta, netted into one signed number. Because opposite-direction pledges
cancel in that netted figure, the advertised capacity treats an outgoing pledge (which might void) as
if it already freed room for incoming value (which might finalize). The two pledges belong to
different lifts with different voter sets and resolve independently, so the netted number can advertise
room that will not exist once they resolve adversely.

This is **advisory only** — there is no schema credit gate, so over-advertising cannot breach a limit
or trap anyone; it degrades routing/pricing quality for the lift agent. When the reserved credit gates
were removed, this over-advertisement was explicitly accepted as "agent policy" (STATUS.md § 0). This
ticket is the option to tighten it, not a defect that must be fixed.

## Why it's parked, not active

- The lift resolution path is still stubbed in the engine (`taleus-core/test/STATUS.md` § 10; no lift
  surface in `src/tally/`). Re-grounding it is `feat-lift-referee-commit`. Tuning what `LiftLading`
  advertises is best done alongside that work, with a real lift agent consuming it, rather than
  churning the view's contract while its only consumers are hand-built test rows.
- The right shape may be per-party, per-direction projection perspective views (the receiver's
  accumulation capacity sized against the upside worst case, the releaser's against the downside),
  which is a larger view change than the single-row stock-perspective projections used by the close
  gate.

## Starting point

The sibling ticket `feat-schema-directional-reserve` (now in `implement/`) adds single-row,
stock-perspective `ProjectedCeiling` / `ProjectedFloor` views and leaves a NOTE at `LiftLading`
pointing here. Those projections are the raw material: `LiftLading`'s per-receiver `FreeUnits` /
`RewardedUnits` should be sized against the receiver's own one-sided worst case (count pledges that
raise the receiver's balance, ignore pledges that might void) rather than the netted
`ReservedPerspectiveBalance`. Keep `ReservedBalance` / `ReservedPerspectiveBalance` as the
expected-value (netted) figure for display; this is only about what capacity the view advertises.

## Open question for the planner who picks this up

Whether `LiftLading` wants per-party, per-direction projection perspective views (new), or can be
expressed over the existing stock-perspective `ProjectedCeiling` / `ProjectedFloor` plus the
receiver-side sign handling already in the view. Resolve against the re-grounded lift agent's actual
read, not in the abstract.
