description: Harden Taleus over a real Sereus cadre using two copies of the Taleus CLI app on in-memory cadre-core nodes instead of phones: late invitation acceptance, reads while the partner is offline, half-committed seatings, and a signed tally schema.
prereq:
files: packages/taleus-sereus/, packages/taleus-model/src/engine/, packages/taleus-app/apps/cli/, packages/taleus-core/src/api/types.ts, packages/taleus-core/schema/draft1.qsql
difficulty: hard
----

> **Audit (2026-12-09):** late acceptance and offline reads are done. Leftover: the signed sApp (`sapp.ts`, "unsigned for now") and the half-commit decision.

Split from `feat-engine-cadre-mode` (which keeps only the phone bring-up). The CLI app runs `taleus-core` the same way
the phone does, with far less memory, and `cadre-core` can run nodes in memory, so none of this needs a phone.
`cadreStoreProvider` already works on Node (see that ticket's Done list).

- **An acceptance that outlives `joinPatienceMs`.** When the inviter's side has not answered in time, `join` fails;
  the party keeps asking and the strand is attached when it arrives, but the engine's seating never ran. The model
  keeps the accepted invitation and takes the seat when the strand appears.
- **Reads while the counterparty is offline** can fail (`BlockUnavailableError … cohort-unreachable`), seen in the
  restart test. A screen read then would show an error. Related upstream: gotchoices/Optimystic#25.
- **Partial commits.** A seating spans several tables, each its own Optimystic collection, so it can half-commit
  (`CoordinatorPartialCommitError`). Decide whether the engine detects and finishes a half-committed seating.
- **A signed tally sApp** (`signSchema` with a Taleus author key), so nodes need not relax schema signing.
- **Verify** with two CLI instances over in-memory cadre-core nodes (a script or e2e test), including a restart and
  an offline counterparty.
