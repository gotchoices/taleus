# TallyNet ↔ Taleus integration guide

The consumer hand-off for lift integration: everything the maintainer of the Taleus engine's lift API
(`taleus-core`) and the app model (`taleus-model`) needs to wire the whole lift lifecycle, any
catalogued rule set, and the status/attention/actions API into their layer — without reading
TallyNet's source. Nine sections:

1. [What TallyNet is — and is not](#-1-what-tallynet-is--and-is-not) — mechanism vs. node policy vs. rule set; the layering.
2. [The lift lifecycle](#-2-the-lift-lifecycle) — proposal to settlement, and the phases the status API reports.
3. [Ports the host supplies](#-3-ports-the-host-supplies) — every `SettlementNodeConfig` seam, with its contract.
4. [Choosing and accepting rule sets](#-4-choosing-and-accepting-rule-sets) — the catalog, CIDs, values, acceptance policy.
5. [Chits and proofs](#-5-chits-and-proofs) — the byte conventions the schema transcribes, and the re-check duty.
6. [Status, events and actions](#-6-status-events-and-actions) — the per-lift, per-member read-out an app is built from.
7. [What the engine must build](#-7-what-the-engine-must-build) — the engine-side work list, each entry testable.
8. [Testing against TallyNet](#-8-testing-against-tallynet) — the harness subpath and the worked e2e examples.
9. [Platform notes](#-9-platform-notes) — browser / Node / React Native / NativeScript constraints.

Every API this guide names is exported from `tallynet` (or the subpath stated), and its TSDoc ships in
the package's `.d.ts`. A path under `src/` names a file in TallyNet's repository that the published
package does not carry — a test or worked example to read or copy (§ 8), or the place a platform rule is
enforced (§ 9).

## § 1 What TallyNet is — and is not

TallyNet's lift layer is a **mechanism**: a pure derivation of status and permissible actions from two
inputs — a **rule set** (the per-lift settlement document, named by its content hash) and the **signed
facts** a member currently holds. Keep three things distinct:

- **The mechanism** (this package): given a rule set and a fact set, what is each tally worth, what is
  the lift's outcome, what may each member sign next, what needs a person. Pure functions; every node
  that holds the same facts computes the same answers.
- **Node policy** (the host's): which rule sets this node *accepts*, which lifts it joins, when it
  actually signs what the mechanism permits, what its resource gates hold and release. TallyNet ships
  a default acceptance policy (§ 4) but the choice is the host's.
- **The rule set** (the per-lift document): who decides, what outranks what, how a quiet lift ends.
  Proposed per lift, accepted or refused per node, resolved by CID (§ 4).

**What the host owns, always:** key custody (routine and high keys both sit behind the `FactSigner`
port), persistence (`SettlementStore`), transport (`updateFacts`/`fetchFacts`), acceptance policy, and
the clock (`Clock`). **What TallyNet never does:** it has no database, opens no network connection,
reads no wall clock of its own, and holds no value amounts — a tally's *terms* and amounts are opaque
to it; it reports qualitative positions (§ 6) and the host attaches amounts by tally id.

**Layering.** Apps never import TallyNet. The chain is TallyNet → `taleus-core` (the engine: binds
these ports over Sereus strands and the Quereus schema) → `taleus-model` (the framework-free app
model) → each `taleus-app` target. This guide is written for whoever maintains the engine's lift API
and the model; the app surfaces described in § 6 reach the screen through those two layers.

### What to import

TallyNet ships three entries (the `exports` map in its `package.json`):

- **`tallynet`** — the production surface a host runs: the ports and their types, `SettlementNode` and
  its drivers, registry and resolver, the rule-set layer, the status API (§ 6), the digests, the crypto
  ports, `realClock`, and the discovery engine.
- **`tallynet/ruleset`** — the rule-set layer alone (also re-exported by the root).
- **`tallynet/testing`** — everything in-memory, virtual, seeded or golden: `VirtualClock`,
  `SeededRandom`, `InMemoryNetwork` and its graph helpers, the in-memory reference stores
  (`MemorySettlementStore`, `MemoryParticipantStore`, `MemoryTrxStore`), the `SettlementStore`
  conformance suite (§ 8) and the chit-digest golden fixtures (§ 5). None of it belongs in a production
  host — the stores are not durable (§ 3).

The legacy voter-majority consensus engine — `TrxParticipant`, `ConsensusNode`, `TrxStore` and
`settlesUnder` — stays on the root, marked `@deprecated`, until `taleus-core` migrates off it; the engine
builds on `SettlementNode` (§ 7). `InMemoryNetwork` drives discovery and that legacy engine only (§ 8).

## § 2 The lift lifecycle

One lift, start to finish, with the `LiftPhase` the status API (§ 6) reports at each stage:

```
 originator                      every participant             the rule set's deciders
 proposes the lift               signs `promise`               sign vote faces          outcome
 (route discovery,    ───────→   (credit set aside   ───────→  (`vote.commit` /  ───→   decided
 rule set + values,              on each tally)                `vote.void`)        (values release)
 acceptance checks)                                                                        │
                                                                              ship signal holds
      phase:                        phase:              phase:       phase:   (or none declared)
      'forming'                     'promised'          'deciding'   'decided'      │
                                                                                    ▼
                                                                              phase: 'settled'
```

The five phases are exactly `LiftPhase` (§ 6):

| phase | holds when |
|---|---|
| `forming` | not every participant has signed an (unbound) `promise` yet |
| `promised` | every participant has promised; no vote face seen, no outcome |
| `deciding` | outcome still `null`, but a `vote.commit`/`vote.void` fact is present |
| `decided` | `liftOutcome(ctx) !== null`, but the rule set's declared `ship` signal does not hold yet |
| `settled` | outcome decided AND the ship signal holds — or the rule set declares no `ship`, in which case deciding **is** settling — or every tally reads from an `agreed` rank rule: the lift has ended, whatever `outcome` reads (`null`, or a `commit` nothing carried out — whether value moved is `ship` and the tallies' reading) |

A phase is a pure function of the facts a node holds at the moment it asks — no event log stands behind
it — so a node may pass through a phase without ever reading it (one delivery can carry several steps),
and an app polling `liftStatus` sees only the phases its reads land on. For a change signal, compare
readings before and after each merge (§ 6, `attentionEvents`).

**When value releases.** A node releases a tally — runs the host's `release` hook (§ 3 `resource`) and
locks the tally's reading — once that reading is decided, which is normally when the outcome is. So under
the escalation ladder a node releases its tallies in the step it learns the decision and signs its own
seal, not at the last seal (only the last sealer's release coincides with it); `settled` adds only the
ship signal. The catalog's "nothing below the complete seal is final" is about *finality* (a tally reads
`provisional` until the seal, § 6), not about the hold. While the outcome is still undecided a node
releases only a reading a positive rank rule selected — a timed release, a majority `abandon` — never a
rule set's catch-all default.

Under the three shortlisted (driver-backed) rule sets the same spine specializes:

- **`payeeDecidesRuleSet`** (label `payee-decides`, catalog `payee-decides.md`) — once every
  participant has promised, the payee's single `vote.commit`/`vote.void` decides. No `ship` signal is
  declared, so deciding is settling, and after a commit the payee and its tally partner read
  `ship: 'safe'` (only the payee's own double vote could undo it, § 6). The payee votes only once every promise is in, and its vote travels
  in the same delivery as those promises, so a node normally reads `promised` and then `settled`, never
  `deciding` or `decided`. No human steps. The documented known flaw is carried, not fixed: a silent
  payee stalls everyone (no autonomous cancel).
- **`escalationLadderRuleSet`** (label `seal-ladder`, catalog `escalation-ladder.md`) — payee-decides
  plus a third signed phase and human rungs. After the decision each participant signs a routine
  `seal`; the complete `all(seal, participant)` is the declared **ship signal**, so the lift sits in
  `decided` until the last seal, then reads `settled`. Above that sit the **human escalation rungs**
  (`convene`, `abandon`, `abandon(e)`): each is a `key: 'high', human: true` licence — offered to a
  person (§ 3 signer, § 6 actions), never auto-signed, with no clock (live iff people act). The
  originator must supply `abandonNeed`, how many participants' lift-wide `abandon` clear the lift (no
  default; `2 × abandonNeed > size(participant)` and `abandonNeed ≤ size(participant)` over the chosen
  route). The value rides the search, so it is fixed before any route is known: the originator chooses
  among the returned plans one whose participant count it fits (`validateValues` with the § 7 route
  reading), or searches again with another value; `start` throws on a plan it does not fit. `convene` is
  any participant's to sign from the moment every promise is in until the seal completes (its own
  `expects`), so in that window every participant is offered it and `attentionState` reads `human-step`
  for all of them — on a healthy lift too, between the last promise and the last seal. The full seal
  ends it: a sealed lift offers nobody anything and its attention goes quiet, so a member reads
  `needs-attention`, then `cleared` and `settled` together; a member whose own seal is the last one in
  (on the reference host, the originator) may read no status inside the window and see only `settled`.
  A lift a majority abandons moves nothing: every tally releases `cleared` and reads an agreed `none`, so
  no person is offered a step any more and the lift has ended — it reads `settled` with `ship: 'failed'`,
  `canFinish: true` and attention quiet (the `settled` event closes its inbox item). The abandon does not
  erase the deciders' reading, so `outcome` is `null` only if the payee never voted; a payee that voted
  commit before the seal stalled leaves `outcome: 'commit'` on a lift that moved nothing. An app reads
  whether value moved from `ship` and the tallies' dispositions, never from `outcome`. Its recovery loop
  still polls on to the give-up.

  **A cancel is finished only once a majority abandons it.** The payee's `vote.void` decides the lift `void`
  and every node releases its tallies `cleared` (above), but a void has no seal to complete, so the lift
  reads `decided` with `ship: 'failed'` and `canFinish: false`, still offers every participant `convene`,
  and keeps every participant's attention on `human-step`. That is the design: nothing below the complete
  seal is final, the cancel included — its tallies read `final-unless-double`, not `final`, because only a
  double signature can still change them. The deciders' order ranks commit above void, so a payee that later
  also signs `vote.commit` turns the outcome to `commit` (an alarm names it a double signer); honest nodes
  then seal, rung 1 makes the moved value agreed, and the payer pays for a payment its payee cancelled —
  while a node that already released its hold meets a `tally-release-conflict` (§ 7). The majority `abandon`
  is what pins the cancel: once it lands every tally reads an agreed `none` and the lift reads `settled`
  with `outcome: 'void'`; a later `vote.commit` from the payee then raises an alarm and moves nothing
  (though `outcome` reads `commit` again — read `ship`). So closing a cancelled ladder payment takes people
  — one participant convenes and a majority abandons — and every participant's attention flag stays on until
  they do.

  > NOTE: accepted tradeoff — a cancelled ladder lift stays `decided`, offering `convene`, until a
  > majority abandons. Reading it `settled` at the cancel was declined (the payee's later commit can
  > still flip it: a payer-loss path), as was a rank rung that makes a decided void final by itself (a
  > new rule-set CID and re-measured formal findings); revisit if the ladder rule set gains such a rung.
- **`repairableReleaseRuleSet`** (label `repairable-release`, catalog `repairable-release.md`) — the
  timed-release design under the REPAIR ranking. Each receiver except the payee may sign `release(e)`
  for its incoming tally on a stepped deadline (`expiry + grace + step × position(e)`), voiding that
  tally if the lift never commits; a late commit proof authorises `reassert(e)`, which **outranks** the
  earlier release and revives the tally's value. The payee's own tally (position 0) has no release: it
  stays held at both ends until the outcome is decided — past the recovery give-up if it never is. No
  `ship` declared; as under payee-decides, a decided commit reads `ship: 'safe'` for the payee and its
  tally partner (§ 6). This is the one shortlist rule set whose driver arms real timers. The originator must
  supply `expiry`, `step` and `deliveryBound` (no defaults; `step > deliveryBound`); only `grace` has a
  `node`-scoped default. `expiry` is an absolute time on the host's `Clock` (epoch ms under `realClock`),
  not a duration. A late commit — the payee's own late `vote.commit` included — is possible only when
  `expiry` sits well inside the transaction code's lifetime (`ttlMs`, below): a vote signed after the
  code expires is refused (§ 3 `log`), and every release deadline falls after `expiry`.

Omitting a value the rule set needs from the originator (the ladder's `abandonNeed`, repairable release's
`expiry` / `step` / `deliveryBound`), or giving one that breaks a constraint decidable without a route
(repairable release's `step > deliveryBound`), fails acceptance (§ 4), and the originator's own
`acceptsQuery` runs first, so the search ends with **no route**; the only word of why is what the
originator's hook logs (the reference host logs the verdict's reason). A constraint that reads the route
(the ladder's bounds on `abandonNeed`) is deferred at acceptance instead, so the search succeeds and the
originator meets it when choosing a plan (above).

A lift that goes quiet mid-lifecycle is the settlement module's whole purpose: the recovery loop
(§ 3, `SettlementNode`) keeps pulling, advancing and pushing until the lift settles or the give-up
ceiling passes, and the rule set — not TallyNet — says how quiet ends (deadline void, human rung,
timed release).

The originator does not hand-build that first `promise`: it calls **`SettlementNode.start(args)`** with
`StartArgs` — `{ plan, query, payload?, linksRoot?, ttlMs? }`: the one chosen discovery `Plan` (from
`result.plans`, best first) and the search's own `UniQuery` (`result.query` — pass that object, never a
rebuilt one). `start` mints the transaction code, folds the plan into the lift core via `mintRecord`,
re-runs the route-aware value check (§ 7), signs the originator's own `promise`, and seeds it through
`ingest` — so the whole originator flow is **discover → choose plan → `start`**, the settlement
counterpart of the legacy `TrxParticipant.proceed`. The transaction code's lifetime is `ttlMs`: set it
on `discover` (`OriginatorOptions.ttlMs`, stamped on the query so each node can judge the window in
`acceptsQuery`) or hand `start` its own; with neither, `start` uses 600 000 ms. Every refusal (a plan
with no voter, no driver for the rule set, an unresolvable rule-set document, a route-illegal value set,
this node not being a member, or no routine signing key) throws **before anything is stored or signed**.
Give `ttlMs` comfortably more than the members' `minPromiseMarginMs` (§ 3, default 30 000 ms) plus the
time the promises take to travel the route. `start` runs the originator's own promise through the same
margin gate, which passes with exactly the margin left, so a lifetime at or just over the margin starts a
lift that every member reached after any delay refuses to promise to, and the lift never decides: at
200 ms per link, 1 ms over the margin stalls every lift.

**A plan must carry at least one voter.** `mintRecord` throws (`plan has no voter members`) on a plan in
which no member is typed `'V'`, because a voterless lift can never settle. Discovery does not guarantee
one, and `defaultScorePlan` prefers *fewer* voters, so a voterless plan can rank first. A member is a
voter only if some host says so: the member's own `FindResult.self.member.types`, a `Match.dependsOn`
nominee, or a `negotiatePlan` hook rewriting the plan. Under the shortlisted rule sets the payee decides,
so the payee's host — the search target — marks itself `['P', 'V']` (the reference host does exactly
this, § 8).

**Withdrawing a started lift — `SettlementNode.abort(transactionCode)`.** The originator can withdraw a
lift it started *only where the rule set licenses it*, through the rule set's own machinery — **not** by
refusing. The originator already signed its `promise` at `start`, so a later `refuse` (the opposite face
of the same signature) would equivocate; `abort` instead signs the payer's `vote.void`, and only when that
vote would actually take effect. Every refusal is a returned `AbortResult`, never a throw (a rejection
from a host port — `selfIn`, the store, the signer — still propagates). The checks run in this order and
the first that holds answers:

| result | meaning |
|---|---|
| `unknown` | we never saw this transaction |
| `not-originator` | we are not the payer of this lift (or relay-only) |
| `already-decided` | the outcome is already decided (commit or void) — too late. A second `abort` after an effective one lands here: our own vote decided the lift |
| `already-aborted` | our `vote.void` is already in the set yet decided nothing — an inert vote, which `abort` itself never signs (it was signed some other way) |
| `no-withdrawal` | the rule set gives the originator no autonomous way to withdraw after promising (or we hold no routine key to sign one) |
| `aborted` | we signed an effective withdrawal vote; the lift is heading to void (its tallies release as failures) |

Whether a withdrawal is *effective* is decided by the evaluator, not by a hard-coded rule: `abort` reads
`liftOutcome` over a throwaway context with the payer's `vote.void` added and proceeds only if that would
void the lift. Under the three shortlisted rule sets (payee-decides, escalation-ladder,
repairable-release) every void condition is `any(vote.void, payee)`, so the payer's `vote.void` decides
**only on a circular / self-pay lift** (payer === payee, the originator being the sole voter). **On a
linear payment-out lift (payer !== payee) there is no unilateral originator cancel after promising** — by
design, the payee is the decider and `abort` returns `no-withdrawal`; the originator's recourse is the
rule set's deadline void, a human rung, or waiting. The engine must not expect a unilateral cancel the
rule sets do not grant. A rule set with a different withdrawal vocabulary would express withdrawal through
its own driver — a future extension, not this method.

The engine reads a lift's shape off `liftContext` (§ 6), not off any new TallyNet surface: a lift is
**linear** ⟺ `ctx.payer !== ctx.payee` (circular when they are equal), and a tally's partner is the
**payer** ⟺ that tally's `TallyRef.giver === ctx.payer`. The engine/tally-level rule that on a linear lift
the payer's first tally partner checks the payer's person key against their shared tally (a circular
lift's node key suffices) is therefore engine work over these reads — TallyNet needs no `status.ts` change
to expose it.

## § 3 Ports the host supplies

The engine stands up one `SettlementNode` per node (exported from the package root) and supplies the ports
in `SettlementNodeConfig`. Mandatory first:

| port | contract |
|---|---|
| `selfIn: (liftRef) => Promise<Address \| undefined>` | **async** host port: which member is THIS node in the given lift? Returns the member's `Address` (its base64url key identifies it in `liftRef.topology.members`), or `undefined` when this node is not a member — then the node is **relay-only** (verifies, merges, forwards, but signs nothing and holds no value). Resolved per lift, never cached across lifts, so one always-on node acts under a **different member key in every lift it serves**. Must answer **stably for a lift's lifetime** (the host holds a per-lift lock — see *Per-lift identity and key custody* below). **Must not reject**: a rejection propagates out of `ingest` (after the facts are saved, before the push and advance), `start`, `abort`, `resume` (which stops at the first failing lift) and `pullFacts`; on a timer path it is logged and that lift's recovery loop stays stopped until new facts arrive. So a lock-aware `selfIn` that rejects once its device no longer holds the seat is a guard, not a hand-over path (it leaves deliveries saved but not acted on, and stops `resume()`): stand the lift down (`standDown`, or dispose the device) before another device takes its seat over. Answering `undefined` there instead makes the node relay-only for that lift — it signs nothing and releases no hold it placed earlier. Relay-only is rare in practice: a node is reached only at a topology member's address or a `physical` address, so it sees a lift it is no member of only by a direct `ingest`, a `physical` address that points at it, or a lost member key. |
| `nodeId: string` | this node's own stable instrumentation id for traces and logs — **not** its per-lift member key (that varies per lift via `selfIn`). A relay-only node with no member key still has a trace id. |
| `signer: FactSigner` | **async**; signs the correct preimage for a fact under a key class and returns the `ProofFact` — or `undefined` when we hold no such key (e.g. an uncustodied high key). **Never throws**; the node then drops the step cleanly and holds no value. A host custodying many per-lift keys selects **which** member key to sign with from `fact.signer` (the per-lift identity `selfIn` resolved, which the driver set on the fact) together with the `keyClass` — there is no separate signer argument. Key custody (hardware signer, keychain, person-held high key) all sit behind this one seam. |
| `verifier: Verifier` | sync or async (every call site awaits it); returns a boolean — a malformed key/signature is a **failed check, never a throw**. |
| `store: SettlementStore` | **async** durable persistence: lift core, fact set, per-peer deliveries, per-tally release decisions. `listLifts()` enumerates every stored lift's `transactionCode` (open or settled) so the host can resume them at start-up — see the start-up duty below. The node does **not** catch store errors — a throwing store propagates out of `ingest`/`advance`, so reliability (or retry) is the host's. The engine's own store must pass `settlementStoreConformance` (from `tallynet/testing`, with `reopen`) — the checks for the store behaviours the node relies on (§ 8). `MemorySettlementStore` (from `tallynet/testing`) is the in-memory reference for tests and simulation — not a production store: it is not durable, so after a restart `resume()` has nothing to resume. |
| `updateFacts: UpdateFactsFunc` | **async** transport push: send a `FactDelivery` to a member. May reject — a failed push is logged and traced (`facts-pushed`, `ok: false`) and **not retried within that call**: the peer is pushed again on this node's next push for the lift (any later `ingest`, or an `advance` that signs) and by the recovery loop's forced re-push after the code expires. The node awaits it peer by peer, in order, after the lift's laned work (*Idempotence and ordering* below) — so it must resolve once the delivery is **handed off**, never after the recipient's `ingest` has run: the sender's call would then wait on the recipient's lane and on every push the recipient makes in turn, back to the sender included, and two hosts that also wrap node calls in a per-lift lock of their own would each wait on the other's lock for ever. |
| `clock: Clock` | all time and timers: `now()`, `setTimer`, `clearTimer`. Inject `realClock` in production, `VirtualClock` (§ 8) in tests. TallyNet never reads `Date.now` or `setTimeout` itself (§ 9). |
| `registry: DriverRegistry` | the CID→`Driver` map (`MapDriverRegistry`); a missing driver is the **clean refusal**: the node still verifies, merges and relays that lift's facts but signs nothing and holds no value (trace `driver-missing`). |
| `resolver: RuleSetResolver` | sync, pure: CID → rule-set document, or `undefined`. `catalogResolver()` covers the bundled catalog; the engine supplies its own for anything beyond it. |

Optional, with defaults:

| port | default | contract |
|---|---|---|
| `fetchFacts?: FetchFactsFunc` | holds nothing | **async** transport pull: a peer's current delivery for a `transactionCode`. A throw is logged + traced and that peer skipped. Without it the recovery loop cannot pull, only re-push. |
| `resource?: TrxParticipantResource` | every gate passes; hooks no-op | the **value-holding** port: `acceptsProposal`/`shouldPromise`/`promise` gate the consensus-face promise, `shouldCommit` gates a `vote.commit`, and the per-tally `release(ctx & { success })` moves or voids real value. All async. `promise` runs **once per member per lift** and covers every one of the member's tallies; `release` runs **once per tally**, with the context narrowed to that one link. On this path `OurLink.linkId` is never set: map a link to the host's tally by its nonce, `makeNonce(sessionCode, linkId)` — the same per-session value `TallyRef.id` and `TallyPosition.tally` carry (§ 6). A throwing gate is a refusal (logged); a throwing `release` is logged and **retried on the next advance** — the release lock is only written after the hook succeeds. The `promise` hold is the **pending chit** — the money set aside for the pending window (MyCHIPs' term; Taleus's `PendingLift` pledge row). **Every party gets `promise` before `release`, the originator included:** the originator's own hold is placed when it *starts* the lift (`start` runs its promise through this same gate — on a payment-out that hold IS the money leaving), every other party's when the driver proposes its promise in `advance`. So a host can rely on `release` always balancing a prior `promise` for the same tally: a member whose promise gate refused holds nothing and gets no `release` (its tallies still lock), and once any of its tallies has locked, a later promise is refused. |
| `personKeys?: PersonKeyCheck` | no neighbour's person step confirms here (`person-key-unchecked`) | **async** `isPersonKey(liftRef, tally, member, key) → boolean`: is `key` a person key `member` registered on our shared tally? `tally` is the link nonce the lift names that tally by (`makeNonce(sessionCode, linkId)`, as for `resource` above). The node asks only when a **link partner's** person-signed (`key: 'high'`) fact arrives, over each tally joining the two of us, first yes wins; on yes it signs a routine `vouch` fact naming the member's statement and that tally, and that confirmation is what every node counts (§ 5 *Which check the settlement node runs*). The engine answers from the tally's `PartyKey` set — its person-class keys once the tally schema has key classes; a member may register several, and any one of them answers yes. The reference host is the worked example: each tally records the person keys both partners registered on it (`TallySpec.personKeys`, `tally-graph.ts`), and the port answers from the record of the one tally the nonce names (`device-lifecycle.ts`) — a key the member registered only on another tally is no. **Must never throw**: a throw is logged and the step refused (`person-key-unchecked`). TallyNet never stores or publishes person keys — they stay on the tally, between its two partners, and a confirmation carries the statement, never the key (a key carried in a lift would link a person's lifts). Without the port this node confirms no neighbour's person step, so a member whose only route tally is with this node signs no human rung that counts. A host with no person behind a member (a simulator, an unattended service) needs no person key: it promises and settles under a `key: high` rule set like any other; it simply never signs a human rung, so it can never help escalate or abandon a lift that stalls. |
| `trace?: TraceSink` | no-op | sync event sink (§ 7 lists the app-relevant events). Wrapped in `safeTraceSink`, so a throwing sink can never break settlement. |
| `log?: Logger` | no-op | drops, refusals, push failures. A `promise` or `vote.commit` refused for time — the code has expired, or a `promise` with under `minPromiseMarginMs` left — is one log line per fact per node instance, not a trace. |
| `nodeParams?` | `{}` | this node's own `node`-scoped parameter values, overlaid on the lift's signed `ruleSetValues` when building a `LiftContext` (node values are node-local, never signed). |
| `payload?` | `null` | our payload on the synthesized record the driver/resource hooks see; the record digest never binds it. |
| `sessionCodes?`, `skewGraceMs?`, `minPromiseMarginMs?`, `recoveryBaseMs?`, `recoveryMaxMs?`, `recoveryGiveupMs?` | `defaultSessionCodeValidators`; then 5 000, 30 000, 5 000, 300 000, 3 600 000 ms | code expiry validation and the recovery loop's timing knobs. A node promises only with at least `minPromiseMarginMs` left on the code. The recovery loop first fires `skewGraceMs` after the code expires, then polls with a backoff from `recoveryBaseMs` doubling toward `recoveryMaxMs`, and gives up `recoveryGiveupMs` after expiry. An undecided lift polls that whole way, so a host or test waiting for a node to go idle bounds its wait by expiry + give-up. |

**Keys, signatures and the crypto to use.** Every key and signature TallyNet carries — a member
`Address.key`, a `ProofFact`'s `sig` and `signerKey`, a person key a tally registers — is ed25519, written as
unpadded base64url text (RFC 4648 § 5); the `Verifier` port is handed them already decoded to bytes. The
source to use is the crypto plugin TallyNet already depends on at runtime,
`@optimystic/quereus-plugin-crypto`: its `getPublicKey`, `sign` and `verify` are synchronous (which § 8's
virtual clock needs), take the algorithm `'ed25519'` and an encoding per argument — ask for
`'base64url'` and the text matches TallyNet's; TallyNet exports no encoding helper of its own. A
`FactSigner` signs the bytes of `proofFactPreimage(liftRef, fact)` (§ 5) and returns the `ProofFact`. An
engine already holding a `taleus-core` `CryptoProvider` adapts it with `providerVerifier` and
`providerHasher`; `providerSigner` gives only a byte `Signer` bound to one key pair, which the host's
`FactSigner` wraps — choosing the key, signing the preimage and base64url-encoding the result itself.
Route discovery (§ 4) takes `nobleHasher` and
`webRandomSource` (`SeededRandom` from `tallynet/testing` in tests).

**Inbound deliveries and pulls.** `ingest(delivery, from?)` is the transport's receiving end. `from` is
the sending member's `Address`; the node uses it only for the trace and to remember what that peer
already holds (`savePeerDelivery`), so it does not echo the same set straight back. Omitting it costs one
harmless echo; naming the wrong member makes the node believe that member already holds the facts, so a
push to it can be held back until the recovery loop's forced push. `serveFacts(transactionCode)` is the
pull responder, the far end of a peer's `fetchFacts`: it only reads the store (`getLiftRef`,
`getFacts`), so it takes no part in the node's per-lift lane below, and it may answer `facts: []` for a
lift whose core is stored before any of its facts.

**Idempotence and ordering.** `ingest` is convergent: the fact set merges commutatively,
associatively, idempotently, so re-delivering a delivery (or delivering in any order) converges every
node on the same state. A forged fact is dropped on ingest, never stored. **The host owes no ordering:**
the node serializes its own work per `transactionCode`. Every step that reads a lift's stored state and
writes it back, or calls `resource` or `signer` — `ingest`, `advance`, `abort`, `start`'s hold, and the
node's own driver deadlines and recovery ticks — runs in that lift's **lane**, a queue inside the node, so
two of them for one lift never interleave across a store `await` (which could hold a party's money, or
release it, twice). The transport calls run outside the lane: `ingest`, `advance`, `abort` and `start`
push once, after their laned work, and a pull awaits its fetch outside it, so a slow peer never stalls
the lift's other work. So the host hands each delivery to `ingest` as it arrives, and calls `abort`, a
§ 6 action fact's `ingest` or `node.advance(transactionCode)` whenever it needs to — the last is the
nudge after the host changes a policy a driver consults (a `resource` gate such as `shouldCommit`, a
driver's `payeeVote` option), without which the change waits for the next delivery or recovery tick.
The lane asks one thing of the host: **a port the node calls inside the lane — the `resource` hooks,
`signer`, `selfIn`, `verifier`, the store — must not await a node call that takes the same lift's
lane** (`ingest`, `advance`, `abort`, `pullFacts`, `onRecoveryTick`, `resume`), nor `standDown` for
that lift, which waits for the running step. The lane is waiting on that port, so the call would wait on
itself for ever. `standDown` also waits for the push the step owes, so `updateFacts` must not await
`standDown` for the lift it is pushing either. The read-only calls (`serveFacts`, `liftContext`,
`releaseState`, `outcome`) take no lane. Per-tally release is locked first-writer-wins; a fact arriving
after the lock (the late veto) can never flip the stored decision — a disagreeing fresh reading is
traced once as `tally-release-conflict` (§ 7 says what the host does with it).

**Start-up and shutdown.** A settlement node's timers live only in memory, so a process that restarts
must re-activate the lifts it had in flight — otherwise a timed release never fires and the recovery
loop stays dead for every open lift. The host calls `node.resume()` **once at start-up**, after the
ports (store, clock, transport) are wired. Inbound deliveries need not wait for it: each lift's resume
advance runs in that lift's lane, so a delivery dispatched to `ingest` meanwhile queues behind or ahead
of it rather than racing it. It re-runs the advance loop for every stored lift, which re-arms the driver
timers and the recovery loop; a deadline that already passed during downtime is signed promptly by that
advance pass, a future one is re-armed. It is idempotent (calling it twice arms nothing twice) and a
finished lift is a clean no-op. `resume` only advances: it never pulls, it pushes only what that pass
signs, and nothing re-delivers what peers pushed while the node was down, so after `resume()` the host
calls `node.pullFacts(transactionCode)` for each open lift — otherwise the restarted node sees nothing
new until its recovery loop first pulls, after the code expires.
A restarted node also offers a still-pending human step once more (§ 6). `node.dispose()` is the
clean-shutdown counterpart: it cancels every armed timer, so a host stopping a node leaves nothing
holding the event loop open, and it makes the node **inert**. From then on the node calls no port that
acts — no `resource` hook, no `signer`, no store write, no `updateFacts`/`fetchFacts`, no `selfIn` — and
arms no timer. `ingest`, `advance`, `pullFacts`, `onRecoveryTick` and `resume` do nothing (logged once
per node), as does a step still waiting in a lift's lane, and a pull or push already in flight acts on
nothing its reply brings; `start` and `abort`, which must not appear to succeed, throw
`settlement node disposed`. A lane step already running when `dispose()` is called runs to its end —
stopping between placing a hold and saving the fact that records it would let a successor over the same
store hold again — and `dispose()` does not wait for it. A crash needs no call — its in-memory timers
vanish with the process — but an in-process restart, and any test running several node instances on one
`VirtualClock`, must `dispose()` the old node first.

**One lift at a time.** `resume()` and `dispose()` act on every lift; two calls act on one lift alone, for a
device that shares its store with another live device and hands lifts over one by one (the lock bullet
below). `node.standDown(transactionCode)` stops the node acting on that lift: from the call on, for that
lift only, the node is inert exactly as a disposed node is. The lift's armed timers are cancelled at once;
`ingest`, `advance`, `pullFacts` and `onRecoveryTick` drop its work (logged once per lift), as does a step
still waiting in its lane; `abort` throws `settlement node stood down for lift <tx>`; `start` mints a fresh
code and is unaffected; the read-only calls still answer; every other lift is untouched. Unlike
`dispose()`, `standDown` **waits**: it resolves once the lane step running when it was called has finished
**and the push that step owes** has gone out — that push may carry the last fact this device signed, and
the next device pushes only what it signs itself. It is idempotent, marks a lift the node has not seen yet
(a first delivery for it is then dropped), and resolves at once on a disposed node.
`node.resume(transactionCode)` takes one lift up: it clears the lift's stand-down mark and runs the advance
`resume()` runs, for that lift alone (a lift not in the store is a no-op), offering a still-pending human
step once more as a restarted node does. The start-up `resume()` skips a lift stood down on this instance:
that lift comes back only by its own `resume(transactionCode)`. A `resume(transactionCode)` while a
`standDown` of the same lift is still waiting is host misuse; whichever call comes last wins.

**Per-lift identity and key custody.** `selfIn` + `nodeId` split a node's identity in two: a stable
instrumentation id (`nodeId`) and a per-lift member identity resolved fresh each lift (`selfIn`). This
lets one always-on settlement service act for many members — a different member key per lift — and is
what makes *takeover* (a second device finishing a lift a first device started) possible. Four duties
fall on the host that TallyNet does not police:

- **Per-lift keys are the host's to mint, store and destroy, behind `FactSigner`.** The node never
  holds a key; it asks the signer to sign under the member `fact.signer` names (the identity `selfIn`
  resolved) at a given `keyClass`. Whether that key is a hardware signer, a keychain entry, or a
  short-lived per-lift key destroyed at settlement, is entirely the host's — the node sees only "signed"
  or "no such key" (`undefined`). The node's own signer must never reach a person-held high private key:
  it answers `undefined` for `keyClass: 'high'`, and a second signer the person confirms with signs high
  facts through the § 6 flow (`src/reference-host/person-keyring.ts` is the worked example).
- **A per-lift member key must exist by route-discovery time**, not promise time. It is whatever the
  host returns as `FindResult.self.member.address` when the search reaches it (§ 4), carried unchanged
  into the plan, `mintRecord`'s topology and the `liftRef` that `selfIn` and the signer later see. Mint
  it idempotently per search (`sessionCode`): a circular lift visits its originator twice, and the two
  visits fold into one member only if both return the same key. The payee's key is the search target,
  so the payee mints it first and hands it to its payer out of band, in an invoice; a circular lift is
  the payer invoicing itself. How a per-lift key is dialed is the transport's business: a tally partner
  over the tally they share, any other member through its `physical` address.
- **A per-lift lock, so only one active node per (lift, member) at a time.** `selfIn` must answer
  stably for a lift's lifetime, and the node's lane keeps only one node instance's work for a lift in
  single file: two nodes acting for one (lift, member) seat would each hold, sign and release, whether or
  not they share a store. The host enforces one active node per seat with a per-lift lock, with an
  expiry so a dead device's lift can still be taken. **Takeover is per lift.** The device giving a lift
  up calls `await node.standDown(transactionCode)` and only then releases the lock — when it can: it may
  be dead, and the lock's expiry covers that. The taking device acquires the lock, opens the SAME store
  the previous node used, and calls `await node.resume(transactionCode)` — the node re-activates the
  stored lift under the same member identity and re-arms its timers. A host that releases the lock
  without awaiting `standDown` lets the owed push run on a seat the device no longer holds, where a
  lock-aware port fails it (the reference host's transport takes the push's `from` from a `selfIn` that
  throws for a seat another device holds). A device whose store another live device shares never calls
  the blanket `resume()`: at start-up it resumes only the lifts whose lock it holds. Handing a whole
  device over is the same recipe for every lift it holds, or `dispose()` and one lock covering every
  seat the device holds. The host parks deliveries that land while a seat is between devices by member
  key (not by seat: a lift first seen mid-hand-over has no seat yet) and replays them once the new device
  has run `resume(transactionCode)` and is reachable on the transport; or the new device calls
  `pullFacts(transactionCode)` after it. The lock gates *acting* (the node's ports), not reading: a
  status read takes the member key from key custody (`liftStatus(ctx, me)`, § 6) without the lock, so
  two devices can show the same payment. The reference host's `takeover.test.ts` moves one lift between
  two live devices over one shared store (`moveLift`), and hands a whole device over
  (`handOver`/`takeOver`); its lock (`src/reference-host/lift-lock.ts`) parks by seat, so it covers only
  lifts the old device had already seen. With two live devices over one vault, only the person's primary
  device receives for a seat no device holds yet (`LiftLocks.mayHold`), so a lift's first delivery has
  exactly one holder and is claimed there.
- **Two devices answering one proposal must not mint two keys for one member position.** If a person's
  phone and laptop both answer the same lift proposal, they must converge on **one** per-(lift, member
  position) key record — e.g. a unique key record the loser adopts from the winner — never two keys for
  one seat. Two distinct keys for one position would read as two different signers and split the lift's
  fact set; the single-key discipline keeps the member's facts one identity.

Acceptance policy (which lifts this node joins at all) is **not** a `SettlementNodeConfig` port — it
runs earlier, at proposal time, in the engine's discovery/consensus binding (§ 4).

## § 4 Choosing and accepting rule sets

**The catalog.** Every studied settlement design has a human-readable entry in
[`packages/tallynet/catalog/`](../catalog/) (profile, standing, variants — the catalog reports, never
decides) and a typed fixture exported by name from the package root and `tallynet/ruleset`
(`payeeDecidesRuleSet`, `escalationLadderRuleSet`, `repairableReleaseRuleSet`, `commitWinsRuleSet`,
…; `catalogFixtures` is the keyed map of all of them).

**Names.** A rule set's only real name is its content hash: `cidOf(ruleSet)` (deterministic DAG-CBOR
encode → CID). The **short name** (`shortName(rs)` / `shortNameOf(cid, language)`) is a display-only
derivation from that CID — show it, and resolve user input with `matchShortName(short, cids)`, but
never key anything on it. `catalogResolver()` resolves any bundled fixture's CID back to its canonical
document; the engine's own `RuleSetResolver` extends resolution to rule sets it fetched or was handed.

**Values.** A proposal carries `ParameterValues` (bound to the rule set's CID). Check them with
`validateValues(ruleSet, values, route?, options?)` — every violation returned, never thrown for a bad
value. Two moments matter:

- **At acceptance** (no route exists yet): route-dependent constraints — anything reading
  `position(e)`, `routeLength` or `size(<role>)` — are **deferred**, not refused. The default policy
  passes `deferRouteConstraints: true` for exactly this.
- **Once a route is chosen, before anyone promises**: re-run `validateValues` with a
  `ConstraintRoute` (`{ routeLength, roleSizes }`, e.g. `{ participant: 5 }`) so the deferred
  constraints are enforced before value is set aside (§ 7).

Only `lift`/`hop`-scoped values belong on the wire — `signedParameterValues(ruleSet, values)` strips
`node`-scoped and undeclared entries.

**Acceptance.** `defaultAcceptancePolicy(config)` (type `AcceptancePolicy`, config
`DefaultAcceptanceConfig`) is the six-step verdict, each failure a distinct named refusal: known
(allowlisted, or trusted via a `ReviewsSource`) → resolvable → written in a language this node
evaluates → structurally sound (`cidOf` computes) → well-formed (`validateWellFormed`) → values legal
(with the route deferral above). It **never throws**: ill-formed input becomes a refusal with a
reason.

**Policy guidance for the host:** a node should accept only a lift it can also *settle* — a rule set
it holds a driver for — because an accepted rule set with no driver leaves the node unable to act on
the very lift it joined. It may hold a driver and still refuse on policy. Either way, **refusal is
clean non-participation**: the node declines to promise (`NP`) or simply relays (the `driver-missing`
path verifies, merges and forwards facts without signing or holding value) — it is never a void vote,
unless the rule set itself makes a refusal one. The engine's default accepted set should therefore
track its driver registry (§ 7).

**Discovery — where acceptance plugs in.** Route search runs on a `DiscoveryNode` (one per node, from
the package root), built from `DiscoveryNodeDeps`: `nodeId`; `store`, a `ParticipantStore`
(`MemoryParticipantStore` from `tallynet/testing` in tests); `clock`; `random` and `hasher` (§ 3);
`findAddress: FindAddressFunc`, `(query, inLinkId?)` → this node's part in the search — its member
`Address` and types (`self`, § 3 *Per-lift identity*), whether it is the target (`selfIsMatch`), and the
tallies worth searching further (`candidates`); `hooks: DiscoveryHooks`, `defaultHooks()` with the
host's overrides spread over it; `queryPeer: QueryPeerFunc`, `(request, linkId)`, the transport sending
one sub-search across a tally to the partner's `DiscoveryNode.query(request, inLinkId)`; and optional
`scorePlan`, `options`, `trace` and `sessionCodes` (session-code checks). The originator calls
`discover(target, intents, { ruleSet, ruleSetValues })` and gets back `{ plans, query }` (§ 2).

- **Acceptance is the `acceptsQuery` hook**, a synchronous gate each node runs on a search reaching it:
  hand the policy above the query's rule set and values — the reference host passes `{ cid:
  query.ruleSet, values: query.ruleSetValues }` — and return its verdict. A refusing node answers with
  no routes and joins no plan.
- **A circular lift closes on its originator.** The search re-enters the payer over one of its incoming
  tallies, and the payer's `findAddress` reports `selfIsMatch`; no host need name a neighbour as the
  target (`peerMatch`).
- **Tally terms are disclosed to every member.** The default `negotiateIntent` passes a tally's full
  terms through for each intent the query carries and never compares values; those terms ride the plan
  into `topology.links`, which every member of the lift reads. A host's `negotiateIntent` therefore
  offers only what it will disclose — the reference host offers the lift's own amount when the tally's
  capacity covers it, and nothing otherwise.

The reference host's discovery wiring is `src/reference-host/discovery-host.ts`, and the originator's
discover → choose plan → `start` flow `lift-flow.ts` beside it (§ 8).

## § 5 Chits and proofs

This section is what the engine and the tally-strand schema **transcribe** — the exact byte
conventions that make what a signer signs off-database byte-for-byte what the Quereus schema rebuilds
and checks. Scope here is the **authentic layer** of chit validity (`docs/lift-rules.md` § Validity):
*is each signed fact actually signed by the key it names, bound to this lift?* The **sufficiency**
layer (do the facts satisfy the licence's `requires`?) is the evaluator's, specified in
`docs/rule-language.md` §§ 5, 8.

### Chit proof encoding

A chit and its proof travel as one canonical bundle, `ChitProof`:

- `chit: ProofFact` — the tally-level fact being authorised (`release(e)`, `reverse(e)`, `reassert(e)`,
  `abandon(e)`, …).
- `proof: readonly ProofFact[]` — the supporting signed facts the chit's licence `requires` (may be empty).
- Each `ProofFact` = `{ fact: SignedFact; sig: string; signerKey?: string }`: the evaluator's fact, its
  base64url signature, and the public key that produced it. `signerKey` is **omitted** (never set to
  `undefined`) when it equals `fact.signer` — the common routine-key case. The bundle round-trips through
  TallyNet's DAG-CBOR `canonicalEncode`: no `undefined`, no `Date`, amounts as strings.

### The two signed-fact preimages

Every `sig` is verified over one of **two** framed preimages, both built with the storage stack's own
`digest()` (`@optimystic/quereus-plugin-crypto`) — NOT DAG-CBOR — so a Quereus CHECK can rebuild them from the
chit row's columns. **Which preimage applies is a pure function of `fact.kind`**, via `consensusFace(kind)`:

| fact kind | `consensusFace(kind)` | preimage the `sig` is checked over |
|---|---|---|
| `promise` | `P` | `recordDigest(P, record)` |
| `refuse` | `NP` | `recordDigest(NP, record)` |
| `vote.commit` | `C` | `recordDigest(C, record)` |
| `vote.void` | `NC` | `recordDigest(NC, record)` |
| any other kind | `null` | `chitFactDigest(liftRef, fact)` |

A consensus-face fact reuses the **12-field record preimage the lift's voters already sign** — so its `sig` is
literally the voter's own `P`/`NP`/`C`/`NC` signature, byte-identical. Every other kind is signed over
`chitFactDigest`. (The byte-identical selector is also exported as `proofFactPreimage`, which is what a
`FactSigner` implementation signs over.)

### `chitFactDigest` — the chit/lift-fact preimage to transcribe

`chitFactDigest(liftRef, fact)` builds the field list below, in order. The schema's chit-row CHECK is a faithful
**transcription** of it: bind every field as **TEXT affinity except `slotField`, which is INTEGER**.

```
[ CHIT_FACT_DOMAIN, transactionCode, sessionCode, ruleSet, valuesRoot(ruleSetValues),
  kind, keyClass, tally, slotField, extends, arcRoot, confirmsRoot ]
```

- `CHIT_FACT_DOMAIN` — the literal `'taleus/lift-chit-fact/v1'` (the schema bumps the same literal to re-key).
- `transactionCode`, `sessionCode` — the lift's codes (replay / cross-lift-reuse defence).
- `ruleSet` — the rule-set CID.
- `valuesRoot(ruleSetValues)` — the **same** salted `set_commit` the record preimage binds (see the record
  parity test's `dbValuesRoot`: `JSON.stringify(value)` leaf values committed VERBATIM as TEXT via the
  `set_commit(cast(... as text))` convention; the empty map is a real root over zero leaves, not `''`).
- `kind` — TEXT (type-substitution defence).
- `keyClass` — `'routine'` or `'high'` (= `fact.key`), TEXT.
- `tally` — the `(e)` binding; `''` for a lift-scoped fact (`convene`/`abandon`/`seal`).
- `slotField` — the `link(i)` slot, **INTEGER affinity** (a JS number → `TAG_INT`, exactly as the record
  preimage binds `thresholdNum`/`thresholdDen`). The "no slot" sentinel is the integer `-1`.
- `extends` — the predecessor `factId` (chained `link(i)` → `link(i-1)`); `''` when absent, TEXT.
- `arcRoot` — the `secede(arc)` binding: an **order-preserving**, length-framed `digest([...arc], 'sha256',
  'base64url')` (NOT a sorting `set_commit` — route order carries meaning, so `[a,b,c]` ≠ `[c,b,a]`); `''`
  (empty string, TEXT) when the fact has no arc.
  - **Reproduce arcRoot as a disclosed column, not inside a static CHECK.** Unlike the `set_commit` roots
    (`valuesRoot`/`votersRoot`/`linksRoot`), which take ONE json-text argument and so can be rebuilt from a
    `json_group_array` column *inside* a fixed CHECK, `arcRoot` is a **variadic** `digest(...members)` — a
    static CHECK cannot spread a runtime-variable member count into positional `digest` arguments. So store
    `arcRoot` as a disclosed column (Approach A, like the record's roots) and let the outer chit-digest
    CHECK bind that column; the DB-parity test below proves the stored root by building the `digest(...)`
    call with the right arity *dynamically* in test SQL. If a future schema must re-derive `arcRoot` from
    stored arc members *inside* a CHECK, the crypto plugin has no order-preserving aggregate for it yet —
    that is new plugin work, not a transcription.
- `confirmsRoot` — for a `vouch` fact (a tally partner's confirmation of its neighbour's person-signed
  step, § 3 `personKeys`), a length-framed `digest([signer, kind, key, tally, slotField, extends, arcRoot],
  'sha256', 'base64url')` over the **confirmed statement** (`fact.confirms`), each field encoded exactly as
  above (`slotField` INTEGER with sentinel `-1`; `tally`, `extends`, `arcRoot` `''` when absent). Bound so a
  confirmation cannot be re-pointed at another statement after signing; `''` (empty string, TEXT) on every
  other fact kind (which carry no `confirms`). The 12th and last field. Its arity is fixed at seven, so a
  CHECK can rebuild it from the statement's columns once the statement's own `arcRoot` is a disclosed column
  (above); a schema may equally bind it as a disclosed TEXT column (Approach A, like the record's roots).

The signer is NOT in the preimage: `verify()` uses the signer's key, and the engine checks the signing key
against the claimed signer separately (see the read-outs below).

### The chit-digest DB-parity test the consumer must add

`recordDigest` byte-parity against a real Quereus database is already gated by
`packages/taleus-core/src/lift/digest-parity.test.ts` (the 12-field record preimage). The consumer must add a
**sibling** test for the chit-fact preimage — the same gate for chits:

- Mirror `digest-parity.test.ts`: register the crypto plugin on a real `Database`, then for each fixture
  rebuild the digest through SQL and assert equality.
- Import the frozen golden vectors from this package —
  `import { chitDigestFixtures, consensusFaceFixtures } from 'tallynet/testing'` — and for each fixture
  rebuild `expectedDigest` by calling the database `digest(...)` over the **same field list above**:
  `slotField` bound as an INTEGER (sentinel `-1`), every other field as TEXT, and `valuesRoot` recomputed with
  the same `set_commit` cast-to-text convention the record parity test already pins (`dbValuesRoot`). Assert
  the database digest equals `expectedDigest`.
- The consensus-face family (`consensusFaceFixtures`) needs **no new digest SQL**: those `expectedDigest`s are
  `recordDigest` outputs, already covered by the existing record `digest-parity.test.ts`. The consumer need
  only show that `consensusFace(kind)` picks the right face (so the right, already-gated preimage is used).

This is the same load-bearing guarantee the record parity test states: if the off-database bytes and the
database bytes differ by one byte, signer and schema check different values and every chit-append silently
fails.

### The wire / observer bundle

A chit does not travel alone: on the wire (and to any observer that re-checks authenticity), a `ChitProof` is
bundled **beside a `LiftRef`** — the immutable lift core (the 7-field record core, of which
`chitFactDigest` reads 4). The stored chit row keeps that core in the strand's own columns, so the
persisted form need not duplicate it; the transport form carries it so the receiver can rebuild both
preimages. TallyNet defines the shapes only — it builds no transport here.

### The three read-outs, and the re-check + alarm duty

TallyNet ships three pure, never-throwing read-outs over this data model (exported from the package
root and `tallynet/ruleset`). Each reader's engine **re-checks every incoming chit with them** and
raises an alarm + dispute-file entry on an `ok: false` verdict; the tally schema re-checks only the
**authentic** gate (`chitProofAuthentic`) at chit-append time — it stays free of the rule language
(`docs/lift-rules.md` § Validity). Neither read-out moves a tally value.

- **`chitProofAuthentic(verifier, liftRef, bundle, resolveKey)`** — the authentic gate. For the chit and
  each proof fact it selects the preimage by `consensusFace(kind)` (a consensus face → `recordDigest`, else
  `chitFactDigest`), resolves the signer's key, rejects a `signerKey` that disagrees with it, and verifies
  the signature. The first failing fact short-circuits with a greppable `reason`
  (`forged:<kind> by <signer>`, `high-key-unresolved:<signer>`, `key-unresolved:<signer>`,
  `key-mismatch:<signer>`) and the attributable `signer`.
- **`chitProofSufficient(ctx, chit, proof, tallyFacts?)`** — the sufficiency gate: `licenceValid` for the
  chit over `proof ∪ tallyFacts`. The key-class demand (`key: high`) lives inside the evaluator, so this gate
  is fully independent of authenticity.
- **`chitVerdict(verifier, liftRef, ctx, bundle, resolveKey, tallyFacts?)`** — authentic then sufficient,
  combined into one `{ ok, authentic, sufficient, reason, signer }`. `sufficient` is `null` when the chit was
  not authentic (the verdict short-circuited). This is the record an app shows a person; a caller turns an
  `ok: false` into the engine's existing `Alarm` shape (the exported `Alarm` type) — the read-outs do not
  duplicate `alarms()`.

### `resolveKey` — the key the engine must supply

`chitProofAuthentic` takes `resolveKey: KeyResolver` — `(member, keyClass, claimedKey) → base64url key |
undefined`, the one seam between this generic check and the engine's knowledge of the lift. `claimedKey` is
the fact's own `signerKey` (absent on a routine fact). A resolver answers in one of two modes:

- **one key per member** — return it, ignoring `claimedKey`. Every **routine** fact resolves this way, to
  the member's node (topology) key: the key at that member's topology `address`. A bundle claiming a
  different key is `key-mismatch`.
- **a key set per member** — return `claimedKey` iff it is in the set, else `undefined`
  (`high-key-unresolved`). A **high** fact resolves this way, and only the signer's **tally partner** can
  answer: the person keys a member registered on a tally are held by that tally's two partners alone, and
  there may be several. The partner's engine answers from the same person-class keys its `personKeys`
  port reads (§ 3).

Every other reader answers `undefined` for `high`: a person-signed fact counts for it only through a
partner's routine `vouch` fact, which `resolveKey` checks like any routine fact. `chitProofSufficient`
counts confirmations and never a raw high fact (`countedFacts`, below), so a bundle that proves a person
step carries the partner's `vouch` in its `proof`.

Returning `undefined` is a clean "no such key": the fact is not authentic, attributed to its signer.
The schema-side check supplies the same resolution from stored columns.

**Which check the settlement node runs, by key class.** On `ingest`, a **routine** fact — a `vouch`
included — is checked with `chitProofAuthentic` against the signer's topology key. A **high** fact is
first checked with `proofFactSelfAuthentic` against its own `signerKey` (a high fact carrying none is
dropped, `high-key-unclaimed`), then routed by who signed it, each refusal dropped and traced
(`fact-rejected`), never stored:

- **our own member** — kept when submitted locally (`ingest` with no `from`: the person's confirm flow,
  § 6); from a peer it is `high-own-from-peer:<member>` — no honest peer ever sends us our own raw step.
- **a link partner** — the node asks `personKeys.isPersonKey` (§ 3); on yes it stores the raw fact and
  its own signed `vouch` of it in one save. A key the port does not recognise is
  `person-key-refused:<member>`; no port, or a port that throws, is `person-key-unchecked:<member>`; a
  `FactSigner` that cannot sign the confirmation is `confirm-unsigned:<member>`.
- **anyone else**, or any high fact at a relay-only node — `high-not-partner:<signer>`: we cannot check
  its key.

A raw high fact never counts on any node, its signer's own included. It is pushed only to its signer's
link partners — never relayed past them, never served to a pull. What counts is the confirmed statement:
`liftContext` reads `countedFacts(facts, tallies)` (`tallynet/ruleset`), which drops every raw high fact
and every `vouch`, and adds the statement of each well-placed confirmation — one signed under the
routine key of a partner across a route tally that joins it to the member. Two partners confirming one
statement count it once. `vouch` is not rule-set vocabulary and is reserved (`rule-language.md` rule 20), so
it never collides with a licensed fact such as the payer's own `confirm`. Admission only grows as facts arrive
(no fact un-counts another), so it never depends on arrival order, and the first-writer-wins release lock
(§ 3 `resource`) locks the same decision on every node.

### What the schema transcribes

The tally-strand schema (`packages/taleus-core/schema/`) re-checks the **authentic** gate at chit-append
time — the two preimage families above, rebuilt from the chit row's columns with the platform's generic
`digest(...)`/`verify(...)` — so a partner cannot append a chit whose signatures are forged or lifted from
another lift. The **sufficiency** gate (does the carried proof satisfy the chit's licence `requires`?) is
the evaluator's, never the schema's: it runs in the writer's engine before the chit is written, in each
reader's engine as the chit arrives, and in any observer re-checking from the stored rows
(`docs/lift-rules.md` § Validity) — the schema carries nothing app-specific and stays free of the rule
language.

## § 6 Status, events and actions

The app-facing read-out, exported from the root barrel and from the `tallynet/ruleset` subpath. Everything
here is **pure and synchronous**: a function of an already-built `LiftContext` (the engine gets one from
`SettlementNode.liftContext(transactionCode)`, which returns `undefined` for an unseen lift — guard that
upstream) plus a member key (the base64url topology key, exactly as facts' `signer` uses it). A member that is
neither a participant nor a referee gets a clean empty status — never a throw. This is what the engine's lift
API and the `taleus-model` surface are built from.

**`liftStatus(ctx, member) → LiftStatus`:**

| field | what it is |
|---|---|
| `phase` | the one-word `LiftPhase` headline (§ 2). |
| `outcome`, `tie` | `liftOutcome(ctx)` (`null` while undecided); `tie` when several outcomes held and `order` did not resolve them. |
| `alarms` | `alarms(ctx)` unfiltered — every contradiction the fact set raises. |
| `tallies` | the MEMBER's own tallies, position-sorted `TallyPosition[]`: the evaluator's `effect` and `finality` passed through unchanged, plus the member-facing `disposition`, which stays *held* until the reading is one a node would release (§ 2 *When value releases*). Held: `pending` (the member has not signed its lift-wide promise) or `set-aside` (the member has promised: value reserved — effect `pending`, or an undecided lift's catch-all reading). Released: `uneven` (effect `moves`: a real balance shift stands, at any finality), `cleared` (effect `none`: nothing moved — what every tally of a voided lift reads), `void` (effect `void`, only where a rank rule says `then: 'void'`, as the closed-step design's does). The read-out sees facts, not the node's release lock: a tally whose reading moves after the node released it (a late commit reviving it) shows the new value here while the hold kept the old one (§ 7, `tally-release-conflict`). Amounts are **not** here (§ 1): the engine attaches them by `tally` id. |
| `ship` | this member's `ShipState`: `safe` / `not-yet` / `failed` / `n/a` — "is it safe to act on the outside world". Under a rule set that declares a `ship` signal every participant and referee reads it. Under one that declares none, the payee and its tally partner read the payee's incoming tally instead: `safe` once it reads `moves` and is either `final`, or `final-unless-double` with every path that could still undo it needing a new double signature by the payee itself — a value only the payee's own equivocation could undo is final for an honest payee, so under payee-decides, repairable release and the leading mix (final release) all read `safe` from the decided commit. A path someone else's double signature opens (a timekeeper referee's), or one with no double signature at all (an honest unwind such as partition-unwind's, a two-signed reversal), keeps it `not-yet`, as does a payee that is already a proven double signer. Everyone else reads `n/a`. A non-member always reads `n/a`. `failed` — shipping never becomes safe: the ship signal does not hold and the outcome is a decided non-commit or the lift has ended (every tally agreed, § 2; outcome `null` included); with no `ship` declared, the payee's tally reads `none`/`void` once the outcome is decided or the lift has ended. |
| `canFinish` | `canFinishByItself(ctx)` — lift-wide: can machines alone still finish it? `true` (an ended lift, every tally agreed, reads `true`: it has finished), `false`, or `'unknown'`: the bounded search could not decide — not an alarm (only `false` raises `stalled`). |
| `actions` | this member's `LiftAction[]` — see below. |
| `roster`, `silent` | every participant and referee (`LiftMember`: roles, seat = hops from payee, `heardFrom`), and the members not yet heard from. |

> NOTE: accepted tradeoff — the no-`ship` reading is per member (`docs/lift-rules.md` § Finality reads
> "final" lift-wide): the tally's own `finality` still reports `final-unless-double`, and only the payee's
> `ship` treats a value only it could undo as safe. Declined: giving payee-decides and repairable release an
> explicit `ship` (each rule set's CID and catalog pins change, and a voided lift would never settle), and
> leaving `ship` never-`safe` under them. Revisit if a no-`ship` design should read `safe` on a path that
> needs only the payee's honest consent (a two-signed reversal).

> NOTE: `canFinish` first walks one honest machine path, so a healthy lift reads `true` in milliseconds.
> A lift that is genuinely stuck (under the escalation ladder: from the first `abandon`, or from the payee's
> cancel, until a majority has abandoned, when the lift ends) pays the whole bounded search on every read —
> about 0.2 s at three participants, 0.8–1.4 s at four (a cancelled lift's search is smaller: 20–60 ms at
> three). A host re-reading status per delivery on many stuck lifts will feel it.
> From five participants the search overflows (≈ 1.2 s) and a stuck lift reads `'unknown'`, so it raises
> no `stalled`.

**Actions, generically.** A `LiftAction` is an evaluator affordance projected for presentation:
`kind` (the fact kind it would produce), `key` (weakest authorising key class), `human` (`true` only
when EVERY authorising licence marks it a person's choice), `binding`/`extends`, `effect` (what
signing it changes, per tally), and the contract pointer — `prose` (the rule set's Stroc lift-contract
CID) plus `clause` (the licence key, e.g. `'abandon(e)'`, the anchor a reader follows to the licensing
clause in the prose contract). An app renders **any** rule set's actions from these fields alone — no
per-rule-set UI code: label by `kind`, gate the confirm flow on `human` and `key`, preview with
`effect`, link the "why am I allowed to do this" to `prose` + `clause`.

The flow end to end — enumerate, build, sign:

```ts
const ctx = await node.liftContext(transactionCode) // undefined ⇒ unseen lift, stop
const status = liftStatus(ctx, me)
// ... a person picks one of status.actions ...
const fact = toSignedFact(action, me)               // pure: builds the SignedFact, signs nothing
const pf = await signer.sign(liftRef, fact, action.key) // the host's FactSigner (§ 3)
if (pf) await node.ingest({ liftRef, facts: [pf] })  // merge + push; undefined ⇒ key not custodied
```

A `key: 'high'` action routes through the same call — `toSignedFact` still builds the fact, and the
host's key-custody layer behind `FactSigner` decides whether a high key is available (`undefined` is
the clean "we don't hold it"). That local `ingest` (no `from`) is the only way our own person's raw high
fact enters the node (§ 5); it counts, here and on every node, once a tally partner's `vouch` of it
arrives. The settlement node itself never auto-signs a `human: true` step,
however many keys it holds; it surfaces the step once per node instance (trace `human-step-offered`,
naming the step's `tally`, `arc` or `slot` binding when it has one, so `abandon` and each `abandon(e)`
are told apart) and waits for this flow. That dedup lives in memory, so a restarted or taken-over node
(or one resuming a lift it stood down, § 3) offers a still-pending step once more; a second `resume()`
does not. A fact the person signs reaches the
node through `ingest` and traces as `facts-received` with no `from`; `fact-signed` is the node's own
signatures only (the originator's `promise` signed inside `start` included, and each `vouch` it signs
for a neighbour's person step), so a
notifier marks the person's step done from its own confirm handler.

`actions` lists what the member **may** sign *and* what could still matter — not what it should. It is
the member's slice of what is honestly signable now, less the faces that could not matter:

- **Never a face no rule reads from this member.** A `vote.commit` / `vote.void` from a member whose
  vote no condition counts (under payee-decides, anyone but the payee) is not listed, nor a bare face
  (`release`, `reassert`, `reverse`) that only the implicit any-signer default licenses beside the rule
  set's own `(e)` licence for that kind — no rank rule reads it. A kind that no condition reads from
  anyone is information-only and stays listed: the payer's `confirm` under `local-lift-l2b` or
  `partition-unwind` is read by apps and node policy, not by the rules.
- **Never a face that contradicts the member's own signature.** Before it promises a member is offered
  both `promise` and `refuse`; once it has signed either, the other (the opposite face, an equivocation)
  is gone.
- **Never a step its own licence's `expects` (the signer-side condition) already rules out** — the
  ladder's `convene` once the seal is complete; under repairable release, a member's `release(e)` of its
  incoming tally once its own outgoing give has committed. The read-out has no clock, so a clock term in
  `expects` reads unknown and a timed step is listed early; the node's driver still waits for its time.
- **No person's step (`human: true`) once every tally reads from an `agreed` rank rule** — the value
  can no longer change, so there is nothing left to rescue.

After a settled commit under the shortlisted rule sets (§ 2) the list is empty for every member once the
nodes' own machine steps are in — under repairable release, a tally released before the late commit
keeps its receiver's `reassert(e)` listed until that node's driver signs it. Every machine step a lift
needs is already signed by the settlement node, because its driver asks for it; the engine never signs
an action merely because it is listed, `human: false` or not — only one a person chose. The narrowing
is the read-out's alone: validators still accept every face it hides (licence semantics are unchanged),
and `canFinish` still weighs every face any signer could sign.

**A rule set that offers no human actions** degrades cleanly: a member with nothing signable gets an
empty `actions` list (and a non-member always does); under a rule set with no `human: true` licence
(e.g. payee-decides) every enumerated action is machine-signable, no member ever reads a
`'human-step'` attention reason, and the lift runs promised → settled with the attention signal quiet
throughout (`status.test.ts` "a rule set with no human steps is never stuck on a person"). An app
needs no special case — render the empty list, show the phase. The escalation ladder is the opposite
case: every participant is offered `convene` and reads `human-step` from the moment every promise is in
until the seal completes or a majority abandons (§ 2).

That early flag on a healthy ladder lift is by design. The ladder has no clock, so neither the read-out
nor the node can tell a slow payee from a stalled one; offering the escape the moment it is legal is the
only clock-free answer, and `convene` is a roll call (attention, not a verdict), so offering it early costs
nothing. The quieting is the app's, because the app has a clock: an inbox that should stay silent on a
lift that settles promptly holds a `'needs-attention'` event for its own delay and drops it if
`'cleared'` or `'settled'` follows within it, raising it only once the delay passes with the reading
unchanged. Neither declined alternative is coming: a stall deadline on `convene` would give the ladder a
clock (a new rule-set CID, the formal findings re-measured), and leaving optional rungs out of
`needsAttention` while machines can still finish would hide `convene` exactly when a silent payee needs
it, since a payee that never votes still reads, in the model, as a machine that could.

**Attention — the inbox signal.** `attentionState(ctx, member) → AttentionState` is the idempotent
reading: `needsAttention` is true when a human step waits on THIS member or an alarm touches the lift;
`reasons` is the subset of `'human-step' | 'alarm' | 'stalled'` that holds, where `'stalled'` (outcome
null, `canFinish` a definite `false` — `'unknown'` never stalls, and an ended lift reads `true`, so a
majority-abandoned ladder lift is quiet — and the waiting human step is someone ELSE's) is informational
and never sets `needsAttention` by itself; plus `settled` and `outcome`. For notification delivery,
compute the reading before and after each fact merge and hand both to
`attentionEvents(before, after) → ('needs-attention' | 'cleared' | 'settled')[]` — edge-triggered, no
event when nothing changed, a settling that also clears emits both with `'settled'` last. This pair is
the mechanism the engine's attention wiring (backlog `feat-attention-signals` /
`feat-lift-attention-wiring`) builds on.

## § 7 What the engine must build

TallyNet now settles a stuck lift through the fact-driven settlement node (`SettlementNode`) with a
CID-selected driver (`payeeDecidesDriver`, `escalationLadderDriver`, `repairableReleaseDriver`) and the
generic evaluator (`liftOutcome`, `tallyValue`). The old single hard-coded voter-majority classifier in
`TrxParticipant` is the **legacy** path, kept only until the engine migrates (its TSDoc marks it
`@deprecated`). The engine-side work to consume the
drivers, each entry: what, why, which TallyNet API it calls, how to test it. The engine's lift API and
the `taleus-model` surface on top of all of it are built from the status API (§ 6).

- **Person keys on the tally → answering `isPersonKey`.** *What:* a person-signed fact (`key: 'high'` —
  the ladder's `convene`/`abandon`, `abandon(e)`, any `key: 'high'` licence) counts on every node only once
  the signer's **tally partner** on the route confirms it (`rule-language.md` rule 16). TallyNet builds the
  routing, the confirmation and the counting (§ 5 *Which check the settlement node runs*); the engine
  supplies the answers: **(a)** `personKeys.isPersonKey` (§ 3) from the tally's person-class keys (its
  `PartyKey` set until the schema has key classes), and a key-set `resolveKey` (§ 5) over the same set
  for the partner's own chit checks; **(b)** the tally schema recomputes the chit-fact preimage at
  chit-append time from the 12 bound fields (`chitFactDigest`, field 12 `confirmsRoot`), so a stored
  proof's signatures re-verify from columns alone. *Why:* the high private key stays person-held, and the
  public keys stay on the tally between its two partners — the only parties who know who the person is.
  No lift carries a person key, so no key links a person's lifts. A false confirmation is signed and
  attributable to the confirming partner, who can only speak for its own neighbour. **An accepted
  property of this design:** a tally partner's routine `vouch` alone makes its neighbour's person step
  count, so a colluding partner can complete its neighbour's `abandon(e)` (or any person step) without
  any stolen key — the neighbour's only signal is the `confirmation-unbacked` trace on its own node (next
  item) — and a partner can block every person step of a member whose only route tally is with it, by
  never confirming. Both stay confined to the partner's own neighbour, which is the containment principle
  (`docs/design.md` principle 5). *API:* `PersonKeyCheck` (§ 3) and `KeyResolver` (§ 5) on the checking
  side; `FactSigner` with `keyClass: 'high'` on the custody side. *Test:* `src/settlement/node.test.ts`
  (the high-fact routing and its refusals) and `src/settlement/settlement.e2e.test.ts` (partner-confirmed
  steps void a jammed lift; an unregistered key confirms nothing; a lying partner's confirmation counts and
  its neighbour names it; person steps settle the same in all 120 arrival orders)
  prove the TallyNet half, with `drivers/escalation-ladder.test.ts`; (a) is engine validation against
  tally state, worked in the reference host's `ladder.test.ts` (a step signed with a member's second
  registered person key confirms; a key registered on no tally is refused), (b) extends `taleus-core`'s
  digest-parity tests.

- **Settlement runs through the evaluator, in the engine — never the schema.** *What:* the writer's
  engine settles a lift on the rule-set evaluator's read-outs — `liftOutcome(ctx)` for the lift outcome,
  `tallyValue(ctx, tally)` for the per-tally effect — and writes each chit only once its own proof passes
  `chitProofSufficient`. Each reader's engine re-checks `chitProofAuthentic`/`chitProofSufficient` as the
  chit arrives and raises an alarm on an `ok: false` verdict; the tally schema transcribes only the
  **authentic** gate at chit-append time (§ 5) and never recomputes a voter majority or evaluates the
  rule-set language. *Why:* the old recomputed majority (`LiftFinalize`/`LiftVoid` in
  `packages/taleus-core/schema/draft1.qsql`, mirrored by `taleus-core`'s `verifyVoterMajority`) is the
  legacy settlement model: it hard-codes one rule set, where the drivers make the decision pluggable
  per lift, and a database function can never run the open rule-set evaluator (`docs/lift-rules.md` §
  Validity). *API:* `liftOutcome`/`tallyValue`, the two chit gates above,
  and the preimage transcriptions in § 5. *Test:* the writer never signs a chit whose own
  `chitProofSufficient` check fails; the legacy `LiftFinalize`/`LiftVoid` paths are gated on the
  evaluator's outcome for each driver rule set during the migration off them, plus the existing
  digest-parity gates
  (record and chit) staying byte-identical across the migration — a consensus-face fact signs the same
  `recordDigest` preimage the legacy signatures did, so an in-flight lift stays verifiable across the
  cutover. The settlement-node proof that each driver rule set reaches a real commit end to end — with
  its non-default `ruleSetValues` threaded onto the stored lift core — is the worked example in
  `src/settlement/settlement.e2e.test.ts` (the rule set A / B / C non-default-rule-set cases, one per
  production driver). NOTE: `packages/tallynet/docs/design.md` is developer-owned and still frames
  the schema's voter-majority recompute as the **landed/current** settlement model (its capability
  table, the `verifyVoterMajority`/`edgeInRecord` "Landed" row, and the "settles on voter sets too"
  lines). That is correct only while the legacy `draft1.qsql` path above is still live; when this
  migration lands it goes stale, and — being developer-owned — needs the developer's own pass, not a
  ticket edit.

- **App-facing settlement status.** *What:* surface the settlement node's trace events to a person —
  `fact-signed` (progress), `human-step-offered` (a `human: true` licence step awaits a person; the
  node never auto-signs it), `tally-released` (a tally's value moved or voided), `tally-release-conflict`
  (a late fact disagrees with a locked release — alarm, remedy is host policy), `driver-missing` (this
  node holds no driver for the lift's rule set and is relay-only), `confirmation-unbacked` (a tally
  partner — `signer` — confirmed a person step in our member's name that this node holds no raw step
  for: either the step is still on its way, or someone signed without the person; never a drop, the
  person's cue to look). A release conflict means this node's
  hold and its status disagree: the hold keeps the `success` it was released with, the status reads the
  revived value (§ 6 `tallies`). After a revive the two ends of one tally can disagree as well — one
  released before the revive, the other after — and only the end whose lock predates the revive traces
  the conflict, so the engine reconciles per tally with the partner, not on this trace alone. *Why:* the
  drivers' human rungs are dead weight unless a person actually sees the offered step, and a release
  conflict must reach a human, not a log file. *API:* `SettlementNodeConfig.trace` (a `TraceSink`) for
  the event stream; `liftStatus`/`attentionState`/`attentionEvents` (§ 6) for the pull-side read-out the
  screens render. *Test:* drive a ladder lift to a human rung in the harness and assert the app surface
  shows the offered step exactly once; force a late veto and assert the conflict reaches the surface. The
  worked example of the once-only human offer is the escalation-ladder (rule set B) happy-path case in
  `src/settlement/settlement.e2e.test.ts`, which settles by sealing yet still surfaces `convene` exactly
  once per node without ever auto-signing it;
  the reference host's `ladder.test.ts` adds the person's confirm flow and the re-offer after a restart,
  and its `timed-release.test.ts` the late commit that revives released tallies.

- **Default rule-set acceptance tracks the drivers.** *What:* the engine's default acceptance shortlist
  (`taleus-core` `defaultAcceptedRuleSetCids`, in that package's `src/lift/contract-policy.ts`) lists
  exactly the three driver-backed rule sets, as the host policy layer above the driver registry
  (`DriverRegistry`): a node should only accept a lift it can also settle, may hold a
  driver yet still refuse on policy, and a refusal is a clean non-participation (`NP` / relay-only,
  the `driver-missing` path) — never a void vote, unless the rule set makes it one. *Why:* an accepted
  rule set with no driver would leave the node unable to act on the very lift it joined. *API:*
  `LiftRuleSetPolicy` over `defaultAcceptancePolicy`. *Test:* a node whose
  policy refuses a CID (or that holds no driver) still verifies, merges and relays facts, and corrupts
  no other node's converged fact set. The worked example under a non-default rule set is the no-driver
  pair in `src/settlement/settlement.e2e.test.ts`: a no-driver middle relay under repairable-release
  forwards every fact yet signs/holds/releases nothing while the endpoints settle byte-identically, and
  a no-driver (refusing) endpoint/voter under the escalation ladder leaves the lift undecided (`null`)
  — never a false commit and never a void. Acceptance now **defers** route-dependent value constraints
  (`position(e)`, `routeLength`, `size(<role>)`): no route exists at discovery/promise time, so such a
  constraint is set aside here rather than refused — the escalation ladder's `size(participant)`
  constraints no longer refuse its values.

- **Route-aware value check before promising.** *What:* once a route is chosen (and before anyone
  promises), the engine re-runs the deferred value constraints by calling
  `validateValues(ruleSet, values, route)` with a `ConstraintRoute` — `routeLength` plus `roleSizes`,
  the fixed-role member counts for the chosen route (e.g. `{ participant: <lift participant count> }`).
  *Why:* route terms (`position(e)`, `routeLength`, `size(<role>)`) are only decidable with a route in
  hand, so acceptance defers them; they must still be enforced before value is promised, or an illegal
  parameter set (e.g. an `abandonNeed` too large to form a strict majority over the actual participant
  count) would slip through. *API:* `validateValues` + `ConstraintRoute`. *Test:* a ladder whose
  `size(participant)` constraint holds for the chosen route passes the pre-promise check; one whose value
  fails for that route (too few participants for `abandonNeed`) is rejected before any promise. *Now built
  (originator path):* this check runs inside `SettlementNode.start` — it derives the `ConstraintRoute` from
  the minted topology (`routeLength` = link count, `roleSizes.participant` = the participant count) and
  refuses before signing the originator's promise, so a deferred route constraint can never be skipped by the
  originator.

- **Originator withdrawal is `abort`, not a cancel button.** *What:* the engine's "cancel a lift I
  started" affordance maps to `SettlementNode.abort(transactionCode)` (§ 2), which is effective only where
  the rule set makes the originator a void decider. *Why:* the originator promised at `start`, so a
  settlement-path withdrawal cannot be a `refuse` (equivocation) — it is a rule-set-term `vote.void`, and
  under the three shortlisted rule sets it takes effect only on a circular / self-pay lift. The engine's UI
  must render the `no-withdrawal` outcome honestly on a linear lift (no unilateral cancel after promising;
  offer the deadline void / human rung / wait instead) rather than promise a cancel that never lands.
  *API:* `SettlementNode.abort` → `AbortResult`; the linear/circular shape it
  branches on is read off `liftContext` exactly as above (`ctx.payer === ctx.payee`). *Test:* the abort
  cases in `src/settlement/settlement.e2e.test.ts` (abort voids a circular lift and releases its tallies as
  failures; abort refuses a linear lift with nothing stored) and the `abort(...)` guards in
  `src/settlement/node.test.ts` (unknown / not-originator / already-decided / already-aborted / no-key →
  no-withdrawal).

- **The per-lift lock across a party's devices.** *What:* a read/modify/write lock per lift in the
  party's private data, with an expiry so a dead device's lift can be taken; the per-lift takeover recipe
  of § 3 (*Per-lift identity and key custody*) on top of it — the device letting go awaits
  `standDown(transactionCode)` and then releases the lock, the device taking over acquires it and awaits
  `resume(transactionCode)`; and parking (by member key) or pulling the deliveries that land while the
  lift is between devices. *Why:* any of a party's devices may answer or take over a lift, and two
  devices acting for one seat at once would each hold, sign and release. *API:*
  `SettlementNode.resume(transactionCode)`, `SettlementNode.standDown(transactionCode)`,
  `SettlementNode.pullFacts(transactionCode)`. *Test:* the reference host's per-lift takeover scenario in
  `src/reference-host/takeover.test.ts` is the worked example; the node-level contract (stand-down waits
  for the running step and its owed push, then leaves that lift inert and the others untouched) is the
  `standDown` case in `src/settlement/node.test.ts`.

## § 8 Testing against TallyNet

**The `tallynet/testing` subpath** (its own package export, kept out of the main barrel) ships the
in-memory harness primitives:

- `VirtualClock` — a deterministic `Clock`: timers fire off a heap, time
  advances only when stepped, async callbacks are driven to completion. Every timing-sensitive
  settlement behaviour (deadline voids, release steps, recovery backoff) is testable to the
  millisecond with it. **Its one contract on the host:** every port the node awaits inside a timer
  callback — signer, verifier, store, transport, resource hooks — must settle within **microtasks**,
  or by awaiting the clock's own virtual timers (a transport that delays a push or a pull by
  `clock.setTimer` is fine, and then a pull completes only as the test advances the clock). A port
  that awaits a real macrotask — Web Crypto's `crypto.subtle`, real I/O, a real timer — lets virtual
  time run on before it settles; use the synchronous crypto plugin (§ 3) and in-memory stores under
  test.
- `SeededRandom` — a seeded `RandomSource`, so a failing run replays.
- `InMemoryNetwork` + `randomGraph` and friends — a wired graph of
  **discovery + legacy consensus** nodes with per-link latency and fault injection, used by `tallysim`
  and the viewer.
- `MemorySettlementStore`, `MemoryParticipantStore`, `MemoryTrxStore` — the in-memory reference
  `SettlementStore`, discovery `ParticipantStore` and legacy `TrxStore`. None is durable (§ 3).
- `settlementStoreConformance` — the checks the
  engine's durable `SettlementStore` must pass (below).
- `chitDigestFixtures`, `consensusFaceFixtures`, `arcReversedFixture` — the frozen golden digest vectors
  the § 5 DB-parity test rebuilds.

**Checking the engine's settlement store.** `settlementStoreConformance(makeStore, { reopen })` returns
a list of named async checks, `{ name, run }`, one per store behaviour the settlement node relies on; a
failing `run` throws an `Error` naming the check and what differed. It makes one call at a time, so the
`SettlementStore` rules for overlapping calls (a read during a write sees no torn value) are left to the
implementation. It takes no test-runner API, so any runner loops over it. `makeStore` must open a fresh,
**empty** store on every call (each check calls it once; cleanup between checks is the caller's);
`reopen` must open a **new** handle on the same backing data — a restart — and enables the `restart:`
checks, which the engine needs for takeover (§ 3). In jest
(`EngineSettlementStore` and `createEmptyTestDatabase` stand for the engine's own):

```ts
import { settlementStoreConformance } from 'tallynet/testing'

describe('EngineSettlementStore conformance', () => {
	const checks = settlementStoreConformance(
		async () => EngineSettlementStore.open(await createEmptyTestDatabase()),
		{ reopen: (store) => EngineSettlementStore.open(store.database) },
	)
	for (const check of checks) {
		it(check.name, check.run)
	}
})
```

The contracts most easily broken by a database mapping:

- **Fact row key at least `factId(fact) + '|' + fact.key`.** A coarser key — `(transaction, signer,
  kind)`, or `factId` alone — silently collapses both faces of an equivocating signer, one partner's
  confirmations of two statements, or one statement signed under both key classes.
- **Facts read back in merged order.** `getFacts` returns exactly the array last saved; a store that
  upserts the missing rows must read them back in `mergeProofFacts` order (e.g. `mergeProofFacts(rows,
  [])` on read), never in row-id order.
- **Peer delivery is last-writer-wins; release is first-writer-wins.** A later, smaller delivery
  replaces a larger one, but a second `setReleased` never replaces the recorded effect — a conditional
  insert (`on conflict do nothing`) is the natural `setReleased`.
- **Omit, never `undefined`.** A nullable column comes back as an absent field (`signerKey`, `names`,
  `tally`, `slot`, `confirms`, `physical`, …), not as one set to `undefined`.
- **Everything round-trips byte-for-byte** (canonical DAG-CBOR): the node byte-compares every later
  delivery's lift core against the stored one, so a lossy column (a `''` stored as null, a `[2, 3]`
  pair flattened) drops every delivery for the lift.

**The reference host — the worked example the engine copies.** `src/reference-host/` in TallyNet's
repository is a whole host built from this guide and the shipped types alone, the way the engine
builds one. It imports TallyNet by package name only and is excluded from `dist/`; copy it, do not
import it. One member host per person, each with every § 3 port wired: per-lift key custody behind
`selfIn` and two `FactSigner`s, one for the node (routine keys only) and one a person confirms high
steps with (`key-vault.ts`, `fact-signers.ts`), the person's own keys — long-lived, one or more per
person, minted at device setup and used whatever member key a lift gives the node — kept apart from the
node's per-lift vault (`person-keyring.ts`), each tally recording the person keys both its partners
registered on it (`tally-graph.ts`), and a `personKeys` port answered from that record on the tally the
link nonce names (`device-lifecycle.ts`); an ed25519 `Verifier` over the crypto plugin (`verifier.ts`);
a `resource` hold that records every `promise` and `release` and checks they balance per tally
(`recording-hold.ts`); and an in-process transport that carries every fact delivery and route-search
query as canonical DAG-CBOR with per-hop latency on one `VirtualClock` (`transport.ts`,
`discovery-wire.ts`). Route discovery shares each host's key vault (`discovery-host.ts`, `tally-graph.ts`),
and the originator's discover → choose plan → `start` flow, with the payee's invoice that comes first, is
`lift-flow.ts`. The person's confirm flow for a
`human: true` step — § 6's enumerate, build, sign, ingest — is `person-step.ts`; the per-lift lock a
takeover moves between devices is `lift-lock.ts`. A crash-and-restart or a hand-over wires a fresh host
over the state the old one left; `addDevice` wires a second live device beside a person's current one
over that same state, and `moveLift` moves one lift between the two (`reference-network.ts`,
`device-lifecycle.ts`, `member-host.ts`); `instance-clock.ts` counts each node instance's timers so a
scenario can prove a disposed node left none armed, and a stood-down lift dropped its own. In every
scenario each live device reads `liftStatus` / `attentionState` / `attentionEvents` for its person's
per-lift key after every hop the way an app screen would (`lift-watch.ts`), and the shared after-checks
— phases never going back, holds balanced, the expected signatures and log lines — are
`scenario-checks.ts`:

- `scenarios.test.ts` — payee-decides: a payment out (A → B → C → D), a circular lift (A → B → C → A),
  and an `abort` of each.
- `ladder.test.ts` — escalation ladder: the seal path; the human step (the payee waits, a person
  convenes, a majority abandons); a proposal missing `abandonNeed`; a still-pending human step
  re-offered once after a restart.
- `timed-release.test.ts` — repairable release: the payee never decides, each receiver releases on its
  deadline and the payee's own tally stays held; a late commit revives the released tallies.
- `restart.test.ts` — a crash mid-lift: a deadline crossed while down is signed at restart, a giver that
  missed pushes catches up by pulling, and no money step runs twice.
- `takeover.test.ts` — the payee hands a waiting lift to a second device, which votes under the same
  key; nothing is lost or done twice. And per lift: with two lifts waiting, the payee moves one to a
  second live device over the same store while the other stays on the first; each device acts only in
  its own lift, and nothing is signed twice.

Only the store (`MemorySettlementStore`) and the transport are stand-ins the engine replaces with its
own.

**Worked examples for the settlement layer alone** are the e2e suites in
`src/settlement/settlement.e2e.test.ts`: real ed25519 keys and signatures,
real session codes, the production ingest/merge/push/advance/release/recovery machinery, driven over a
small peers-map transport on ONE shared `VirtualClock` so pushes carry per-link latency and genuinely
interleave. They cover the happy-path commit, the void path, the deadline void, order-independence
(permuted ingest on fresh nodes), a circular lift, recovery liveness via pull, the no-driver relay,
and one end-to-end settlement per production driver (payee-decides / escalation-ladder /
repairable-release, each with non-default `ruleSetValues`). To stand up a simulated lift an app layer
can run against, copy that harness pattern: build a `LiftRef` with `mintRecord`-shaped topology, one
`SettlementNode` per member with a `MemorySettlementStore`, a peers-map `updateFacts` that delivers
through `clock.setTimer`, and read state back through `node.liftContext` + the § 6 status functions —
or start from the reference host above, which does all of that with real route discovery in front.

> NOTE: `InMemoryNetwork` wires discovery + the legacy consensus engine only — it has **no**
> `SettlementNode` plumbing — and `tallynet/testing` exports no ready-made settleable `LiftContext` or
> settlement-network builder. The settlement suites share one harness, `src/settlement/test-harness.ts`
> (a keyring of fake ed25519 identities, a fact signer, the `liftRefFor` lift-core builder and
> `buildNet`, a small network of settlement nodes on one `VirtualClock`), but it is **not shipped**: it
> depends on the dev-only `@noble/curves`, and its `test-*.ts` name keeps it out of `dist/`. Copy from it
> or from the e2e file; it is not an importable kit.
>
> A host that keeps `InMemoryNetwork` for discovery in front of its own settlement nodes meets one more
> difference: its plans key every member by node name (each node's `FindResult.self.member.address` is
> `{ key: name }`), not by the per-lift member key § 3 requires by discovery time. A host whose nodes each hold one
> static member key translates every member key and `dependsOn` nominee from name to key before `start`,
> which is equivalent, since a static key is stable for every lift; path nonces need no translation.

## § 9 Platform notes

TallyNet must run unchanged in the browser, Node, React Native and NativeScript. The constraints are
enforced, not aspirational:

- **No Node built-ins.** `src/no-node-globals.test.ts` greps every source file: no `Buffer` usage
  (use `Uint8Array`), no `require`, no `node:` or bare built-in imports (`crypto`, `fs`, …). The
  platform-neutral build (`tsconfig.build.json`, `types: []`) refuses `Buffer` at compile time too.
  The Web Crypto *global* (`crypto.getRandomValues`) is allowed — it is not an import.
- **Injected time and randomness.** The same guard forbids `Date.now`, `setTimeout`/`setInterval` and
  `Math.random` everywhere except `src/clock.ts` (which implements the real `Clock`). All time flows
  through the host's `Clock` port, all randomness through a `RandomSource` — which is also why every
  behaviour is deterministic under `VirtualClock`/`SeededRandom` (§ 8).
- **DAG-CBOR encodability on the wire.** Everything that travels (`FactDelivery`, `ChitProof`,
  `LiftRef`, rule-set documents, parameter values) round-trips through the canonical DAG-CBOR
  `canonicalEncode`: no `undefined` (omit the field instead), no `Date`, no
  functions; amounts ride as strings; `bigint` is fine. A host-side shape that violates this throws at
  encode time, not silently. TallyNet ships no decoder: a transport decodes what arrives with
  `@ipld/dag-cbor`'s `decode` (already a TallyNet runtime dependency), as the reference host does.
- **Checked at build.** `yarn build` ends with `check:dist` (`scripts/dist-check/`): a stand-in consumer
  imports every host-facing name by package name and type-checks it against the emitted `.d.ts` with no
  DOM or Node lib and `skipLibCheck: false`; Node then loads the three entries; and esbuild bundles them
  for the browser (no Node built-in may be reached) and for a neutral target (only the edge below).
- **One upstream Node import: multiformats' `sha2.js`.** `@optimystic/quereus-plugin-crypto` →
  `uint8arrays` → `multiformats/dist/src/basics.js` loads `hashes/sha2.js`, which imports `node:crypto`
  unless the bundler resolves multiformats' `browser` condition (→ `sha2-browser.js`). Node and browser
  bundlers resolve it fine. A bundler resolving neither — e.g. React Native's Metro on iOS/Android, which
  uses the `react-native`/`import` conditions — picks the Node file; that host aliases
  `multiformats/hashes/sha2` (and `multiformats/dist/src/hashes/sha2.js`) to `sha2-browser.js`, or adds
  `browser` to its condition names. The import is reached only at load time: TallyNet never calls
  multiformats' `sha256` (TallyNet and the crypto plugin hash with `@noble/hashes`; `uint8arrays` reads
  only the bases from `basics.js`), so the alias changes no bytes. NOTE (tripwire): verify on the first
  React Native / NativeScript target.
