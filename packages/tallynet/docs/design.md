# TallyNet design

TallyNet is a family of **lift algorithms** for tally networks — rule sets and their evaluator, the drivers that sign what a rule set asks, the status a screen shows, the digests and signature preimages — and the **route-search rules** each party applies, all behind ports a host binds to its own medium. Taleus is the first host: its medium is the tally strands, so every lift step is a record two partners share, never a message (`docs/architecture.md` § *Lifts and TallyNet*). Other tally applications (e.g. a future MyCHIPs) can host it too. It began as a port of [ChipNet](https://github.com/gotchoices/ChipNet), assessed in [chipnet-review.md](chipnet-review.md), extended for tallies kept in different units of account.

Status and the order of remaining work: [STATUS.md](STATUS.md). How a host binds the ports: [integration.md](integration.md).

Read first: [`docs/architecture.md`](../../../docs/architecture.md) § *Denominations and Exchange* and § *Lifts and TallyNet*, and [`docs/denominations.md`](../../../docs/denominations.md). Those sections are the system-level design this package serves.

## Scope and boundaries

Three layers. Each depends only on the one above it.

| Layer | Package | Knows about |
|---|---|---|
| **Algorithms** | `packages/tallynet` (this package) | Members, links, nonces, plans, lift cores, signed facts, rule sets; the search's steps from every end; one settlement step at a time (`runStep`). Generic over link terms and payload. Its optional **standard terms** (`tallynet/terms`) give an `L` term a meaning: an amount in a unit, conversion at a party's own rate, MyCHIPs fees, the out-and-back checks. **No** tallies, Quereus, libp2p or Sereus. |
| **Taleus lift host** | `packages/taleus-core/src/lifts/`, `schema/` | The tally rows a lift records and who may sign them (agents); reading what the terms need from Taleus's data: units from tally contracts, room and rates from trading variables and balances, rates from signed prices; invoices; the binding of TallyNet's ports to tallies, keys and cadre tasks. |
| **Live wiring** | `packages/taleus-sereus`, `packages/taleus-node` | Running the party's lift work as cadre tasks over its tally strands, the always-on service. |

Rules that keep it that way:
- `tallynet` does **not** import `taleus-core`. It declares the small ports it needs (hash, sign, verify, random, clock, store, carry a delivery); `taleus-core`'s `CryptoProvider` satisfies the crypto ones.
- Terms and payload are type parameters (`<TTerms>`, `<TPayload>`), not `unknown`. TallyNet's search and settlement never inspect them; they hand them to callbacks. `tallynet/terms` is one set of terms and hooks a host may plug in, and nothing else in TallyNet depends on it.
- **What goes where (decided).** TallyNet holds whatever two independent hosts must do alike to work together, and what a simulator needs without a host: the protocol's rules and steps, the settlement algorithms, and the standard terms. A host holds its medium and its data: where records live and who may sign them, where a party's rates, room and prices come from, its keys, and how its work is scheduled. A test: would a second host, or tallysim's fast entity, need the same code? Then it is TallyNet's.
- **The algorithm decides, the host records.** How many voters, who decides, what ends a quiet lift are the algorithm's. The host records the facts, and the recorder of a lift chit or release records with it a validity claim and the facts that prove it; the partner's engine runs the same algorithm and audits the claim. The tally schema checks shape and authority only.
- Platform-neutral: no Node `crypto`, `Buffer` or timers left running. Use `@noble/hashes` and `globalThis.crypto.getRandomValues`, as `taleus-core` does. It must run in Node, React Native, the browser, and a QuickJS sandbox.

## Package conventions

Same as the rest of the monorepo (root `AGENTS.md`, `.editorconfig`): ESM (`"type": "module"`, `.js` import specifiers, no barrel cycles), TypeScript strict, tabs, single quotes, jest + ts-jest (root devDependencies), eslint via root `eslint.config.js`. Model `package.json`/`tsconfig.json`/`jest.config.*` on `packages/taleus-core`. Package name `tallynet`, unscoped like its siblings.

Amounts and other integers that can exceed 2^53 are `bigint` in memory and **decimal strings** in anything recorded or signed. TallyNet itself only needs this where it compares or hashes terms, which it does canonically (below).

**Canonical encoding.** Two canonical encodings, for two different kinds of signed bytes — pick one per kind, never `JSON.stringify` or ChipNet's `hashDeep` (ambiguous preimages; see review, *Transaction module defects*).

**TallyNet's own internal digests** (nonces, payload-encodability checks, anything hashed for TallyNet's own bookkeeping) and everything a host records for it (lift cores, facts) are deterministic **DAG-CBOR** (`@ipld/dag-cbor` v11, on `cborg`), sha256, in `src/digest.ts`. DAG-CBOR fixes one byte sequence per value — sorted map keys (so property order is irrelevant), shortest-form integers, no indefinite-length items, and it rejects `NaN`/`Infinity`/`undefined` outright. `src/digest.ts` also pre-validates and rejects functions, symbols, and objects with a non-plain prototype (`Date`, `Map`, class instances) with a path to the offending node. One accepted consequence: DAG-CBOR encodes an integer identically whether it arrives as a `number` or a `bigint`, so `digest(1) === digest(1n)`; this is harmless because amounts cross TallyNet as decimal **strings** (bigint only in memory).

