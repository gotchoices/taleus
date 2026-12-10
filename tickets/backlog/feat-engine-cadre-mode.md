description: Run the Taleus phone app over a real Sereus cadre (each tally its own Optimystic-backed strand on the device), once Sereus's React Native kit carries the phone-node bring-up. Deferred: the non-phone cadre work moved to feat-engine-cadre-cli.
prereq: feat-engine-run-modes
files: packages/taleus-model/src/engine/, packages/taleus-app/apps/mobile/src/data/config.ts, packages/taleus-app/apps/mobile/src/data/engine.ts, packages/taleus-core/src/api/types.ts
difficulty: hard
----

> **Audit (2026-12-09):** the phone wiring is built (`apps/mobile/src/data/engine-cadre.ts`, `config.ts` `USE_CADRE = true`). Remaining: the two-emulator, then two-phone verification, if not yet done.

## Why blocked

Mode C needs an embedded cadre node on the phone: identity in the secure store, durable node-local
stores, start/stop, background/foreground handling. Today every Sereus phone app carries its own copy
of that bring-up (the reference app, sereus-chat, health), and the copies have drifted — chat's and
health's miss parts of cadre-core's host contract (identity in plaintext, node-local stores left in
memory, no AppState handling, un-awaited async calls). Sereus's own
`tickets/backlog/feat-rn-kit-secure-key-store.md` says the bring-up moves into `@serfab/cadre-rn`
once a second app needs it. Rather than make a fourth copy, Taleus waits for that to land.

**Unblocks when:** `@serfab/cadre-rn` publishes the key-store, node and lifecycle subpaths, or Taleus
links a local sereus checkout that carries them. Status (2026-10-03): key store merged
(gotchoices/sereus#29); phone node (#30) and lifecycle (#31) open. Only the on-device bring-up waits
on these: the store provider below needs only `@serfab/cadre-core`, published at 1.11.

**Done meanwhile:** the tally schema now calls only Quereus built-ins and the stack's crypto. Every
node holding a replica re-validates every write, and an always-on cadre machine runs no Taleus
code, so the six Taleus-registered scalars (`DayNumber`, `ValidDate`, `ValidDenomination`, `Today`,
`Greatest`, `Least`) would have left such a node unable to accept a tally's rows. Dates compare as
`YYYY-MM-DD` text; the notice period adds a `timespan`.

## Done (Node, against cadre-core 1.11)

- **`cadreStoreProvider`** (`taleus-sereus`): `create` founds a closed strand and publishes a
  single-use invitation, carried as `TallyRef.address`; `join` redeems it (`formStrand`) and attaches
  the strand, treating a slow first sync as progress; writes go through `exec(…, { transaction: true })`
  via `taleus-core/host`'s `transactionBatch`, which the in-memory store now uses too.
- **Replicated commits wake `subscribe`**: `cadre.test.ts` opens a tally between two nodes and moves
  an entry with the backstop poll off.
- **`requestJoin`** replaces `formStrand`: the party keeps asking, from any owner machine, until the
  inviter's side answers; `join` waits up to `joinPatienceMs` (120 s).
- **Restart**: every strand arrives as `strand:discovered` and is attached once; the test restarts
  the invitee's node over the same device state and the tally comes back, still trading.
- **Device-local state and identity persist** through `SessionStorage` (`state`, `identity` slots),
  tested across a restart.
- **Network-watch tags** on every tally table, for nodes running `strandReactivity`.

## Remaining (phone only; the rest moved to `feat-engine-cadre-cli`)

- **Mode C in the app** (needs `@serfab/cadre-rn` with `/phone-node` and `/lifecycle`, merged to
  sereus master, not yet released): `createPhoneNode` with a `react-native-keychain` adapter for the
  secure store, the lifecycle runner, the tally sApp under `configure` (unsigned for now:
  `requireSignedSchemas: false`), `cadreStoreProvider` behind `config.ts`'s `USE_CADRE`, and
  `SessionStorage` over the app's storage (identity slot in the keychain).
- **Verify** with two emulators, then two phones.
