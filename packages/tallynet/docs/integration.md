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
 rule set + values,              on each tally)                `vote.void`)                │
 acceptance checks)                                                                        │
                                                                              ship signal holds
      phase:                        phase:              phase:       phase:   (or none declared)
      'forming'                     'promised'          'deciding'   'decided'      │
                                                                                    ▼
                                                                              phase: 'settled'
                                                                              (values release,
                                                                               tallies settle)
```

The five phases are exactly `LiftPhase` (§ 6):

| phase | holds when |
|---|---|
| `forming` | not every participant has signed an (unbound) `promise` yet |
| `promised` | every participant has promised; no vote face seen, no outcome |
| `deciding` | outcome still `null`, but a `vote.commit`/`vote.void` fact is present |
| `decided` | `liftOutcome(ctx) !== null`, but the rule set's declared `ship` signal does not hold yet |
| `settled` | outcome decided AND the ship signal holds — or the rule set declares no `ship`, in which case deciding **is** settling |

Under the three shortlisted (driver-backed) rule sets the same spine specializes:

- **`payeeDecidesRuleSet`** (label `payee-decides`, catalog `payee-decides.md`) — once every
  participant has promised, the payee's single `vote.commit`/`vote.void` decides. No `ship` signal is
  declared, so the phase jumps `deciding` → `settled` the moment the vote lands. No human steps. The
  documented known flaw is carried, not fixed: a silent payee stalls everyone (no autonomous cancel).
- **`escalationLadderRuleSet`** (label `seal-ladder`, catalog `escalation-ladder.md`) — payee-decides
  plus a third signed phase and human rungs. After the decision each participant signs a routine
  `seal`; the complete `all(seal, participant)` is the declared **ship signal**, so the lift sits in
  `decided` until the last seal, then reads `settled`. Above that sit the **human escalation rungs**
  (`convene`, `abandon`, `abandon(e)`): each is a `key: 'high', human: true` licence — offered to a
  person (§ 3 signer, § 6 actions), never auto-signed, with no clock (live iff people act).
- **`repairableReleaseRuleSet`** (label `repairable-release`, catalog `repairable-release.md`) — the
  timed-release design under the REPAIR ranking. Each receiver may sign `release(e)` on a stepped
  deadline (`expiry + grace + step × position(e)`), voiding its tally if the lift never commits; a
  late commit proof authorises `reassert(e)`, which **outranks** the earlier release and revives the
  tally's value. No `ship` declared. This is the one shortlist rule set whose driver arms real timers.

A lift that goes quiet mid-lifecycle is the settlement module's whole purpose: the recovery loop
(§ 3, `SettlementNode`) keeps pulling, advancing and pushing until the lift settles or the give-up
ceiling passes, and the rule set — not TallyNet — says how quiet ends (deadline void, human rung,
timed release).

The originator does not hand-build that first `promise`: it calls **`SettlementNode.start(args)`**
(`src/settlement/node.ts`) with the one chosen discovery `Plan` and its `UniQuery` (`discover` returns both). `start` mints the
transaction code, folds the plan into the lift core via `mintRecord`, re-runs the route-aware value check
(§ 7), signs the originator's own `promise`, and seeds it through `ingest` — so the whole originator flow
is **discover → choose plan → `start`**, the settlement counterpart of the legacy `TrxParticipant.proceed`.
Every refusal (no driver for the rule set, an unresolvable rule-set document, a route-illegal value set,
this node not being a member, or no routine signing key) throws **before anything is stored or signed**.

**Withdrawing a started lift — `SettlementNode.abort(transactionCode)`.** The originator can withdraw a
lift it started *only where the rule set licenses it*, through the rule set's own machinery — **not** by
refusing. The originator already signed its `promise` at `start`, so a later `refuse` (the opposite face
of the same signature) would equivocate; `abort` instead signs the payer's `vote.void`, and only when that
vote would actually take effect. `abort` never throws and returns one `AbortResult`:

| result | meaning |
|---|---|
| `aborted` | we signed an effective withdrawal vote; the lift is heading to void (its tallies release as failures) |
| `no-withdrawal` | the rule set gives the originator no autonomous way to withdraw after promising |
| `already-decided` | the outcome is already settled (commit or void) — too late |
| `already-aborted` | our withdrawal vote is already in the set (idempotent no-op) |
| `not-originator` | we are not the payer of this lift (or relay-only) |
| `unknown` | we never saw this transaction |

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
**payer** ⟺ that tally's `TallyRef.giver === ctx.payer`. The engine/tally-level rule that a linear lift's
first tally partner demands the payer's high-key pledge (a circular lift's node key suffices) is therefore
engine work over these reads — TallyNet needs no `status.ts` change to expose it.

## § 3 Ports the host supplies

The engine stands up one `SettlementNode` per node (exported from the package root) and supplies the ports in `SettlementNodeConfig`. Mandatory first:

| port | contract |
|---|---|
| `selfIn: (liftRef) => Promise<Address \| undefined>` | **async** host port: which member is THIS node in the given lift? Returns the member's `Address` (its base64url key identifies it in `liftRef.topology.members`), or `undefined` when this node is not a member — then the node is **relay-only** (verifies, merges, forwards, but signs nothing and holds no value). Resolved per lift, never cached across lifts, so one always-on node acts under a **different member key in every lift it serves**. Must answer **stably for a lift's lifetime** (the host holds a per-lift lock — see *Per-lift identity and key custody* below). |
| `nodeId: string` | this node's own stable instrumentation id for traces and logs — **not** its per-lift member key (that varies per lift via `selfIn`). A relay-only node with no member key still has a trace id. |
| `signer: FactSigner` | **async**; signs the correct preimage for a fact under a key class and returns the `ProofFact` — or `undefined` when we hold no such key (e.g. an uncustodied high key). **Never throws**; the node then drops the step cleanly and holds no value. A host custodying many per-lift keys selects **which** member key to sign with from `fact.signer` (the per-lift identity `selfIn` resolved, which the driver set on the fact) together with the `keyClass` — there is no separate signer argument. Key custody (hardware signer, keychain, person-held high key) all sit behind this one seam. |
| `verifier: Verifier` | sync or async (every call site awaits it); returns a boolean — a malformed key/signature is a **failed check, never a throw**. |
| `store: SettlementStore` | **async** durable persistence: lift core, fact set, per-peer deliveries, per-tally release decisions. `listLifts()` enumerates every stored lift's `transactionCode` (open or settled) so the host can resume them at start-up — see the start-up duty below. The node does **not** catch store errors — a throwing store propagates out of `ingest`/`advance`, so reliability (or retry) is the host's. The engine's own store must pass `settlementStoreConformance` (from `tallynet/testing`, with `reopen`) — the checks for every store behaviour the node relies on (§ 8). `MemorySettlementStore` (from `tallynet/testing`) is the in-memory reference for tests and simulation — not a production store: it is not durable, so after a restart `resume()` has nothing to resume. |
| `updateFacts: UpdateFactsFunc` | **async** transport push: send a `FactDelivery` to a member. May reject — a failed push is logged and traced (`facts-pushed`, `ok: false`), **not retried in-band**; the recovery loop's forced re-push is the retry. |
| `clock: Clock` | all time and timers: `now()`, `setTimer`, `clearTimer`. Inject `realClock` in production, `VirtualClock` (§ 8) in tests. TallyNet never reads `Date.now` or `setTimeout` itself (§ 9). |
| `registry: DriverRegistry` | the CID→`Driver` map (`MapDriverRegistry`); a missing driver is the **clean refusal**: the node still verifies, merges and relays that lift's facts but signs nothing and holds no value (trace `driver-missing`). |
| `resolver: RuleSetResolver` | sync, pure: CID → rule-set document, or `undefined`. `catalogResolver()` covers the bundled catalog; the engine supplies its own for anything beyond it. |

Optional, with defaults:

| port | default | contract |
|---|---|---|
| `fetchFacts?: FetchFactsFunc` | holds nothing | **async** transport pull: a peer's current delivery for a `transactionCode`. A throw is logged + traced and that peer skipped. Without it the recovery loop cannot pull, only re-push. |
| `resource?: TrxParticipantResource` | every gate passes; hooks no-op | the **value-holding** port: `acceptsProposal`/`shouldPromise`/`promise` gate the consensus-face promise, `shouldCommit` gates a `vote.commit`, and the per-tally `release(ctx & { success })` moves or voids real value. All async. A throwing gate is a refusal (logged); a throwing `release` is logged and **retried on the next advance** — the release lock is only written after the hook succeeds. The `promise` hold is the **pending chit** — the money set aside for the pending window (MyCHIPs' term; Taleus's `PendingLift` pledge row). **Every party gets `promise` before `release`, the originator included:** the originator's own hold is placed when it *starts* the lift (`start` runs its promise through this same gate — on a payment-out that hold IS the money leaving), every other party's when the driver proposes its promise in `advance`. So a host can rely on `release` always balancing a prior `promise` for the same tally: a member whose promise gate refused holds nothing and gets no `release` (its tallies still lock), and once any of its tallies has locked, a later promise is refused. |
| `signer.highPublicKey?(liftRef, member)` | custodies no high key | **async**, the optional second method on the `signer` port: our high PUBLIC key for a member position we custody (only the public half — the private half stays host-side, possibly person-held, and never touches the node). The node calls it when signing its own `promise` under a rule set with any `key: high` licence, to co-emit the routine-signed `high-key` **pledge** naming the key. The pledge diffuses with the promise, and every node resolves OTHER members' high keys **from the stored pledges** — never from a port. Without a custodied high key under such a rule set, `start` refuses to originate and `advance` skips the promise, so the node never holds value it could not settle. A member whose high key has no resolvable pledge yields `high-key-unresolved` on its high facts — dropped + traced, never a guess — and conflicting pledges stay unresolved and are traced (`high-key-conflict`), never silently picked between. |
| `trace?: TraceSink` | no-op | sync event sink (§ 7 lists the app-relevant events). Wrapped in `safeTraceSink`, so a throwing sink can never break settlement. |
| `log?: Logger` | no-op | drops, refusals, push failures. |
| `nodeParams?` | `{}` | this node's own `node`-scoped parameter values, overlaid on the lift's signed `ruleSetValues` when building a `LiftContext` (node values are node-local, never signed). |
| `payload?` | `null` | our payload on the synthesized record the driver/resource hooks see; the record digest never binds it. |
| `sessionCodes?`, `skewGraceMs?`, `minPromiseMarginMs?`, `recoveryBaseMs?`, `recoveryMaxMs?`, `recoveryGiveupMs?` | library defaults | code expiry validation and the recovery loop's timing knobs. |

**Idempotence and ordering.** `ingest` is convergent: the fact set merges commutatively,
associatively, idempotently, so re-delivering a delivery (or delivering in any order) converges every
node on the same state. A forged fact is dropped on ingest, never stored. The one ordering duty is the
host's: **serialize deliveries per `transactionCode`** — ingest reads, merges, then saves across
`await` points, exactly as the consensus participant does. Per-tally release is locked
first-writer-wins; a fact arriving after the lock (the late veto) can never flip the stored decision —
a disagreeing fresh reading is traced once as `tally-release-conflict`.

**Start-up and shutdown.** A settlement node's timers live only in memory, so a process that restarts
must re-activate the lifts it had in flight — otherwise a timed release never fires and the recovery
loop stays dead for every open lift. The host calls `node.resume()` **once at start-up**, after the
ports (store, clock, transport) are wired and **before** inbound deliveries are dispatched to `ingest`
(resume iterates stored lifts sequentially and must not race a live per-`transactionCode` delivery —
the same per-`transactionCode` serialization duty above). It re-runs the advance loop for every stored
lift, which re-arms the driver timers and the recovery loop; a deadline that already passed during
downtime is signed promptly by that advance pass, a future one is re-armed. It is idempotent (calling
it twice arms nothing twice) and a finished lift is a clean no-op. `node.dispose()` is the
clean-shutdown counterpart: it cancels every armed timer so a host stopping a node leaves nothing
holding the event loop open (a crash needs no call — its in-memory timers vanish with the process).

**Per-lift identity and key custody.** `selfIn` + `nodeId` split a node's identity in two: a stable
instrumentation id (`nodeId`) and a per-lift member identity resolved fresh each lift (`selfIn`). This
lets one always-on settlement service act for many members — a different member key per lift — and is
what makes *takeover* (a second device finishing a lift a first device started) possible. Three duties
fall on the host that TallyNet does not police:

- **Per-lift keys are the host's to mint, store and destroy, behind `FactSigner`.** The node never
  holds a key; it asks the signer to sign under the member `fact.signer` names (the identity `selfIn`
  resolved) at a given `keyClass`. Whether that key is a hardware signer, a keychain entry, or a
  short-lived per-lift key the host mints at promise time and destroys at settlement, is entirely the
  host's — the node sees only "signed" or "no such key" (`undefined`).
- **A per-lift lock, so only one active node per (lift, member) at a time.** `selfIn` must answer
  stably for a lift's lifetime, and `ingest`/`advance`/recovery assume a single serialized writer per
  `transactionCode` (the ordering duty below). The host enforces this with a per-lift lock. **Takeover
  is: acquire the lock, open the SAME store the previous node used, and call `resume()`** — the fresh
  node re-activates the stored lift under the same member identity and re-arms its timers. (The
  settlement e2e suite's `restart`/takeover cases model exactly this over one shared store.)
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
  kind, keyClass, tally, slotField, extends, arcRoot, highKey ]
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
- `highKey` — the named high **public** key (base64url) a `high-key` carrier fact pledges, bound so the pledge
  is signed and cannot be swapped after signing; `''` (empty string, TEXT) on every other fact kind (which
  carry no `highKey`). The 12th and last field. A schema that reads a chit row's `highKey` binds it as a
  disclosed TEXT column (Approach A, like the record's roots); no CHECK recomputes it, so no plugin work.

The signer is NOT in the preimage: `verify()` uses the signer's key, and the engine checks the signing key
against the claimed signer separately (see the read-outs below).

### The chit-digest DB-parity test the consumer must add

`recordDigest` byte-parity against a real Quereus database is already gated by
`packages/taleus-core/src/lift/digest-parity.test.ts` (the 12-field record preimage). The consumer must add a
**sibling** test for the chit-fact preimage — the same gate for chits:

- Mirror `digest-parity.test.ts`: register the crypto plugin on a real `Database`, then for each fixture
  rebuild the digest through SQL and assert equality.
- Import the frozen golden vectors from this package —
  `import { chitDigestFixtures, consensusFaceFixtures } from 'tallynet/testing'` — and for each fixture rebuild `expectedDigest` by calling the
  database `digest(...)` over the **same field list above**: `slotField` bound as an INTEGER (sentinel `-1`),
  every other field as TEXT, and `valuesRoot` recomputed with the same `set_commit` cast-to-text convention
  the record parity test already pins (`dbValuesRoot`). Assert the database digest equals `expectedDigest`.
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

`chitProofAuthentic` takes `resolveKey(member, keyClass) → base64url key | undefined`, the one seam between
this generic check and the engine's knowledge of the lift:

- **routine** facts resolve to the member's node (topology) key — the key at that member's topology
  `address`.
- **high** facts resolve to the key the signer's **promise named**: the companion routine-signed
  `high-key` pledge fact the signer's node co-emitted with the promise (`highKey: <key>`), carried in
  the fact set itself. Exactly one distinct pledged key resolves; none reads `high-key-unresolved` and
  conflicting pledges stay unresolved (traced `high-key-conflict`) — dropped, never a guess.

Returning `undefined` is a clean "no such key": the fact is not authentic, attributed to its signer.
(The `SettlementNode` builds its own `resolveKey` from topology + the stored `high-key` pledges, § 3;
the schema-side check supplies the same resolution from stored columns.)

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

The app-facing read-out, exported from the root barrel and from the `tallynet/ruleset` subpath. Everything here is **pure and synchronous**: a function of an
already-built `LiftContext` (the engine gets one from `SettlementNode.liftContext(transactionCode)`,
which returns `undefined` for an unseen lift — guard that upstream) plus a member key (the base64url
topology key, exactly as facts' `signer` uses it). A member that is neither a participant nor a
referee gets a clean empty status — never a throw. This is what the engine's lift API and the
`taleus-model` surface are built from.

**`liftStatus(ctx, member) → LiftStatus`:**

| field | what it is |
|---|---|
| `phase` | the one-word `LiftPhase` headline (§ 2). |
| `outcome`, `tie` | `liftOutcome(ctx)` (`null` while undecided); `tie` when several outcomes held and `order` did not resolve them. |
| `alarms` | `alarms(ctx)` unfiltered — every contradiction the fact set raises. |
| `tallies` | the MEMBER's own tallies, position-sorted `TallyPosition[]`: the evaluator's `effect` and `finality` passed through unchanged, plus the member-facing `disposition` — `set-aside` (the member promised and the tally's effect is still `pending`: value reserved), `uneven` (a real balance shift stands), `pending`, `cleared`, `void`. Amounts are **not** here (§ 1): the engine attaches them by `tally` id. |
| `ship` | this member's `ShipState`: `safe` / `not-yet` / `failed` / `n/a` — "is it safe to act on the outside world". |
| `canFinish` | `canFinishByItself(ctx)` — lift-wide: can machines alone still finish it? |
| `actions` | this member's `LiftAction[]` — see below. |
| `roster`, `silent` | every participant and referee (`LiftMember`: roles, seat = hops from payee, `heardFrom`), and the members not yet heard from. |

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
// ... person picks one of status.actions (or the engine auto-runs a human:false one) ...
const fact = toSignedFact(action, me)               // pure: builds the SignedFact, signs nothing
const pf = await signer.sign(liftRef, fact, action.key) // the host's FactSigner (§ 3)
if (pf) await node.ingest({ liftRef, facts: [pf] })  // merge + push; undefined ⇒ key not custodied
```

