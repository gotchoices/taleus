description: An old ticket name ("feat-tallynet-bind-taleus-core") is still written into source comments, docs, and other tickets even though that ticket was renamed to "9.2-tallynet-bind-and-settle"; sweep the stale name so references point at the real ticket.
files: packages/tallynet/src/nonce.ts, packages/tallynet/src/discovery/engine.ts, packages/tallynet/docs/STATUS.md, packages/tallynet/docs/chipnet-review.md, packages/taleus-core/src/lift/referee.ts, packages/taleus-core/src/lift/commit.ts, docs/tally-lifecycle.md, tickets/plan/9.2-tallysim-entity-interface.md, tickets/backlog/feat-taleus-node-service.md, tickets/backlog/feat-tallynet-multi-denomination.md, tickets/backlog/feat-lift-healing.md, tickets/backlog/debt-referee-sees-tally-id.md
difficulty: easy
----

## What this is

During the plan stage, the binding ticket once called `feat-tallynet-bind-taleus-core` was
split and renamed to the live plan ticket `tickets/plan/9.2-tallynet-bind-and-settle.md`
(see commit `7348595`). The old name was never swept out of the rest of the repo, so many
files still name a ticket slug that no longer exists. The `9.1-tallynet-rename-sweep`
ChipNet→TallyNet pass updated the slug only in the three doc files it directly touched
(`docs/architecture.md`, `docs/STATUS.md`, `packages/tallynet/docs/design.md`) and
deliberately left the rest alone to avoid disturbing in-flight ticket chains.

**Nothing here breaks build, test, or lint.** It is stale-reference housekeeping. The reason
to do it is correctness of cross-references and one genuinely broken doc link.

## Known stale locations (search `feat-tallynet-bind-taleus-core` for the full set)

Source comments (just prose inside doc-comments):
- `packages/tallynet/src/nonce.ts:16`
- `packages/tallynet/src/discovery/engine.ts:9`
- `packages/taleus-core/src/lift/referee.ts:29`
- `packages/taleus-core/src/lift/commit.ts:210,260`

Docs:
- `packages/tallynet/docs/STATUS.md:39`
- `packages/tallynet/docs/chipnet-review.md:207`
- `docs/tally-lifecycle.md:103` — **a broken relative link** to
  `../tickets/backlog/feat-tallynet-bind-taleus-core.md`; the file now lives at
  `tickets/plan/9.2-tallynet-bind-and-settle.md`.

Tess tickets — these carry live `prereq:` headers and body references, so edit with care
(the runner reads `prereq:`; point it at the real slug, do not just delete):
- `tickets/plan/9.2-tallysim-entity-interface.md:2` — `prereq: feat-tallynet-bind-taleus-core, ...`
- `tickets/backlog/feat-taleus-node-service.md:2` — `prereq: feat-tallynet-bind-taleus-core`
- `tickets/backlog/feat-tallynet-multi-denomination.md:2` — `prereq: feat-tallynet-bind-taleus-core`
- plus body-text references in `feat-lift-healing.md`, `debt-referee-sees-tally-id.md`,
  `feat-tallysim-multi-denomination.md`, and several `complete/` tickets (leave archived
  `complete/` tickets as historical record — they describe past state).

## Note on the renamed slug

The binding ticket has split **again** at the plan stage: `9.2-tallynet-bind-and-settle.md`
was deleted and replaced by five implement tickets in `tickets/implement/`:
`9.21-tallynet-bind-engines`, `9.22-tallynet-default-lift-contract`,
`9.23-tallynet-agent-voter-settlement`, `9.24-tallynet-deadbeat-and-dispute`,
`9.25-tallynet-lift-e2e-tests`. So any reference to `feat-tallynet-bind-taleus-core` **or**
`tallynet-bind-and-settle` is now stale.

When reconciling, pick the correct live slug per reference (do not assume a single rename
covers every site):
- The `prereq:` on `9.2-tallysim-entity-interface`, `feat-taleus-node-service`, and
  `feat-tallynet-multi-denomination` should name the appropriate binding slug — the terminal
  code ticket `tallynet-deadbeat-and-dispute` for anything that drives a lift end-to-end
  (the simulator entity interface, the node service); `tallynet-bind-engines` where only the
  bound engines/types are needed. Keep `prereq` sequences ≤ the dependent's.
- The source-comment references in `packages/taleus-core/src/lift/referee.ts` and
  `.../commit.ts` are removed **by the voter-settlement ticket itself**
  (`tallynet-agent-voter-settlement` deletes `referee.ts` and rewrites `commit.ts`), so those
  two sites need no action here once that ticket lands — verify rather than re-edit.
- `docs/tally-lifecycle.md:103`'s broken link now targets a deleted file; point it at
  `tickets/implement/9.21-tallynet-bind-engines.md` (or the group) or drop the link.
