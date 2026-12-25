# Taleus — Status & Open Items

A working checklist of items that are awkward to file as individual tickets, plus **cross-repo**
items (Sereus / Optimystic / Quereus) that Taleus depends on but cannot fix itself. This file is
**not timeless** — prune entries as they land (git keeps their history). Timeless design lives in
[`docs/`](.); discrete TallyNet work items live in [`tickets/`](../tickets/); the app's design work
lives in appeus (`packages/taleus-app/design/`).

## TallyNet integration (started 2026-12-19)

TallyNet (`packages/tallynet`) merged into master on 2026-12-18. Taleus does not use it yet: core's
lift code (`taleus-core/src/lift`, ~3,000 lines) is bound to TallyNet's deprecated `ConsensusNode`
and a libp2p message transport (`/tallynet/1.0.0`), is wired to nothing running, and the model and
app have no lifts. The integration rebuilds the lift on Taleus's own principle: **the tally strand
is the protocol.** Each tally is one database shared by its two partners; lift facts (search
interest, pledges, votes, completion) are rows the right party writes there and the other watches,
not messages sent between machines. A lift is conducted by the party's **cadre** (any reachable
machine of it), never a designated machine.

Who does what: the design, `taleus-core`, `taleus-sereus`, the model and the app are worked here
(the app through appeus). Work inside `packages/tallynet` is done by its own context, from tess
tickets drafted here and approved by the developer.

Findings that set the direction (2026-12-19):
- TallyNet's docs describe lift communication only as messages (push/pull deliveries,
  request/response route search, `physical` contact addresses); `docs/architecture.md` chose a
  libp2p side channel, "not a strand write". Neither doc applies the shared database to lifts.
- TallyNet's mechanism fits strands: a lift's facts are a signed set merged in any order, and with
  no member publishing a contact address its settlement node already pushes only to tally partners
  (`tallynet/src/settlement/node.ts` `reachablePeers`), which is hop by hop. Outside voters
  (referees) and request/response route search are the parts that assume messaging.
- Optimystic matchmaking is a discovery directory, not "elect one machine to act" (its own
  non-goals, `optimystic/docs/matchmaking.md`); the notifier picks a sender by a staggered delay and
  a re-read, accepting duplicates (`sereus/docs/cadre/notifier.md` § Exactly one sender). A lift
  needs a claim with expiry (a lease) in the party's data, which needs an atomic claim Sereus does
  not yet give extensions.
- TallyNet's per-lift keys match the intent (minted when route search reaches a node, recorded on
  the lift, signing without a person, checkable by anyone holding the record). The tally schema
  does not: `PartyKey` has no key classes, and a `PendingLift` pledge must be signed by a party key
  on the tally, the same keys that sign direct chits.

Plan:
- [ ] **Design (here).** Drafted 2026-12-19 in `docs/architecture.md` (§ Lifts and TallyNet rewritten;
  key classes on `PartyKey`; lift tables; portfolio `LiftLease`/`LiftKey`; prices in place of rate
  quotes), awaiting developer review. `docs/lift-model.md` is the developer's: R5, R17, R28 and R32
  (contact points, referees) read differently once facts travel only between tally partners. Covers: lift fact tables in the tally strand under the schema's authenticity check;
  pledge chains and the commit carried back; route search as written requests and answers; key
  classes and how a pledge is authorized; the cadre lease; per-lift key custody. Developer review
  before code.
