# Taleus — Status & Open Items

A working checklist of items that are awkward to file as individual tickets, plus **cross-repo**
items (Sereus / Optimystic / Quereus) that Taleus depends on but cannot fix itself. This file is
**not timeless** — prune entries as they land (git keeps their history). Timeless design lives in
[`docs/`](.); discrete TallyNet work items live in [`tickets/`](../tickets/); the app's design work
lives in appeus (`packages/taleus-app/design/`).

## TallyNet integration (started 2026-12-19)

TallyNet (`packages/tallynet`) merged into master on 2026-12-18. Taleus does not use it yet: core's
lift code (`taleus-core/src/lift`, ~3,000 lines) is bound to TallyNet's deprecated `ConsensusNode`
and a libp2p message transport, is wired to nothing running, and the model and app have no lifts.
The design is `docs/architecture.md` § Lifts and TallyNet: the tally strand is the protocol (every
lift step a fact recorded on a tally, travelling only between partners); the lift algorithm is code,
named by the lift, of which TallyNet's rule sets are the first family; the party's cadre conducts a
lift through Sereus cadre tasks, each signing machine using its own ID key.

All of it is worked here in the foreground (the app through appeus). Changes inside
`packages/tallynet` are made here as needed, asked of the developer first; no tess tickets.

Decided (developer, 2026-12-24/25):
- Cadre tasks with pinned per-machine keys: the machine that joins a lift registers its own ID key
  in it and signs that lift's steps; no private key is shared across the cadre; no lease.
- Multiple lift algorithms, including ones not yet written, encoded as code (the sandbox bundle).
- Validity is judged by the algorithm's code, not the schema: whoever records a lift chit records a
  validity claim and its proof, and the partner audits it. Revisit if Quereus can run a full
  validator in a transaction.
- The always-on side is Sereus's generic cadre-task extension package, Taleus-aware only through the
  sandbox code; no Taleus-specific package on a cadron (`taleus-node` is a superseded stub).
- Legacy lift code in Taleus may be deleted.
- TallyNet code that assumes messages is adapted here, asking first for any substantial change.

Open:
- [x] **What proves a cadron acts for the party** (decided 2026-12-25): the party's trading variables on
  the tally name its agents (authorized cadron identity keys), signed with a person key; the schema
  requires a conditional chit to be signed by a current agent of its issuer. The lift's core carries
  only the acting cadron's per-lift key; the conditional chit names the lift and that key. Sereus
  keeps the owner's proof of each machine privately (`CadrePeer` vouch) and gives the schema no way
  to reach it, so the tally records the grant itself. The UI offers to change the agents whenever
  trading variables are recorded. Needs cadre-task's planned identity-key signer and made keys.
- [x] **What a route search's target is** (decided 2026-12-25): the payee's choice of a minted or a static
  (even public) key, plus optional hints (static IDs it is near, "known to B" or just "B"); a party
  records an answerable target on a tally so that partner can answer for it; a hinted party without
  one drops the query; prudent policies relay hinted searches and give unhinted ones few hops.
