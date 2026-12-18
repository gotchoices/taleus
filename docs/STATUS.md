# Taleus — Status & Open Items

A working checklist of items that are awkward to file as individual tickets, plus **cross-repo**
items (Sereus / Optimystic / Quereus) that Taleus depends on but cannot fix itself. This file is
**not timeless** — prune entries as they land. Timeless design lives in [`docs/`](.); discrete work
items live in [`tickets/`](../tickets/).

## Work plan: ticket groups and order (2026-12-04)

Open tickets grouped by purpose, in the order we intend to take them. Re-sort as groups land; slugs are
ticket names (numbered when queued).

1. **A. Lift correctness — done (batch 1, 10.x, 2026-12-05).** Leftover: `tallynet-evidence-rerouting`
   (does stalled recovery already cover a dark edge? measure, then decide).
2. **B. Proof — phase 1 done (13.x, 2026-12-09).** Results and where we stand:
   `packages/tallynet/formal/findings/summary.md`. Next: `13.6` the leading candidate as one model, `13.61`
   timekeeper order-free, `13.62` release spacing; then `tallynet-formal-untested-settlement-ideas` (sequential
   signing, a "closed" step, secession). Rule-set language: `packages/tallynet/docs/lift-rules.md`
   (`feat-tallynet-lift-rule-sets`, developer-led). Code change to settlement waits for the design decision.
3. **C. Economy simulation — batch 2 done (11.x, 2026-12-05); pilot result in tallysim design.md § Trading run.** Next: the out-of-band showcase run (500 × 365, hours), then the follow-ups batch 2 filed (`feat-tallysim-clearing-trace`, `-clearing-experiment`, `-population-income-closure`, `debt-tallysim-clearing-real-fast-parity`, `-trading-multihop-oneoff-test`, `-generator-property-stream-isolation`, `-population-setup-e2e-spawn`); `feat-tallysim-evolving-graph` waits (static graph agreed). Scaling: batch 3 = `12.1` memory profile, `12.2` LAN sweep runner; `feat-tallysim-distributed-world` deferred until asked. `feat-tallysim-clearing-discovery` → `feat-tallysim-trading-model` (brainstorm
   settled; defaults agreed); then `feat-tallysim-service-generate-conditions`,
   housekeeping `debt-tallysim-experiment-drift-guard`,
   `debt-tallysim-sweep-clone-extraction`.
4. **D. Hostile actors — re-scoped (2026-12-09).** The multi-voter experiments were retired; the formal model
   answered them. Remaining: `feat-tallynet-hostile-peers` (re-scope around the rule-set evidence model),
   `feat-tallysim-false-capacity-advertising`, `feat-tallysim-hostile-query-flooding`.
5. **E. Simulator/viewer tooling — filler for any run.** `feat-tallysim-server-mcp-play-on-fault-rerun`,
   `feat-tallysim-server-event-subscription`, `feat-tallysim-multi-world`, viewer debt
   (`debt-tallysim-viewer-legend-swatch-colour-test`, `-step-panel-leftovers`, `-lift-helpers-to-core`,
   `-focus-fold-test`, `-headless-webgl-smoke`), `feat-tallysim-viewer-3d`.
6. **F. Discovery evolution — design talk first, guided by C's results.** `feat-tallynet-adaptive-budget`,
   `-bidirectional-search`, `-routing-hints`, `-discovery-caching`, `debt-tallynet-query-economics`,
   `feat-tallynet-trust-query`, `feat-tallynet-multi-path-lift`, `feat-lift-lading-directional-advertise`;
   identity `feat-tallynet-identity-verification`, `-lift-identity-options`; currencies
   `feat-tallynet-multi-denomination`, `feat-tallysim-multi-denomination`.
7. **G. Settlement into code and the app (plan 2026-12-12).** Catalog → complete the draft rule language → evaluator → drivers →
   app API → app wiring; order and owners in `packages/tallynet/docs/STATUS.md` § 6.
8. **H. Taleus app, engine, Sereus — off the tallynet branch's focus.** `feat-engine-tally-api` chain
   (run modes, attention, devices, disclosure, position), formation/invoice/offer/portfolio lifecycles,
   `feat-schema-rich-credit-terms`, `debt-tally-close-no-reopen`, cadre (`feat-engine-cadre-cli`,
   `-cadre-mode`, `feat-sereus-cadre-plugin-exploration`, `feat-tallysim-external-node`),
   `debt-contracts-readme-publish-state`. `feat-taleus-node-service` straddles H and the lift work
   (always-online voters make silent majorities rare).


## Cross-repo: stack hardening Taleus depends on

Taleus's entire safety model rests on the Sereus/Optimystic/Quereus substrate enforcing signature-
and existence-constraints on every write. The following are **not** Taleus bugs — they are
dependencies to confirm or harden in the sibling repos. A fuller write-up (with file:line
citations) is prepared separately for transmission to Nathan; this is the digest.