- [ ] **Decisions (developer):**
  - [ ] Key classes on a tally, and what authorizes a lift pledge (an agent key within the trading
    variables, or a per-lift key that key vouches for).
  - [ ] First accepted rule sets: payee-decides and repairable-release; leave the escalation ladder
    (person-signed steps confirmed by a partner's `vouch`) and outside voters for later.
  - [ ] Where a lift's private keys live so another machine of the party can finish it.
- [ ] **TallyNet tickets** (drafted here, approved, run in TallyNet's context):
  hop-by-hop / partner-only operation as a documented, tested host profile; route search over
  asynchronous strand writes; settlement-node plumbing a strand host does not need (per-peer
  delivery records, the re-push/pull recovery loop, the separate fact store) made optional; the
  integration guide written for a Sereus host.
- [ ] **Sereus request:** an atomic claim (conditional write) for extension databases, for the lease
  (the notifier would use it too).
- [ ] **Core (here):**
  - [ ] `TALLY_SCHEMA_VERSION` raised at the first schema change (TallyNet changed the schema at 1).
  - [ ] Schema: lift fact tables, TallyNet's chit-fact authenticity check (`chitFactDigest`,
    integration.md § 5) and its DB-parity test, key classes; retire the legacy voter-majority
    `LiftFinalize`/`LiftVoid` recompute.
  - [ ] Settlement on `SettlementNode` and the three driver rule sets, over a strand adapter (facts
    in, facts out); retire `consensus-adapter.ts` and `transport/tallynet-protocol.ts`.
  - [ ] The lease and the per-lift key vault in the portfolio extension; `resume()` at start.
  - [ ] Quotes from the party's signed prices (`quotesFrom`) in place of the retired
    `CurrentExchangeRateQuote` (`lift/terms.ts`).
  - [ ] A three-party CLI scenario, then parties on sereus.net.
- [ ] **Model and app (here, appeus):** a lift section in the model over TallyNet's status
  (`liftStatus`, `attentionState`, `attentionEvents`); lift items in Attention; stories 30 (pay
  someone I'm not connected to), 31 (trading variables), 32 (a lift needs me); the screens
  `PayChooser`, `PayThroughNetwork`, `TradingSettings`.
- Baseline before the merge: `taleus-core` 504 and `tallynet` 1,263 tests pass on Sereus 2.5 /
  Optimystic 1.34 / Quereus 6.3 (2026-12-19); CLI scenario loop 3 of 3 online and offline
  (2026-12-18, `c71cea5`).

## Work plan: TallyNet ticket groups (2026-12-04)

TallyNet's own groups, in the order its context takes them. Re-sort as groups land; slugs are
ticket names (numbered when queued).

1. **A. Lift correctness — done (batch 1, 10.x, 2026-12-05).** Leftover: `tallynet-evidence-rerouting`
   (does stalled recovery already cover a dark edge? measure, then decide).
2. **B. Proof — phase 1 done (13.x, 2026-12-09).** Results and where we stand:
   `packages/tallynet/formal/findings/summary.md`. Next: `13.6` the leading candidate as one model, `13.61`
   timekeeper order-free, `13.62` release spacing; then `tallynet-formal-untested-settlement-ideas` (sequential
   signing, a "closed" step, secession). Rule-set language: `packages/tallynet/docs/lift-rules.md`
   (`feat-tallynet-lift-rule-sets`, developer-led).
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
7. **G. Settlement into code and the app** — superseded by § TallyNet integration above: the
   engine, model and app sides are worked in the main context; TallyNet's share arrives as tickets.
8. **H. Taleus app, engine, Sereus** — not TallyNet's: the app's work moved to appeus in the main
   context, and its tickets were retired (2026-12-18).

## Cross-repo: stack Taleus depends on

Taleus's safety model rests on the Sereus/Optimystic/Quereus substrate enforcing signature- and
existence-constraints on every write. These are dependencies to confirm or harden in the sibling
repos, not Taleus bugs.

- [x] **Stack: Sereus 3.0.2 / Optimystic 1.36.0 / Quereus 6.4.0** (2026-12-24). One copy each of
  Quereus, `@libp2p/interface` (3.5.0) and `@libp2p/crypto` (5.2.2) in both lockfiles. What reaches
  Taleus:
  - **Every machine of a party moves together:** the transaction engine id is `quereus@6.4.0`, and
    the control schema is version 7, which an older release refuses to open. The sereus.net node in
    the S7's party must be upgraded with the phone.
  - **The phone's LevelDB is `@optimystic/rn-leveldb`** (was `rn-leveldb`), which syncs a commit to
    disk before it resolves. A native rebuild is needed: a JavaScript-only update cannot deliver it.
    Existing phone data opens unchanged, by Sereus's reading of both packages' sources.
  - **Strands hibernate 30 s after the app leaves the foreground** (`hibernateDelayMs`), not at once.
  - **An extension may declare a view again** (sereus#94 fixed).
  - **`claimNode` returns `{ holdsControlDatabase, actionId }`**; Taleus does not read it yet.
  - Not used yet: action progress (`actionProgress`, `whenActionReaches`, cadre-client's
    `settingsSavedStore`), which could replace the portfolio's own "Saving…" tracking;
    `@serfab/cadre-task` (the lift work, § TallyNet integration); `@serfab/cadre-notifier`.

  Checked: core 504, model 82, sereus 23, tallynet 1,263, CLI unit 13, mobile 227, tsc clean;
  scenario loop 3 of 3 online (216-233 s a run, from 339-520 s on 2.5) and 3 of 3 offline (199-268 s).
  Not yet on a phone: needs an APK built on 3.0.2, and the S7's sereus.net node upgraded with it.
- [x] **Stack regression check:** `apps/cli/scenarios/stack.scenario.ts` and `yarn scenarios:loop`
  (`scripts/scenario-loop.sh`: every scenario file N times in each mode). Baseline before the
  TallyNet merge (2026-12-18, `c71cea5`): 3 of 3 online (339-520 s a run), 3 of 3 offline
  (238-277 s). Run it after every stack upgrade.
- [ ] **Upstream, open:**
  - [gotchoices/sereus#48](https://github.com/gotchoices/sereus/issues/48): an app's steady work on a
    phone-shaped link fails and diverges. Last rerun (1.23, 2026-11-16) found #65, since fixed;
    rerun on the current release.
  - [gotchoices/sereus#59](https://github.com/gotchoices/sereus/issues/59): an app that has not
    upgraded cannot open a strand once a newer version added a column.
  - [gotchoices/sereus#96](https://github.com/gotchoices/sereus/issues/96): a strand founded before
    the current `Strand` schema cannot open while its partner is away. The S7's three "Cliff"
    tallies read "Needs their side" (`needs-partner`); re-check on the next release.
  - [gotchoices/Optimystic#58](https://github.com/gotchoices/Optimystic/issues/58): a materialized
    view over a strand table is maintained only for local writes. No materialized view over a strand
    table until it is fixed (`SettledBalance` stays a plain view).
- [ ] **Read-dependency validation on the commit path, for cross-table rules.** Every "at most one"
  rule is a `unique` index (Sereus refuses the second of two racing rows). What still relies on
  Optimystic rejecting a stale read set is the cross-table rules no index can express: concurrent
  double-revocation (`NotLastKey`), finalize-vs-void, and pay-vs-decline. **Acceptance:** a
  two-node test that fires the concurrent double-revocation and asserts exactly one commits.
- [ ] **Partition behavior for time-sensitive actions.** Optimystic is CP: a cadre in the minority
  partition cannot commit, so a party cannot revoke a stolen key while partitioned. Understand and
  document the bound.
- [ ] **Per-node latch-deadlock** on concurrent writes to the same block (Optimystic internals): a
  local liveness bug, not an isolation hole. Track upstream.
- Standing rule: the Sereus plugin's `transactor` is a closed union that always commits through
  Quereus DML, so constraints fire; never wire a different stack (`quereus-sync`) under it.

## Standing notes

Facts learned the hard way that are not yet in a timeless doc:
- The phone runs `taleus-model` and `taleus-sereus` from their `dist`: rebuild a package after
  changing it, or the phone runs the old code.
- Profile on Linux or a RAM disk: on macOS an fsync'd file write costs ~40 ms (Optimystic#37).
- `@babel/runtime` must be ^7.29.2 on the phone (older helpers hang Quereus's lock under Hermes).
- The phone passes `noiseCryptoMode: 'full'` and `strandOfflineMode: 'offline'` on every start: a
  saved start keeps its first values.
- A strand table's schema change raises `TALLY_SCHEMA_VERSION` (`taleus-sereus` `sapp.ts`); an older
  app then reads such a tally as `outdated`. No data migration yet: tallies are formed again.

## Core

- [ ] Migrate the row-level suite up per `packages/taleus-core/test/STATUS.md` § Roadmap step 4.
- [ ] Mine `mc/mychips/test/auto` for scenarios (5,543 lines; the code does not transfer, the
  scenarios do).
- [ ] **Run an always-on cadre node for a party.** A sereus.net node has been claimed into the S7's
  party (2026-12-17) and carries the portfolio; `taleus-node` is still a stub. Lifts make it
  central (§ TallyNet integration).
- [ ] **Contract hash check:** the installed crypto plugin's `cid()` now takes dag-json
  (Optimystic#33 merged), so `Document`'s interim `CidFormat` can become
  `check (Cid = cid(Json, 'dag-json'))` at the next schema change.
- [ ] **A signed tally sApp** (deferred until the app is readied for the app stores). The sApp is
  unsigned, so every node runs with `requireSignedSchemas: false` (`taleus-sereus/src/sapp.ts`).

## App

The app (`packages/taleus-app`, appeus) runs over a real cadre on the phone (Mode C): each tally a
strand on the phone's cadre node, reaching its partner through `relay.sereus.org`, in offline mode.
The dev bridge (`apps/mobile/scripts/dev-drive.mjs`) drives it without the UI.

- [ ] **Opening or waking a strand waited ~20 s on the App schema version on the S7** with the partner
  away (`tmp/sereus-strand-open-with-partner-away.md`, finding 2). Not reproduced on loopback, direct
  or through a relay (2026-12-17). Re-time on the phone after the next release.
- [ ] **Hibernation after a short trip to the background:** Sereus 3 waits 30 s before hibernating, so
  a link that opens the app, or the camera, should no longer cost a rebuild. Confirm on a phone with
  an APK built on 3.0.2.
- [ ] **Delivery while backgrounded.** A partner's act waits until the phone is opened. Options: a
  local-notification library (also story 43's check-in reminder); the party's own
  always-on node.
- [ ] **Confirm before a binding act.** Paying and accepting an offer sign in one tap;
  `navigation.md` § Route options asks for an in-screen confirmation.
- [ ] **Finish recovery**: the first-run "I have a recovery key" path (`joinWithOwnerGrant`; story 12
  path C, story 50 path A), and `Scan` reading recovery keys. Recovery keys can be made and
  withdrawn, not yet used.
- [ ] **Navigation gaps**: nothing leads to a request after asking for it; requests in a tally's
  history do not open; `Scan` is reachable only from the empty tally list.
- [ ] **Standing invitations need Sereus support**: an invitation is used once today, and the
  engine returns unsupported. Story 01 path C promises more.
- [ ] **Refresh the scenario docs and screenshots** (`design/generated/mobile/scenarios/`, images):
  they show old wording; `TallyView/closing` has no registry entry; story 40's new parts (who owes
  it, on its way, over time, spending per unit) have no images.
- [ ] Write the last stub story, 25 *My records in my books*; it waits on how sApps share between
  strands.
- [ ] TallyView's offline and stalled cards have no mock variant.

## Negotiation gaps

- [ ] **The offer lifecycle** — offer history, expiry, simultaneous acceptance, and whether refusal is
  recorded at all (`TallyContractProposal` is a single mutable row today, with no expiry). The agent
  "declines" an unreadable contract only by not accepting.
- [ ] **The formation lifecycle** — what an invitation nobody accepts leaves behind.
- [ ] **Rich credit terms (regression from MyCHIPs):** `CreditTerms` has only `CreditLimit`,
  `CallDays` and `Args`; interest, amortization, grace, minimum payment, prepayment and maturity are
  not modelled. Design space in `docs/drafts/credit-terms.md`.
- [ ] **A close cannot be undone:** `CloseRequest` is insert-only and `TallyClosed` terminal, so a
  mistaken final payment cannot be reversed by reopening.