A `key: 'high'` action routes through the same call — `toSignedFact` still builds the fact, and the
host's key-custody layer behind `FactSigner` decides whether a high key is available (`undefined` is
the clean "we don't hold it"). The settlement node itself never auto-signs a `human: true` step,
however many keys it holds; it surfaces the step once (trace `human-step-offered`) and waits for this
flow.

**A rule set that offers no human actions** degrades cleanly: a member with nothing signable gets an
empty `actions` list (and a non-member always does); under a rule set with no `human: true` licence
(e.g. payee-decides) every enumerated action is machine-signable, no member ever reads a
`'human-step'` attention reason, and the lift runs promised → settled with the attention signal quiet
throughout (`status.test.ts` "a rule set with no human steps is never stuck on a person"). An app
needs no special case — render the empty list, show the phase.

**Attention — the inbox signal.** `attentionState(ctx, member) → AttentionState` is the idempotent
reading: `needsAttention` is true when a human step waits on THIS member or an alarm touches the lift;
`reasons` is the subset of `'human-step' | 'alarm' | 'stalled'` that holds, where `'stalled'` (outcome
null, machines alone cannot finish, and the waiting human step is someone ELSE's) is informational and
never sets `needsAttention` by itself; plus `settled` and `outcome`. For notification delivery,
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

- **High-key custody → checking the NAMED key against the person.** *What:* the promise→high-key
  binding is **built in TallyNet** (`rule-language.md` rule 16): a node signing its own `promise` under
  a `key: high` rule set co-emits a routine-signed `high-key` pledge naming its person-held high key
  (`FactSigner.highPublicKey`, § 3), every node resolves other members' high keys from the stored
  pledges, and a high-keyed fact (the ladder's `convene`/`abandon`, any `key: 'high'` licence) verifies
  against the pledged key or drops attributed. What TallyNet guarantees is only that the member **named**
  that key with its routine signature — it cannot know whether the named key is really the person's.
  Two engine-side pieces remain: **(a)** the tally schema recomputes the chit-fact preimage at
  chit-append time from the 12 bound fields (`chitFactDigest` — now including the
  pledge's `highKey`) so a stored proof's signatures re-verify from columns alone; **(b)** each tally's
  partners check the NAMED key against the keys the tally itself declares for the person (the tally's
  person-class keys) before treating a pledge as the person's — a member naming a key nobody recognises
  is a dispute for people, not a protocol failure. *Why:* the high private key must stay person-held;
  the lift carries proof of naming, the tally carries who the person is. *API:* `FactSigner.highPublicKey`
  (§ 3) on the custody side; the stored `high-key` facts on the checking side.
  *Test:* `src/settlement/node.test.ts` (ingest verification gates), `drivers/escalation-ladder.test.ts`
  and the e2e high-fact suites prove the TallyNet half; (a) extends `taleus-core`'s digest-parity tests,
  (b) is engine validation against tally state.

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
  node holds no driver for the lift's rule set and is relay-only). *Why:* the drivers' human rungs are
  dead weight unless a person actually sees the offered step, and a release conflict must reach a
  human, not a log file. *API:* `SettlementNodeConfig.trace` (a `TraceSink`) for the
  event stream; `liftStatus`/`attentionState`/`attentionEvents` (§ 6) for the pull-side read-out the
  screens render. *Test:* drive a ladder lift to a human rung
  in the harness and assert the app surface shows the offered step exactly once; force a late veto and
  assert the conflict reaches the surface. The worked example of the once-only human offer is the
  escalation-ladder (rule set B) happy-path case in `src/settlement/settlement.e2e.test.ts`, which
  settles by sealing yet still surfaces `convene` exactly once per node without ever auto-signing it.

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
  count) would slip through. *API:* `validateValues` + `ConstraintRoute`. *Test:* a ladder whose `size(participant)` constraint holds for the
  chosen route passes the pre-promise check; one whose value fails for that route (too few participants
  for `abandonNeed`) is rejected before any promise. *Now built (originator path):* this check runs inside
  `SettlementNode.start` — it derives the `ConstraintRoute` from the minted topology (`routeLength` = link
  count, `roleSizes.participant` = the participant count) and refuses before signing the originator's
  promise, so a deferred route constraint can never be skipped by the originator.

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
failing `run` throws an `Error` naming the check and what differed. It takes no test-runner API, so any
runner loops over it. `makeStore` must open a fresh, **empty** store on every call (each check calls it
once; cleanup between checks is the caller's); `reopen` must open a **new** handle on the same backing
data — a restart — and enables the `restart:` checks, which the engine needs for takeover (§ 3). In jest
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
  kind)`, or `factId` alone — silently collapses both faces of an equivocating signer, two `high-key`
  pledges naming different keys, or one statement signed under both key classes.
- **Facts read back in merged order.** `getFacts` returns exactly the array last saved; a store that
  upserts the missing rows must read them back in `mergeProofFacts` order (e.g. `mergeProofFacts(rows,
  [])` on read), never in row-id order.
- **Peer delivery is last-writer-wins; release is first-writer-wins.** A later, smaller delivery
  replaces a larger one, but a second `setReleased` never replaces the recorded effect — a conditional
  insert (`on conflict do nothing`) is the natural `setReleased`.
- **Omit, never `undefined`.** A nullable column comes back as an absent field (`signerKey`, `names`,
  `tally`, `slot`, `highKey`, `physical`, …), not as one set to `undefined`.
- **Everything round-trips byte-for-byte** (canonical DAG-CBOR): the node byte-compares every later
  delivery's lift core against the stored one, so a lossy column (a `''` stored as null, a `[2, 3]`
  pair flattened) drops every delivery for the lift.

**The reference host — the worked example the engine copies.** `src/reference-host/` in TallyNet's
repository is a whole host built from this guide and the shipped types alone, the way the engine
builds one. It imports TallyNet by package name only and is excluded from `dist/`; copy it, do not
import it. One member host per person, each with every § 3 port wired: per-lift key custody behind
`selfIn` and two `FactSigner`s, one for the node (routine keys only) and one a person confirms high
steps with (`key-vault.ts`, `fact-signers.ts`); an ed25519 `Verifier` over the crypto plugin
(`verifier.ts`); the per-`transactionCode` ordering queue (`per-code-queue.ts`); a `resource` hold
that records every `promise` and `release` and checks they balance per tally (`recording-hold.ts`);
and an in-process transport that carries every fact delivery and route-search query as canonical
DAG-CBOR with per-hop latency on one `VirtualClock` (`transport.ts`, `discovery-wire.ts`). Route
discovery shares each host's key vault (`discovery-host.ts`, `tally-graph.ts`), and the originator's
discover → choose plan → `start` flow, with the payee's invoice that comes first, is `lift-flow.ts`.
`scenarios.test.ts` runs a payment out (A → B → C → D), a circular lift (A → B → C → A), and an
`abort` of each under payee-decides, every member reading `liftStatus` / `attentionState` /
`attentionEvents` for its own per-lift key after every hop the way an app screen would
(`lift-watch.ts`). Only the store (`MemorySettlementStore`) and the transport are stand-ins the engine
replaces with its own.

**Worked examples for the settlement layer alone** are the e2e suites in
`src/settlement/settlement.e2e.test.ts` (ticket 13.8621 + 13.866): real ed25519 keys and signatures,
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
  encode time, not silently.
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