**The signed preimages are different: a framed digest plus salted set commitments, not DAG-CBOR (decided).** `recordDigest` (`src/consensus/digest.ts`) is the preimage of every consensus face (`P`/`NP`/`C`/`NC` — a promise, a refusal, a vote). It runs a flat, ordered field list through the storage stack's own framed, type-tagged `digest(...)` (`@optimystic/quereus-plugin-crypto`'s pure exports), the same primitive a Quereus query calls as `digest(...)`, so any engine, or an auditor working from stored columns, rebuilds exactly these bytes. Every other signed fact uses `chitFactDigest` on the same primitive (integration.md § 5). The two encodings never mix — DAG-CBOR never sees a signed preimage, and the framed digest never covers a nonce.

The record preimage, in order:

    [ RECORD_DIGEST_DOMAIN, kind, transactionCode, sessionCode,
      method.weighting, method.thresholdNum, method.thresholdDen, equivocationRule(method),
      ruleSet, valuesRoot(ruleSetValues), votersRoot, linksRoot ]

- **`RECORD_DIGEST_DOMAIN`** — a version tag, first field; bumping it re-keys every signature in one move.
- **`kind`** — the signature's own face (`P`/`NP`/`C`/`NC`), bound into the signed bytes: relabelling a `P` as `NP` (or `C` as `NC`) fails verification, because the verifier recomputes the preimage with the claimed kind and gets different bytes.
- **`transactionCode` + `sessionCode`** — bind the signature to this one lift; a signature valid under one `(tx, sessionCode)` fails under another, even over the same topology (replay defence).
- **`method.weighting`, `thresholdNum`, `thresholdDen`, `equivocationRule(method)`** — the consensus method, so no peer can alter how the lift settles after the fact. `equivocationRule` resolves an absent key to its default `'neither'`, so an omitted and an explicit `'neither'` hash identically.
- **`ruleSet`** — the lift rule set's CID (`docs/lift-rules.md`). Required: every lift runs under a rule set, and the rule set's `prose` field names the written contract, so no separate contract CID is bound.
- **`valuesRoot(ruleSetValues)`** — a `set_commit` over the proposer's lift- and hop-scoped parameter values for that rule set, one leaf per `(name, value)`, key-as-salt (`src/consensus/commitments.ts`).
- **`votersRoot`** — a `set_commit` over one leaf per voter key (the `V` members of the topology): `{ name: key, value: key, salt: key }`. The voter set is public and always fully disclosed, so the salt is the key itself — primitive uniformity, not privacy.
- **`linksRoot`** — a `set_commit` over one leaf per route link: `{ name: nonce, value: canonicalEdgeLeaf(terms), salt }`, where `nonce` is that link's per-session nonce (`makeNonce(sessionCode, linkId)`) and `terms` is the edge's canonical settlement-terms string (`issuer|units|date|expiry`). The per-link salt rides the lift core, minted by the originator, so a tally's partners can disclose just their own leaf against the signed root — proving their edge is in the route without exposing any other edge's terms.

**A signature binds only the immutable core (decided).** No face binds a set of other signatures, so every signature verifies the instant it arrives and an unverified one is never stored — a forged fact can never occupy a signer's slot and shadow a genuine one.