- [x] **Stack evaluation follow-ups (Sereus 1.20 / Optimystic 1.24 / Quereus 4.24), in order.**
  1. [x] Idle profile of a production bundle (2026-11-04; Metro serving `dev=false&minify=true` to the
     debug app via its `js_dev_mode_debug` pref; symbolicate frames with Metro's `/symbolicate`).
     Settled, the S21 runs 5.8% busy (dev bundle ~30% on the S7); the S7 23%, a ~10 s burst of it
     consistent with the dead tally's start-up retry (item 2). Left: Noise cipher work and
     multiaddr/base32 conversions (small), #55's register verify, and `reactivityRootCoord`
     rehashing the same tail id on every use (448 of 448 calls repeated in 120 s idle, filed
     optimystic#57, low priority).
  2. [x] The S7's dead tally (`tally-e447`, formed before the ledger redesign; partner gone),
     2026-11-04. Its app-schema apply fails, and cadre-core relaunches it forever on a 5 s-doubling
     ladder capped at 5 min, each attempt a full strand bring-up: on the S7 9-11 s at 60-100% CPU,
     32% busy over the first 6 min after an app start, then ~10 s every 5 min. Filed sereus#57
     (Node repro: a deterministic DDL refusal is retried with a libp2p build each time; suggests
     treating a refused apply as non-transient for that schema). The migration side is
     quereus#39 (Node repro: migration steps and their undo hit the CHECK drop guards and ignore
     view order; our real schemas cannot migrate across a change to `TallyClosed`, which a CHECK
     reads, and a failed migration can leave every view gone). Correction: in Node a nullable
     `ADD COLUMN` applies on this stack (Optimystic adds it in the catalog); why the S7 reported
     "does not support ALTER TABLE ADD COLUMN" is not explained. Ours: an old-schema tally is
     unrecoverable under "no backwards compat yet", and the app shows nothing for a tally that
     never loaded; removing `tally-e447` from the S7 waits on the user.
  3. [x] Cross-runtime check (2026-11-05): one esbuild bundle of the hot primitives (noble ed25519
     verify, noble sha256 on 64 B, multiformats base32 on a 38 B peer id), injected through each
     runtime's inspector (Metro for Hermes; NativeScript's `<appId>-inspectorServer` socket on a
     debug build for V8), so the same library code runs everywhere. Per call:
     | | Node 24 (Mac) | emulator Hermes (Mac CPU) | S21 Hermes | S7 Hermes | S7 V8 (NativeScript) |
     |---|---|---|---|---|---|
     | ed25519 verify | 2.95 ms | 23.3 ms | 25.3 ms | 57.9 ms | 17.7 ms |
     | sha256 64 B | 0.005 ms | 0.133 ms | 0.114 ms | 0.49 ms | 0.074 ms |
     | base32 encode | 0.001 ms | 0.009 ms | 0.010 ms | 0.038 ms | 0.015 ms |
     Hermes is 8-90x Node on the same hardware (the emulator shares the Mac's CPU), and 3-7x V8 on
     the same phone: pure-JS crypto on a hot path (optimystic#55, #57) costs every phone engine,
     Hermes most.
  4. [x] cadre-rn `noiseCrypto` `full` mode (2026-11-05): broken -- every start fails "x25519
     keypair did not come back as DER buffers" on the S21 and the S7: quick-crypto 1.1.7's
     `generateKeyPairSync('x25519', DER)` returns `ArrayBuffer`s (`export` and `diffieHellman`
     return `Buffer`s). Filed sereus#58 with the device probe and the one-function fix. Measured in
     `symmetric` (two S7 cold starts): strand active at ~38 s, 37.3 s of JS in the first 60 s,
     1.2-1.3 s of it pure-JS X25519; `full` cut that to 17-29 ms before failing. Adopt once fixed --
     and note a saved start keeps its first `noiseCryptoMode`, so pass the mode explicitly (or use
     `setNoiseCryptoMode`) rather than changing `defaultMode`. The S7's dead tally is gone
     (`forgetJoinedStrand`, via the dev bridge's new `leaveStrand`); it did not return on restart.
- [x] **Workaround backed out: quereus#38** (2026-11-11). Fixed in Quereus 4.26; on 5.4 the repro
  shows one commit for an overlapping read. `StatementLane` is gone from `taleus-sereus/src/store.ts`
  (and `StatementTiming.waitedMs` with it); offline scenarios 6 of 6 without it, no "already sealed".
- [x] **Stack: Sereus 2.5.0 / Optimystic 1.34.0 / Quereus 6.3.0** (2026-12-16; as sereus chat).
  Version bumps only; one copy each of Quereus, `@libp2p/interface` and `@libp2p/crypto` on the
  phone. What changed in Sereus that reaches Taleus:
  - **Every machine of a party must run the same Quereus** (2.4, 2.5): the transaction engine id is
    `quereus@6.3.0`, so a party's phones and nodes upgrade together.
  - **Quereus 6 judges auto-deferred checks more narrowly at commit** (2.3): a check queued for a row
    the transaction later deletes no longer runs; a row written twice is checked once, with its
    latest values. The schema's tests pass unchanged.
  - **`CadreNode.claimNode` waits until the node holds the control database** (2.2) and returns a
    `ClaimNodeResult`; cadre-client's `claimNode` still answers `void` (it logs an incomplete claim)
    and raised its deadline to 210 s.
  - **Refusals name their cause** (2.2): new codes such as `consent-already-recorded` and
    `control-data-unreachable`. Taleus words none by code; the reason passes through.
  - Not used yet: control database extensions (2.3, private per-party tables), always-on machines
    waking phones on their own (2.3), `@serfab/cadre-notifier` (2.5, notices through ntfy or an https
    hook), `contentref` columns (2.5), settable connection counts (2.5).

  Checked: core 339, model 68, sereus 14, mobile 215, tsc clean; CLI scenarios 11 of 11 (forming
  75 s). Fixed on the way: `writeTextAtomic` shared one temp file between two writes of a path in
  flight together, so the second rename failed (ENOENT on a `slots/document--…` cache file during
  `offer … accept`); each write now has its own. On the phones (S7 and S21, a Metro reload since
  cadre-rn changed no native code; the tally founded on 1.25): $1 each way, each delivered in ~10 s.
- [x] **Stack: Sereus 2.1.0 / Optimystic 1.31.0 / Quereus 5.8.0, every package from npm**
  (2026-12-06; as sereus chat). The cadre-client and cadre-rn tarballs, `scripts/pack-sereus.sh` and
  `yarn sereus:pack` are gone. The libraries declare caret ranges; the root and the phone pin one
  version of each stack package in `resolutions` (both lockfiles hold one copy of each). What changed
  in Sereus that reaches Taleus:
  - **Closed strands serve only their members' machines** (2.0, breaking): every machine of a tally
    must run 2.x. A strand founded before 2.0 repairs its own `MemberPeer` bindings on 2.1.
  - **A joiner is seated before it may write** (2.0, sereus#65 fixed), and on a slow link a closed-strand
    join is writable in ~100 s, from 320-470 s (2.1).
  - **`whenStrandWritable`/`addStrand` can reject with `StrandSeatUnobtainableError`** (2.1) where
    they used to resolve into a strand whose writes are refused. The model answers it as failure kind
    `seat-unobtainable` (not retryable; Sereus's message names the remedy), and the phone words it.
  - **New events** Taleus does not use yet: `strand:seat-unobtainable`, `strand:syncing` (with the wait's
    `phase`), `strand:refusing-party-machine`, `strand:admission-stalled`. `StrandAwaitingFirstSyncError`
    carries the `phase`.
  - **cadre-client**: `invitations.readiness` / `invitationReadinessStore` take the encoded invitation
    and answer a record; `retryStrandAdmission` is gone. Taleus uses neither.
  - Also: blobs usable (`StrandDatabase.blobs`), invitation tokens unguessable and out of logs,
    `PeerJoinBackfillConfig.responseTimeoutMs` a function (Taleus sets none).

  Checked: build and types clean with no code changes needed; core 339, model 68, sereus 14 (the
  real-strand tests), mobile 215; CLI scenarios 11 of 11 on a loopback relay (forming 71 s). Fixed on
  the way: `host.test.ts`'s "suite failed to run" (its temp folder removed while a stopped node was
  still writing). On the phones (S7 and S21, both on 2.1, their tally founded on 1.25): both
  strands active through the relay after a cold start; $1 each way, each delivered within ~20 s; the
  S21 backgrounded (strand hibernating) and back (active), then an S7 payment reached its unopened
  list on its own. The phone also pins `@libp2p/crypto` 5.2.0 and `@libp2p/interface` 3.4.0, the
  newer of the two copies each it held (several libp2p packages need them), and provides both to
  `db-p2p-storage-rn`; a payment still delivered after. The peer warnings left are inside
  cadre-rn's and quereus-plugin-sereus's own declarations.
- [x] **Stack: Sereus 1.25.0 / Optimystic 1.30.0 / Quereus 5.7.1, and `@serfab/cadre-client`**
  (2026-11-27; one copy each in both lockfiles).

  What it brings us:
  - A node's storage is one value per scope (blocks, node-local records, blob pieces), measured
    against an allotment; a node near full refuses writes (`cohortOutOfSpaceOf`). The phone kit
    declares 2 GiB; the Node host's file store reports free space, so it declares none.
  - `@serfab/cadre-client`: cadre management without UI (machines, presence, claiming and removing
    a machine, owner key backup, relays, reachability, invitation addresses and readiness). The
    background runner moved there from cadre-rn (`/lifecycle`); `phoneNodeLifecycle` stays in
    cadre-rn.

  Changes here:
  - taleus-sereus `node/host.ts`: `storage.open(scope)` over `fileNodeStorage(blocks/<scope>)`,
    closed after the node stops (was `storage.provider` over `FileRawStorage`). Offline journals
    stay in `journals/<scope>`, so writes queued by a party folder from before survive.
  - The phone takes `@serfab/cadre-rn` and `@serfab/cadre-client` as tarballs packed from a sereus
    clone (`apps/mobile/.local-packages/`, git-ignored; `resolutions` pins cadre-rn's own
    cadre-client to the tarball): the reorganized cadre-rn is newer than npm's 1.25.0. Until a
    release has both, after pulling sereus:
    `(cd ../sereus/packages/cadre-client && yarn clean && yarn build && yarn pack --out $OLDPWD/.local-packages/serfab-cadre-client.tgz)`,
    the same for `cadre-rn`, then `yarn install` in `apps/mobile`. A release with both: back to
    npm ranges, and drop the `resolutions`.
  - Devices in engine mode come from the cadre (`CadrePort` in `taleus-model/devices`, given to
    `createEngineModel` as `cadre`; the phone's is over cadre-client, `src/data/cadre-client.ts`).
    Retiring removes the machine from the cadre completely and needs no answer from it; the last
    device is refused. Adding one is still `unsupported` (needs the node-code flow on the screen).
    The CLI passes no cadre and knows only itself, as before.

  Every machine of a party and of a strand must run 1.25 (an older coordinator miscounts an
  out-of-space vote), so the S7, the S21 and the CLI parties move together.

  Checked:
  - core 339, model 66, sereus 12, mobile 216; CLI unit 13;
  - scenarios 1 of 1 in each mode (338 s online, 260 s offline);
  - the phone's release bundle builds (Metro resolves `@serfab/cadre-client/*`).
  - on the phones, moved together with a Metro cache reset (no native rebuild): every tally on the
    S7 (4) and the S21 (1) readable, their shared one included; an S7 payment reached the S21 in
    35 s; the Devices screen lists the cadre's one machine, this phone, on both.

- [x] **Stack: Sereus 1.24.0 / Optimystic 1.29.1 / Quereus 5.6.1** (2026-11-24; one copy
  each in both lockfiles).

  What it brings us:
  - optimystic#58: a materialized view follows the partner's commits. That unparks a materialized
    `SettledBalance`.
  - sereus#59: an app older than a strand's schema is refused (`AppSchemaOutdatedError`).
  - optimystic#60: a commit's proof is stored once per node.
  - optimystic#61: an oversized transaction is refused early.
  - sereus#60: confirmed fixed with our probe. A partner now serves 3 requests (4 tables) and 6
    (32 tables) for a strand restart, where it served 45 and 129; posted on the issue.

  Not in it: sereus#65 (joiner seating) and #48.

  Changes here:
  - `SAppConfig.schemaVersion` = `TALLY_SCHEMA_VERSION` (taleus-sereus `sapp.ts`). Raise it with
    every change to `draft1.qsql`.
  - `profile: 'transaction'` → `nodeClass: 'device'`.
  - A new tally condition, `outdated`: the store hears `AppSchemaOutdatedError` on `strand:error`.
    The model fails fast with `tally-outdated`; the phone shows an "Update the app" chip and
    message; the CLI shows `outdated`.
  - `stopPartyNode` waits up to 30 s more for a stop that outlasted its patience. Optimystic 1.29
    refuses a second read cache over a block store whose cache is still registered, and the
    scenarios' in-process restart hit that once in four runs ("two caches over one backing store").

  Every member of a strand must run 1.24 or later, so the S7, the S21 and the CLI parties move
  together.

  Checked:
  - core 339, model 62, sereus 12, mobile 216;
  - scenarios 3 of 3 in each mode (250-490 s a run, slower than 1.23's 90-250 s: not yet looked
    into);
  - on the phones, moved together with a Metro cache reset (no native rebuild needed): every
    tally on the S7 and the S21 readable within two minutes, including their shared one on its
    first open under 1.24, and an S7 payment reached the S21 in 28 s.
- [x] **Stack: Sereus 1.23.0 adopted** (2026-11-14; cadre-core and cadre-rn, one copy each in both
  lockfiles). It requires Optimystic 1.27 / Quereus 5.4, which we already ran. Its own changes don't
  touch the phone today: a refused app schema no longer breaks a storage replica (matters once we
  run an always-on node), key-rotation `sealedTo`, a NativeScript decoder fix. Core 339, model 61,
  sereus 11, mobile 216; scenarios 2/2 in each mode. On the S7, a CLI partner's payment reached the
  open list by itself.
- [x] **Stack: on Sereus 1.22 / Optimystic 1.27 / Quereus 5.4.0 / FRET 1.3.0, one copy each** (superseded by 1.23, above; both
  lockfiles; 2026-11-11). Brings every fix we filed: optimystic#55 and #57 (1.26), #56 (1.27: a node
  connected to every member of an all-must-agree cohort no longer re-consults a held block every
  10 s; again after a reconnect, a pending change, or every `readRepairQuietWindowMs`, 5 min);
  quereus#38 (4.26) and #39 (5.0: views ordered by dependency; a view a CHECK reads can be
  redefined -- our real schemas now migrate across `TallyClosed`, 24 steps); sereus#57
  (`AppSchemaRefusedError`, one attempt) and #58 (`full` Noise mode starts). API changes that touch
  us: none needed (our `db.watch` handler is synchronous; no `limit null`; sums are over integers).
  All suites pass (core 331, model 60, sereus 7, mobile 216); scenarios 8 of 8 online and offline.
  CLI per payment: 19 statements and 0.4 partner consults (was 4.6; 8.8 before the read cuts); idle
  still 0. The phone passes `noiseCryptoMode: 'full'` on every start (a saved start keeps its first
  mode). Devices (2026-11-12): `full` starts and trades both ways on the S7 and S21; an S7 cold start
  to an active strand 39.3 s with 32.1 s of JS in the first 60 s (37.3 s before) and no pure-JS
  X25519 left (was 1.2-1.3 s). Production bundles, settled: S7 15.4% busy (was 23%), S21 5.1% (was
  5.8%); noble ed25519 (#55) and the tail rehash (#57) no longer appear; what is left is mostly the
  native Noise cipher on traffic. S7 through a partner restart: 31% over 90 s (37% last week on a
  dev bundle), one ~7 s burst. The phone now passes `strandOfflineMode: 'offline'` on every start too
  (decided 2026-11-12: offline always on the phone; online stays the CLI's default, for measuring
  writes; no phone switch), since the S7's party predated offline mode and its saved start had kept
  online mode (a payment from it returned `delivered` after ~15 s).
- [x] **Stack regression check** (2026-11-13): `apps/cli/scenarios/stack.scenario.ts` (restart right
  after a write, three rounds; reads overlapping a write, five times) and `yarn scenarios:loop`
  (`scripts/scenario-loop.sh`: every scenario file N times in each mode). Baseline on 1.22: 2 of 2
  online, 2 of 2 offline, both files. Baseline before the TallyNet merge (2026-12-18, Sereus 2.5 /
  Optimystic 1.34 / Quereus 6.3, master at c71cea5): 3 of 3 online (339-520 s a run), 3 of 3
  offline (238-277 s), every file. It guards outcomes, not the old causes: with block stores again
  left open on stop it still passed 4 of 4 (optimystic 1.26 clears a node's own previous-run
  reservations, #54), and the overlap fault is fixed upstream, so neither test can be shown to fail
  on the current stack.
- [x] **Stack: on Sereus 1.20 / Optimystic 1.24 / Quereus 4.24.0 / FRET 1.3.0, one copy each** (superseded by 1.22, above).
  Sereus 1.20 (2026-11-02) carries Optimystic 1.21-1.24: cohort gossip and notifications only on change
  plus a 30 s refresh (Optimystic#49), one read check in ten for an idle watched table (#48), the
  peer-record rewrite throttled (#40), partial indexes hold only admitted rows (#42), `cid()` takes
  dag-json (#33), FRET deadlines from `linkRoundTripMs` (sereus#48), `describeThrown` (sereus#54).
  API changes that touch Taleus: none we call (`StrandAppSchemaState` gains `'waiting-for-cohort'`;
  `strand:app-schema-deferred` carries `waitingFor`; app-schema listeners moved to `StartStrandConfig.appSchema`;
  `registerSelfUnlessCouldFork`). Taleus now words thrown values with `describeThrown` (taleus-model's
  copy for the apps and model, cadre-core's in taleus-sereus). Requests per act unchanged (accept 111,
  a payment 9 at 44 ms); idle gossip 108 -> 18 frames per 30 s per party. Wall-clock times were higher
  on a loaded Mac (load 4-6): scenarios 29-35 s loopback, 42-47 s at 44 ms; a loopback payment 0.4 s.
  **Phones (S7 + emulator, fresh parties, 2026-11-02):** the S7's accept of an emulator invitation
  completed (82 s; last time it timed out at 120 s). A 60 s S7 profile with the peer online is 56%
  idle (1.19: 0%): pure-JS Ed25519 verify 15.6% -> ~0, peer-store `toPeerPB` 6.5% -> 0; app CPU
  68-91% while profiled (1.19: 150-220%). But writes were slower than on 1.19 under the same Mac
  load: the emulator's payments 24-36 s (16 s), the S7's 109 s (31.5 s), and the emulator's reads
  13-19 s while the S7 was busy, 0.8-1.3 s after. Emulator <-> CLI: accept 24 s (15 s), the offer
  32 s later (7 s), payment 4 s. Not yet separated from the Mac's load.
  1.19 notes:
  Sereus/Optimystic 1.19 (2026-10-26): one commit's tables, indexes and `unique` columns go to each
  member together (Optimystic#42 active: 3 `cluster` requests per insert at any index count, measured
  by the chat side); a remote `cancel` reply is read as done (Optimystic#46 fixed); a read's
  background checks share one request per 32 blocks. Every machine of a party, and the parties of a
  strand, must move together (a 1.18 join gets nothing from 1.19). No Taleus code changes needed.
  Scenarios, loopback: 22 s (1.18: 34-61 s); a payment 0.2-0.3 s; the closing chit 0.6-0.9 s
  (1.18: 4.5-6.6 s). At 44 ms each way: 34.5 s (1.17: 60 s), forming 14.8 s, a payment ~0.75 s, the
  closing chit 2.1 s. Profiled at 44 ms (`profile-formation --local-relay 44 --count-requests`):
  accept 7.6-8.7 s (1.18: 12.0 s; 1.15: 28.1 s), waiting for terms 1-2 s (1.18: 7 s with the poll,
  15-16 s without), a payment 0.6-0.7 s in 9-10 requests (1.18: 1.7 s, 31).
  **Emulator <-> CLI over relay.sereus.org on 1.19 (2026-10-27, dev build, fresh parties):** onboarding
  1 s, the emulator's invite 6 s (1.14: 71 s), the CLI's accept 15 s (earlier: 256-533 s), the
  emulator's offer reached the CLI 7 s later, Open at once, the CLI's $1 at once; the emulator's
  $2.50 back in 4.2 s; the emulator lists its tally in 91-316 ms (1.15: 208-272 s). Both sides end
  at $1.50.
  **S7 <-> CLI (same day, dev build, relay.sereus.org):** onboarding 5 s, the S7's invite 30 s (as
  before: CPU-bound founding), the CLI's accept 40 s (1.15: 2 min 47 s), the S7's offer 89 s later
  (1.15: ~3 min), Open and the CLI's $1 at once. But the S7 lags: it saw the tally Open 1 min 50 s
  after the CLI, its reads took ~16 s then 2-3 s, and its own $2.50 took 117 s. It runs at 150-220%
  CPU whenever the other party is online, ~30% once it leaves. A 60 s Hermes profile
  (`scripts/cpu-profile.mjs`, symbolicated through Metro) is 100% busy: Ed25519 `verify` in pure JS
  15.6% (92% of it cohort-topic gossip: filed **Optimystic#49** -- 216 frames a minute per party
  while idle, one per watched collection every 5 s, each verified with noble; ~40 ms each on the
  S7), peer-store `toPeerPB` sort `localeCompare` 6.5% (#40), a native cipher object per Noise
  message (`createCipheriv` via cadre-rn `noise-crypto`) ~6.6%, WebSocket `sendBinary` 5.3%, young
  GC 3.4%. Resident memory 503 -> 818 MB over 30 min with two tallies.
  **First phone-to-phone tally (S7 <-> emulator):** the emulator invited (6 s), the S7 accepted
  (65 s) and, once the offer arrived, accepted the terms (40 s; dev bridge `answerOffer`); the
  emulator saw Open within 1 s. Payments: emulator -> S7 written in 16 s, seen 7 s later; S7 ->
  emulator written in 31.5 s, seen 1 s later. Both end at $2.00.
  **Closing on the phones (2026-10-28, after stories 04/05 were reviewed):** the emulator asked to
  close (8 s), the S7 saw Closing 5 s later; the creditor's previews warn only for an entry that
  moves the balance away from or past zero (`growsClosing`); the S7's $2.00 settlement (8 s) closed
  it on both; a further entry is refused (`closed`); TallyView on the closed tally offers no pay, ask
  or close. Seen on the way: (1) an engine refusal reached the screen as raw SQL ("CHECK constraint
  failed: NotClosed (...)"); screens now word errors by `kind` (`errorText`, `errors.*` strings), and
  keep the message for kinds the mock words itself. (2) TallyView showed "Room to spend" on a closed
  tally; hidden now. (3) A tally list that stayed stale after commits, cured by a
  full reload: most likely Fast Refresh re-running the notification wiring after a dev-bridge edit
  (after the reload, commits replicated from the other phone moved the screens' generation 5 -> 36
  and the list followed). (4) cadre-core reports a failed relay dial as `[object Object]` when the
  reason is not an `Error` (`relay-reservation.ts`, `String(result.reason)`): filed sereus#54. (5) A second S7 join of
  an emulator invitation timed out at 120 s ("the inviter's side has not answered") and had not
  completed minutes later; the first, an hour earlier, took 65 s.
  **Optimystic#47 (filed 2026-10-22): fixed by 1.19** (not yet closed). A replicated commit applied
  one collection at a time, so a table's wake came before its index was readable and the inviter
  slept until a poll or the 30 s tick. Its repro `strand-watch-wakes-before-index` (copy in
  `../sereus-wt-118`) passes 2 of 2 on 1.19; with Taleus's poll off, terms now arrive in 1 s.
  **Optimystic#48 (filed 2026-10-22): mostly addressed by 1.19's batching** (not yet closed). The
  reactivity tick still reads every watched tail every 30 s (20 s edge), but the held-block checks now
  share requests: an idle party sends 2-5 `sync` requests a tick, not one per table (18).
  Taleus's 10 s backstop poll is now the larger idle cost; with #47 fixed it can be lengthened.
  **Optimystic#46 (filed 2026-10-22): fixed in 1.19** (not yet closed). Also seen while finding it:
  the writer pends against a stale Ledger revision though it has already read the counterparty's
  newer rows (the 2.1 s closing chit at 44 ms is likely that retry).
  `taleus-sereus`'s store takes a `StrandNode` (the node methods it uses) rather than the class.
  `@babel/runtime` must be
  ^7.29.2 (older helpers hang Quereus's lock under Hermes; sereus#8).
  Optimystic 1.14 and 1.15 need no new Sereus (1.15 asks for ^1.13; `yarn up -R '@optimystic/*' p2p-fret`
  dedupes). 1.15 only requires FRET 1.1.0 (idle maintenance backs off to a pass a minute, peer list
  no longer re-read each pass, slow-relay peers reconnect) and passes the node's dial timeout through.
  On a loopback accept it cut consensus traffic about 4x (block promise requests 208 -> 68, block
  commits served 612 -> 128); reads are unchanged (#47).
  1.15's control schema change means a party made on 1.14 must be recreated (test phones wiped
  2026-10-12). `taleus-core` depends on `@quereus/quereus` and
  `@optimystic/quereus-plugin-crypto` directly; the prescribed-usage checklist the Sereus adapter must
  follow is in `packages/taleus-core/SPEC.md` § Where Sereus plugs in.
- [ ] **Upstream items we filed** (2026-10-05):
  - gotchoices/sereus#33 — native Ed25519 in `@serfab/cadre-rn` (`/polyfills/native-crypto`).
    **Shipped in 1.15**; the mobile app imports the kit's and dropped its own.
  - gotchoices/sereus#48 (2026-10-14) -- on a phone-shaped link an app's steady work fails and the
    sides diverge while both members are up; fixed deadlines turn a slow link into congestion
    collapse. Node repro (`strand-workload-on-a-phone-link`). Commented 2026-10-14: still on 1.14.
    Maintainer (2026-10-15): fixed deadlines identified (5 s cohort-topic/FRET RPC, signatures,
    authorization; 10 s read-repair; libp2p ping; unbounded coordinator retry); #47 first, then
    filed upstream; asked for a rerun on 1.16. Rerun posted 2026-10-16: on 1.16 one run kept the
    strand nodes connected (a first), the other did not; with the link up, 8 and 6 of 8 rounds
    failed (1.13: 1), deadline events 2-5x; never converged. Maintainer (2026-10-26) asked for a
    rerun on 1.19. The chat side ran one on a loaded Mac (not posted; `../chat/tmp/handoff-sereus48-1.19.md`):
    every round's write still failed, seating 331.6 s, FRET marked the strand peer dead 27 times.
    Two quiet reruns here (load ~2.5-3.5, 2026-10-26), alike: **no operation failed, converged with all
    8 rows** (a first), 8 rounds 443-445 s (1.16: 603-1056 s), seated 220 s, FRET peer never marked
    dead, 0 stream resets, 1 commit retry, 19.9k frames (chat run: 91.9k). The `it.fails` still fails
    only on the DEBUG fault count: 106 "cohort silent", equal to the 106 "consult held" (background
    held-block checks). CPU load looks decisive. Posted 2026-10-27. Maintainer (10-30): the 106 are
    read-repair consults below the link's deadline (optimystic#56 since stopped those while
    connected), and they are measuring the ~220 s seating. **Rerun on 1.23 / Optimystic 1.27
    (2026-11-16, `ser/sereus-wt-123`, quiet: load median 3.6):** the phone arm no longer seats.
    - Seat attempt 1 fails at 113 s with "super-majority 1/2", where 1.19's committed at 188 s.
    - Attempt 2 fails at 628 s, and the eight rounds never run.
    - A loaded run (median 5.6) failed the same way, with near-identical attempt-1 numbers (4.9k
      frames, a 17.7 s worst send wait), so it isn't load.
    - Control-node read-repair consults share the capped link (20 in attempt 1, 186 in attempt 2).

    **Isolated** (2026-11-16, bisected on neptune):
    - The cause is Sereus commit `6c73e360` (1.22.0, party-key rotation via pending-key
      invitation); its parent is good, and Optimystic and Quereus versions don't matter.
    - The joiner's membership reconciler now awaits a control-database pending-key read first.
      That lets the app's seat transaction get ahead of the joiner's own `Member` redemption on
      the strand database: the membership check waits 115 s behind the seat, and the partner
      won't approve a non-member's commit.
    - Confirmed by experiment: the same commit with that read skipped seats on attempt 1.

    **Filed gotchoices/sereus#65** (2026-11-17), with the repro, the trace and the experiment.
  - gotchoices/Optimystic#42 (2026-10-19) -- a write pays 4 `cluster` requests per index (4(k+1) for k
    indexes; a Ledger payment 24) though one commit's trees are one batch; a partial index costs rows
    it excludes. Suggests carrying one commit's trees together per member per phase, deriving
    non-unique indexes locally, and honouring partial predicates. Repro `strand-index-write-cost`.
    Maintainer: groundwork shipped in 1.17 (not active; held on a mixed-version decision); the
    partial-index bug split into its own issue. **Active in 1.19:** 3 `cluster` requests per insert at
    0-5 indexes and for the excluded partial-index row (chat side's measurement, commented on the
    issue 2026-10-26); a Taleus payment at 44 ms went from 31 requests to 9-10.
  - gotchoices/Optimystic#41 (2026-10-19) -- `FileRawStorage.listBlockIds` never lists a block id with a
    `/` (every collection header), so Sereus's join backfill skips them on file storage; fixing the
    listing halves formation at a 176 ms round trip (probe 14 s -> 1.7 s). Plain-Node repro in the issue.
    **Fixed in 1.16.** The drain's duplicate re-push the maintainer asked about is fixed in
    Optimystic/Sereus 1.18 (`reportBlockHeld`), from Sereus's own measurement.
  - gotchoices/Optimystic#40 (2026-10-15) -- peer-store churn: `findCluster` reads every candidate's
    record per call and libp2p merges on every stream (one per request); ~15% of the S7's JS thread.
    Node repro (`strand-peer-store-churn`).
  - gotchoices/sereus#50 (2026-10-15) -- an idle cadre reads its own control database ~78 times a
    minute (5 s strand-watcher poll and others), each through Optimystic's full read path. Node repro
    (`cadre-idle-reads`). Maintainer: reproduced; pollers to become event-driven (`db.watch`);
    idle reads mostly the control reconcile pass (46%) and the strand watcher (31%). **Shipped in
    Sereus 1.18** (issue still open): re-measure idle reads on the phone.
  - gotchoices/Optimystic#37 (2026-10-14) -- file storage fsyncs every block file separately
    (enhancement: OS-dependent cost; WAL or per-commit flush; the platform durability question).
  - gotchoices/Optimystic#33 (our PR, `cid()` dag-json codec) -- open, no review yet.
  - gotchoices/sereus#47 (2026-10-13) — a strand table nobody has written costs a cohort round trip
    on every read and cannot be read with the other member offline. On two phones over the relay it
    made each agent step take minutes, so a tally never formed. Node repro in the issue; proposed fix:
    the founder creates every app table's collection at founding. Maintainer (2026-10-15): accepted --
    the founder will create a collection for every declared app and strand table; not shipped. Commented 2026-10-14: the offline
    half needs link latency (loopback now reads locally).
  - gotchoices/Optimystic#30 — `quereus-plugin-crypto` has no native-crypto seam: its SQL `verify` runs
    pure-JS Ed25519 (408 ms of a 29 s invite on a Galaxy S7). Open.
  - gotchoices/Optimystic#31 — cohort-topic proof-of-work starved the phone's JS thread. **Fixed in
    Optimystic 1.12** (keyed nodes skip it); lets the phone run `strandReactivity` again.
- [ ] **Read-dependency validation must be live on the consensus commit path — now for cross-table
  rules only.** Sereus guarantees that a declared unique value (primary key or secondary index)
  refuses the second of two racing rows, so every "at most one" rule in the schema is now a
  `unique` index rather than a counting CHECK: one chit per invoice, one finalize per lift, one
  registration per key, and the new one-chit-per-id that makes a retried payment safe. What still
  relies on Optimystic rejecting a stale read set is the cross-table rules no index can express:
  concurrent double-revocation (`NotLastKey`), finalize-vs-void, and pay-vs-decline.
  **Acceptance:** a two-node integration test that fires the concurrent double-revocation and
  asserts exactly one transaction commits.
- [x] **Transactor-backing rule — checked upstream, and far less exposed than this entry claimed.**
  `@serfab/quereus-plugin-sereus` takes `transactor: 'local' | 'network' | 'test'` as a **closed
  union**, all three of which commit through Optimystic's transactor stack and therefore through
  Quereus DML, so SQL constraints fire. It defaults to `'network'`, and `parseConfig` *throws* on an
  unrecognised value rather than falling back. `quereus-sync` is a separate package and is not a
  dependency of the plugin anywhere in Sereus — it is not reachable by misconfiguration, only by
  someone deliberately wiring a different stack. Residual rule, stated once: **do not.**
- [ ] **Partition behavior for time-sensitive actions.** Optimystic is CP: a cadre in the minority
  partition cannot commit, so a party **cannot revoke a stolen key while partitioned**, widening
  the key-compromise race window by the partition duration. Understand and document the bound.
- [ ] **Per-node latch-deadlock bug** on concurrent writes to the same block (Optimystic internals):
  a local liveness bug, not an isolation-correctness hole. Track its fix upstream.

## Taleus design docs — written (this pass)

- [x] `docs/index.md` — front door / table of contents (`AGENTS.md` repointed).
- [x] `docs/trading-variables.md` — two-sets (4-per-party) model and number-line economics.
- [x] `docs/denominations.md` — UoA quantification (designator / integer sub-units / multiplier + descriptor).
- [x] `docs/tally-lifecycle.md` — negotiation state machine, contract governance, rights invariant, wedged-state taxonomy.
- [x] `docs/concurrency-model.md` — CRDT lens + the isolation finding above.
- [x] `docs/drafts/credit-terms.md` — **draft** (not settled): rich-terms roadmap (interest / amortization / vesting).

Possible future split: break `architecture.md` into topic files if it grows unwieldy (manageable as one
file for now).

## Core build — bottom-up (started)

Direct chits, tally negotiation and management. Network queries and lifts stay stubbed; the lift
module keeps its in-process suite against doubles until direct chits work on a real strand.

- [x] `packages/taleus` renamed **`taleus-core`** — platform-neutral, Node/RN/browser. "Engine" is
  now the generic notion; an app-specific layer belongs *in the app*, not in a core library.
- [x] `docs/drafts/engine-api.md` moved to `packages/taleus-app/design/notes/core-asks.md` — it was
  written from the app's side and is one app's wish-list, not a core specification.
- [x] **The schema executes.** All 33 statements of `draft1.qsql` load into Quereus in memory, with
  host scalars registered (`src/store/`). Nothing had ever run it before — the lift suite uses an
  in-memory double its own harness calls "schema-EMULATING".
- [x] `docs/timestamps.md` — the creator asserts and signs the time; what backdating buys a byzantine
  party on a direct chit, and what bounds it.
- [x] **The low-level suite is complete** — §§ 1–9 of
  [`packages/taleus-core/test/STATUS.md`](../packages/taleus-core/test/STATUS.md): substrate,
  identity and keys, formation, negotiation, credit terms, direct chits, invoices, close, reading.
  240 tests over 20 suites, every act proposed to two replicas that each re-validate it. Five schema
  defects were found and fixed along the way (see that file's § 0).
- [x] **The API surface is built and exercised.** `packages/taleus-core/API.md` + `src/api/`: one
  consumer surface that names no table, an engine over it, and an in-memory multi-party store so it
  runs today. Two parties go from invitation to close through the API alone. It surfaced a defect
  no row-level test could: a `TallyContract` could not be completed by two parties who do not share
  a key (fixed — see that package's `test/STATUS.md` § 0).
- [x] **A store over real strands.** `taleus-sereus`'s `cadreStoreProvider` founds a tally strand,
  invites, joins, seats and trades between two cadre-core nodes in Node, across a restart
  (`cadre.test.ts`). What remains: § Mode C below.
- [ ] Migrate the row-level suite up per `test/STATUS.md` § Roadmap step 4.
- [ ] Mine `mc/mychips/test/auto` for scenarios (5,543 lines; the code does not transfer, the
  scenarios do).

## Taleus open decisions / small items

- [x] **Rename `chipnet` → `TallyNet`** (done in `9.1-tallynet-rename-sweep`): branding sweep across docs and
  code (`src/lift/`, `src/transport/`, protocol id now `/tallynet/1.0.0`). Surviving `ChipNet` mentions are
  deliberate upstream-origin references — the `tallynet` package is a port of gotchoices/chipnet.
- [x] **Offline mode (plan in order; the CLI stays synchronous).** (1) Ledger as a set: done, below.
  (2) **Delivery marks, done (2026-11-03):** a single-row act runs as one `insert ... returning
  StampId() as Tx`; the store reports `delivery(tx)` from `commitDurability` (`here-only` /
  `unconfirmed` / `delivered`) and `onDelivery` from `strand:commit-held`; the engine marks this
  party's own entries (`Entry.delivery`) and raises a `delivery` change; the CLI prints a `delivery`
  column. Scenario: a payment with the partner online reads `delivered`; one made while the partner
  is stopped reads `here-only`, and `delivered` 3 s after the partner is back. Known only for writes
  this session (the stack forgets followed commits on restart). (3) **Offline mode in the engine,
  done (2026-11-03):** the store keeps a device-local write log (row id → transaction; a file in
  the CLI party folder, a session-store key on the phone), so marks survive a restart while the
  queue still knows the transaction; `waiting` / `sending` / `not-recorded` and `mayFail` come from
  `StrandDatabase.offline`; `balances.undelivered`, `unrecorded()` / `acknowledge()` in the engine and
  `TallyModel.listUnrecorded` / `acknowledgeUnrecorded` in the model (the mock records everything).
  The phone always runs in offline mode; the CLI with `--offline` (scenarios: `TALEUS_SCENARIO_OFFLINE=1`,
  8 of 8, and 8 of 8 online). Offline is not slower: a pay returns in ~150 ms (online 200-430) and
  the partner has it ~500 ms later (online by the first poll), so ~400 ms more end to end
  (`TALEUS_SCENARIO_POLL_MS=50` measures it). Fixed 2026-11-03: the Node host never closed its block
  stores, so a restart inside their idle-flush window lost recent commits while their pending records
  survived, wedging the Ledger for both parties ("unresolved rival action", about 3 runs in 8);
  `stopPartyNode` now bounds the stop and closes stores and journals either way. The phone kit
  closes its own. Fixed the same day: offline runs failed about half the time with "entry … is
  already sealed in this collection". Quereus commits an implicit transaction after releasing its
  lock, so a statement finishing meanwhile, a read included, commits the same transaction again
  (Node repro on 4.24: one begin, two overlapping commits). The store now runs each strand's
  statements through one lane (offline 6 of 6, online 3 of 3) until quereus#38 is fixed (above).
  (4b) Every act marked (2026-11-05): requests, declines and close requests are followed
  like chits, by one `actKey` the store logs and the engine asks after (`PaymentRequest.delivery`,
  `TallyView.closeDelivery`; a refused one is acknowledged by its key). Shown on TallyHistory's open
  requests, RequestView, CreateRequest's confirmation, CloseTally, TallyView's closing chip, and
  TallyList ("$70.00 not yet with them"); a refused act is also an Attention item until seen. CLI:
  `delivery` on `requests`, `undelivered` and `closeDelivery` on `tally`; the scenarios assert a
  request, a decline and a close request each reach `delivered`, online and offline (8 of 8 each).
  (4) The mobile marks, the undelivered amount and the refusal card, and (5) story 20 path D (an
  unsent entry waits on the giver's phone; the receiver trusts their own side) and story 24 path F
  (dated ahead): done 2026-11-03. Reviewed in mock (emulator) and in engine mode on S21 + S7
  (offline mode): a pay returns in 0.7-1.2 s (was 24-109 s on phones); with the partner up it is
  with them in ~3 s; with the partner's app stopped it reads "Waiting to send" and "$7.00 you gave
  is not yet with Sev", and both clear 52 s after the partner's app is launched (cold start
  included). Formation S7 -> S21 ~76 s. Screen loads, profiled 2026-11-04: the
  10-40 s first seen were `uiautomator dump` waiting for an idle UI; by screenshots TallyView shows
  in ~3.5 s on the S21, and model reads over the bridge take 50-100 ms warm (1.6 s cold), including
  while the partner reconnects. Of the load window's 2.7 s of JS, 24% is pure-JS Ed25519 on inbound
  cohort-topic register/renew frames (filed optimystic#55; 37% of idle JS on the S21). Diagnostics
  kept: the store's `onStatement` hook (CLI `TALEUS_STATEMENTS=<file>`, phone bridge `statements`).
  Ledger growth (CLI, 0-300 chits): `SettledBalance` 2-6 ms and history 1-4 ms, linear; the balance
  views cost ~1.2x their sum (plain quereus), so their 100-300 ms in the CLI is waiting behind
  replication. No index would help yet: every "latest/newest" read is a scan + sort until
  optimystic#52 (and quereus#32) land; the declared descending indexes then apply. A balance over
  years of chits (~9 us/chit in Node) wants a materialized `SettledBalance` -- quereus maintains a
  single-source aggregate per insert -- but not yet: on Optimystic a materialized view is maintained
  only for local writes (optimystic#58; checked 2026-11-13 on 1.27 / quereus 5.4, two CLI parties and
  a bare two-`Database` repro). A partner's chits never reach it, and quereus then answers matching
  reads of `Ledger` itself (the body, or a rollup such as `sum(Units)`) from the stale view, until
  `refresh`. No materialized view over a strand table until #58 is fixed. The S7's "idle" 43% busy was a partner's restart: settled, the S7
  runs ~22% (cohort-topic bursts every 30 s); for ~60 s after the S21 restarts it serves a steady ~5
  inbound `db-p2p/sync` requests at a time over the relay (each local read on the restarted side
  checks every collection's latest revision with the partner), ~10 s of it at 100%. In the CLI the
  idle traffic is the store's backstop poll: one re-read every 10 s costs ~82 block gets and 16-22
  "latest" requests to the partner, and nothing else moves between polls. Per-frame cipher object
  construction is 0.3 of 0.44 ms on the S7 (not filed: the Node-style API needs a cipher per
  nonce). Dev bridge `status` now lists each libp2p node's connections and open streams by
  protocol and direction. Reads cut (2026-11-04): the cadre store's backstop poll is 10 min
  (was 10 s CLI / 120 s phone) and `SHARED_READ_MS` matches it (was 5 s), since watches carry
  every change (scenarios pass with the poll off, online and offline); `SharedReadStore` now drops
  only results over the tables a change names (`TallyStore.tablesRead`, from Quereus's change
  scope). CLI, two idle parties: 0 statements and 0 partner consults a minute (was 216 and ~120);
  per payment 19 statements and 4.6 consults (was 34 and 8.8). What a read still costs on a strand
  -- a consult per collection once the 10 s read-repair window lapses -- is optimystic#56 (Node
  repro in the issue). The settled S7 still runs ~30% busy, mostly stack traffic (Noise/muxer,
  cohort gossip) plus dev-bundle module loading. Same-day order: each chit carries `At`, the issuer's signed instant (decided 2026-11-03);
  history orders by date, then `At`. The reader's engine flags a counterparty chit dated ahead of its
  own clock (`datedAhead`); flagging one dated long before it arrived waits on tracking arrival time
  against the counterparty's absence (step 3).
- [x] **The ledger is a set, not a chain** (decided 2026-11-03). `Ledger.Id` (fresh, issuer-generated,
  signed) is the primary key; no stored `Number` or running `Balance`; `SettledBalance` sums the ledger,
  and the views that read "the latest row's balance" read it. `DateMonotonic` is per issuer. So two
  parties writing at once never contend, and a queued chit is `assured` unless it answers a request.
  The groundwork for offline mode; existing tallies must be formed again. Lift code (Nate's) needed
  only a comment: its finalize writes go through a port and its in-memory double keeps its own sum.
- [x] **Denomination multiplier: an integer divisor** (decided 2026-10-28). `DenominationDivisor` (sub-units
  per whole, any integer ≥ 1) replaces the decimal `DenominationScale` on the contract, through core, the
  lift conversion, the model, both apps and the fixtures; why, in `docs/denominations.md`.
- [x] **Contract-governance principle** — captured in `docs/tally-lifecycle.md § Contract governance`
  (direct chits grantor-authorized anytime; lift chits per signed trading variables; good-faith timing).
- [x] **Lift-chit ↔ trading-variable conformance is agent-enforced, not schema-gated** — documented in
  `docs/trading-variables.md` (pledge is self-signed; `LiftLading` is advisory). No credit gate either
  (2026-10-16): chits and pledges are accepted when duly signed; closing gates only lift pledges, toward
  zero; a closed tally accepts nothing (`docs/architecture.md` § Ledger Operation, § Tally close).

## Apps (planned)

The engine (Nathan's work) is consumed by apps. Kyle authors these using the **appeus** format
(story-driven app authoring, as in `ser/health`, `ser/chat`).

- [x] House engine-consuming apps in `packages/taleus-app/` (appeus project root; targets land in
  `packages/taleus-app/apps/<target>/`). Supersedes the earlier "top-level `apps/` folder" plan.
- [x] Initialize the appeus format there (hosted mode: appeus owns only `design/`, `apps/`, `mock/`,
  and its rules symlinks; repo root files untouched).
- [x] Complete discovery: `packages/taleus-app/design/specs/project.md` — React Native (bare, TypeScript),
  npm, identity `org.sereus.taleus`, three data run modes, multi-language from the first slice.
- [x] Scaffold the `mobile` target and draft the tally-negotiation stories (01–04, with a stubbed story
  map covering the rest of the MyCHIPs baseline).
- [x] Each `apps/<target>/` is a standalone yarn project, outside the root yarn workspaces.
- [ ] Write the last stub story, 25 *My records in my books* (`packages/taleus-app/design/stories/mobile/index.md`);
  it waits on how sApps share between strands.
- [x] **`packages/taleus-model`: the apps' shared model.** One `TaleusModel` interface with two
  implementations -- the mock (moved out of the mobile app unchanged) and the engine over taleus-core,
  with a simulated counterparty for one-device use -- and one contract suite run against both. The
  app's data layer forwards to it, so screens see no backend at all. The app runs over the engine:
  § Mode C.
- [x] **A CLI client (`taleus-app/apps/cli`), as sereus chat has.** A second host over the same
  model: a counterparty for phone tests, a scripted scenario suite over a relay, a debugging tool,
  and the Node host `taleus-node` will reuse. Steps: (1) the Sereus binding as its own package --
  **done**, `taleus-sereus`; (2) a Node host -- **done**, `taleus-sereus/node` (a party's
  node and slots kept in a folder; tested forming a tally between two and restarting one); (3) a `cli` appeus target -- **done**:
  stories `design/stories/cli/`, spec `design/specs/cli/commands.md`, `apps/cli` (runs as TypeScript
  on Node 24, no build); (4) scenarios -- **done** (2026-10-18): `apps/cli/scenarios/`, two parties
  driven through the CLI's commands over a loopback relay (`taleus-sereus/node` `startLocalRelay`):
  form, pay, pay past the limit, answer and decline requests, restart, close; `yarn scenarios`,
  34 s on a RAM disk (2 min on the Mac's disk); through relay.sereus.org 6 min 17 s, of which forming
  4 min 32 s (19 s through a loopback relay). With the loopback relay and added latency
  (`scripts/ws-latency.mjs`): 88 ms party-to-party round trip, 1 min 13 s (forming 37 s, acts 3-10 s);
  176 ms (about relay.sereus.org's, ping 81 ms), 2 min 9 s (forming 66 s, acts 4-18 s). Forming grows
  about linearly with the round trip: some 270 sequential round trips. Latency accounts for about a
  quarter of the public relay's 272 s forming; the rest is the public relay or the path to it, not
  measured. A loopback relay with libp2p's default connection limits (2 min, 128 KiB) fails to form
  at all (the relayed connection is limited, and the join is never answered); Sereus relays forward
  without limit (`cadre-core` `relay-server.ts`). Added for it: `close`, `decline`, `pay --answers`.
  Tools (2026-10-19): `startLocalRelay({ delayMs })` (a delaying proxy in front of the relay:
  each party's link holds every byte that long each way; `TALEUS_SCENARIO_DELAY_MS`,
  `profile-formation --local-relay <ms>`), `--count-requests` (every remote Optimystic request;
  `scripts/analyze-requests.ts` per act), `--preload`. Findings on 1.17, 44 ms each way:
  forming spends its time in the joiner's first-sync probe (14 s, latency-bound) because
  Optimystic's file storage never lists a named block (`listBlockIds` yields only top-level
  directories, and `default/app/<Table>` is stored nested), so Sereus's join backfill skips every
  collection header (offered 80 of 120 blocks); listing them (`scripts/list-nested-blocks.mjs`,
  diagnostic) cuts the probe to 1.7 s and invite-to-Open from 43.7 s to 23.7 s. Memory storage
  lists them, so Sereus's memory-backed tests do not see it. Also: Optimystic's under-replication
  drain re-pushes blocks the backfill just delivered, one block per request (36 of 64). A payment
  costs 24 cluster requests (Ledger's indexes each a collection), about 7 round trips. Filed the
  listing bug as Optimystic#41.
  A payment, per collection (2026-10-19, 44 ms each way): each of the Ledger's 6 collections (the
  table and its 5 indexes) runs its own pend and commit, 2 requests each, all to the other member:
  24 requests, concurrent, so the payment takes ~1.7 s (about 7 round trips) either way. Without
  `LedgerByDate` (reporting only) it is 20 requests and the same 1.7 s: an index costs traffic, not
  time. Partial unique indexes (`where InvoiceId is not null`) pass every core test but save nothing:
  Optimystic's module still runs consensus on a partial index's collection for a row its predicate
  excludes. Filed as Optimystic#42 (with the per-index series 4, 8, ... 24). Schema left as it was. One run
  of three back-to-back payments (not reproduced since) made 96 `cancel` requests and re-sent
  commits on the third (7.5 s) -- watch for it.
  Waiting for the offer after accepting: 9.2 s -> 3.0 s with #41's listing fixed, so it was mostly
  the joiner fetching table headers, not Taleus's agent timing.
  First CLI-vs-CLI run over relay.sereus.org (2026-10-13):
  invite 18 s, accept 32 s, the offer within 90 s, open about 90 s after accepting it, a payment
  recorded -- far faster than the phones. A party alone cannot list its tallies (a never-written
  table, #47). Profiling (`apps/cli/scripts/`, 2026-10-13), loopback: invite 15.5 s, accept
  45.4 s, a payment 7.6 s -- about 80% of it fsync in Optimystic's file storage (one payment: 108
  file writes, 216 fsyncs); on a RAM disk 3.3 s / 7.8 s / 0.4 s. That is a macOS cost: there an
  fsync'd file write takes ~40 ms; on Linux ext4 (saturn) 1.9 ms, and a three-row commit 66-168 ms
  against 22-50 ms in memory. So profile on Linux or a RAM disk. Filed as an enhancement, with
  Sereus Chat's matching findings and the platform durability question: gotchoices/Optimystic#37.
  Phone-shaped profiling (`--busy 0.7 --latency 20:serial`, 2026-10-14): a busy CPU alone does the same
  work slower; with the frame cap the stack thrashes (fixed deadlines fire, retries and re-asked reads
  pile onto the slow link). Node repro drafted for sereus (`strand-workload-on-a-phone-link`: ops fail
  and sides diverge while both are up). Taleus side: the model now returns `store-unavailable`
  (retryable) instead of throwing (`engine/unavailable.ts`); a tally's view reads its tables
  concurrently (`TallyEngine.read`).
  Phone-vs-CLI on Optimystic 1.14 (S7 dev build vs CLI over relay.sereus.org, 2026-10-14): invite
  31 s (was 42), accept 337 s (was 195), and the phone never offered in 20 min. The app sat at
  150-190% CPU with ~1 GB resident (770 MB native heap) and the phone swapped; its tally list never
  answered. With the CLI gone it dropped to ~47% CPU, memory unchanged. The same flow on two Node
  parties under the phone arm (`profile-formation --memory`) keeps heap at 80-160 MB, flat -- so the
  growth is the phone's (Hermes, RN or the dev build), not the stack's. Next: a Hermes heap snapshot
  during formation, or a release build.
  Optimystic 1.13 vs 1.14 on #48's phone arm (two runs each): seated ~100 s either way; 1.13 failed
  its first round (156-224 s), then the strand nodes disconnected and later rounds ran locally;
  1.14 kept the link longer and failed more rounds (250 s / 586 s, cohort-silent 47 / 97). Not fixed
  by 1.14; no clear regression either.
  The `InvitationSignatureValid` refusal (seen once, under the phone arm): a CHECK whose subquery
  reads an unreachable block fails as `BlockUnavailableError`, retryable, not as a violation (repro
  `strand-check-on-unavailable-read`, passes). What remains is a stale read: the invitee's `Foil`
  CHECK finding no `Stock` row after first sync. Not reproduced: `strand-joiner-reads-when-writable`
  (the same shape, 3 loopback and 3 phone-arm runs) sees the row and passes every time. Dropped.
  #47's offline failure now passes on loopback (9 of 9 runs; the founder answers locally) and still
  fails on the 100 ms link; its scenario's loopback `it.fails` needs that link.
  Screens read one at a time (2026-10-14): `useLoad` had started a new read on every commit
  notification, even with one in flight, so on a slow phone reads piled up (a test saw 5 at once);
  now asks during a read become one read after it. The mobile tests had been failing since Mode C
  was switched on (170 of 213 read "model not started"); tests now always run Mode A.
  Release build on the S7 (Hermes bytecode, arm64, the `useLoad` fix), accepting a CLI party's
  invitation over relay.sereus.org: onboarding 70 s, the review screen up at once, accept 533 s;
  the terms screen never finished loading in 27 min. CPU 140-220% throughout; memory 260 MB idle,
  then climbing about 9 MB a minute to 498 MB (the dev build had reached ~1 GB). Node parties doing
  the same work stay flat. Maestro flows and the driver for this run are not kept in the repo yet.
  No leak, on a closer look (dev build with the `useLoad` fix, Hermes heap snapshots and stats over
  Metro's inspector, 25 min of formation): the JS heap stays 20-50 MB live; Android's native heap
  rose 521 -> 615 MB under load and fell back to 520-545 MB. The earlier ~1 GB was before the fix
  (reads piling up); the release run's climb was `top`'s resident size, which counts mapped bytecode
  and library pages as they are touched. CPU is the problem: a 60 s profile of the stuck phone is
  transport and peer bookkeeping, not app code -- young GC 8%, base58 multiaddr / peer-id string
  conversions ~10% plus peer-store `localeCompare` 6%, base64 for every WebSocket frame ~3%, a
  native cipher object per frame ~5% (as Sereus Chat found; sereus#45). FRET 1.1.0 targets the
  peer-list churn.
  **Phone-CLI works on Optimystic 1.15 / FRET 1.1 (2026-10-14, S7 dev build, relay.sereus.org):**
  the phone invited (30 s), the CLI accepted (2 min 47 s), the phone's offer reached the CLI 3 min
  later, Open at once; the CLI paid $1 and the phone showed it. The first tally ever formed with a
  phone in it. Still slow: listing the one tally took 208-272 s, and the phone runs at 170-190% CPU
  while the open tally is idle (about 40% once the CLI leaves; the CLI's poll is not the cause).
  Native memory rose 515 -> 720 MB over 23 min in this run (the run before fell back once) --
  unresolved. The CLI under the phone arm still collapses on 1.15 (#48). Where the CPU goes, in
  Node (`--count-peerstore`, `--poll 0`, `--idle`): (1) Optimystic's `findCluster` reads the libp2p
  peer store for every candidate on every call (`getPeerStore*ByPeer`, no cache) -- 1,100-2,700
  loads per party in a 20 s loopback formation -- and libp2p merges into the peer store on every
  stream opened or accepted (~1,200-3,000 per party; Optimystic opens a stream per request); on a
  phone each load re-parses every multiaddr and each merge re-sorts protocols and multiaddrs by
  string, ~15% of the S7's CPU. (2) An idle party polls its own control database -- Sereus's strand
  watcher every 5 s and a heavier pass every 30 s -- each read through Optimystic's full coordinator,
  cluster and read-repair path though the cadre has one node: ~225 reads a minute, idle. Filed:
  Optimystic#40 and sereus#50.
- [ ] **Run a cadre node for Taleus.** Not done: being prepared in a separate effort. The phone
  app's Mode C (below) runs a phone node through `@serfab/cadre-rn`; an always-on cadre node serving
  a party's tallies (and `taleus-node`, `feat-taleus-node-service`) is the part still to come.
- [x] **Delivery watchdog** (2026-11-13; story 15 paths D and E): `taleus-sereus` `reach.ts` says
  whether a tally's strand node reaches the partner's side (`no-network`, `partner-away`,
  `connected`, from its live connections; relays told apart by circuit addresses), and `DeliveryWatch`
  (taleus-core) marks an act `stalled` after 3 min of *connected* time unresolved. That reaches the
  model (`counterpartyReachable` is now real, plus `deviceOffline`, `pending` with `since`, `stalled` on
  entries, requests and closing, attention kind `stalled`), the phone (a "Not getting through" mark,
  and TallyView's card in offline, unreachable or stalled form) and the CLI (`tally` prints `reach`
  and `stalled`). Checked:
  - unit tests (core 338, sereus 11), model 60, mobile 216;
  - a scenario where Sam stops and returns: Jan reads `partner-away` at once, then `connected`;
  - scenarios 1/1 in each mode;
  - on the S7: `partner-away` with its pending entry, which delivered once Sol's S21 came online.

  A real stall has not been seen yet. TallyView's offline and stalled cards have no mock variant yet.
- [x] **A tally that cannot load** (2026-11-13). It used to show blank forever: opening a tally whose
  strand the node no longer holds waited on it indefinitely (`whenAttached`), one on its first sync
  waited up to 240 s, and one unreadable tally failed the whole list, attention and position.
  - **Fix:** `StoreProvider.condition` (readable, starting, syncing, failed, missing) answered at once.
    `Session.tally` refuses a `missing` or `failed` tally (`TallyUnreadableError` → failure kind
    `tally-<why>`) and still waits for one starting or syncing; `views()` skips a tally it can't read.
    A first try failed fast on every unreadable kind, and the restart scenarios then failed: right
    after a restart a strand reads `syncing`, and between a failed launch and its retry it is in none
    of the node's maps. A node just restarted has offered nothing, and its control database reads
    empty for a moment, without an error. So `missing` needs both: the store up a minute
    (`missingAfterMs`), then no control row (a failed read counts as present). The empty reads
    came from the scenario harness's in-process restart: a fresh CLI process reads its control rows
    at once, and `settle()` sees its strand launched in ~350 ms (checked 2026-11-14). The list shows such a tally as last
    read, flagged `unreadable`. A missing tally can be removed from the list (`forgetTally`).
  - **Shown:** TallyList chips; TallyView's error text, with retry, or "Remove from your list" for
    a missing tally; the CLI's `tallies` `unreadable` column.
  - Model test covers syncing and missing. Not yet seen on a device.
- [ ] **S7 frame volume:** the ~7 s burst on the S7 after a partner restarts (see the 1.22 stack entry).
  Waiting on sereus#60.
  Diagnosed 2026-11-13. Two CLI parties, Sam restarted while Jan stays up:
  - Jan serves **105 `db-p2p/sync` "latest" requests in the first 5 s**, one per block, then nothing
    more. Of them, 93 are App table and index collections, 11 Strand tables, and 1 the schema.
  - Sam's own reads after the restart add only 3.
  - The cause is cadre-core's first-sync gate (`strand-first-sync-gate.ts`). It probes every Strand
    and App table on every launch, restarts included, with serialized reads, and each serialized
    read refreshes its tree from the partner. A machine that already holds everything still pays one
    consult per collection.
  - On the S7 that is ~65 ms of Noise, yamux and JS per request: the 7 s burst.
  - It scales with the schema's table count, not with what changed, and every strand start pays it:
    a phone with N tallies starting asks N × ~105.
  - Not yet measured: what it costs the restarting phone's own cold start over a relay. 105 serial
    round trips at relay latency may be most of the S7's 39 s.

  **Filed sereus#60** (2026-11-13), with a Node repro on the released packages: restarting a strand
  costs the partner about 33 + 3 requests per table (45 at 4 tables, 129 at 32, 227 at 64), each
  block once and almost all before the strand is writable again. Suggested fixes: on a restart,
  check that each collection is held locally instead of asking the partner; or one batched
  latest-revision request per peer. Building Sereus master against its linked siblings failed
  (optimystic HEAD needs a newer FRET), so the repro uses cadre-core 1.22.

  **S7 cold start against a CLI partner over relay.sereus.org** (2026-11-13, dev bundle, three
  runs):
  - JS up at 35-61 s, the tally readable 15-22 s after that.
  - The CLI served only 17-32 sync requests, mostly after the tally was readable.
  - Offline mode is not the reason: the CLI restart scenario in offline mode still serves 108.
    Likely the partner is not yet connected over the relay when the gate probes, so the reads are
    answered locally.
  - So the probe is not what makes the S7's cold start slow. Added to sereus#60.
- [x] **The inviter's agent missed the seat after a restart** (found forming the S7-to-CLI tally,
  2026-11-13). The tally sat `Forming` until a 10-minute backstop poll. Three causes, all fixed:
  - `engine.watch()` subscribed only to tallies listed when it was called. After a restart the
    node offers its strands later, so no tally was watched, the agent never ran, and screens got no
    change events. Now `StoreProvider.onReadable` (cadre's `strand:started` with a database, and
    `strand:writable`) subscribes them as they come, with a `readable` change.
  - The agent ran only on changes, never at start. Now it runs once when the session starts.
  - The session kept each opened Tally, and one opened before its seats were written kept a guessed
    role (`foil`). So the stock side never established, which broke the real-strand tests once
    `readable` fired during founding. Now only formation's tallies are kept.
  - A fourth followed from the first fix: `readable` fires while a tally is being founded, so a
    watch opened a store before `invite`/`accept` adopted their own. The replaced store's backstop
    poll was never closed, and the CLI scenarios ran to the end, then never exited. `adopt()` now
    keeps the store already open, and closes the spare.
  - Test: core 339, model 61, sereus 11.
  - Measured: the S7 joined, the CLI established and offered within ~30 s of starting, and the S7
    accepted. On the phone after a cold start, a CLI partner's payment now reaches the open tally
    list by itself within 20 s.
- [x] **Follow-ups from the same pass** (2026-11-14):
  - The agent logs any refusal it doesn't expect, where it used to drop them all.
  - `Session.stop` stops the agent and lets a running step finish before the engine closes. A
    stopped party's agent used to keep running into "Database is closed".
  - An `unconfirmed` act is no longer counted as undelivered ("$0.25 not yet with them") or as
    pending. After a restart an act that was delivered can read `unconfirmed`, since nothing can
    report its arrival any more.
  - A tally's last activity is its latest entry's signing instant. The day alone, read as UTC
    midnight, showed the day before west of Greenwich.

- [x] **`RecoverySetup`** (2026-11-29; stories 12, 50), on Sereus's owner keys: the owner key
  exported locked with a passphrase, and recovery keys (Sereus backup grants: no expiry, one use)
  made, listed and withdrawn. Making and withdrawing a real one checked on the S21.
  - [ ] Rejoining with a recovery key on a fresh install (story 12 path C, story 50 path A): no first-run
    entry yet (`joinWithOwnerGrant`), so a recovery key can be made but not used.
- [x] **UI regenerated to the vocabulary and help rules** (2026-11-29; `global/ui.md` § Words and
  help). Real Taleus and Sereus terms as names; explanations behind ⓘs (open the first time, then
  folded; an Explanations setting keeps them open); money and risk statements always visible; icons on
  rows, actions and chips; TallyView's actions as one icon bar. Devices folded into Cadre (cadrons,
  claiming a node by its code through cadre-client). Notifications promises only what the app can do.
  Every consolidation rewritten; `design/` STATUS files updated. Commits `3827827`..`5787040`.
- [x] **A partner's payment did not reach an open phone** (2026-11-29; S7 paid the S21, two hours
  undelivered). Two causes, both Taleus:
  - The store moved its change watch only on `strand:writable`, but a wake from hibernation opens a
    new database and emits `strand:waking`. After a wake the engine watched the closed database and
    heard nothing until the 10-minute backstop poll, though the rows had arrived. Fixed (`9a98ff6`);
    real-strand test "hears a partner entry made while its strand hibernated".
  - cadre-client's lifecycle runner hibernates every strand in the background and wakes none on the
    return, and the tally list reads cached summaries, so the S21's strand stayed down while the app
    sat open. `wakeTallies` now wakes them when the runner settles to foreground (`da5b185`); test
    "receives a partner entry while open", which fails without it. On the phones, after a background
    and return, an S7 payment reached the S21's unopened list within a minute.

(The `feat-taleus-app-shell` ticket has been retired — the app is scaffolded and now evolves through
the appeus design/generation cycle. Toolchain decisions live in `design/specs/project.md`.)

## App: next

Found during the 2026-11-29 regeneration and phone tests, roughly in order.

- [x] **Prices replace rates** (2026-12-17; story 41, `rules.md` § Prices). A price is what the party
  wants in one unit to give up one of another: directional, explicit (nothing derived), expiring,
  and signed through the portfolio extension (`signOwner`, verified against the party's owner keys
  on any machine). `taleus-core` `quotesFrom` answers the lift's `TermSource.quote` from signed,
  current prices; `ExchangeRateQuote` is retired (still declared: dropping a table would make
  existing extension stores refuse to open). "My prices" replaces the exchange-rates screen. Open:
  - the overall estimate (story 40) is wired (2026-12-18): `taleus-model` `estimatePosition` values
    each unit's owed and owing in the display unit at the average where both directions are priced,
    expired and unsigned prices included, names what no price joins, and traces each conversion;
    Position shows it as "How it was worked out". A tally not readable just now counts at its
    last-read balance;
  - the rest of story 40 (2026-12-18): who owes what (path D), lift pledges and undelivered entries
    kept apart from the settled figures (path E), spending power per unit, credit apart from what is
    owed (path C), and month-end figures over twelve months (`readHistory`, step 7; read apart, as
    it reads every entry). `Tally.history` is documented newest first; the month-end read relies
    on it (a day's entries share a date);
  - tried on the S7 (2026-12-18): a dollars-for-CHIP price set through the dev bridge and a
    CHIP-for-dollars one on the screen, both signed by the phone's owner key, verified, and still
    signed after a restart. Found and fixed there: a tally not readable just now no longer drops its
    unit from what the party holds (the S7's needs-partner tallies left it nothing to price), and
    choosing to give up the unit that was wanted moves what is wanted to another (it left a price
    naming one unit twice, which could not be signed). The phone runs `taleus-sereus` from `dist`:
    rebuild it after changing it, or the phone runs the old code (here, a portfolio with no `sign`,
    so every price was kept unsigned);
  - TallyNet: wire the lift agent's `TermSource.quote` to `quotesFrom` over verified prices.
- [x] **The portfolio is a Sereus extension** (2026-12-16; `docs/architecture.md` § Portfolio). The
  party's records (name and disclosures, the settings that follow the person, rates, trusted
  publishers and agreements, set-asides, invitations made) are the extension `taleus`, one writer per
  row (`PartyRecord`), opened on every start by `taleus-sereus` `cadrePortfolio` and installed by an
  owner machine. Device state stays in the device's slot. No migration: parties start their records
  clean. Checked: a record set on a party's node reaches a second machine it claims and back, and
  survives a restart (`taleus-sereus` `portfolio.test.ts`); the S7 and S21 reopen their names from it.
  On the S7 with a sereus.net node claimed into its party (2026-12-17): a change made while the node
  was paused showed "Saving to your other cadrons…", which cleared ~24 s after the node resumed.
  Open:
  - **Views break an extension's later opens** (Sereus 2.5.0): its stored catalog keeps tables, not
    views, so each open after the first finds a view to create and refuses the store as not
    migratable (`ExtensionStoreIncompatibleError`). The portfolio declares none. Filed as
    [gotchoices/sereus#94](https://github.com/gotchoices/sereus/issues/94) (2026-12-17).
  - **App rates and lift quotes are one concept in two shapes**: story 41's `Rate` (a `rate`
    record) and the lift agent's `ExchangeRateQuote`. To be reconciled with the TallyNet work, which
    also owns `LiftJournal` and `ExchangeRateQuote`'s revisioned shape (two machines writing one
    quote apart would conflict).
- [x] **Exact amounts in every field** (2026-12-17). An amount is typed as it is written: a whole
  number and the fraction's numerator over its bar (`AmountInput`; `design/specs/domain/amounts.md`
  § Typing an amount), integers only, a fraction at or past the divisor refused where typed. Every
  amount field uses it; amounts pass between screens as whole units; a conversion's rate is drawn
  as an amount. 6 h 07 min on a tally in hours is 367 minutes, where `6.07` made it 364.
- [x] **A just-claimed node reads as a node** (2026-12-17). Sereus reports `alwaysOn: null` until a
  node publishes its own record (hours later for the S7's sereus.net node); the model now calls a
  node this device claimed a node meanwhile, and any other undescribed machine `unknown`, never a
  phone. A node joins unnamed (Sereus records none), so Cadre asks for a name at once.
- [ ] **Old strands cannot open while their partner is away**: filed as
  [gotchoices/sereus#96](https://github.com/gotchoices/sereus/issues/96) (2026-12-17). The S7's three
  "Cliff" tallies, founded on 1.x, fail every launch applying the `Strand` schema (a catalog write the
  absent cohort cannot approve), retried every 5 minutes with a full strand node rebuild. Taleus now
  lists such a tally as "Needs their side" and says why (`needs-partner`); re-check on the next release.
- [ ] **Opening or waking a strand waited ~20 s on the App schema version on the S7** with the partner
  away (`tmp/sereus-strand-open-with-partner-away.md`, finding 2). Not reproduced on loopback, direct or
  through a relay (2026-12-17): the wake is ~0.2 s with the partner stopped either way. Not filed; re-time
  on the phone after the next release.
- [ ] **Every trip to the background hibernates every strand** (`tmp/sereus-cadre-client-hibernate-grace.md`;
  a grace period is committed upstream for the next release, 2026-12-17):
  a link that opens the app, or the camera, costs a rebuild. Reads now wait it out rather than fail
  ("Database is closed", fixed 2026-12-17); a grace period before hibernating would save the
  rebuild, and the cadre-client runner offers none today.
- [ ] **Confirm before a binding act.** Paying and accepting an offer sign in one tap;
  `navigation.md` § Route options asks for an in-screen confirmation.
- [ ] **Finish recovery**: the first-run "I have a recovery key" path (above), and `Scan` reading
  recovery keys as well. Node codes are done (2026-11-30): the add-a-node card has its own camera,
  `Scan` sends a node code to Cadre, and on Android the phone's camera or a tapped `sereus-join:`
  link opens Taleus (the scheme is registered, as Health does; cadre-client's node-code inbox holds
  the code until Cadre shows it for approval). iOS scans in the app only: two apps registering one
  scheme there pick an undefined winner.
- [ ] **Delivery while backgrounded.** Strands hibernate as soon as the app leaves the foreground,
  so a partner's act waits until the phone is opened. Options: a grace period before hibernating; a
  local-notification library (also story 43's check-in reminder, deferred in `design/STATUS.md`); a
  party's own always-on node (above).
- [ ] **Navigation gaps**: nothing leads to a request after asking for it; requests in a tally's
  history do not open; `Scan` is reachable only from the empty tally list.
- [ ] **Standing invitations need Sereus support**: an invitation is used once today, and the
  engine returns unsupported. Story 01 path C promises more.
- [ ] **Refresh the scenario docs and screenshots** (`design/generated/mobile/scenarios/`, images):
  they show the old wording; `TallyView/closing` has no registry entry.
- [ ] **Lifts on the phone**: `PayChooser`, `PayThroughNetwork`, `TradingSettings` are the screens
  not built, waiting on the engine's lift work.
- [ ] `taleus-sereus` `src/node/host.test.ts` reports "suite failed to run" though its test passes
  (seen 2026-11-29, before the day's changes too).

## Mode C: the phone app over a real cadre

The app's normal run (`USE_ENGINE`/`USE_CADRE` true; mocks only for a temporary need): each tally a
strand on the phone's own cadre node, reaching its partner through `relay.sereus.org`. The dev
bridge (`apps/mobile/scripts/dev-drive.mjs`) drives it without the UI.

Where it stands (Sereus 1.22–1.23, 2026-11-13/14):
- The S7 trades both ways with the S21.
- The S7 accepted a CLI party's invitation over the relay in 25 s. The tally was established and
  offered ~30 s after the inviter's agent ran, and the S7 accepted the terms.
- A cold start reaches a readable tally 15–22 s after JS is up.
- A partner's payment reaches the open list by itself within 20 s.
- Phones run in offline mode.

- [x] **The 1.12–1.14 runs that failed** (2026-10-08/09: accepts of 4–9 min, seating that never
  landed, reads of minutes, an inviter that never saw the seat) are superseded by the above. What
  they turned up was fixed upstream or here:
  - the joiner's solo-cohort commit (gotchoices/sereus#44, closed 2026-10-30);
  - the read volume (shared reads, the backstop poll at 10 min, optimystic#56/#57);
  - the network-stack cost (Noise `full` mode, #55);
  - the unseen seat (the agent now runs at start and watches tallies that become readable later,
    2026-11-14).
- [x] **Held items from those runs, closed:**
  - A restarted joiner syncs: the restart scenarios pass in both modes.
  - The uncaught "Database is closed" was a stopped party's agent, now stopped with it.
  - A first write lacking a super-majority is still retried (`WRITE_ATTEMPTS`) and hasn't been seen
    since 1.14.
- [ ] **Upstream, open:**
  - optimystic#40, peer-store churn (`findCluster` reads every candidate's record per call).
  - sereus#48, steady work on a phone-shaped link.
  - sereus#60, the per-collection cost of a strand start.
  - Per-frame cipher objects in `@serfab/cadre-rn/noise-crypto` are not filed: the Node-style API
    needs one per nonce.
- [ ] **A signed tally sApp** (deferred until the app is readied for the app stores). The sApp is
  unsigned, so every node runs with `requireSignedSchemas: false` (`taleus-sereus/src/sapp.ts`).
- [x] **Accept outlasting `joinPatienceMs`** (120 s; 2026-11-14, S7 accepting a stopped CLI party's
  invitation). Seen on the device:
  - For 120 s the screen did not change and Accept stayed tappable.
  - Then it showed the store's English text in red as a failure.
  - The strand arrived ~200 s after the CLI came back, but the S7 never took its seat, so the tally
    sat `Forming` for good.

  Now:
  - The store throws `JoinPendingError`, and the model answers `waiting`. It keeps the acceptance
    (`pendingAccepts`), and the agent finishes it once the tally is readable (`finishPendingAccepts`).
  - The screen says it's asking, disables its buttons, then shows "Accepted. Waiting for their side".
  - Accepting the same invitation again seats a tally already joined.

  Checked:
  - A model test.
  - A real-strand test (`taleus-sereus` strands, backstop poll off): a join that comes back pending
    answers `waiting`, the tally then opens on both sides, and the inviter's entry reaches the joiner.
  - On the S7, the re-accept of the stuck tally seated it.
  - The fresh path on the S7, CLI party stopped: "Asking Cliff's side…", then "Accepted. Waiting for
    their side". With the CLI started, the tally arrived at 296 s (most of it the S7's join being
    retried until the CLI answered), the seat was taken by itself, the CLI named the tally 78 s later,
    and it was Offered 36 s after that.
- [x] **Change notifications missing for a tally that arrived by a late join** (2026-11-14). After the
  re-accept above, every formation step reached the S7 only when its 10-minute read cache expired:
  the counterparty at 40 s, the offer at 645 s. The database itself held the rows (a raw `sql` read
  showed `TallyCore`; the engine's view did not).

  Not reproduced:
  - In a fresh app process, a CLI payment on that same tally reached the S7 in 5 s.
  - The new late-join path hears both ways, in Node with the poll off and on the S7.

  It was confined to the process where the old code had left the tally unseated and it was then
  re-accepted. Reopen if a tally is ever seen moving only every ten minutes. Likely the same cause as
  the stale watch after a wake (2026-11-29, fixed): a database replaced under the store.

## Contracts (Stroc)

sereus.org publishes the tally contracts from [`contracts/`](../contracts/) as Stroc documents into
its shared catalog (`https://sereus.org/.well-known/stroc/catalog.json`): two offerable agreements,
**Taleus Tally Agreement (Courts)** and **(Arbitration)**, a non-binding **Testing** agreement, and
the clauses they include. A tally signs only its contract's CID. The documents travel **in the
strand**: a `Document` table, insert-only, keyed by CID, which whoever holds a document fills if it
is missing -- so the partner "asks" for a contract by reading the table, and no Sereus protocol is
needed. A tally whose contract cannot be read in full is a reason to decline it.

- [x] Documents drafted, published, served by sereus.org; `@stroc/cli` installed (`yarn stroc`).
- [x] **Stroc collections** (Stroc 0.3, catalog 1.1): `contracts/.stroc.yaml` lists the Courts and
  Arbitration agreements in `tally-contracts`; the model offers each source's current entries of it.
- [x] **Published** the catalog with collections (catalog 1.1, 2026-10-10): the S7 lists Courts and
  Arbitration from sereus.org.
- [ ] **Upstream: `cid()` names dag-json** (gotchoices/Optimystic#33, open): the crypto plugin's
  `cid()` already builds CIDv1s and lacked only Stroc's codec. Once released, `Document`'s interim
  `CidFormat` becomes `check (Cid = cid(Json, 'dag-json'))`. Until then every reader verifies.
- [x] **Schema:** `Document(Cid, Json)` (insert-only, network-watched, interim CID-format check);
  `TallyContractProposal.ContractStored` requires the offered contract in `Document`. Core: offers
  carry `documents` (stored `insert or ignore`), `Tally.document(cid)` reads one back.
- [ ] **Schema, later:** the hash check above.
- [x] **Engine and model** (`taleus-model/contracts`, tested in Node, including the two-node strand
  test where the invitee reads the contract from the tally):
  - a per-device list of document sources, seeded with sereus.org; a source is added when the user
    imports a contract from it, without being asked to think about "publishers";
  - the offerable agreements = current `author` entries of the Taleus kind across those sources;
  - a per-device document store (LevelDB on the phone) as a cache;
  - an offer writes its contract and every document it includes into `Document`;
  - `readAgreement(cid)` reads the strand, then the cache, then the sources, verifying each copy;
  - the agent declines an offer whose contract cannot be read in full;
  - `STANDARD_AGREEMENT` removed. No mock-mode work for now.
  - NOTE: "declines" is the agent not accepting -- the core has no refusal act yet
    (the offer lifecycle, § Negotiation gaps).
- [x] **Phone spike** (S7, 2026-10-10): listing sereus.org's agreements 27 s cold, 9 s warm; composing
  the Courts agreement (11 sections) 4 s from the device cache. Stroc runs in the app as is.
- [x] **Native rendering and the contract screens** (2026-10-11): `Agreement` (numbered sections from
  Stroc's composition, included documents marked, unreadable stated) and `TrustedPublishers`;
  `PublisherNote` on every agreement shown; contracts through `CreateInvitation` (trusted
  publishers' agreements, import by link), `ReviewInvitation` (trust asked on accepting, unreadable
  blocks accepting), `ReviewOffer`, `TallyTerms`, `Settings`. Model: trusted publishers (sereus.org
  fixed) and agreements trusted alone, each agreement's standing from publishers' catalogs, the
  invitation's `agreementSource` hint so an invitee can read the agreement before joining. Checked on
  the S7; app tests 200 pass in mock mode.
- [x] **Import by link** (model, `importAgreement`; S7 3 s, author confirmed): a
  `https://<host>/ipfs/<cid>` link is fetched with its includes, verified, its author checked, kept,
  and offered from then on; the host joins the device's sources. The QR scanner itself is a screen.
- [x] **Design surface** (2026-10-11): stories 01, 02, 07 revised and 08 "Publishers I trust" added
  (awaiting review in `stories/mobile/STATUS.md`); `Agreement` and `TrustedPublishers` in the
  navigation and screen plan; the agreement asks and trust model in `specs/domain/interfaces.md`.

## Negotiation gaps (app design pass, `packages/taleus-app`)

Found in the app design pass, not built yet:

- [ ] **The offer lifecycle** — offer history, expiry, simultaneous acceptance, and whether refusal is
  recorded at all (`TallyContractProposal` is a single mutable row today, with no expiry).
- [ ] **The formation lifecycle** — what an invitation nobody accepts leaves behind.

## Tickets spawned from the MyCHIPs-comparison analysis

- [ ] **Rich credit terms (regression from MyCHIPs):** `CreditTerms` has only `CreditLimit`, `CallDays`
  and `Args`; interest, amortization, grace, minimum payment, prepayment and maturity are not modelled.
  Design space in `docs/drafts/credit-terms.md`.
- [ ] **A close cannot be undone:** `CloseRequest` is insert-only and `TallyClosed` terminal, so a
  mistaken final payment cannot be reversed by reopening.
- `feat-lift-healing` (since folded into `tickets/backlog/feat-lift-timeout-release.md` as the repair lift) — repair a half-broken lift (partition / refuser / silent referee). **Speculative** — needs a dedicated design pass before implementation.
- Existing, re-scoped by this analysis: `feat-lift-timeout-release.md` (stuck pending lift),
  `9.2-tallynet-bind-and-settle` — since split and landed as `9.21`–`9.28` (single-referee third-party value-loss).
