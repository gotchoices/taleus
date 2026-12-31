# Taleus Architecture

Taleus is a reboot of [MyCHIPs](https://github.com/gotchoices/mychips) on the [Sereus](https://sereus.org) platform. It implements private credit relationships (**tallies**) as peer-to-peer shared databases, and clears value around the resulting credit graph using cooperative **lift** transactions.

Documentation from the pre-Sereus prototype is preserved in [`docs/old/`](old/) for historical reference only.

## Heritage: What Changes from MyCHIPs

MyCHIPs is a hosted client/server system: each user has an account on a service provider's PostgreSQL database, a tally is duplicated across the two parties' databases, and a bespoke consensus protocol (hash-chained chits, message-based reconciliation) keeps the two copies in agreement. Lifts are coordinated by site servers using ChipNet for route discovery and commit.

Taleus removes the hosted layer entirely:

| Concern | MyCHIPs | Taleus |
|---|---|---|
| User presence | Account on a provider's server | **Cadre**: the user's own devices (phone + optional cloud/NAS nodes) via Sereus |
| Tally storage | Two copies, one per party's server DB | **One shared database**: a private two-party Sereus strand, replicated across both cadres |
| Tally consistency | Hash-chained chits + reconciliation protocol | Optimystic distributed transactions + schema-enforced signature constraints |
| Data model | PostgreSQL schema, chits "wedged into" one table | Quereus declarative sApp schema; discrete, revisioned, insert-only tables |
| Tally formation | Ticket/token protocol between servers | Sereus strand formation (`/sereus/formation/1.0.0`) + in-strand party seating |
| Denomination | All tallies denominated in CHIPs | **Contract chooses the denomination**; a party's prices connect its tallies of different units |
| Lifts | Site servers run ChipNet over the tally graph, messaging each other | Each party's cadre conducts lifts by recording facts on the tallies it shares, across denominations ([Lifts and TallyNet](#lifts-and-tallynet)) |
| Client | Mobile app talking to user's server | React Native app embedding a cadre node — the app *is* a peer |

What carries over unchanged: the stock/foil tally model, chit semantics (signed pledges of value), credit terms, trading variables (bound/target/margin/clutch), contract references, and the lift concept. Nomenclature stays MyCHIPs-compatible.

## The Stack

```mermaid
graph TD
    App["taleus-app (React Native)<br/>mobile client, best-effort agent"] --> Lib["taleus library<br/>tally logic, negotiation, lift agent, schema"]
    Node["taleus-node<br/>always-on trading service"] --> Lib
    App --> Sereus
    Node -. client of .-> Sereus
    Lib --> TN["TallyNet<br/>route discovery + lift consensus"]
    Lib --> Sereus["Sereus (@serfab/cadre-core, quereus-plugin-sereus)<br/>cadres, strands, formation, hibernation"]
    TN --> Sereus
    Sereus --> Q["Quereus<br/>SQL engine, declarative constraints"]
    Sereus --> O["Optimystic<br/>distributed storage, transactions, FRET DHT"]
    Q --> O
    O --> L["libp2p<br/>transport, NAT traversal, relays, encryption"]
```

Taleus ships as a small monorepo (`packages/`): the platform-neutral **`taleus-core`** library plus two assemblies that consume it — the **`taleus-app`** mobile client (embeds a cadre node directly) and the **`taleus-node`** always-on trading service. Both are peers built on the same library; neither is a fork of Sereus's own node packages.

Taleus is more than a passive sApp. A pure sApp is a schema plus a client UI over generic strands; Taleus additionally runs logic on the party's own machines that the platform does not model: watching its tallies and responding for the party — finishing formation, answering route queries, judging and conducting lifts. The phone (`taleus-app`) finishes formation and answers what its person decides while the app is open. Lift work, autonomous by nature, is done only by the party's always-on machines (cadrons) that hold an agent key (§ [The cadre conducts a lift](#the-cadre-conducts-a-lift), § [Keys](#keys)), in Sereus's sandbox; a party with no cadron takes no part in lifts.

- **Sereus** provides invitation-based formation, per-strand libp2p networks, membership/RBAC, multi-device cadres, hibernation, and mobile wake. See [`../../sereus/docs/architecture.md`](../../sereus/docs/architecture.md).
- **Quereus** executes the Taleus sApp schema. Its `verify()`-gated CHECK constraints are the enforcement point for all tally cryptography — every insert must carry a valid signature or the transaction fails. The constraints run where a statement executes: on the writing machine, and on every strand validator that re-executes it once the storage layer validates writes at commit (Optimystic's pend validation).
- **Optimystic** replicates the strand's data across the cohort (both parties' cadres) and provides transaction atomicity.
- **TallyNet** (Taleus's port of [gotchoices/chipnet](https://github.com/gotchoices/chipnet), MIT) discovers lift routes through the tally graph and coordinates atomic multi-tally commits. Its transport is callback-based, so Taleus carries its messages over the parties' existing peer links.

## Core Concepts

- **Party**: a person or entity. Within a tally, identified by a `Sid` (party ID — hash of the first-revision party key) and represented on the network by their Sereus cadre.
- **Tally**: a credit relationship between exactly two parties, embodied as one private, closed, two-party strand. The **stock** holder is normally the vendor/creditor side; the **foil** holder the client/debtor side.
- **Denomination**: the unit of account a tally is kept in — CHIPs, a national currency, or any unit the parties agree on. Chosen in the contract; fixed for the tally's life.
- **Chit / Ledger entry**: a signed pledge of value from one party to the other, as an integer count of the denomination's smallest unit. The net sum of chits is the tally balance.
- **Contract**: the legal agreement governing the tally, referenced by content address (CID) and accepted by both signatures. Its arguments carry the denomination and a reference to each party's operative credit-terms revision (the terms themselves are unilateral — see **Credit terms** below).
- **Credit terms**: the credit limit and notice (call) period each party extends to the other. **Unilateral** — only the grantor signs — so they live in their own per-party, revisioned `CreditTerms` table, not as contract columns; the bilateral contract covers the terms in force at acceptance by referencing each party's operative revision. This is the split from the **denomination**, a *bilateral* contract argument both parties sign (one unit binds both sides of every chit) that attaches as `TallyContract` columns.
- **Trading variables**: per-party automation parameters (`target`, `bound`, `reward`, `clutch`) that bound what the party's software may do in lifts: what balance changes this party will accept, and at what cost.
- **Prices**: what a party wants in one unit to give up one of another — private, directional, expiring and signed — letting lifts cross between the units of that party's own tallies.
- **Lift**: an atomic transaction around a cycle (or chain) in the tally graph that shifts balances without changing anyone's net worth — the credit-clearing mechanism.

## A Tally Is a Strand

Each tally maps to exactly one Sereus strand:

- **Closed strand, two members.** The strand carries a membership key; only the two parties (and their cadre nodes) can read or write it. The cohort is the union of both parties' cadres, so the tally survives any single device being offline.
- **sApp schema.** The strand applies the Taleus schema ([`packages/taleus-core/schema/`](../packages/taleus-core/schema/)) alongside the standard Sereus `Strand` membership schema. Every tally rule expressible with the platform's generic functions lives in the schema as a constraint — there is no trusted server to enforce them. The schema carries no app code: the platform composes only generic plugins (crypto, storage), so a rule needing more — whether a lift chit's lift committed under its algorithm — is judged by the algorithm's code, claimed by the party that records the chit, and audited by its partner from the stored rows (§ [What a lift records on a tally](#what-a-lift-records-on-a-tally)).
- **Latency hint `interactive`.** A party may hold hundreds of tallies; nearly all hibernate nearly all the time. Sereus's hibernation system (check-in wake, push wake to suspended phones) brings a tally strand online when a chit, negotiation step, or lift touches it.
- **50/50 governance.** Both parties' cadres participate in the strand's Optimystic cohort. Neither party can unilaterally rewrite history: rows are insert-only and every mutation is signature-gated by the schema, so even a party whose nodes outnumber the other's cannot forge the other's signature.

The party-level *portfolio* — what it calls itself and discloses, its settings, prices, whom it trusts, which of its machines is doing which lift work — is private state: never shared into any tally strand, yet visible to *all* of the party's own devices (phone plus any always-on node that conducts its lifts). It replaces the MyCHIPs user database and lives in the party's own **Sereus extension**, described under [Portfolio](#portfolio).

## Tally Formation

Formation reuses Sereus strand formation end-to-end (the pre-Sereus "Method 6" bootstrap protocol in `docs/old/bootstrap.md` is superseded).

1. **Invite.** The initiating party (conventionally the stock holder) pre-creates the closed tally strand and mints a Sereus `FormationInvite` bound to it, sharing it out-of-band (QR code, link, message). The invite carries the invitation keypair's secret — the same key the Taleus schema uses to seat the invited party.
2. **Formation handshake.** The invitee dials `/sereus/formation/1.0.0` with the token and its identity disclosure. The responder validates, records `FormationUsage`, and returns the strand ID plus membership key. Both parties' cadres add the strand and begin participating.
3. **Party seating (Taleus schema).** Inside the strand, the parties bind their tally identities:
   - The initiator inserts its `Stock` row: its `Sid` and the invitation *public* key, signed by its party key.
   - The invitee proves possession of the invitation secret by signing its `Foil` row with it, and registers its `PartyKey` revision 1 — the genesis of its authorized-key set (also validated against the invitation key).
   - Each party publishes a `PartyCertificate` (identity disclosure — progressively enriched by revision).
4. **Negotiation.** Each party first publishes its own `CreditTerms` (a unilateral, grantor-signed revision stating the credit limit and notice period it extends to the counterparty — at least one per party, even if zero). Either party then proposes a contract (`TallyContractProposal`) whose arguments are the *bilateral* terms — the denomination — plus a reference to each party's operative `CreditTerms` revision; the tally becomes operative when both signatures land on the same contract revision (`TallyContract`), whose digest covers those referenced revisions. Credit terms revise later (with notice-delayed effect) without renegotiating the contract.
5. **Open.** Ledger entries are now accepted.

**Offer semantics.** A proposal is identified, ordered, and carries an expiry; more than one may be outstanding at once. Either party may countersign **any** unexpired outstanding proposal — including one a later proposal was meant to supersede. This is deliberate: in a distributed system a countersignature can be in flight while a revision is being sent, and arbitrating that race by timing would require a retraction protocol that buys little. A second proposal is a suggestion, not a withdrawal. When two proposals end up fully signed, the **later-drafted one governs** — precedence follows the proposal's own version ordering within the tally, not the order the signatures arrived, so both parties reach the same answer without a clock. Expiry is therefore the backstop that ends a proposal's acceptability; whether a refusal is *additionally* recorded, so the offeror learns of it rather than watching a clock run out, is an open design question (the offer lifecycle, not built yet; `docs/STATUS.md` § Negotiation gaps). The protection against an unwanted agreement is exit, not retraction: either party may file a `CloseRequest` at any time, and close cannot be refused once the balance settles. The contract itself is fixed for the tally's life — parties wanting a different contract start a new tally. A later proposal, countersigned, becomes a new `TallyContract` revision only to re-reference each party's operative `CreditTerms`; `DenominationImmutable` keeps the unit fixed, and the contract CID is likewise expected not to change (not yet schema-enforced).

**Contracts travel in the strand.** A tally signs only its contract's CID; the contract documents themselves (Stroc documents, published by sereus.org from [`contracts/`](../contracts/) into its shared catalog) are kept in the strand's `Document` table — insert-only, keyed by CID, filled by whoever holds a document if it is missing. A party "asks" for a contract by reading the table, so no protocol between the parties is needed, and a proposal is refused (`ContractStored`) unless the contract it names is there. Every reader verifies a document against its CID; a tally whose contract cannot be read in full is a reason to decline it.

Progressive disclosure: certificates are revisioned, so a party can start minimal and disclose more as trust develops; the counterparty simply declines to countersign a contract until satisfied.

## Schema and Integrity Model

The schema ([`packages/taleus-core/schema/`](../packages/taleus-core/schema/)) follows a few uniform rules:

- **Insert-only.** Tally tables carry `constraint InsertOnly check (0) on delete, update`. History is never rewritten; state advances by appending revisions.
- **Signature-gated inserts.** Every row's validity constraint recomputes a digest over the row's semantic fields and verifies the signature against the correct key. Because a party recognizes a *set* of authorized keys (not one "current" key), each signed row names the key that signed it in a `SignerKey` column; the constraint checks that `SignerKey` is in that party's authorized set (the `AuthorizedKey` view) at insert, then verifies the signature against it. The set's roots are resolved *from the database itself* — the invitation key for the genesis `PartyKey`, and an already-authorized key for every later add. A row that doesn't verify never commits, on any honest node.
- **Deferred-constraint snapshots.** A CHECK that contains a subquery is evaluated at commit (Quereus auto-defers it), where a plain table reference sees the transaction's own new rows and `committed.<table>` sees the pre-transaction snapshot. Constraints that assert "before this change" facts — the monotonic revision counter, and the rule that a key cannot authorize *itself* into the set — read `committed.*` so the row being inserted is excluded.
- **Monotonic revisions.** Revisioned tables enforce `Revision = max(prior) + 1` at insert.
- **Balance chaining.** Each `Ledger` row states the running `Balance`; a constraint verifies it equals the prior row's balance plus this row's signed `Units`. This replaces the MyCHIPs chit hash-chain — the chain lives in the shared, consensus-replicated table rather than being reconciled between two databases.

Tables:

| Table | Purpose |
|---|---|
| `TallyCore` | Tally identity: the founding fields (party `Sid`s, protocol version, creation time) whose hash is the tally CID that all other signatures bind to. Single row. |
| `Stock` | Initiator's binding: `Sid` + invitation public key, self-signed. Single row. |
| `Foil` | Invitee's binding: `Sid` signed with the out-of-band invitation secret. Single row. |
| `PartyKey` | Per-party **authorized-key set**, recorded as add-events: revision 1 (genesis) validates against the invitation key and its public-key hash *is* the party's `Sid`; every later revision is a new key authorized by an already-authorized one. Identity is stable; the set of keys evolves. |
| `PartyKeyRevocation` | Forward-only revocation: names a key to remove from a party's authorized set, signed by an authorized key. Past rows signed by the revoked key stay valid; only future inserts by it are rejected. A guard forbids emptying the set. |
| `PartyKeyAdoption` | Counterparty re-key ceremony: the one path that adds a key to a party's authorized set *without* an existing key of that party. The recovering party self-signs a fresh key (possession) and the counterparty attests it with an authorized key (human trust). `Sid` is unchanged — re-keys an existing party, never a new identity. Last-resort recovery when every authorized key is lost. |
| `PartyCertificate` | Revisioned identity disclosure per party, signed with an authorized key of the party. |
| `TallyContractProposal` | Either party's proposal of a contract CID + arguments (denomination; a reference to each party's `CreditTerms` revision) — the negotiation cursor. |
| `TallyContract` | Bilaterally signed contract acceptances, numbered; the highest fully-signed number governs. Carries the **denomination argument** (`Denomination` + `DenominationDivisor`) as a single shared value folded into *both* signatures — fixed for the tally's life (a later revision may not change it). Also names each party's operative `CreditTerms` revision, likewise folded in so the bilateral signature covers the credit terms in force at acceptance. |
| `CreditTerms` | Each grantor's **unilateral** (grantor-signed only), revisioned credit policy: `CreditLimit` (how far the grantor lets the counterparty owe it) and `CallDays` (days of notice owed before a *restrictive* change takes effect, enforced via a signed `EffectiveDate`). Same shape as `TradingVariable`. Advisory: nothing in the schema enforces it (see Ledger Operation). |
| `TradingVariable` | Each party's published lift policy, revisioned: `Target` (ideal balance to accumulate via lifts), `Bound` (maximum to accrue), `Reward` (fee ratio for accumulation above target), `Clutch` (fee ratio for drops). MyCHIPs semantics, expressed from the issuing party's perspective. It also names the party's **agents**: the cadron keys allowed to act for it in lifts on this tally (§ [Keys](#keys)). |
| `Invoice` | A signed **payment request**: one party (the `Requester`) formally asks the counterparty to pay it a fixed number of units. Insert-only, requester-signed. Answered by exactly one `Ledger` chit that references it and pledges the exact amount from the *other* side; may instead be declined or left to expire. Never gated against credit limits — a request is not a commitment. |
| `InvoiceDecline` | A signed refusal of an invoice by the **payer** (the counterparty of the requester). One row per invoice, only valid before the invoice is answered by a chit. Expiry needs no such row (it is time-derived); an explicit decline does. |
| `CloseRequest` | A signed, **irreversible** close request — one row per party (either or both may file), moving the tally to *Closing* until its balance reaches zero, then *Closed* (terminal). Closing gates only lift pledges, toward zero; direct chits stay ungated, so the counterparty's balance stays recorded and collectible. Distinct from setting a zero credit limit, which leaves the tally *Open*. Insert-only, requester-signed, `Cid`-bound digest. |
| `Ledger` | Chits: issuer, units (positive integer, smallest denomination unit), date, reference/memo, issuer signature, and an optional `InvoiceId` linking the chit to the invoice it answers. A `Kind` column distinguishes a **direct** chit (issuer-signed with a person key) from a **lift** chit (`Kind = 'lift'`): a conditional chit made good once its lift has committed, recorded by either partner with a validity claim and the lift facts that prove it (§ [What a lift records on a tally](#what-a-lift-records-on-a-tally)). Both move the settled balance alike. |
| `PendingLift` | A **conditional chit**: "I set this much aside for you, made good if the lift commits." Names the lift (`LiftId`, the tally's `Lift` row) and the issuer's per-lift key in it, and is signed by one of the issuer's current agent keys (its `TradingVariable` agents). It **reserves** capacity while open but does *not* move the settled balance; it becomes a `Ledger` lift chit if the lift commits, or is released by `LiftVoid`. |
| `LiftVoid` | The release of a pending lift that did not commit on this tally — a void, or a release its algorithm allows — recorded by either partner. One row per lift per tally; the pledge drops out of the reservation set and nothing settles. |
| `LiftQuery`, `LiftAnswer` | Route search on this tally (§ [Route search](#route-search)): a party's query to its partner (the target, the amount in this tally's unit, the algorithm, the route so far by nonces, the hop count, the asker's signed time, any hints), and the answers the partner appends beside it (a route from there to the target with its members and terms, or that it found none). Insert-only; each row written by the party it speaks for. |
| `AnswerableTarget` | An ID a party hands payers (public, or minted for an invoice) that its partner on this tally may answer a route search for, until when, and the **member key** the party is paid under in a lift for it, made and kept by one of its machines (§ [Route search](#route-search)). The ID only names the payee and never signs; another machine may record a new member key, and the latest row governs. Where a party records an ID is where it will be paid: it refuses a lift arriving on any other tally. |
| `Lift` | A lift's immutable core: its codes, its route, the algorithm it runs under and that algorithm's values, recorded once on each tally the lift touches. |
| `LiftFact` | A lift's signed steps on this tally, as its algorithm defines them (lift promises, votes, releases …), one row per fact, recorded by either partner. Insert-only. The schema checks no lift's validity; the algorithm's code does (§ [What a lift records on a tally](#what-a-lift-records-on-a-tally)). |

Alongside the tables, the schema defines views. `RegisteredKey` is every key ever introduced for a party — normal `PartyKey` adds plus counterparty-attested `PartyKeyAdoption` keys — and `AuthorizedKey` is that set minus every `PartyKeyRevocation`: the authoritative "who may sign for this party right now" set that all signature-gated tables resolve their `SignerKey` against. The rest compute lift capacity in place. `PerspectiveBalance` is the **settled** balance as each party sees it (direct chits plus *finalized* lifts — positive means accumulated value); it is the authoritative signed balance. A parallel **reserved** balance folds in *open* pending lifts: `OpenPendingLift` is the unresolved-pledge set (a `PendingLift` with neither a finalize nor a void), `ReservedBalance` adds those pledges' deltas to the settled balance, and `ReservedPerspectiveBalance` is that per party. `ProjectedCeiling` and `ProjectedFloor` are the two one-sided worst cases of the reserved balance (settled plus only the open *incoming*, or only the open *outgoing*, pledges). A new pledge is gated only while the tally is *Closing*, and then against the single projection it moves rather than the netted reserved total (see [Tally close](#tally-close)); direct chits are never gated. `LiftLading` (per direction: units movable free up to the receiver's target, further units to its bound at the receiver's `Reward`, with the releasing party's `Clutch` applied to the whole amount) advertises capacity from the *reserved* balance, so an open pledge already shrinks advertised room. A finalize moves a pledge's delta from reserved into settled, leaving the reserved total unchanged. Two more derive **invoice** state, which is never stored: `InvoiceState` labels every invoice `open` / `declined` / `expired` / `paid` (precedence in that order, `paid` first, so the state stays deterministic even in a self-inflicted decline-and-pay race), and `OpenInvoice` is the still-open subset the party's lift software reads as an advisory signal of upcoming balance movement — deliberately *not* folded into `LiftLading`. `CloseState` derives the tally's wind-down state — `open` (no close request filed), `closing` (a `CloseRequest` row exists but the tally is not at zero), or `closed` (settled `Ledger` balance zero *and* no open pending lift) — from `CloseRequest`, the settled balance, and `OpenPendingLift`. Trading variables live in the shared strand deliberately — they are signed, unilateral policy the counterparty's lift agent must read to advertise route capacity. Prices, by contrast, span multiple tallies and stay in the party's private **portfolio** — the party's own Sereus extension ([Portfolio](#portfolio)), never this shared tally strand, so no counterparty ever reads them.

### Why constraints instead of a consensus protocol

In MyCHIPs, the two copies of a tally could diverge, so a chit consensus protocol existed to reconcile them. In Taleus there is one logical database; Optimystic's transaction layer orders writes, and Quereus constraints decide validity identically wherever they run. A malicious party can refuse to participate (liveness), but cannot commit a row the schema rejects once the strand's validators re-execute writes at commit (safety). Where only the writer runs the constraints, a party running modified software can store a row the schema would refuse. The goal is that every reader re-checks what it reads, so such a row is detectable and attributable to its signer rather than silently trusted. Toward it: a lift chit carries its validity claim and the signed lift facts that prove it, and the lift's algorithm is code any party can run, so the partner audits every lift chit as it arrives (§ [What a lift records on a tally](#what-a-lift-records-on-a-tally)); and the tally tests apply every write to both parties' replicas, so each rule is proven to refuse a counterparty's bad row. Re-checking ordinary rows as they replicate in is not built. Each party's cadre retains a full replica, so either party can always prove the tally's signed state in a dispute — the same evidentiary property MyCHIPs' hash chains provided.

### Key recovery

A party signs its tally rows with keys from its `PartyKey` authorized set, not a single "current" key. That set is what makes losing a device survivable, and it deliberately mirrors the way a Sereus **cadre** recognizes a *set* of `AuthorityKey`s rather than one key (see [`../../sereus/docs/architecture.md`](../../sereus/docs/architecture.md), *AuthorityKey* / multi-authority cadres). Two recovery paths follow:

- **Cadre-assisted recovery (device loss — the common case).** Each of a party's cadre nodes (phone, plus any cloud/NAS node) can register its own key on a tally. If the phone is lost, a surviving node's key is still authorized: it signs a `PartyKeyRevocation` for the lost key and registers the replacement device's key, with no counterparty involvement. This is the tally-layer counterpart of Sereus's "a surviving cadre node re-enrolls a fresh device" after an enclave loss (see *Reinstall & recovery behavior* in the Sereus docs). Where each key's *secret* actually lives — one key per device enclave, versus a single key replicated across the cadre's control network — is a Sereus-layer concern, not modeled in the tally schema.
- **Total loss (every authorized key gone).** The set is empty and nothing inside the tally can sign a new key into it; the `NotLastKey` guard on revocation deliberately keeps a party from revoking its way into this state. Recovery then needs the human trust between the two parties — a bilateral **counterparty re-key ceremony**, recorded in `PartyKeyAdoption`. This is the one path that introduces a key into a party's authorized set *without* an existing key of that party, so it is deliberately bilateral: the recovering party generates a fresh key out-of-band and **self-signs** it (proving possession), and the **counterparty attests** it with one of its own currently-authorized keys (the human "yes, this really is you"). The party's `Sid` is unchanged — the ceremony re-keys an existing party, it never mints a new identity, so all history stays valid and the two-party invariant holds. Once the adopted key is authorized, normal add/revoke resumes: the party registers its new devices' keys and revokes the lost/stolen ones (now permitted, because `NotLastKey` sees the adopted key). Adoption is allowed even when the set is non-empty, which also serves the all-keys-*stolen* case — an honest party gets a counterparty-blessed fresh key *before* revoking the thieves. The counterparty is the recovery trust root: its attestation is the only thing authenticating the recovering party, so a malicious counterparty can unilaterally re-key its counterpart — it generates (or reuses) a key it controls, self-signs, and attests with its own authorized key, satisfying every guard alone. That is inherent to a two-party human-trust root and out of scope by design: the self-signature proves only that the adopted key is a real keypair whose holder consented, not *which* party generated it, because in total loss the recovering party has no surviving secret to prove it with. The app must surface the counterparty's attestation as the trust decision it is.

Regaining tally-signing authority this way is the **app layer**, and it presupposes the recovering party can still read and write the closed strand. A party that lost all its cadre nodes also lost its **Sereus strand-membership key** and its **cadre authority keys**, so the counterparty must *first* re-admit the party's fresh cadre into the strand at the Sereus layer (the invite → join handshake, `addMemberByAuthority` — see [`../../sereus/docs/architecture.md`](../../sereus/docs/architecture.md), *Invite → join handshake* and *Reinstall & recovery behavior*). The ordering is therefore two-layer: **Sereus re-invite (regain strand access) → Taleus `PartyKeyAdoption` (regain signing authority).** Taleus does not reinvent strand re-admission — it depends on the Sereus mechanism, the same way cadre-assisted device recovery mirrors Sereus's surviving-node re-enrollment rather than inventing a parallel scheme.

Because a stolen key's *past* signatures were checked once at insert and are never re-validated, revocation is forward-only: it cannot retroactively invalidate history, only stop future signatures. The gap between a key being compromised and its revocation committing is an inherent race in a two-party unilateral-chit ledger — bounded in practice by fast revocation, tally close, and the counterparty ceremony.

## Portfolio

The **portfolio** is a party's private records: what it calls itself and discloses, the settings that follow the person, its prices, the publishers and agreements it trusts, the items it set aside, the invitations it made, and what its machines need to conduct its lifts. It replaces the MyCHIPs user database. Two properties define it: it is **private** (never shared into any tally strand, so no counterparty ever reads it) yet **reaches all of the party's own machines**: the phone, a tablet, and any always-on node that conducts its lifts.

### A Sereus extension

The portfolio is the Sereus control-database **extension** `taleus` (sereus `docs/cadre/extensions.md`): a named, versioned set of tables the party installs for itself, stored on its control network, so they reach exactly the machines the control database reaches. Its schema is [`packages/taleus-core/schema/portfolio.qsql`](../packages/taleus-core/schema/portfolio.qsql), declared as `declare schema taleus { … }`, with its version as the `sereus.extensionSchemaVersion` tag on `PartyRecord`.

- **Opened on every start.** `taleus-sereus` (`cadrePortfolio`) opens the extension as soon as the node is up, and installs it first if the party has not: any owner machine may, and installing twice is an open. A machine with no owner key waits for an owner machine's install to reach it.
- **Refused while alone.** An install, and the first open on each machine, are refused while the machine reaches none of the party's other machines and the party has some: two machines creating the tables apart would fork them. The open is tried again when one of the party's machines is reached. A party with one machine is never alone in this sense.
- **Every write is queued.** A write is saved on the writing machine at once and reaches the party's other machines when they meet. The app shows *Saving to your other cadrons…* while one has yet to (`design/specs/mobile/global/ui.md` § The party's own records).
- **Any machine of the party may write, unsigned.** Control membership is the write gate; the portfolio defends against nobody outside the party, and its checks catch app bugs, not a hostile machine of one's own.
- **Tables, and plain views where they help.** Since Sereus 3.0 an extension may declare views (sereus#94); a materialized view has limits there (sereus `docs/cadre/extensions.md`), so the portfolio uses none.

Without a cadre (the engine over a local store) the same schema runs in memory, and the app says its records stay on that device.

### Tables

The machines of a party write while apart, so each table gives every row **one writer**: two machines that were apart never write the same row, and never conflict.

| Table | Purpose |
|---|---|
| `PartyRecord` | One record of the party's (`Kind`, `Key`), as one machine (`Machine`, its control peer id) last set it, with `Value` (the app's encoding; null when removed) and `At`. Each machine replaces only its own row; the current value of a record is the row set latest. Kinds: `profile`, `setting`, `rate` (a price), `publisher`, `agreement`, `set-aside`, `invitation`. |
| Task tables | `@serfab/cadre-task`'s tables (`TASK_TABLES`), which record which machine of the party is doing each piece of lift work and how it ended (§ [The cadre conducts a lift](#the-cadre-conducts-a-lift)). |
| `LiftCore`, `LiftHeldFact`, `LiftPeerDelivery`, `LiftRelease` | The party's side of each lift as its settlement node keeps it (TallyNet's settlement store): the lift's core, the facts the party has verified, the delivery last exchanged with each member, and each tally's release decision (first decided governs). Rows keyed by the writing machine, folded on read, so whichever machine takes a lift's next step reads it. Only what the party's own node has checked: the tallies carry what partners record. |

### What stays on a device

The app model (`taleus-model`) keeps the party's records in the portfolio and the device's own state in a slot on the device: formation work its agent is carrying out (chosen terms, accepts still waiting), the unit it means a forming tally to be in, its name, the tallies as it last read them, and the settings that belong to the device in hand (appearance, explanations). The party's identity key stays in the platform key store. A device reads the portfolio again every 30 s and on return to the foreground, for what the party's other machines changed.

### Recovery

The portfolio is the map of the party's private life, so losing a machine must not lose it, and losing it must not lose tallies:

- **Tallies recover independently.** Each tally is its own strand whose cohort includes the counterparty; it is recovered via cadre membership + `PartyKeyAdoption` ([Key recovery](#key-recovery)), entirely without the portfolio.
- **The portfolio survives any one machine** of a party with more than one: every machine of the party holds it. A phone-only party that loses its phone loses its records (not its tallies), the same tradeoff Sereus states for a single-device cadre. The portfolio is **not** recoverable from counterparties.

## Denominations and Exchange

Every tally is kept in the denomination its contract names. CHIPs remain the reference unit for the network at large, but a tally between an employer and employee can be kept in an hourly wage unit, a merchant tally in a national currency, and so on. `Ledger.Units` is always an integer count of the denomination's smallest unit (the contract defines the scale, e.g. milliCHIPs or cents).

Denominations partition nothing: the tally graph stays one graph, and lifts cross denomination boundaries at the parties that hold tallies in more than one unit. Such a party sets **prices** — private trading policy in its portfolio — stating what it wants in one unit to give up one of another (its spread is the gap between its two directions, the multi-denomination generalization of `reward`).

Consequences for payments and lifts:

- A **payment** is specified in the *recipient's* tally denomination — the payer's intent is "the payee receives X units on their end", and the path found may enter and leave several denominations on the way.
- **Route discovery** carries denomination along with capacity: each hop advertises what it can pass and at what rate, and the discovered route accumulates the conversion product end-to-end, so the originator sees the exact source-denomination cost of delivering the target amount before committing.
- **Lift terms are fixed at commit.** The signed lift record binds each edge's units in that edge's own denomination — every tally's ledger stays internally consistent in its own unit, and no participant is exposed to rate movement after signing.
- A **circular clearing lift** in a single denomination is the degenerate case: all rates 1, exactly the MyCHIPs behavior.

### Denomination registry

A denomination is named by a **namespaced identifier** — a string dispatched by prefix, with no general parser and no currency-table lookup. Three namespaces, and that is the whole scheme:

- **`CHIP`** — the network reference unit. A reserved bare token with no prefix.
- **`iso4217:<AAA>`** — a national currency, where `<AAA>` is a three-uppercase-letter [ISO 4217](https://en.wikipedia.org/wiki/ISO_4217) code (`iso4217:USD`, `iso4217:EUR`). The code is validated by *shape only* (three uppercase letters), never against a currency table, so a private or future code still passes.
- **`cid:<contentaddress>`** — a custom or open-ended unit, identified by the content address (CID) of a **denomination descriptor** document. The address must be non-empty.

The `ValidDenomination` check (see [`packages/taleus-core/schema/draft1.qsql`](../packages/taleus-core/schema/draft1.qsql)) enforces exactly these three shapes at proposal and at acceptance; malformed identifiers (`usd`, `iso4217:US`, `iso4217:usd`, an empty `cid:`) are rejected.

**Custom-unit collisions are impossible by construction.** Content-addressing makes a `cid:` identifier globally unique: two parties who reference the same descriptor reference the same CID, and two different descriptors cannot produce the same CID. The descriptor is minimal — `{ name, symbol, description, canonicalUnit }` — stored content-addressed (Optimystic). Both parties fetch it by CID *during negotiation* to confirm they mean the same unit; if either cannot fetch it or disagrees, the tally negotiation fails. This is a negotiation-time concern, not a runtime ledger constraint — the schema never fetches a CID. The descriptor's human-readable label is display-only, so label collisions are harmless.

**Divisor**: `DenominationDivisor` `Ledger.Units` make one whole of the denomination's display unit, any integer ≥ 1. `iso4217:USD` at divisor 100 makes each `Units` a cent; `CHIP` at 1000 a milliCHIP; an hour at 60 a minute. The contract states the divisor explicitly, and that stated value is authoritative — for `iso4217:` it *may* mirror the currency's minor unit, but it is never cross-checked against a currency table (the contract wins on any mismatch). Why an integer rather than a decimal exponent or a ratio: [denominations.md](denominations.md#multiplier-an-integer-divisor).

**Bilateral and fixed for life.** Unlike credit terms — which each party grants unilaterally (only the grantor signs) — the denomination is a *single shared value* both parties sign: one denomination governs both sides of the tally, so it sits on the bilaterally-signed `TallyContract` (folded into both signatures), never on a per-party row. It is set on the tally's first accepted contract and locked: the `DenominationImmutable` constraint ties every later contract revision's denomination and divisor to revision 1's, so renegotiation may change credit terms but never the unit. A tally created with **no** denomination argument defaults to `CHIP` at divisor 1, reproducing today's implicit single-denomination behavior exactly (all `Ledger` math is divisor-independent).

### Prices

A party that holds tallies in more than one unit states its conversion policy as **prices**, kept in its portfolio as `rate` records (`PartyRecord`). The rules are in the app's domain spec (`packages/taleus-app/design/specs/domain/rules.md` § Prices); in short:

- **Directional and explicit.** A price names two units and a direction: what the party wants in one unit (B) to give up one of another (A), as two amounts in the units' smallest parts. Value converts from A to B only at a price set for exactly that direction; nothing is derived through a third unit, and a price is never turned around.
- **Expiring and signed.** Every price carries an expiry and is signed by one of the party's owner keys over its two units, both amounts and the expiry. A machine converts only at a price whose signature holds and that has not expired; any machine of the party can store a price, none can forge one.
- **Private.** A price is read only by the party's own machines at decision time, never recorded on a tally. A lift does disclose the amounts a converter commits to, so its participants can infer the rate used for that one lift; the standing price, and its other direction, stay private.
- **Holding a price is the opt-in to convert**, across all the party's tallies in that pair. Narrowing which tallies may bridge is done with each tally's trading variables.

For the conversion below, a price to give up `D_out` for `D_in` is read as the rate `RateNum/RateDen` = `D_in` display units per `D_out` display unit (`taleus-core` `quoteOf`: `receiveUnits × d_out` over `giveUnits × d_in`, reduced), so a price is independent of any tally's divisor until it is applied.

### Cross-denomination conversion

Value flows from payer toward payee. Discovery walks the route **backward from the payee**, converting the required amount denomination by denomination until it reaches the originator's own edge. At each conversion boundary, let the downstream tally (nearer the payee) be denomination `D_out` at divisor `d_out`, with required amount `req_out` (integer smallest-units of `D_out`) already computed; the upstream tally (nearer the payer) is `D_in` at divisor `d_in`; the intermediary between them converts at `RateNum/RateDen` from its price for giving up `D_out` for `D_in` (in-display per out-display). The required upstream smallest-units are:

```
req_in = ceil( req_out * RateNum * d_in  /  ( RateDen * d_out ) )
```

All whole-number arithmetic, one ceiling. The party paying the upstream edge rounds **up** so the downstream party is never shorted; the sub-unit remainder (< 1 smallest-unit of `D_in` per edge) is borne upstream. The degenerate single-denomination case — same denomination, equal divisor, no spread — is `RateNum = RateDen = 1`, `d_in = d_out`, so the ceiling is a no-op and the math reduces exactly to MyCHIPs behavior.

**Out and back.** A route query travels from payer toward payee, so on the way out only the landing amount is known, in the landing unit, and no converter has yet stated its rate. A party therefore checks a tally in the landing unit exactly (the partner has room for the amount) and a tally in any other unit only coarsely (the partner has some room, and the party can convert into that unit at all); the amount on such a tally is set on the way back. There each party, adding itself to an answer, sets what it takes in on its incoming tally: what it gives on the next one, converted at its own price where the units differ, and drops the route if that is more than it has room to take in. So the exact amounts, and the capacity checks that need them, are made backward from the payee, one party at a time, each with only its own price.

Discovery accumulates `req` across every boundary end-to-end; the value at the originator's own edge is the exact source-denomination cost of delivering the target amount, presented before commit. **Fees** follow MyCHIPs (`doc/learn-lift.md` § Lift Costing): a rate `r` passes along `1 − r` of what reaches a party, so rates compose as `NewRate = PriorRate + MyRate × (1 − PriorRate)` and more goes in at the payer than reaches the payee. On each tally two rates apply, from the tally's trading variables (`LiftLading`): the **receiver's reward**, only on what it takes in beyond its target (a debt being repaid is free, and so is credit up to the amount it chose to hold), up to its bound; and the **giver's clutch**, on the whole amount, its price for parting with credit it holds. A negative rate pays to carry; a rate of one refuses. Fees are set on the way back with the amounts: a party in the middle of a route grosses up what it gives on its outgoing tally by its clutch there, converts at its price, and grosses that up by its reward on its incoming tally, so each party uses only its own trading variables and discloses nothing but the amounts. The payer compares routes by what it pays on its first tally.

**Who absorbs the rounding dust: the originator** — the payer for a linear lift or payment, the initiator for a circular clearing lift. Every intermediary and the payee receive at least their exact integer due; the per-edge ceiling dust accrues upstream to the originator and is disclosed as part of the exact source cost during discovery. A route of N conversion boundaries can therefore add up to N sub-units of extra originator cost — bounded and acceptable. Commit then binds each edge's integer units in that edge's own denomination (the ceiled values), so no participant bears rate movement after signing; a price that expires between discovery and commit still binds the discovered terms, the converting party bearing the movement within the window it chose.

**Overflow.** `req_out × RateNum × d_in` overflows 64 bits on a large amount × large rate × large divisor, so the conversion helper reduces `RateNum/RateDen` to lowest terms and computes the intermediate product with **BigInt** (cross-platform), taking the ceiling via integer division. This is a fixed decision, implemented at [`packages/taleus-core/src/lifts/convert.ts`](../packages/taleus-core/src/lifts/convert.ts) (`convertBoundary`) — a pure function with no TallyNet or network dependency, so it does not regress to a native 64-bit multiply. The lift code is its consumer, not its home.

A **missing, expired or unsigned price** at a boundary means that edge cannot convert, so discovery prunes the route — no rate is ever derived or assumed.

**A circular lift that crosses denominations** is, for its originator, the same move as a linear lift passing through it: going out on a tally in `C` and returning on a tally in `D` changes its position exactly as passing a lift in on `D` and out on `C` would, so the same price — giving up `C` for `D` — governs both. Holding that price is the only gate. The one difference is who sets the rate: an intermediary converts at its own price, whereas an originator receives whatever amounts the loop's other converters commit to, so it accepts the route only when the loop's effective rate (rounding dust included) is no worse than its price. Acting on its own, an originator applies that check as any party in the middle of a route applies its own: what comes back must cover what it gives, at its signed prices and trading variables. A person may also start a **manual clearing lift**, moving value from one of their tallies to another and accepting what the loop costs. The lift machinery provides initiation and the check, and leaves the choice of who initiates to its caller.

## Ledger Operation

- **Direct payment**: issuer inserts a `Ledger` row pledging `Units` to the other party, signed with one of the issuer's authorized `PartyKey`s (named in the row's `SignerKey`). The row's key is its `Id`, generated by the issuer and covered by the signature. The ledger is a **set** of signed chits, not a chain: no running number and no stored running balance, so two parties writing at once never contend, and a chit queued offline lands however the other party's chits interleave. The balance is their sum (`SettledBalance`): foil-issued chits add, stock-issued subtract. A chit also carries `At`, the instant its issuer made it, signed: history reads in date order, then `At` order, and a history's "balance after" each entry is computed for display in that order.
- **No credit gate**: a chit is the issuer's own promise, like a cheque. Duly signed by the party whose position it worsens, it is accepted at any time, for any amount, over any credit limit, in either direction while the tally is closing — refused only once the tally is **Closed** (see [Tally close](#tally-close)). The credit limit (`CreditTerms`) says how much a party will extend in exchange for goods or services — "you can owe me up to $500" means the counterparty can expect up to $500 of product or service on credit, to pay within terms by a lift or reciprocal trade. It is enforced by the creditor declining to deliver, never by refusing the record: a pledge past the limit is recorded, both parties are warned, and the creditor may lift it away before giving anything for it. This is MyCHIPs' rule (its `learn-tally.md`: "there is not necessarily a system mechanism to prevent a debtor from pledging more than his credit limit"). Lifts are governed by trading variables in the agents ([trading-variables.md](trading-variables.md)), not by the credit limit and not by the schema. The schema still guarantees what a signed record is: an authorized issuer's valid signature (`SignerAuthorized`, `SignatureValid`), a contiguous balance chain (`BalanceCorrect`), dates in order (`DateMonotonic`, see [timestamps.md](timestamps.md)), and the invoice and lift linkage rules below.
- **Invoice**: the requester (the future recipient of value) signs an `Invoice` row asking the counterparty for a fixed number of units. The **payer** answers by inserting one `Ledger` chit that references the invoice (`InvoiceId`) — issued from the *opposite* side to the requester (so its balance movement flows toward the requester), pledging **exactly** the invoiced units. Partial payment is disallowed: one invoice is answered by one exact-amount chit, so "paid" is a single-existence test with no summation; a payer wanting a different amount issues an ordinary unlinked chit and leaves the invoice open. Instead of paying, the payer may sign an `InvoiceDecline`, or let an optional `ExpiryDate` lapse. State is **derived, never stored**, with precedence `paid > declined > expired > open` (`InvoiceState`) — so a late payment of an expired invoice still succeeds and reads as `paid`. Neither the invoice nor the chit answering it is credit-gated, and still-open invoices are exposed to the lift agent via `OpenInvoice` as an advisory signal only, never a hard capacity gate.
- **Lift chit**: during a lift, the party giving value on a tally records a conditional chit there (`PendingLift`, keyed by the lift's `LiftId`). It *reserves* capacity — the reserved balance and `LiftLading` see it — but does not touch the settled balance. Once the lift is decided under its algorithm, either partner records the outcome: a `Ledger` lift chit with its validity claim if the lift committed, a `LiftVoid` release if it did not. Every tally of the route reads the same lift facts under the same algorithm, so honest parties settle the lift alike on all of them, with no cross-strand transaction (§ [Lifts and TallyNet](#lifts-and-tallynet)).

### Tally close

Either party may wind a tally down by signing a **close request** (`CloseRequest`) — one row, either side, is enough; it is deliberately *unilateral*, and it is **irreversible** (insert-only, no withdrawal). Its presence moves the tally to **Closing** (`CloseState = 'closing'`), where it stays until the balance is zero.

While Closing:

- **Direct chits are not gated.** A chit is its issuer's own promise and is accepted in either direction, as on an open tally.
- **Lifts may only move the balance toward zero.** A lift is automated — no one decides it in the moment — so a closing tally must not be drawn into one that grows it. A new `PendingLift` pledge must move the balance toward zero without overshooting it (`PendingLift.ClosingReducesReserved`), each pledge measured against the *one-sided* worst case it moves — an outgoing (stock-issued) pledge against `ProjectedFloor`, an incoming (foil-issued) one against `ProjectedCeiling` — never the netted reserved balance, so an opposite-direction pledge opened earlier cannot mask it. A lift-committed finalize is never re-gated: its pledge was checked when made.

A closing tally reaches zero in one of two ways:

1. **Lifts** carry the balance to zero through the graph, so whoever is owed is paid in value from elsewhere.
2. **The party owed issues a chit for the outstanding balance** — the chit lowers what they are owed, which is exactly what a chit's issuer may always do — ideally because the debtor gave consideration for it (goods, services, or payment outside the tally).

The debtor cannot zero the balance with a chit of its own: a debtor's chit adds to its debt. Its ways out are a lift, or the consideration that leads the creditor to issue the closing chit.

The tally becomes **Closed** (`CloseState = 'closed'`) when the **settled** balance is zero *and* no pending lift is still in flight. **Closed is terminal**: the tally accepts no further activity — no chit (however duly signed), no lift pledge, no payment request or decline, no change of credit terms or trading variables (`NotClosed` on each of those tables, reading the `TallyClosed` view of the state *before* the current transaction, so the chit that reaches zero lands and nothing after it does). Requiring a real zero with no pledge open is what keeps a unilateral close from stranding a counterparty's balance, and what makes Closed stable — no late finalize can land on it.

**Zero credit is not close.** Setting `CreditTerms.CreditLimit = 0` leaves the tally **Open**: no `CloseRequest` row exists, the balance may still be paid down, lifts still run, and credit can be restored by a later `CreditTerms` revision. Close is a distinct, separately-signed state, never a terms revision (see [`docs/old/tally.md`](old/tally.md) *§ Important Distinction: Zero Credit vs. Close Request*).

## Lifts and TallyNet

A lift clears credit around a cycle: each participant pays one neighbor and is paid by another, net zero for everyone, but balances move back toward targets. A linear lift (a payment) does the same along a chain from payer to payee. The informal model — terms, incentives, what harm a misbehaving party can cause — is [lift-model.md](lift-model.md); this section is how Taleus carries it out.

Two hard problems: **route search** through a graph nobody sees whole (each party knows only its own tallies), and **atomic settlement** across many independent tally strands (every chit of the lift lands, or none does).

Words used below: a **lift promise** is a participant's signed agreement to the lift, recorded with the lift and naming the key that will speak for the participant in it; a **conditional chit** is the row on a tally that sets value aside until the lift is decided (`PendingLift`); a **lift chit** is a conditional chit made good; a **chit** with no qualifier is a direct chit.

### The tally strand is the protocol

MyCHIPs kept each party's half of its tallies in that party's own database, so every step of a lift was a message between two databases that then had to agree. In Taleus the database lives on the edge: one strand per tally, shared by its two partners. The same principle that replaced the chit consensus protocol ([Why constraints instead of a consensus protocol](#why-constraints-instead-of-a-consensus-protocol)) governs lifts:

- **Every step of a lift is a fact a party records on a tally it holds,** and the partner's cadre, watching that tally, responds by recording facts of its own — on that tally, or on its other tallies. Nothing a lift does is sent from machine to machine outside a strand. The one exchange outside is between the payer and the payee, who arrange a payment as they arrange an invoice, before any lift exists (§ [Route search](#route-search)).
- **A fact travels only between tally partners.** It reaches a party further along the route because each party in between has its own reason to carry it (lift-model R27: a party records the outcome on the tally where it receives value, which discloses it to the partner that gave it). No party contacts another it holds no tally with.
- **Sereus supplies the rest:** replication to both cadres, durability, writes queued while a partner is away, waking a hibernating strand, and watching for change. A lift needs no transport, no delivery bookkeeping and no retry loop of its own.

So the tally schema is the lift's medium: what may be recorded, by whom and in what form; and a party that records a fact discloses it exactly to the one partner who shares that tally — the same disclosure MyCHIPs' messages made, and no more.

### What a lift records on a tally

A lift touches each tally on its route; on each, the two partners record (tables in [`packages/taleus-core/schema/`](../packages/taleus-core/schema/)):

| Fact | Recorded by | What it says |
|---|---|---|
| **Route query** | the party asking its partner to search onward | "I am looking for a route to this target, for this much in this tally's unit, until then." It carries an opaque match token for the target, never its identity. |
| **Route answer** | the partner, on the tally the query arrived on | "Through me there is a route: these hops, at these terms." Hops are named by per-session nonces (below), never by tally ids. |
| **Lift** | whoever first brings the lift to this tally | The lift's immutable core: its codes, its route, the algorithm it runs under and that algorithm's values. Recorded once per tally; every later fact of the lift binds to it. |
| **Lift facts** | either partner | The signed steps the lift's algorithm reads — lift promises, votes, releases, whatever that algorithm defines — each recorded once. A partner records its own, and carries forward the ones it holds from its other tallies. |
| **Conditional chit** (`PendingLift`) | the party giving value on this tally | "I set this much aside for you, made good if the lift commits." It reserves capacity; the settled balance does not move. |
| **Lift chit** (`Ledger`, `Kind = 'lift'`) | either partner, once the lift has committed | The conditional chit made good, with the recorder's claim that the lift committed and the facts that prove it (below). |
| **Release** (`LiftVoid`) | either partner, once the lift has decided otherwise | The conditional chit dropped: capacity freed, nothing settled. |

**The direction of travel follows interest.** A lift starts at its originator and moves forward one tally at a time: the originator records the lift, its lift promise and its conditional chit on its outgoing tally; the partner's cadre sees them, judges the lift (its own policy and trading variables), and — if it joins — records the lift, its own promise and its conditional chit on its next tally. That is lift-model's provisional grant, made good if the validating signatures are obtained: each conditional chit is good only if the next one is made, and so on to the payee. The outcome travels back the same way: whoever's signatures decide it under the algorithm, each party carries the deciding facts to the tally where *it* receives value, writing lift chits as it goes (R27). In a circular lift the route closes on the originator, so the outcome comes back to it the same way.

**Validity is the algorithm's to judge, and the partner audits it.** Whether a lift has committed depends on its algorithm and on the signatures that algorithm requires, which no fixed constraint can know. So the schema keeps lift rows insert-only and keyed, and checks no lift's validity. The party that records a lift chit records with it a **validity claim**: that the lift committed under its algorithm, and the lift facts that prove it. Its tally partner holds the same facts and the same algorithm, so it can audit the claim, and an engine that finds a claim false raises an alarm with the signed evidence (lift-model C2–C5: harm falls first on the partner, who is also the one able to see it). This does not stop a party running modified software from recording a false claim; it makes one detectable and attributable to its recorder. If Quereus can one day run a full algorithm validator inside a transaction, the check can move into the schema.

### Route search

Route search is records too, never messages and timers. Each party acts for itself, on its own policy, when something arrives on a tally it holds (lift-model R6–R12):

1. **Asking.** A party records on a tally a **route query**: it is looking for a route to a target, for this much in this tally's unit, under this lift algorithm, with the route so far (its tallies named by per-session nonces), the number of hops, and its own signed time, plus any hints the payee gave (below). One query per search per tally, never changed.
2. **Considering.** The partner's cadre sees the query arrive and takes it up as a cadre task. Its own policy decides whether to act at all: whether it accepts the algorithm and the amount, whether the query is too old or has come too many hops for its taste, whether it has capacity. Declining is doing nothing.
3. **Spreading.** If the target is the partner itself, or a partner of its own, it records an answer (below). Otherwise it records an onward query on each of its other tallies its policy chooses — never one already on the route (a cycle) — and the search spreads the same way. A party may search all its tallies with capacity, or only those its earlier records suggest (below).
4. **Answering.** A party that can reach the target records a **route answer** on the tally the query came in on: the route from there to the target, with itself added as a member under its per-lift key for this search, and its terms on that tally — its unit, its movable capacity and fee (`LiftLading`), and, at a party that crosses units, the amount it commits to on its other side at its own signed price (§ [Denominations and Exchange](#denominations-and-exchange)). A party that searched and found nothing may record that too, so its partner need not wait on it. The answer arriving is itself an event: the party upstream takes it up, applies its own policy, adds itself, and records an answer on its own inbound tally. Answers flow back toward the searcher, who scores what it receives, chooses a route, and proposes the lift along it.
5. **Ending.** Nothing expires on a clock. A party reads a query's age and hop count whenever it acts, and ignores one its policy finds stale; a searcher stops waiting when it decides to. The records stay where they are, documenting that the search happened and when, and what it found.

Queries and answers are insert-only rows: an answer is appended beside its query, never written over it, so a tally holds the search's history. Only tally partners ever see them, and hops are named by per-session nonces (`base64(sha256(sessionCode ‖ link))`): a party recognizes a tally it already holds and learns nothing of tallies it does not — MyCHIPs' privacy, no more leakage.

**Targets and hints.** A target is a key the payee hands the payer, of the payee's choosing: one minted for this payment, or a static one it reuses, even publicly — findable and linkable across searches, by its own choice. With it the payee may give **hints**: parties it is near, each a static ID, as `B` or as "the target, known to `B`". A party whose partner may be asked for a target records on their tally an **answerable target** — this key, until when — so that partner, and only that partner, knows it can answer for it; a static target is recorded once on each tally whose partner may answer for it, a minted one for as long as the payment stands. A hinted party that holds no tally answerable for the target drops the query. Hints make a search worth relaying: a party whose records show a way to a hinted party sends the query that way first, while a search with only a minted target and no hints has nothing to steer by and may spread over much of the network before it succeeds — so a prudent party gives it few hops, or none. All of this is each party's policy; the query just carries what that policy reads.

**Invoices.** A payee asks to be paid with an invoice (a QR or a link), and it chooses how much the invoice carries. At the least: the address of a node that answers for it (its phone, or a cadron) and the invoice's token there. A payer reaches that node, says it is ready to pay, and the node answers with the rest. At the most: the ID to search for, the amount and what it is for, hints, and the addresses of every node that answers for the payee. The ID is the payee's public one, which signs the invoice, or one minted for this invoice that only its tally partners know. It names the payee and never signs a lift: issuing the invoice records it as an answerable target, on each tally the payee chooses to be paid on, under the key one of its cadrons will be paid under. The payee keeps the invoice in its portfolio, so whichever of its machines a payer reaches can answer. A payer that reaches no one can still search from its own end for an ID the invoice carries. Every node the payer does reach and that agrees is another place a search can start, so a search from many ends disturbs fewer parties than one from a single end.

**Searching from both ends.** The payer's end of a search knows only the landing amount; the payee's end knows the exact amount on every tally it reaches, because amounts are worked out backward from the payee. So a search runs from both ends wherever it can:

- **The payer reaches the payee once, outside the tallies.** An invoice or payment QR the payee issues carries its target and, when it chooses, a way to reach it. The payer sends the payee the search's terms (its session code, the amount, the algorithm) as a message, the one message of a lift, between the two parties who want it to happen. The payee recognizes its own invoice, so it has every reason to take part.
- **The payee searches toward the payer.** It records a **reverse query** on its own tallies: route value to me from here, for this search. A party that takes one up adds itself with its exact amounts, its incoming amount set from its outgoing one as on the way back (fees and conversion included), and spreads it upstream by its own policy, against the flow of value.
- **The two meet.** A party that holds both the payer's query and a reverse query for the same search answers the payer's query with the route the reverse query carries from it to the payee. The payer's side prices the rest on the way back, as before.

A payee that cannot be reached, or does not join, leaves a search that runs from the payer's end only. A reverse query is a `LiftQuery` row marked `Reverse`, recorded by the side that would take the value in; answers reply only to forward queries. Each end checks capacity in its own direction, and the payer still chooses among all the routes that come back.

**What a search leaves behind.** MyCHIPs kept its route records as a cache: a fresh route found to a destination answered the next query for it at once. A Taleus lift names every member by a per-lift key, fixed before the lift starts, so an old answer cannot supply the keys a new lift needs; a live pass along the chosen route still has to collect them. What old records can do is steer: a party may send a new query first, or only, along tallies whose earlier answers reached the same target, and skip those that recently found nothing. So old records pay off most for static IDs: a hub that many payees name as a hint, or a payee that publishes a static target.

The search itself is TallyNet's: its rules (cycles dropped, a depth the query carries, members added on the way back) and its policy hooks (accept a query, offer terms on a tally, amend or refuse a route, score routes), driven by records arriving instead of by requests awaited within time budgets.

### Lift algorithms

How a lift is decided — who must promise, whose votes count, what ends a quiet lift — is its **algorithm**, and Taleus is not tied to one. A lift names the algorithm it runs under; each party judges, before it promises, whether it accepts that algorithm, and takes part only in lifts whose algorithm it can run. Under some algorithms the payee decides; under others the relays along the route vote; algorithms not yet written can be added.

An algorithm is code: a bundle named by its content hash, which runs where a party's lift work runs (§ [The cadre conducts a lift](#the-cadre-conducts-a-lift)) and does everything algorithm-specific — judging a lift before promising, deciding what to sign next, recognizing an outcome, and judging a validity claim. The host provides what the code must not hold or should not compute itself: signing with keys the machine made for Taleus (never its identity key), signature checks and hashing, the clock, and reading and recording on the party's tallies.

TallyNet's rule sets ([`packages/tallynet`](../packages/tallynet)) are the first family of such algorithms: each a document named by its hash, with a driver that signs what the rule set asks and an evaluator that decides outcomes. TallyNet's settlement engine (`SettlementNode`) runs under a Taleus host whose ports are strands: the facts it holds are those on the party's tallies in the lift, "sending" to a partner is recording on the tally they share, and a new fact on a watched tally is an arrival; value is set aside and released through `PendingLift`, `Ledger` and `LiftVoid`.

### The cadre conducts a lift

A party in a lift is its **cadre**, not one of its machines: any machine of the party that is up may carry the party's part, and a lift is not stranded when one machine goes away. Each piece of the party's lift work is a Sereus **cadre task** (`@serfab/cadre-task`, sereus `docs/cadre/tasks.md`), which picks the machine that does it without messages between machines and hands it to the next if the first does not finish:

- **Joining is a derived task.** Every machine of the party holding a tally sees a route query or a lift arrive and derives the same task; whichever machine's turn comes first answers or joins, making a **per-lift key** of its own and registering it in the lift as the party's key for that lift. If two machines both do it, the originator sees two alternative routes from the party and uses one; the lift then names one machine's key.
- **Steps that sign are pinned** to the machine whose key the lift names: its lift promise and any votes are signed with that machine's per-lift key, which never leaves it. No private key is shared across the cadre. If that machine goes away, the party falls silent in that lift, and the lift's algorithm ends it as it ends any silent participant.
- **Only an agent acts on a tally.** cadre-task may hand a step to any machine of the party, but only a machine its trading variables name as an agent on a tally can record there. A machine that is not one for a tally its step needs declines the step, and cadre-task hands it to the next machine; in a route search a machine offers only tallies it is an agent on.
- **Steps that need no key are not pinned:** carrying a partner's signed facts to another tally, or recording a lift chit or release with its proof. Any machine may do them, and each is keyed by what it records, so doing it twice records it once.
- **Deadlines are recorded, not remembered.** A lift's deadlines are in its recorded core and its algorithm's values, so a machine re-arms them from the tally.

The party's always-on machines do this in an extension package that knows nothing of Taleus in particular: a machine becomes able to do Taleus's lift work only by running the algorithm code the party consented to, in Sereus's sandbox (sereus `docs/design/cadre-task.md`). Only cadrons that hold an agent key do it (§ [Keys](#keys)); a phone does not.

### Keys

- **Person keys** on a tally (`PartyKey`) sign the party's own deliberate acts — direct chits, credit terms, trading variables, closing — each approved by a person.
- **Agent keys** are Taleus keys held by the cadrons a party chooses to act for it in lifts — MyCHIPs' tally agents, now a set per party. Each such cadron makes its own agent key, keeps it, and publishes its public half to the party; it is never the cadron's identity key, so code that signs with it cannot sign as the machine. The keys are named in the party's **trading variables** (`TradingVariable`, signed with a person key), so one signature grants both the limits and who may act within them, on the contract itself and in the partner's presence. One agent is the simple choice; more cadrons with agent keys keep the party taking up and finishing lifts while some are down, at the price of a trading-variables revision on each tally, signed by the person, whenever one is added or removed. The latest revision governs. A conditional chit signed by an agent stays valid after that agent is removed, as a key's past signatures survive its revocation. A phone holds no agent key.
- **Per-lift keys** are made by the acting cadron for one lift, kept on that machine only, and named in the lift's core. The party's lift facts in that lift — its lift promise, votes, releases — are signed with it, so the lifts a party takes part in cannot be linked to each other by a key other parties see.

The tally ties them together. A conditional chit records the lift it belongs to and the party's per-lift key in it, and is signed by one of the party's current agent keys: the schema refuses one whose signer is not an agent of its issuer, as it refuses a direct chit not signed by its issuer, so a partner cannot move value away from the other party in a lift. Only the tally partner sees which agent stands behind a per-lift key; the other members of the lift see the per-lift key alone.

Adding a cadron to a cadre and making it an agent are separate acts. When a party records its trading variables, the app shows which of its cadrons hold agent keys and which are named, and offers to change the list, on all its tallies in one confirmation.

A person key takes part in a lift only where an algorithm asks a person to decide (in TallyNet, steps marked `key: high, human: true`); the algorithm's code says how such a step is confirmed.

### What TallyNet provides, and what Taleus does

TallyNet ([`packages/tallynet`](../packages/tallynet), depending on nothing else in this repo) provides what any host of the protocol must do alike: a family of lift algorithms (rule sets and their evaluator, the drivers that sign what a rule set asks, the status a screen shows: `liftStatus`, `attentionState`, `attentionEvents`), the digests and signature preimages, the route search's steps from every end, one settlement step at a time (`runStep`), and the standard lift terms (`tallynet/terms`: amounts in a unit, conversion at a party's own rate, MyCHIPs fees, the out-and-back checks). It knows nothing of tallies, Quereus or Sereus.

Taleus provides the host: the tally schema that records a lift's facts and decides who may sign them (agents); reading what the terms need from its own data (units from contracts, room and fees from trading variables and balances, rates from signed prices); the binding of the ports to strands, keys and cadre tasks; invoices; and the model and screens. The consumer guide for TallyNet's ports is [`packages/tallynet/docs/integration.md`](../packages/tallynet/docs/integration.md).

### Mobile and offline participation

Lift work is a cadron's. A phone holds no agent key and takes no autonomous step in a lift: it neither relays nor answers searches, because a phone that joined a lift and slept would strand its partners' value until the lift's deadlines ended it. So a party with no cadron takes no part in lifts. Its direct chits, invoices to partners and everything else on its tallies work as before.

What a person does by hand still starts on the phone: paying an invoice, or a clearing lift that moves value from one of their tallies to another. The phone records the request in the portfolio, signed with the person's key — what to pay or move, and up to what cost — and one of the party's agents carries it out as a task: it searches, chooses the route within those limits, starts the lift and signs its steps. The phone follows the lift's progress as its facts arrive on the tallies. The person authorizes; a cadron acts.

Hibernation costs nothing extra: a lift fact is a strand write like a chit, and wakes a hibernating strand the same way.

## Client Application

The mobile client is the **`taleus-app`** package.

- **TypeScript + React Native** (bare). The app embeds a cadre node directly (`@serfab/cadre-core`), with strand filter `sAppId:taleus` so it only participates in tally strands plus the user's control network. It consumes the platform-neutral **`taleus-core`** library for tally logic and negotiation, and records the person's requests for payments and clearing lifts, which the party's cadrons carry out.
- Mobile nodes run the **transaction profile** (no storage rings); users who want durability and reliable lift participation add an always-on node to their cadre — a **`taleus-node`** trading service (the always-on lift agent + `/tallynet/1.0.0` endpoint) running alongside a durable cadre node (`cadre-host`, `cadre-cli`, or a provider) that replicates every tally strand.
- Storage on device via Quereus's NativeScript plugin (`quereus-plugin-nativescript-sqlite`); the `taleus-core` library itself is platform-neutral and also runs in Node (the `taleus-node` headless agent) and the browser.
- App surfaces: tally list + balances (per denomination), formation (QR invite/scan), negotiation (certificates, contract, terms), payments/invoices, lift activity, and cadre management (delegated to Sereus UX patterns).

### A tally that cannot be read

The store provider tells, without waiting, whether a tally can be read now (`StoreProvider.condition`):
- `readable`;
- `starting`: being opened (a node starting, a strand woken or rebuilt);
- `syncing`: joined, awaiting its first copy from the partner;
- `failed`: the node could not start the strand;
- `missing`: the node knows nothing of it a minute after starting, and the party's control database has no row for it, founded or joined. Sooner, or while a launch is retried, it is still `starting`. Just after a start the node has offered no strand yet, and its control database briefly reads empty.

A tally that is not readable is listed as last read, flagged with why, and so is one whose data cannot be reached just now (`unreachable`). One such tally never fails the list, the attention list or the position.

Opening a `missing` or `failed` tally fails at once, since waiting would never bring it. One `starting` or `syncing` is waited for, within the store's patience, so an act right after a restart still goes through. Only a `missing` tally can be removed from the list.

### Delivery of a party's own acts

Each single-row act (a chit, a request, a decline, a close request) is one transaction, and its id comes back with the write. The store keeps a small device-local **write log**: each act's key (`actKey`: a chit's or request's id, `decline:<request id>`, `close:<side>`) and its transaction. It is kept in a file in the CLI's party folder and in a key of the phone's session store, never in the strand. The store reads where the transaction stands from the strand (sereus `docs/strands.md`, "A commit's durability" and "Offline mode") and reports it as the entry's **delivery**:

- `waiting` or `sending`: queued on this device.
- `here-only`: recorded, not yet held by the counterparty, and followed.
- `unconfirmed`: recorded, and nothing will report when it arrives.
- `delivered`: the counterparty holds it.
- `not-recorded`: the network refused it.

A queued write the counterparty could still make fail is marked `mayFail`. The tally's `undelivered` amount is what this party's travelling chits gave: movement the counterparty does not hold yet, not a part of the balance owed. A refused act stays listed (`unrecorded`) until the party acknowledges it.

Waiting is normal, so it is not an alarm by itself. The store also says whether this side **reaches** the counterparty's, from the strand node's live connections (`taleus-sereus` `reach.ts`):
- `no-network`: no connection at all.
- `partner-away`: only relays.
- `connected`: any other peer, direct or through a relay's circuit.

A watchdog over each tally's store (`DeliveryWatch`, taleus-core) counts only connected time. An act still `waiting`, `sending` or `here-only` after three minutes of it is **stalled**: something is wrong on the way. The stalled act goes on the attention list. The clock samples reach every 15 s, but only while an act travels and someone is watching.

The phone runs the strand in **offline mode**: a write returns once it is saved on the device. The CLI stays synchronous by default, so the stack's latency stays measurable; `--offline` opts in. A chit is the issuer's own promise, keyed by a fresh id, and no other chit has to come before it. So a queued chit is assured, unless it answers a request.

## Tally Lifecycle

| State | Meaning |
|---|---|
| Forming | Strand exists, parties seating / negotiating; no signed contract yet |
| Open | Contract bilaterally signed; ledger active |
| Closing | Close requested (a `CloseRequest` row exists, `CloseState = 'closing'`); irreversible; direct chits accepted either way, lift pledges only toward zero |
| Closed | Settled balance zero after close with no pending lift in flight (`CloseState = 'closed'`); terminal — no further activity accepted; strand may hibernate / be archived |
| Void | Formation abandoned before contract signature |

**Closing** and **Closed** are schema-backed: the `CloseRequest` table, the derived `CloseState` and `TallyClosed` views, the pledge closing gate (`PendingLift.ClosingReducesReserved`) and the closed gate (`NotClosed`). **Forming**, **Open**, and **Void** depend on contract/formation state the schema does not materialize today, so `CloseState`'s `'open'` means only "no close request filed", not a distinction among those three. Once `CloseState = 'closed'`, the strand may be **permanently hibernated / archived via Sereus**; the insert-only, replicated data remains as dispute evidence. That archival is a Sereus/app-layer action, not a schema constraint.
