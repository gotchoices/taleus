description: Two ticket names were deleted when their work was folded into other tickets, but several docs and a package README still link to or mention them by their old name, so a reader following those links hits nothing.
files: packages/tallynet/docs/STATUS.md, packages/tallynet/docs/chipnet-review.md, docs/tally-lifecycle.md, docs/architecture.md, docs/STATUS.md, packages/tallynet/README.md
----

## What this is

While working `10.7-debt-tallynet-bind-slug-reconcile` (sweeping a different stale ticket name),
a second, unrelated case of the same kind of problem turned up: the backlog tickets
`feat-lift-healing.md` and `debt-referee-sees-tally-id.md` were both deliberately deleted — not
renamed — when their contents were merged/absorbed into other tickets during a backlog review
(commit `713df6b`, "tickets: backlog review — merge duplicates, reframe referee-era tickets...")
and an earlier settlement-design pass (commit `5f12916`, "...absorbs referee-sees-tally-id").
Neither deletion updated the places that still name them.

Current stale hits (verified 2026-12-05):

- `packages/tallynet/docs/STATUS.md:55` — `` Healing inconsistent lifts (`feat-lift-healing`) `` —
  an open item citing a ticket that no longer exists.
- `packages/tallynet/docs/chipnet-review.md:234` — `` inconsistent-resolution repair `feat-lift-healing` ``.
- `docs/tally-lifecycle.md:104` — a dead relative link:
  `` [`feat-lift-healing`](../tickets/backlog/feat-lift-healing.md). ``
- `docs/architecture.md:340` — `` deferred to `feat-tallynet-hostile-peers` / `feat-lift-healing`. ``
- `docs/STATUS.md:856` — a dead relative link inside a frozen historical log ("Tickets spawned
  from the MyCHIPs-comparison analysis"): `` `tickets/backlog/feat-lift-healing.md` — repair a
  half-broken lift... ``.
- `packages/tallynet/README.md:22` — a backlog-ticket list that still names `debt-referee-sees-tally-id`.

## What needs deciding, not just mechanics

Unlike a pure rename sweep, this needs someone to say **what each reference should point at now**,
because the content was *absorbed*, not moved 1:1:

- Check `713df6b`'s diff for where `feat-lift-healing`'s content landed (the commit message says
  "fold clock hazard into 9.4" and touches `tickets/plan/9.4-feat-tallysim-taleus-tier.md` and
  `tickets/plan/9.35-feat-schema-directional-reserve.md` among others) — the five doc references
  above should point at whichever live ticket(s) now actually cover "repair a half-broken lift"
  and "inconsistent-resolution repair", or say in prose that the concern was folded into the
  dispute-file/deadbeat machinery that landed in `9.24`/`9.25` if that is what actually happened.
- Check `5f12916`'s diff for where `debt-referee-sees-tally-id`'s content landed, and point
  `packages/tallynet/README.md:22`'s backlog list at the right name (or drop it from that list if
  the concern is now fully resolved rather than deferred).
- Some of these five references may turn out to describe a concern that is **still genuinely open**
  but under a different ticket name today — in that case just fix the name. Others may describe a
  concern that is now **resolved** (e.g. if voter-majority settlement's dispute file already covers
  what "healing" was meant to do) — in that case the doc prose itself needs a small rewrite, not
  just a link swap.