- [ ] `docs/lift-model.md` (the developer's): R5, R17, R28 and R32 assume contact points or
  referees, which facts travelling only between tally partners do not have.
- [ ] Sereus's sandbox for app code on cadrons: the engine is built (`@serfab/cadre-task-sandbox`,
  SES in a worker, `host.sql` and crypto host functions; not yet wired into cadre-task's runner).
  A three-party search and lift ran with every step in it (2026-12-29, spike in
  `tmp/cadre-task-sandbox-lift/`, findings for Sereus in `tmp/cadre-task-sandbox-lift-findings.md`):
  a lift step ≈ 115–140 ms against ≈ 57 ms in Node. What we still need from it is listed below.

**When the next Sereus arrives, check** (each raised with Sereus, answer pending):
(Report for the cadre-task context: `tmp/cadre-task-for-sereus-2.md`, 2026-12-30. The sandbox engine is built;
the manifest, code rows, triggers, runner wiring, signers, made-key slot and cadre-core's strand access are not.)
- [ ] **Signers that sign the bytes given:** the tally schema and other parties' TallyNet verify raw ed25519; a
  domain-separated signature that alters the bytes would verify in neither.
- [ ] **Pinning a derived task from data:** a trigger that pins to the machine named in a row (the machine
  that made the lift's per-lift key), else every later lift step fails off that machine.
- [ ] **More than one strand per handler call:** a step touches two tallies and the portfolio.
- [ ] The sandbox wired into cadre-task's runner: the manifest, code rows, data triggers that derive a
  lift step's task from an arrival on a tally, and pinned tasks.
- [ ] **Task row volume:** each arrival (a route query, an answer, a lift fact) is a task, and each task
  writes `TaskAttempt` and `TaskDone` to the control network, which every machine stores. Route search
  spreads one per arrival per party; the doc says tasks suit "a few an hour". Its open question,
  whether a short task needs a `TaskAttempt` row, is the fix that matters.
- [ ] **Which machine holds a per-lift key:** signing steps must be pinned to the machine whose key
  store holds the handle. Proposed: a portfolio table naming the machine for each per-lift key,
  written by the machine that made it; all of a party's tasks for one search share an affinity.
- [ ] **Strand writes from `host.sql`:** they skip what taleus-sereus does on a write (wake a
  hibernating strand, retry a write short of a super-majority, its write log, several rows as one
  `exec(…, { transaction: true })`). Also: our `store/strand.ts` says Sereus calls a hand-rolled
  `begin … commit` not equivalent on a strand, while the sandbox README advises exactly that around a
  call; which holds?
- [ ] **Exposure of views:** reading `LiftLading` needed its six inputs exposed too; a view the
  exposure names could carry its own reads, as a table's checks do.
- [ ] **`insert or replace` under an insert-only exposure** replaced rows (4 of 8 writes in the spike):
  an update and delete the exposure did not grant (sandbox authorizer or quereus#41).
- [ ] **cadre-task (the developer's other context): a task's eligible machines as a set,** not one pinned
  machine, so a lift step goes only to the party's agents on its tally. Until then each lift step checks
  its own machine is an agent there (`taleus-core` `lifts/agents.ts`) and declines, which cadre-task
  hands on at once (the next machine's turn starts when the failure is recorded; no slot is waited).
  Agents are named by identity key, cadre-task works in peer ids.
- [ ] Made keys only (no identity signer for Taleus): an agent key per chosen cadron, kept in the node-local
  slot, its public half published to the party so the app can name it in the trading variables.
- [ ] Until the runner is wired: run the lift handlers in-process (an app's own runner; a package on a
  cadron), though that breaks "cadrons know Taleus only through the sandbox" for a while? (developer)

**Keys and who does lift work** (decided 2026-12-31; `docs/architecture.md` § Keys, § Mobile): an agent key
is a Taleus key a cadron makes and holds, named in the trading variables, never the cadron's identity key;
the person chooses which cadrons (at least one; more for uptime, each added or removed by a revision on
every tally). Per-lift keys as before. A phone holds no agent key and takes no autonomous lift step; no
cadron, no lifts. A payment or clearing lift the person starts on the phone is a person-signed request in
the portfolio that an agent carries out.
- [ ] taleus-core: the person's lift request (record kind, its signature, the agent's task that carries
  it out within its limits).
- [ ] App (story 31): which cadrons hold agent keys and are named; add or remove on all tallies at once.

**What goes in TallyNet, what in taleus-core** (decided 2026-12-30; TallyNet `design.md` § Scope): TallyNet
holds what two hosts must do alike, and what a simulator needs without a host (rules, steps, `runStep`,
settlement, standard terms in `tallynet/terms`); taleus-core holds the medium and its data (schema, agents,
reading units, room, rates and prices, invoices, the binding). Done: `runStep`, `joiningNonce`,
`startReverseFor`, the spread port and `tallynet/terms` moved or built in TallyNet; taleus-core on them.
- [x] tallysim's record-medium fast entity on `tallynet/terms` (b5a5838f): same routes and commits as
  before, fast and real identical payment by payment.
- [ ] tallysim: fee and unit knobs for scenarios (per-entity trading variables, a unit model for networks):
  deferred (developer, 2026-12-30).

**Taleus design questions open** (developer):
- [x] **Fees** (2026-12-30), as MyCHIPs `learn-lift.md` § Lift Costing and its figure state them, and as
  `LiftLading` already reads them: the receiver's reward only past its target (an IOU repaid at par),
  the giver's clutch on the whole amount; set on the way back with the amounts (`lifts/fees.ts`).
  Tested: B's 1% clutch and 2% reward make A pay 5134 for 5000; with B owing A 3000 on A–B, 5073; a
  refusing clutch, no route.
- [ ] **Search from both ends** (developer 2026-12-30: enable wherever possible; `docs/architecture.md`
  § Route search, TallyNet `design.md`). Built (2026-12-30): TallyNet `startReverse`/`considerReverse`
  and the join in `considerQuery`; `LiftQuery.Reverse`; `taleus-core` `startReverseSearch`,
  `takeReverseQuery`, joins in `takeQuery` and at the searcher in `routesFound`. Tested: the payee's
  end alone reaches back to the searcher with exact amounts across units; both ends together find the
  route and the lift commits. To build: the payer-to-payee message (reachability in the invoice or
  QR, the payee recognizing its invoice), which is outside the tallies (Sereus messaging, or the
  app's).
- [x] **Invoices, the record half** (2026-12-30): `taleus-core` `lifts/invoice.ts`: the code a payee hands
  out (encode, decode, sign with a public ID), the node's answer to "ready to pay", issuing (answerable
  targets on the chosen tallies; the invoice kept in the portfolio, record kind `invoice`).
  `AnswerableTarget` names the payee's ID apart from the member key it is paid under; the payee is paid
  only on tallies it recorded the ID on. Tested end to end: a QR with only a node and a token, the
  node's answer, A's search for the ID, the lift commits.
- [ ] **Invoices, the message half:** the "ready to pay" exchange between payer and payee (the phone
  path in the app; a cadron path needs Sereus's inbound channel); several answering nodes each starting
  a reverse search (a payee's tally partner starting one on its behalf); QR size (a payee-run invoice
  server with a short URL is a possible later project, avoiding CA/DNS dependence if it can).
- [ ] **Hints from the inside out** (developer's question): a hinted party able to answer for the
  target, reached by message at its static ID, could start a reverse search itself, toward the
  payer, from what it already knows of the route to the payee: the same join as a payee-started
  reverse search.
- [ ] **The simulator (item 3):** tallysim's discovery runs on `InMemoryNetwork` and its settlement on
  long-lived `SettlementNode`s (`sim/settlement-host.ts`) plus the legacy voter engine. Proposed: move
  its fast entity to the record medium (the shape of `lifts/tallies.test.ts`), then the real entity
  becomes `taleus-core`'s new lift code over real-schema tallies and the legacy code can go.

Plan (in order; lift code runs in-process until Sereus's sandbox exists):
- [x] Design drafted and revised to the decisions above (2026-12-25).
- [x] Stack: Sereus 3.0.2 (cadre-task), Optimystic 1.36.0, Quereus 6.4.0 (2026-12-24).
- [x] **1. TallyNet as one fresh call per step** (2026-12-25). `taleus-core` `lifts/step.ts`
  (`runStep`) builds `SettlementNode` for one step, records what it sent and the deadlines it set,
  and disposes it; `lifts/step.test.ts` settles a payee-decides lift and a repairable-release lift
  with a silent payee across three parties, every arrival and every deadline on a fresh node. What
  survived between steps was each party's settlement store and its value holds, so on cadrons the
  store must be derived from the tally strands, since a step that signs nothing may run on any
  machine of the party (item 4).
- [x] **2. Schema** (2026-12-25; `TALLY_SCHEMA_VERSION` 2). `TradingVariable.Agents` (the party's
  agents, signed with its limits; `CurrentAgent` view); `Lift` and `LiftFact`; `PendingLift` signed
  by an agent of its issuer and naming the lift and the issuer's per-lift key; a lift chit and a
  release each carry the recorder's signed claim and a proof whose every fact is on the tally; the
  voter-majority recompute is gone. Row builders in `taleus-core` `tally/lifts.ts`, tested in
  `tally/lifts.test.ts`. Deferred: the route query and answer tables (with route search, item 4);
  the contract hash check (`Document.CidFormat` → `cid()`).
- [ ] **3. The simulator on the new lift code, then delete the legacy code.**
  - [x] tallysim's record medium (2026-12-30, merged b4381b0d; `packages/tallysim/docs/design.md`
    § Record medium): `SimScenario.medium: 'record'`, a fast entity and a real one over `taleus-core`'s
    new lift code, identical payment by payment. On clean links it matches the message medium's lifts
    and commits; with dropped links every lift it starts commits; its search costs ~10x the records
    (no round budget). Search from both ends is not driven yet.
  - [x] Delete the legacy code (2026-12-30): `taleus-core` `src/lift/` and `src/transport/` are gone;
    tallysim's real entity runs on the record medium only, and the World / MCP server default to the
    fast entity. Lost until the record medium models them: bad-actor, deadbeat and voter-nomination
    scenarios and World faults (refused by the capability gate), and the experiments that ran them on
    the real entity (`late-commit-rate`'s dark-party / tail specs, `trading-year`, `farm-demo`, which
    now refuse; the message-medium entity cross-check and real-entity-scale, deleted).
  - [x] Record medium repaired (2026-12-30, merges ce18e94a, eb4d3010): two-ended search as a scenario
    knob (`search.ends`, `search.spread`) with its experiment; bad actors (refuser, non-relayer, silent,
    deadbeat) as tally behaviour for both entities, with theirs; World, MCP server and `world` CLI on
    the record medium; no reliance on TallyNet's recovery loop; fast and real agree throughout. The
    inventory of analysis surfaces per medium is in tallysim `docs/design.md` § Record medium.
  - [ ] Record medium, still: viewer (record trace events), trading run, trace recorder, late-commit
    analyses, `entity-scale` over the record host, `vote-void` and late-starting behaviour faults;
    profile the real entity.
- [ ] **4. A lift through the tallies:**
  - [x] Three parties over two real-schema tallies, a hand-built route, payee-decides, every step on a
    fresh node (2026-12-25; `taleus-core` `lifts/tallies.test.ts`). What a party's node would send to a
    partner is recorded on their shared tally (`lifts/tally.ts`) and reaches the partner as an
    `ingest` on its next step, which verifies it; `lifts/hold.ts` is TallyNet's value port: a
    conditional chit (with the lift's core) on promise, a lift chit or release with its proof on
    release. All three read commit; each tally settles 5000 as a lift chit.
  - [x] The party's settlement store in the portfolio (2026-12-25; portfolio schema 2:
    `LiftCore`, `LiftHeldFact`, `LiftPeerDelivery`, `LiftRelease`, each keyed by machine).
    `taleus-core` `lifts/settlement-store.ts` passes TallyNet's `settlementStoreConformance` with
    reopen (a second machine reading the same data); the three-party lift runs on it.
  - [x] A voided lift (every tally released, nothing settled) and repairable-release with a silent
    payee (a recorded deadline releases the incoming tally; the payee's own stays held), through the
    tallies (2026-12-25).
  - [x] Route search designed as records (2026-12-25; `docs/architecture.md` § Route search): a query
    recorded on a tally, taken up by the partner's cadre task on its own policy, spread onward or
    answered; answers appended beside their queries and carried back; no timers, each party judging
    age and hops itself; old records steer later searches.
  - [x] TallyNet's docs brought back to the design (2026-12-25): records not messages, no timers,
    validity claimed and audited rather than checked by the schema, per-lift keys, the voter engine
    marked legacy (`design.md`, `integration.md` § 1-8, `lift-rules.md`, `rule-language.md` § 8,
    TallyNet `STATUS.md`, README, `chipnet-review.md`).
  - [x] TallyNet: a record-driven route search from its existing rules and hooks
    (`considerQuery` / `considerAnswer`, `RouteHint` on the query; the rules shared with the
    message-driven `DiscoveryNode`, which goes once the simulator moves over; 2026-12-25).
  - [x] Taleus: `LiftQuery`/`LiftAnswer`/`AnswerableTarget` in the tally schema (agent-signed,
    insert-only, one query per search per side), `lifts/search.ts` taking each arrival up with
    `considerQuery`/`considerAnswer`, and the three-party test: A finds C through B, B answering for
    C's target, and the lift along that route commits (2026-12-25).
  - [x] Routes across units (2026-12-29): route terms carry the tally's unit; on the way out a tally
    in the landing unit is checked exactly, another only coarsely (some room, and the party can
    convert into it); on the way back each party sets its incoming amount from its outgoing one at
    its signed price (`quotesFrom`, `convertBoundary`, now `lifts/convert.ts`) and drops a route it
    has no room for. Tested: A pays C 5 CHIP through B at $2/CHIP, $10 on A–B; no price, no route;
    too little room on A–B, dropped on the way back.
  - [x] Fees in the route's amounts (2026-12-30; see the fees item above).
  - [x] Each party rechecks its own amounts before it promises (2026-12-30; `tallyHold.shouldPromise`
    over `lifts/amounts.ts`, which the search shares): a party in the middle must be offered at least
    what it would charge now, the payee must have room; its own lift's pledge, already reserved by
    its upstream partner, is left out. Tested: a reward raised after the search refuses the promise.
  - [x] A circular lift across units (2026-12-30; developer: fine where the parties' policies allow
    it): its originator, acting on its own, is checked as a party in the middle of its own loop, so it
    holds to its signed prices and trading variables. Tested on a ring A → B → C → A with C converting
    CHIP to dollars: accepted at A's matching price, refused where A's price asks more.
  - [ ] A manual clearing lift: a person moving value from one tally to another, accepting its cost
    (the app; a "manual" originator that skips the automatic check).
  - [ ] Taleus: the cadre-task wiring (joining derived, signing pinned to the per-lift key's machine).
- [x] **5. The lift code as a bundle in QuickJS** (2026-12-25, a scratch spike, not kept in the repo).
  `taleus-core` `runStep` with TallyNet and its drivers bundles to one 446 KB script (esbuild,
  browser platform, so multiformats takes its browser `sha2`; QuickJS also needed `TextEncoder`,
  `TextDecoder`, `btoa`/`atob` and `crypto.getRandomValues` supplied, and its stack limit lifted to
  parse the bundle). A three-party payee-decides lift, a fresh node per step, settles in QuickJS
  (`quickjs-emscripten` 0.32): quiet machine, 129 ms in Node, 499-555 ms in QuickJS (~4x), signature
  checks by the host saving little (14 checks in a lift). TallyNet's expensive read, the status of a
  stuck escalation-ladder lift, under load: 0.34 s vs 3.9 s at three participants, 3.5 s vs 24.6 s at
  four. A lift's steps are fine sandboxed; that status read is a screen's, on the phone (Hermes), and
  is slow enough there to matter for ladder lifts. Typed arrays did not cross the host boundary
  (`getArrayBuffer` on a view hung); text did.
- [ ] **6. App (appeus):** story 31 (trading variables) in full; stories 30 and 32 designed and built in
  mock mode; the model's lift section over TallyNet's status (`liftStatus`, `attentionState`,
  `attentionEvents`); lift items in Attention.
- [ ] **7. Phones on Sereus 3:** an APK on 3.0.2 and the sereus.net node upgraded with it; confirm the
  30 s hibernate delay and the LevelDB swap on real data.
- [ ] **Waits for the sandbox:** the lift code on cadrons (manifest, code rows, triggers, signers) and an
  end-to-end lift on real machines.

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