**Deadline.** No separate `deadline` field rides the preimage: a lift's lifetime is its self-expiring `transactionCode`'s own expiry (`expiresAt(transactionCode)`), and a rule set's own deadlines are expressions over its signed values.

## Route search

A search is records on tallies, driven by their arrival, never requests awaited within time budgets (architecture § *Route search*). The searcher records a query on a tally; the partner's cadre takes it up and, by its own policy, records onward queries on its other tallies, answers, or does nothing. Answers are recorded beside the queries and carried back the same way; members are added on the way back. Nothing expires on a clock: a party reads a query's age and hop count against its own policy whenever it acts.

TallyNet supplies the rules each party applies when a query or an answer reaches it, as pure steps over what that party holds, and the policy hooks those steps consult. Kept from ChipNet, with its defects fixed:

- **Edges travel only as per-session nonces** (`base64(sha256(sessionCode ‖ link))`): a party recognizes a tally it holds and learns nothing of tallies it does not.
- **Cycles are dropped**, failed candidates pruned, a duplicate query refused.
- **`maxDepth` counts hops**, and the bound is tight: an L-hop route is found at `maxDepth = L` and missed at `L − 1`, a peer-match terminus included.
- **Hop context** for negotiation (§ *Multiple denominations*), and extensible intent codes (`string`, not `'L' | 'C'`).
- **Nothing trusts peer-reported timing.**

`DiscoveryNode` (`src/discovery/`) runs the same rules request/response for a long-lived host — the reference host and tallysim — where the originator drives rounds one level deeper, each within a linear budget from its own options (`initialBudgetMs + round × perHopBudgetMs`), and each participant keeps serialisable per-session state between rounds with its in-flight requests in memory. A record-driven host has no rounds and no budgets.

**Targets and hints.** The query carries a **target** of the payee's choosing: an opaque match token, minted for one payment or static and even public, never the payee's identity. It may carry **hints** — `B`, or "the target, known to `B`", each a static ID — and it carries the **landing unit** (denomination + divisor the payment must arrive in), optionally a **landing tally**, the amount in the landing unit, an optional *same currency only* flag, the hop count and the searcher's signed time. A party learns it may answer for a target from an **answerable target** its partner recorded on their tally; a hinted party that holds none for the target drops the query. Each hop states its own edge's unit and capacity in its terms. Depth, staleness, and which tallies to search are each party's policy: a prudent party relays a hinted search toward the hinted party first and gives an unhinted one few hops.

**Searching from both ends (decided; the record steps are built, `startReverse`/`considerReverse`; the payer-to-payee message is the host's).** The searcher's end knows only the landing amount; the payee's end knows the exact amount on every tally it reaches, since amounts are worked out backward from the payee. So a search runs from both ends wherever it can. The payer and payee reach each other once, outside the tallies: the payee's invoice or payment QR carries its target and, when it chooses, a way to reach it, and the payer sends it the search's terms (session code, amount, rule set). The payee recognizes its own invoice and records a **reverse query** on its tallies, which spreads upstream, against the flow of value; each party that takes it up adds itself with its exact amounts, as on the way back. A party holding both the searcher's query and a reverse query for the same search answers the searcher with the route the reverse query carries, and the searcher's side prices the rest on the way back. A payee that cannot be reached leaves a one-ended search, as now.

**What a search leaves behind.** Every member of a lift is named by a per-lift key fixed before it starts, so an old answer cannot supply a new lift's keys; old records steer instead: a party may send a new query first, or only, along tallies whose earlier answers reached the same target, and skip those that recently found nothing.

## Settlement

### Lift design principles

Carried from the original MyCHIPs lift and ChipNet designs. Where TallyNet doesn't yet meet one, [STATUS.md](STATUS.md) names it.

0. **No global rules; each party decides.** Every rule a lift runs under is in its proposal: the algorithm (rule set) and its values, the participants' terms, an optional lift contract reference. Each party relays, joins or refuses by its own policy; the originator chooses among returned routes. Each algorithm decides who must promise and what decides; TallyNet's code enforces only verified signatures and that an algorithm cannot reach two outcomes at once. Its safety limits are per-node options too, not module globals: the equivocation-proof cap per signer, the lift-TTL ceiling (`maxTtlMs`), the promise margin. Two parties may hold different values — intended, not a bug.
1. **Participants and voters.** A **participant** is an entity whose tallies the lift moves; a **voter** is anyone whose vote the algorithm counts. Under the shortlisted rule sets the payee decides. Whether voters outside the route (**referees**) can fit at all is open: a referee shares no route tally, so it can neither record nor receive a fact there. The code names voters by member type `V`.
2. **Validating evidence can come from anywhere, and merging is idempotent.** Facts form a set merged by union; duplicates and smaller sets only add to what a party knows. A signer signing both faces of a step is equivocation; the proof of both faces is kept, and how it counts is the algorithm's.
3. **Promised means resolvable.** A promise is a conditional chit that becomes good once the facts its algorithm requires are recorded. Each tally is one shared record that **either** partner may finalise, so a participant that goes silent after promising is not needed: as long as each of its tallies has one cooperating partner holding the evidence, every chit records and the silent party finds its tallies settled when it returns. Only a tally with **both** ends silent stays pending, and the harm stays between those two (principle 5). What ends a quiet lift is the algorithm's.
4. **The originator starts the lift; linear and circular lifts share one protocol.** A search may return several routes; the originator proceeds by choosing one, recording its promise and conditional chit on its outgoing tally. A linear lift is a circular one minus the final chit back to the originator. A circular lift may cross units where the parties' policies allow it; an originator acting on its own holds to its signed prices and trading variables, as a party in the middle of a route does, and a person may start one by hand, accepting its cost. The outcome travels back hop by hop: each party carries it to the tally where it receives value.
5. **Containment.** Any node may run other software; the protocol defines only correct behaviour and what forms a binding, dispute-defensible lift. A byzantine member should hurt itself; hurting its direct tally partners is acceptable (they chose that risk); it must not hurt a remote party beyond its own tallies. Bad behaviour should be detectable, attributable from signed evidence, and contained so the responsible party can be disconnected where the damage occurred. Each party keeps the evidence it holds (equivocation proofs, false validity claims, promises left unhonoured) as a dispute file. Under algorithms with voters, the one known route to remote harm is a voter majority that equivocates or colludes, so their method should be sized so no single voter is pivotal.

### Settlement under a rule set (the drivers)

The settlement module (`src/settlement/`) settles a lift by its rule set. Each lift has a convergent fact set (merged by union; `docs/lift-rules.md` § Facts form a set), values are a pure function of that set (`src/ruleset/evaluator.ts`), and a **driver** selected by the lift's rule set CID proposes the facts this party should sign next. The node signs through the host's `FactSigner`; a driver never holds a key. A host carries each party's new facts to its route partners — on Taleus, by recording them on the tally they share, so a new fact on a watched tally is an arrival. A node with no driver for a lift's CID signs nothing and still carries facts, so capable peers are never blocked (its acceptance policy should refuse such a lift up front).

One driver exists per shortlisted rule set (`catalog/README.md`):

- **A — payee decides** (`drivers/payee-decides.ts`). The payee's signature decides; a giver signs `reverse(e)` when the payee double-signs. Nothing cancels autonomously: a silent payee stalls the lift.
- **B — seal and escalation ladder** (`drivers/escalation-ladder.ts`). Payee-decides plus a seal; a stalled lift escalates through human rungs (`convene`, `abandon`, `abandon(e)`) that need a person key registered on the tally, never the per-lift key, and count once the member's tally partner vouches for them.
- **C — repairable release** (`drivers/repairable-release.ts`). Stepped deadlines, each read on the party's own clock, release a quiet hop; a late commit's `reassert` outranks the `release`, so the release is repairable rather than final.

Every deadline in a rule set is a parameter expression. One seam evaluates them, `evalNumeric` (`src/ruleset/evaluator.ts`): the node's `after`/`before` fold uses it, and so does each driver's timer, so a deadline means the same instant everywhere. A host that keeps no node between steps turns each armed timer into the not-before time of the party's next step. An undecided lift releases only readings selected by a positive rank rule; the catch-all over an undecided lift is provisional and never locks.

**Validity claims.** The party that records a lift chit or release records with it the facts that prove it under the lift's algorithm. Its partner holds the same facts and runs the same algorithm, so it audits the claim (`chitVerdict`, `liftOutcome`) and raises an alarm with the signed evidence on a false one. This does not stop modified software from recording a false claim; it makes one detectable and attributable to its recorder.

What a host reads and does with the drivers (status, events, actions, the chit proofs and their audit) is `docs/integration.md`.

### Proposal parameters and decision points

Every rule a lift runs under rides its immutable, promise-signed core (and, so a party can refuse early, the route query):

- **Rule set** — a required `ruleSet` (the rule set document's CID) plus `ruleSetValues` (the proposer's values for its lift- and hop-scoped parameters). The rule set says who decides, what outranks what, and how a quiet lift ends (`docs/lift-rules.md`); its `prose` field names the human-readable contract. Each party accepts or refuses the rule set and the values for itself (`src/ruleset/accept.ts`, with route-dependent constraints deferred until a route exists); a party refuses a CID it does not recognise or has no driver for. This package never fetches a contract's prose.
- **Consensus method** — `{ weighting: 'distinct-voter', thresholdNum, thresholdDen, equivocation? }`, read by algorithms that count votes. A side settles when it holds a **strict majority** of total vote weight **and reaches** the threshold fraction, so commit and void are mutually exclusive for any threshold in `1/2 ≤ t ≤ 1`. Other weightings are reserved enum values validation rejects until built.
- **Lifetime** — the transaction code's expiry, sized by the query's optional `ttlMs` (clamped to the TTL ceiling). A party judges it with a promise pre-gate: it refuses to promise with less than its `minPromiseMarginMs` left.

**The decision points.** Each party accepts or refuses on its own terms, and the originator ranks what a search returns. These are **host policy**, not protocol:

- **`acceptsQuery(query)`** — at a query's arrival, accept its proposal parameters (`query.method`, `query.ruleSet`, `query.ruleSetValues`) before joining the search. `false` → the party records nothing. The search-time mirror of `acceptsProposal`. Default: accept.
- **`negotiateIntent(...)`** — what terms this party offers on one candidate tally, given the hop (§ *Multiple denominations*).
- **`negotiatePlan(plan)`** / **`annotateReturn(...)`** — on the way back, per route this party prepends itself onto: add voters it nominates, amend its own in-edge, or refuse the route by returning `undefined`. Default: identity.
- **`scorePlan(plan, query)`** — **searcher only**. Scores each satisfying route so the searcher ranks and chooses; **higher is better**, and `-Infinity`/`NaN` drops a route. Default: fewer voters, then shorter path, then first-found.
- **`acceptsProposal(ctx)`** — resource port (`TrxParticipantResource`), the **first** gate before promising: accept the lift's voter set, consensus method and rule set for this party's own participation. `false` or a throw refuses. Default: accept.

**One route per lift (v1).** A lift is minted from a **single** route (`mintRecord`). Aggregating several routes to meet one amount (a multi-path lift) is deferred to backlog `feat-tallynet-multi-path-lift`. Tradeoff: one topology, simple atomicity; no capacity aggregation across parallel routes.

### The legacy voter-majority engine

`src/consensus/` (`TrxParticipant`, `ConsensusNode`) is the first algorithm TallyNet built, a direct port of ChipNet's: one self-describing record of promise and commit signatures, pushed to reachable members and pulled from contact points (`Member.physical`) until a voter majority settles it, with a deadline timer that votes `NC` and a recovery loop with backoff. It is message-passing throughout, so it is not how Taleus runs lifts. It stays, marked `@deprecated`, until tallysim moves off it; its rules are in the TSDoc and `src/testing/consensus.test.ts`.

## Member identity and disclosure

The party authorised to act at a link of the route is whoever holds the private key the lift names there. TallyNet verifies signatures against that key and nothing else; it never asks who is behind it.

- **Each acting machine signs with its own per-lift key**, made for one lift, kept on that machine, and named in the lift's core. Lifts a party takes part in cannot be linked by a key other members see.
- **Neighbours bind the key.** A participant's tally partner learns which of the party's agents stands behind the per-lift key, over the tally they share, which the tally's own keys authenticate. That is the only place a lift key is tied to a real party.
- **The route is visible to every member:** member keys and every link's terms. Tally ids appear only as per-session nonces. No member publishes an address: facts travel only between tally partners.

## Multiple denominations

The system design is settled in `docs/architecture.md` § *Denominations and Exchange*:
- A payment is stated in the payee's denomination.
- Each intermediary that bridges two denominations converts at its own private, directional, signed **price**.
- The required amount is converted backward from the payee, `req_in = ceil(req_out · RateNum · d_in / (RateDen · d_out))`, BigInt, one ceiling per boundary; the originator absorbs the dust.
- A missing, expired or unsigned price prunes the route.
- Each edge's integer units are fixed at commit in that edge's own denomination.

What TallyNet adds to make that work:

1. **Negotiation sees the hop, not just the query.** ChipNet calls `negotiateIntent(linkIntent, queryIntents)` with the originator's terms at every hop. TallyNet passes a hop context: the inbound link's terms (the last `PlanLink` of the path so far), the candidate outbound link's terms and the query. It returns the outbound link's terms as constrained. Single-denomination behaviour is the special case where the context is ignored.
2. **Return-path annotation.** When a route travels back toward the searcher, each participant may amend its own in-edge (the link it was reached by) before prepending itself. This is where a bridging party computes `req_in` from `req_out` at its private price, and where a host charges its fees (Taleus follows MyCHIPs: the receiver's reward past its target, the giver's clutch on the whole amount), so neither the price nor the rates leave the party; only the resulting integer amounts are disclosed (`annotateReturn(plan, self, inLinkNonce) → plan | undefined`; `undefined` drops the route).
3. **Satisfaction is pluggable, not uniform.** A host predicate over the whole route (`planSatisfies`) replaces ChipNet's `intentsSatisfied` (same query terms against every link).
4. **Promise-time check per party.** `shouldPromise` receives our in/out links with their terms; Taleus checks the amounts against its current prices and trading variables there. Each party decides whether to bridge denominations by whether it holds a price at all.

**Decided:** conversion happens at each converter on the return path (item 2); prices are never advertised. The participants of a lift can still infer the effective rate it used from the committed amounts, which is accepted.

**The outward pass (decided).** On the searcher's side only the landing amount is known, so a tally in the landing unit is checked exactly and one in another unit only coarsely (some room, and the party can convert into it); the exact amounts and the checks that need them are made on the way back, each party with its own price. An estimate forwarded by a converter cannot help: the hops before a converter see the query before any rate exists. The payee's end of a two-ended search carries exact amounts from the start.

## Testing approach

- **Unit**: nonce and session code; canonical digest; rule sets; drivers; the search steps.
- **Simulated network**: N parties with injectable latency, drop and sleeping nodes, over a seeded random graph with assertions (ChipNet's 10k-node test asserted nothing). The harness ships as a platform-neutral subpath export, `tallynet/testing`, because the simulator builds on it. Its `buildLift` accepts an optional `routeLinkIds` (one exact link id per route hop) so a lift over **parallel tallies** between the same pair selects the intended edge — a test/sim convenience, not a protocol change.

## Simulation hooks

TallyNet is run at scale by `packages/tallysim` (thousands of nodes in one process, on simulated time) and watched through `packages/tallysim-viewer`. The engines serve that unchanged, with no test-only forks:

- **Clock port.** All time goes through an injected `Clock` (`now`, `setTimer`, `clearTimer`). Nothing else in `src/` reads `Date.now` or arms global timers.
- **Trace port.** An optional `TraceSink` receives typed `TraceEvent`s (query received, candidate pruned with reason, plan returned/found; fact signed, received and carried, human step offered, tally released). Each event holds only what the emitting node already knows, so tracing adds no disclosure. A throwing sink is logged and ignored.
- **Determinism.** Under a seeded `RandomSource` and a virtual clock, a run is reproducible: no `Math.random`, and no behaviour that depends on unordered key iteration.
- **Adversarial settlement**: forged and replayed signatures, signature-type substitution, expired codes, duplicate members, a signer signing both faces, out-of-order and duplicated arrival, a party restarting mid-lift.
- **Multi-denomination**: a route crossing two boundaries; a missing price; an expired price; rounding dust accrues to the originator only; the single-denomination case is unchanged.

## Working with the upstream source

The port reads ChipNet's source and docs; it does not depend on the package. Keep a checkout beside this repo:

```
git clone https://github.com/gotchoices/ChipNet ../chipnet    # from the taleus repo root; pin to 29fbc24
```

`doc/discovery.md` and `doc/cluster.md` there describe the designed-but-unbuilt features. Read them before planning any backlog item above.
