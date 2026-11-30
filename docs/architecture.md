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
| Denomination | All tallies denominated in CHIPs | **Contract chooses the denomination**; exchange rates connect tallies of different units |
| Lifts | Site servers run ChipNet over the tally graph | Party agents run the lift protocol directly, peer-to-peer, across denominations |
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

Taleus is more than a passive sApp. A pure sApp is a schema plus a client UI over generic strands; Taleus additionally runs **node-resident** logic — the always-on lift agent and the `/tallynet/1.0.0` peer protocol — that the platform does not model. That extra logic lives in `taleus-node`. For v1 it runs as a **client of the party's Sereus cadre** (it connects to a running cadre node to reach the tally/portfolio strands and opens the TallyNet transport itself), *not* as an embedded cadre plugin. Folding the agent into the cadre process as a Sereus plugin needs a plugin runtime Sereus does not yet expose, so it is deferred; keeping the service a separate client removes that dependency. The phone (`taleus-app`) embeds a cadre node and runs the agent best-effort while awake; a party wanting reliable lift participation adds a `taleus-node` to its cadre.

- **Sereus** provides invitation-based formation, per-strand libp2p networks, membership/RBAC, multi-device cadres, hibernation, and mobile wake. See [`../../sereus/docs/architecture.md`](../../sereus/docs/architecture.md).
- **Quereus** executes the Taleus sApp schema. Its `verify()`-gated CHECK constraints are the enforcement point for all tally cryptography — every insert must carry a valid signature or the distributed transaction fails.
- **Optimystic** replicates the strand's data across the cohort (both parties' cadres) and provides transaction atomicity.
- **TallyNet** (Taleus's port of [gotchoices/chipnet](https://github.com/gotchoices/chipnet), MIT) discovers lift routes through the tally graph and coordinates atomic multi-tally commits. Its transport is callback-based, so Taleus carries its messages over the parties' existing peer links.

## Core Concepts

- **Party**: a person or entity. Within a tally, identified by a `Sid` (party ID — hash of the first-revision party key) and represented on the network by their Sereus cadre.
- **Tally**: a credit relationship between exactly two parties, embodied as one private, closed, two-party strand. The **stock** holder is normally the vendor/creditor side; the **foil** holder the client/debtor side.
- **Denomination**: the unit of account a tally is kept in — CHIPs, a national currency, or any unit the parties agree on. Chosen in the contract; fixed for the tally's life.
- **Chit / Ledger entry**: a signed pledge of value from one party to the other, as an integer count of the denomination's smallest unit. The net sum of chits is the tally balance.
- **Contract**: the legal agreement governing the tally, referenced by content address (CID) and accepted by both signatures. Its arguments carry the denomination and a reference to each party's operative credit-terms revision (the terms themselves are unilateral — see **Credit terms** below).
- **Credit terms**: the credit limit and notice (call) period each party extends to the other. **Unilateral** — only the grantor signs — so they live in their own per-party, revisioned `CreditTerms` table, not as contract columns; the bilateral contract covers the terms in force at acceptance by referencing each party's operative revision. This is the split from the **denomination**, a *bilateral* contract argument both parties sign (one unit binds both sides of every chit) that attaches as `TallyContract` columns.
- **Trading variables**: per-party automation parameters (`target`, `bound`, `reward`, `clutch`) that tell the lift agent what balance changes this party will accept and at what cost.
- **Exchange rates**: per-party quotes for converting between the denominations of that party's own tallies, letting lifts cross denomination boundaries.
- **Lift**: an atomic transaction around a cycle (or chain) in the tally graph that shifts balances without changing anyone's net worth — the credit-clearing mechanism.

## A Tally Is a Strand

Each tally maps to exactly one Sereus strand:

- **Closed strand, two members.** The strand carries a membership key; only the two parties (and their cadre nodes) can read or write it. The cohort is the union of both parties' cadres, so the tally survives any single device being offline.
- **sApp schema.** The strand applies the Taleus schema ([`packages/taleus-core/schema/`](../packages/taleus-core/schema/)) alongside the standard Sereus `Strand` membership schema. All tally rules live in the schema as constraints — there is no trusted server to enforce them.
- **Latency hint `interactive`.** A party may hold hundreds of tallies; nearly all hibernate nearly all the time. Sereus's hibernation system (check-in wake, push wake to suspended phones) brings a tally strand online when a chit, negotiation step, or lift touches it.
- **50/50 governance.** Both parties' cadres participate in the strand's Optimystic cohort. Neither party can unilaterally rewrite history: rows are insert-only and every mutation is signature-gated by the schema, so even a party whose nodes outnumber the other's cannot forge the other's signature.

The party-level *portfolio* — which tallies I hold, my exchange-rate quotes, in-flight lift bookkeeping, app preferences — is private state: never shared into any tally strand, yet visible to *all* of the party's own devices (phone plus any always-on cloud/NAS node that runs the lift agent). It replaces the MyCHIPs user database and lives in its own **single-party Sereus strand**, described under [Portfolio](#portfolio).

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

**Offer semantics.** A proposal is identified, ordered, and carries an expiry; more than one may be outstanding at once. Either party may countersign **any** unexpired outstanding proposal — including one a later proposal was meant to supersede. This is deliberate: in a distributed system a countersignature can be in flight while a revision is being sent, and arbitrating that race by timing would require a retraction protocol that buys little. A second proposal is a suggestion, not a withdrawal. When two proposals end up fully signed, the **later-drafted one governs** — precedence follows the proposal's own version ordering within the tally, not the order the signatures arrived, so both parties reach the same answer without a clock. Expiry is therefore the backstop that ends a proposal's acceptability; whether a refusal is *additionally* recorded, so the offeror learns of it rather than watching a clock run out, is an open design question (`feat-offer-lifecycle`). The protection against an unwanted agreement is exit, not retraction: either party may file a `CloseRequest` at any time, and close cannot be refused once the balance settles. The contract itself is fixed for the tally's life — parties wanting a different contract start a new tally. A later proposal, countersigned, becomes a new `TallyContract` revision only to re-reference each party's operative `CreditTerms`; `DenominationImmutable` keeps the unit fixed, and the contract CID is likewise expected not to change (not yet schema-enforced).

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
| `TradingVariable` | Each party's published lift policy, revisioned: `Target` (ideal balance to accumulate via lifts), `Bound` (maximum to accrue), `Reward` (fee ratio for accumulation above target), `Clutch` (fee ratio for drops). MyCHIPs semantics, expressed from the issuing party's perspective. |
| `Invoice` | A signed **payment request**: one party (the `Requester`) formally asks the counterparty to pay it a fixed number of units. Insert-only, requester-signed. Answered by exactly one `Ledger` chit that references it and pledges the exact amount from the *other* side; may instead be declined or left to expire. Never gated against credit limits — a request is not a commitment. |
| `InvoiceDecline` | A signed refusal of an invoice by the **payer** (the counterparty of the requester). One row per invoice, only valid before the invoice is answered by a chit. Expiry needs no such row (it is time-derived); an explicit decline does. |
| `CloseRequest` | A signed, **irreversible** close request — one row per party (either or both may file), moving the tally to *Closing* until its balance reaches zero, then *Closed* (terminal). Closing gates only lift pledges, toward zero; direct chits stay ungated, so the counterparty's balance stays recorded and collectible. Distinct from setting a zero credit limit, which leaves the tally *Open*. Insert-only, requester-signed, `Cid`-bound digest. |
| `Ledger` | Chits: issuer, units (positive integer, smallest denomination unit), date, reference/memo, issuer signature, chained balance, and an optional `InvoiceId` linking the chit to the invoice it answers. A `Kind` column distinguishes a **direct** chit (issuer-signed) from a finalized **lift** chit (`Kind = 'lift'`: issuer signature/`InvoiceId` absent, authorized instead by a **voter majority** the `LiftFinalize` constraint recomputes from the row's own record-evidence columns — the voter set, their signatures over the record digest, and the proof this edge's leg is one they signed). Both carry a real settled balance delta and chain identically. |
| `PendingLift` | A **conditional** lift pledge on this tally (edge), issuer-signed like a direct chit but keyed by the lift's globally-unique `LiftId`. It **reserves** capacity while open but does *not* move the settled balance; it settles into `Ledger` (as a `Kind = 'lift'` row) only when the lift's voters commit, or is voided by `LiftVoid`. This is how many independent tally strands commit a lift atomically with no cross-strand transaction — each strand independently verifies the *same* voter majority over the *same* record. (`RefereeKey` survives as an inert settlement-anchor column, in no settlement digest; see § *Settlement model*.) |
| `LiftVoid` | A **voter-majority void** of a pending lift — an explicit abort or a post-timeout void (the same mechanism; parties never unilaterally void). `VoidMajority` recomputes a majority over the `NC` face, the exact mirror of `LiftFinalize`. One row per lift; the `C` and `NC` faces sign distinct bytes (the kind is in the record digest), so a commit signature can never be replayed as a void. Voiding writes no settled row — the pledge drops out of the reservation set, releasing its capacity. |

Alongside the tables, the schema defines views. `RegisteredKey` is every key ever introduced for a party — normal `PartyKey` adds plus counterparty-attested `PartyKeyAdoption` keys — and `AuthorizedKey` is that set minus every `PartyKeyRevocation`: the authoritative "who may sign for this party right now" set that all signature-gated tables resolve their `SignerKey` against. The rest compute lift capacity in place. `PerspectiveBalance` is the **settled** balance as each party sees it (direct chits plus *finalized* lifts — positive means accumulated value); it is the authoritative signed balance. A parallel **reserved** balance folds in *open* pending lifts: `OpenPendingLift` is the unresolved-pledge set (a `PendingLift` with neither a finalize nor a void), `ReservedBalance` adds those pledges' deltas to the settled balance, and `ReservedPerspectiveBalance` is that per party. New pledges and new direct chits are gated against the reserved balance so concurrent lifts cannot collectively over-commit, and `LiftLading` (per direction: units movable free up to the receiver's target, further units to its bound at the receiver's `Reward`, with the releasing party's `Clutch` applied to the whole amount) advertises capacity from the *reserved* balance, so an open pledge already shrinks advertised room. A finalize moves a pledge's delta from reserved into settled, leaving the reserved total unchanged. Two more derive **invoice** state, which is never stored: `InvoiceState` labels every invoice `open` / `declined` / `expired` / `paid` (precedence in that order, `paid` first, so the state stays deterministic even in a self-inflicted decline-and-pay race), and `OpenInvoice` is the still-open subset the lift agent reads as an advisory signal of upcoming balance movement — deliberately *not* folded into `LiftLading`. `CloseState` derives the tally's wind-down state — `open` (no close request filed), `closing` (a `CloseRequest` row exists but the tally is not at zero), or `closed` (settled `Ledger` balance zero *and* no open pending lift) — from `CloseRequest`, the settled balance, and `OpenPendingLift`. Trading variables live in the shared strand deliberately — they are signed, unilateral policy the counterparty's lift agent must read to advertise route capacity. Exchange rates, by contrast, span multiple tallies and stay in the party's private **portfolio** — a separate single-party strand ([Portfolio](#portfolio)), never this shared tally strand, so no counterparty ever reads them.

### Why constraints instead of a consensus protocol

In MyCHIPs, the two copies of a tally could diverge, so a chit consensus protocol existed to reconcile them. In Taleus there is one logical database; Optimystic's transaction layer orders writes, and Quereus constraints decide validity identically on every node. A malicious party can refuse to participate (liveness), but cannot commit a row the schema rejects (safety). Each party's cadre retains a full replica, so either party can always prove the tally's signed state in a dispute — the same evidentiary property MyCHIPs' hash chains provided.

### Key recovery

A party signs its tally rows with keys from its `PartyKey` authorized set, not a single "current" key. That set is what makes losing a device survivable, and it deliberately mirrors the way a Sereus **cadre** recognizes a *set* of `AuthorityKey`s rather than one key (see [`../../sereus/docs/architecture.md`](../../sereus/docs/architecture.md), *AuthorityKey* / multi-authority cadres). Two recovery paths follow:

- **Cadre-assisted recovery (device loss — the common case).** Each of a party's cadre nodes (phone, plus any cloud/NAS node) can register its own key on a tally. If the phone is lost, a surviving node's key is still authorized: it signs a `PartyKeyRevocation` for the lost key and registers the replacement device's key, with no counterparty involvement. This is the tally-layer counterpart of Sereus's "a surviving cadre node re-enrolls a fresh device" after an enclave loss (see *Reinstall & recovery behavior* in the Sereus docs). Where each key's *secret* actually lives — one key per device enclave, versus a single key replicated across the cadre's control network — is a Sereus-layer concern, not modeled in the tally schema.
- **Total loss (every authorized key gone).** The set is empty and nothing inside the tally can sign a new key into it; the `NotLastKey` guard on revocation deliberately keeps a party from revoking its way into this state. Recovery then needs the human trust between the two parties — a bilateral **counterparty re-key ceremony**, recorded in `PartyKeyAdoption`. This is the one path that introduces a key into a party's authorized set *without* an existing key of that party, so it is deliberately bilateral: the recovering party generates a fresh key out-of-band and **self-signs** it (proving possession), and the **counterparty attests** it with one of its own currently-authorized keys (the human "yes, this really is you"). The party's `Sid` is unchanged — the ceremony re-keys an existing party, it never mints a new identity, so all history stays valid and the two-party invariant holds. Once the adopted key is authorized, normal add/revoke resumes: the party registers its new devices' keys and revokes the lost/stolen ones (now permitted, because `NotLastKey` sees the adopted key). Adoption is allowed even when the set is non-empty, which also serves the all-keys-*stolen* case — an honest party gets a counterparty-blessed fresh key *before* revoking the thieves. The counterparty is the recovery trust root: its attestation is the only thing authenticating the recovering party, so a malicious counterparty can unilaterally re-key its counterpart — it generates (or reuses) a key it controls, self-signs, and attests with its own authorized key, satisfying every guard alone. That is inherent to a two-party human-trust root and out of scope by design: the self-signature proves only that the adopted key is a real keypair whose holder consented, not *which* party generated it, because in total loss the recovering party has no surviving secret to prove it with. The app must surface the counterparty's attestation as the trust decision it is.

Regaining tally-signing authority this way is the **app layer**, and it presupposes the recovering party can still read and write the closed strand. A party that lost all its cadre nodes also lost its **Sereus strand-membership key** and its **cadre authority keys**, so the counterparty must *first* re-admit the party's fresh cadre into the strand at the Sereus layer (the invite → join handshake, `addMemberByAuthority` — see [`../../sereus/docs/architecture.md`](../../sereus/docs/architecture.md), *Invite → join handshake* and *Reinstall & recovery behavior*). The ordering is therefore two-layer: **Sereus re-invite (regain strand access) → Taleus `PartyKeyAdoption` (regain signing authority).** Taleus does not reinvent strand re-admission — it depends on the Sereus mechanism, the same way cadre-assisted device recovery mirrors Sereus's surviving-node re-enrollment rather than inventing a parallel scheme.

Because a stolen key's *past* signatures were checked once at insert and are never re-validated, revocation is forward-only: it cannot retroactively invalidate history, only stop future signatures. The gap between a key being compromised and its revocation committing is an inherent race in a two-party unilateral-chit ledger — bounded in practice by fast revocation, tally close, and the counterparty ceremony.

## Portfolio

The **portfolio** is a party's private financial state — the list of tallies it holds, its exchange-rate quotes, its in-flight lift bookkeeping, and its app preferences. It replaces the MyCHIPs user database. Two properties define it: it is **private** (never shared into any tally strand, so no counterparty ever reads it) yet must be **visible to all of the party's own devices** — the phone and any always-on cloud/NAS node that runs the lift agent, which reads quotes and lift state at decision time.

### Why a single-party strand

The portfolio lives in its own **single-party Sereus strand** — a closed strand whose only member is this party, carrying the Taleus portfolio schema ([`packages/taleus-core/schema/portfolio.qsql`](../packages/taleus-core/schema/portfolio.qsql)). A single-member closed strand is a supported Sereus configuration (the founder-bootstrap / solo path), and its cohort is just this party's own cadre, so ordinary strand replication carries the portfolio to every one of the party's nodes, including the always-on lift-agent node.

The alternative — stuffing this state into the Sereus **control network** (the private Optimystic network of only the party's own cadre nodes) — was rejected: the control network's schema is platform-owned (`Strand`, `AuthorityKey`, `CadrePeer`, …; see the Sereus docs, *Control Network*), and Sereus's own guidance keeps application data in an sApp strand, not the control schema. A single-party sApp strand cleanly separates app state, reuses strand replication + hibernation, and is naturally caught by the phone's existing `sAppId:taleus` strand filter.

**Same `sAppId`, two schemas.** The phone runs one cadre node with one strand filter (`sAppId:taleus`), so both the portfolio strand and every tally strand share `sAppId = taleus` to be picked up. `sAppId` is a filter tag, not a schema identity — each `Strand` row names its own sApp schema, so one `taleus` sAppId hosts both the two-party tally schema ([`packages/taleus-core/schema/draft1.qsql`](../packages/taleus-core/schema/draft1.qsql)) and the single-party portfolio schema. The app tells a portfolio strand from a tally strand by the `PortfolioCore` marker row (below), not by member count — a tally mid-formation is also briefly one member.

### Tables

The portfolio schema keeps the house style of the tally schema — **insert-only, revisioned, latest-wins views** (it mirrors `TradingVariable`) — but carries **no signatures**. The tally schema is signature-gated because it defends against a counterparty; the portfolio's cohort is a single cadre (the party's own devices), so the Sereus strand-membership layer (only this cadre may write) is the sole write gate and no `verify()`/signature constraint is needed. State advances by appending a revision; a view exposes the current row.

| Table | Purpose |
|---|---|
| `PortfolioCore` | Singleton marker + owner identity (`OwnerSid`). Its presence is how the app recognizes a strand as *the* portfolio (a tally strand has `TallyCore` instead). |
| `TallyRegistry` | One revisioned entry per tally the party holds — role (stock/foil), counterparty, cached denomination/state/certificate/balance. A **display index** over the party's tally strands, not authoritative tally state. |
| `LiftJournal` | In-flight lift bookkeeping: the agent's cross-tally correlation of a lift in progress (which lift, which edges, what state). The authoritative per-edge state is the pending lift chit in each tally strand's `Ledger`; this is the private map the agent drives discovery/commit from. |
| `AppPreference` | Revisioned key/value app settings (display currency, notification preferences, …). |
| `ExchangeRateQuote` | The party's per-denomination exchange-rate quotes (added by `feat-exchange-rate-quotes`); private, revisioned, unsigned. See [Denominations and Exchange](#denominations-and-exchange). |

**Identification.** Among the `sAppId:taleus` strands, *the* portfolio is the one carrying a `PortfolioCore` row whose `OwnerSid` equals this party's own `Sid`. This is self-locating — there is no external pointer to lose, and the marker (not member-count-of-one) is what distinguishes it from a tally strand mid-formation.

### Consistency across devices

Both the phone and the always-on node are members of the same single-party strand cohort, so plain Optimystic replication carries a write from one to the other. There is no cross-party consensus (single party), only intra-cadre replication. No read-your-writes guarantee is asserted *across* devices: if the phone edits a rate quote and the write has not yet replicated when a lift decision fires on the always-on node, the agent reads the prior revision — acceptable, and for rate quotes bounded by the quote's own validity window. Concurrent edits from two devices each append a new revision; the `(Key/StrandId/LiftId, Revision)` primary key plus Optimystic write ordering serialize them (the same mechanism as concurrent `PartyKey` adds), rejecting the loser's duplicate revision — latest committed revision wins, the loser retries against the new max.

### Recovery

The portfolio is the *map* of the party's financial life, so losing it must not lose tallies — and it does not:

- **Tallies recover independently.** Each tally is its own strand whose cohort includes the counterparty; it is recovered via cadre membership + `PartyKeyAdoption` ([Key recovery](#key-recovery)), entirely without the portfolio.
- **The registry is reconstructible.** `TallyRegistry` is an index over strands the cadre already belongs to. The control network's `Strand` view lists every strand this cadre operates; re-enumerating the `sAppId:taleus` strands and reading each tally's `TallyCore`/`TallyContract` rebuilds the registry from scratch. A lost portfolio strand therefore costs no tally.
- **Quotes, lift journal, and preferences are NOT reconstructible** — they are private policy/bookkeeping with no external source. Their durability rests on the portfolio strand replicating to a durable node (the always-on cloud/NAS node the party adds for the lift agent) plus optional user export. A phone-only party that loses its phone loses its quotes and preferences (not its tallies) — the same durability tradeoff Sereus states for a single-device cadre. The portfolio is **not** recoverable from counterparties.

### First-launch reconciliation (double-create)

Two of the party's devices can both check "no portfolio exists yet" and both create one at first bring-up (they share the control network's `Strand` view), yielding two portfolio strands. The schema cannot prevent this — they are separate strands. The app-wiring layer ([`backlog/feat-portfolio-app-wiring`](../tickets/backlog/feat-portfolio-app-wiring.md)) resolves it deterministically: on detecting more than one portfolio strand for `OwnerSid`, keep the one with the lexicographically-lowest `StrandId`, migrate the loser's rows into it, and drop the loser from the cadre. Migration is **not** a blind append — the revisioned tables are keyed `(StrandId|LiftId|Key, Revision)`, so a loser row whose key already exists in the survivor collides on the primary key (and on `RevisionMonotonicInt`). Migration therefore re-inserts each loser row at the survivor's current `max(Revision)+1` for that key; where both devices independently advanced the *same* key, the later-migrated revision wins (a last-writer-wins reconciliation, acceptable for private cache/preference state). `PortfolioCore` is a singleton *per strand* with no revision — the survivor already has its own, so the loser's identical marker is simply discarded, not migrated. The schema side is built to survive all of this: every table is keyed so the survivor can absorb the loser's rows by renumbering, and nothing is signature-gated, so a device may write the migrated rows freely.

## Denominations and Exchange

Every tally is kept in the denomination its contract names. CHIPs remain the reference unit for the network at large, but a tally between an employer and employee can be kept in an hourly wage unit, a merchant tally in a national currency, and so on. `Ledger.Units` is always an integer count of the denomination's smallest unit (the contract defines the scale, e.g. milliCHIPs or cents).

Denominations partition nothing: the tally graph stays one graph, and lifts cross denomination boundaries at the parties that hold tallies in more than one unit. Such a party quotes **exchange rates** — private trading policy in its portfolio — stating the ratio at which it will pass value between two of its tallies' denominations (typically with its conversion cost or spread folded in, the multi-denomination generalization of `reward`).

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

### Exchange rate quotes

A party that holds tallies in more than one denomination stores its conversion policy as **exchange rate quotes** in its portfolio ([`packages/taleus-core/schema/portfolio.qsql`](../packages/taleus-core/schema/portfolio.qsql), `ExchangeRateQuote`). A quote is *private* — read only by the party's own lift agent at decision time, never shared into a tally strand. This is the key distinction from a **trading variable** (`TradingVariable`), which a party publishes *into the shared tally strand* for the counterparty to read: an exchange rate is the party's own internal cost of crossing between two of its denominations, so no counterparty ever reads the quote itself.

There is no mechanism for publishing rates. A lift, though, needs each converter to **commit** to the amounts it will pass at, so the participants of that lift can infer the effective rate used for it. That disclosure is inherent and accepted. What stays private is the standing quote: the rational, its spread breakdown, its validity window and revision, and the rate offered to any route the party is not asked to carry. The converter applies its own quote and discloses only the resulting amounts (§ [Denomination-aware discovery](#denomination-aware-discovery)).

**Holding a quote is the opt-in to convert**, and it applies across all of the party's tallies in that pair of denominations. Narrowing which tallies may bridge is done with each tally's own limits (its trading variables); a per-tally-pair allow list or rate override would be a later, expert feature. The lift protocol is indifferent to either: each node answers a search and decides whether to propagate it by its own policy.

Each quote is **directional**: a pair needs two rows (`From→To` and `To→From`) because the spread is asymmetric. `RateNum/RateDen` is the effective rate — a rational for integer-exact math — with the party's conversion cost (spread) already folded in, the multi-denomination generalization of a trading variable's `reward`. Optional `Mid*`/`SpreadPpm` fields record the mid-market rate and applied spread for display and for re-deriving the effective rate; a negative spread (a subsidy) is permitted, mirroring `reward`'s signed semantics.

The rate is defined at each denomination's **display unit** (1 USD, 1 CHIP), *not* at smallest-unit granularity — so a quote is independent of any tally's per-contract divisor. Divisors enter only at conversion time, from each edge's own contract. Quotes are revisioned and carry a validity window (`ValidFrom`/`ValidUntil`); the lift agent reads the latest revision valid at decision time. Guards: `RateNum > 0`, `RateDen > 0`, `ValidUntil ≥ ValidFrom`.

### Cross-denomination conversion

Value flows from payer toward payee. Discovery walks the route **backward from the payee**, converting the required amount denomination by denomination until it reaches the originator's own edge. At each conversion boundary, let the downstream tally (nearer the payee) be denomination `D_out` at divisor `d_out`, with required amount `req_out` (integer smallest-units of `D_out`) already computed; the upstream tally (nearer the payer) is `D_in` at divisor `d_in`; the intermediary between them quotes `RateNum/RateDen` from its `ExchangeRateQuote` row for `From = D_in, To = D_out` (in-display per out-display). The required upstream smallest-units are:

```
req_in = ceil( req_out * RateNum * d_in  /  ( RateDen * d_out ) )
```

All whole-number arithmetic, one ceiling. The party paying the upstream edge rounds **up** so the downstream party is never shorted; the sub-unit remainder (< 1 smallest-unit of `D_in` per edge) is borne upstream. The degenerate single-denomination case — same denomination, equal divisor, no spread — is `RateNum = RateDen = 1`, `d_in = d_out`, so the ceiling is a no-op and the math reduces exactly to MyCHIPs behavior.

Discovery accumulates `req` across every boundary end-to-end; the value at the originator's own edge is the exact source-denomination cost of delivering the target amount, presented before commit. Trading-variable fees compose per the existing `LiftLading` rule (`NewRate = PriorRate + MyRate × (1 − PriorRate)`) and apply per edge alongside the conversion — the conversion is the multiplicative change of unit, the fee ratio the accumulated cost.

**Who absorbs the rounding dust: the originator** — the payer for a linear lift or payment, the initiator for a circular clearing lift. Every intermediary and the payee receive at least their exact integer due; the per-edge ceiling dust accrues upstream to the originator and is disclosed as part of the exact source cost during discovery. A route of N conversion boundaries can therefore add up to N sub-units of extra originator cost — bounded and acceptable. Commit then binds each edge's integer units in that edge's own denomination (the ceiled values), so no participant bears rate movement after signing; a quote that expires between discovery and commit still binds the discovered terms, the quoting party bearing the movement within the window it chose.

**Overflow.** `req_out × RateNum × d_in` overflows 64 bits on a large amount × large rate × large divisor, so the conversion helper reduces `RateNum/RateDen` to lowest terms and computes the intermediate product with **BigInt** (cross-platform), taking the ceiling via integer division. This is a fixed decision, recorded as a `NOTE:` at the rate definition in [`packages/taleus-core/schema/portfolio.qsql`](../packages/taleus-core/schema/portfolio.qsql) and implemented at [`packages/taleus-core/src/lift/convert.ts`](../packages/taleus-core/src/lift/convert.ts) (`convertBoundary`) — a pure function with no TallyNet or network dependency, so it does not regress to a native 64-bit multiply. The lift agent (`9.2-tallynet-bind-and-settle`) is its consumer, not its home.

A **missing or expired quote** at a boundary means that edge cannot convert, so discovery prunes the route — the agent never fabricates a rate.

**A circular lift that crosses denominations** is, for its originator, the same move as a linear lift passing through it: going out on a tally in `C` and returning on a tally in `D` changes its position exactly as passing a lift in on `D` and out on `C` would, so the same directional quote (`From = D, To = C`) governs both. Holding that quote is the only gate. The one difference is who sets the rate: an intermediary converts at its own quote, whereas an originator receives whatever amounts the loop's other converters commit to, so it accepts the route only when the loop's effective rate (rounding dust included) is no worse than its quote. The rule is the same whether a person or the agent starts the lift; the lift machinery provides initiation and this acceptance check, and leaves the choice of who initiates to its caller.

## Ledger Operation

- **Direct payment**: issuer inserts a `Ledger` row pledging `Units` to the other party, signed with one of the issuer's authorized `PartyKey`s (named in the row's `SignerKey`). The row's key is its `Id`, generated by the issuer and covered by the signature. The ledger is a **set** of signed chits, not a chain: no running number and no stored running balance, so two parties writing at once never contend, and a chit queued offline lands however the other party's chits interleave. The balance is their sum (`SettledBalance`): foil-issued chits add, stock-issued subtract. A chit also carries `At`, the instant its issuer made it, signed: history reads in date order, then `At` order, and a history's "balance after" each entry is computed for display in that order.
- **No credit gate**: a chit is the issuer's own promise, like a cheque. Duly signed by the party whose position it worsens, it is accepted at any time, for any amount, over any credit limit, in either direction while the tally is closing — refused only once the tally is **Closed** (see [Tally close](#tally-close)). The credit limit (`CreditTerms`) says how much a party will extend in exchange for goods or services — "you can owe me up to $500" means the counterparty can expect up to $500 of product or service on credit, to pay within terms by a lift or reciprocal trade. It is enforced by the creditor declining to deliver, never by refusing the record: a pledge past the limit is recorded, both parties are warned, and the creditor may lift it away before giving anything for it. This is MyCHIPs' rule (its `learn-tally.md`: "there is not necessarily a system mechanism to prevent a debtor from pledging more than his credit limit"). Lifts are governed by trading variables in the agents ([trading-variables.md](trading-variables.md)), not by the credit limit and not by the schema. The schema still guarantees what a signed record is: an authorized issuer's valid signature (`SignerAuthorized`, `SignatureValid`), a contiguous balance chain (`BalanceCorrect`), dates in order (`DateMonotonic`, see [timestamps.md](timestamps.md)), and the invoice and lift linkage rules below.
- **Invoice**: the requester (the future recipient of value) signs an `Invoice` row asking the counterparty for a fixed number of units. The **payer** answers by inserting one `Ledger` chit that references the invoice (`InvoiceId`) — issued from the *opposite* side to the requester (so its balance movement flows toward the requester), pledging **exactly** the invoiced units. Partial payment is disallowed: one invoice is answered by one exact-amount chit, so "paid" is a single-existence test with no summation; a payer wanting a different amount issues an ordinary unlinked chit and leaves the invoice open. Instead of paying, the payer may sign an `InvoiceDecline`, or let an optional `ExpiryDate` lapse. State is **derived, never stored**, with precedence `paid > declined > expired > open` (`InvoiceState`) — so a late payment of an expired invoice still succeeds and reads as `paid`. Neither the invoice nor the chit answering it is credit-gated, and still-open invoices are exposed to the lift agent via `OpenInvoice` as an advisory signal only, never a hard capacity gate.
- **Lift chit**: during a lift, a conditional pledge is written into each edge as a `PendingLift` row, bound to the lift's `LiftId` and issuer-signed like a direct chit (the pledge digest binds the issuer's terms only; `RefereeKey` is an inert settlement-anchor column in no settlement digest — see § *Settlement model*). It *reserves* capacity — the reserved balance and `LiftLading` see it — but does not touch the settled balance. The lift's **voter set** then resolves the whole route: a **commit** (a voter majority of `C` faces) finalizes each edge as a fresh `Ledger` row (`Kind = 'lift'`), verified locally by recomputing that same majority over TallyNet's record digest and confirming this edge's leg is in the signed route; a **void** (a majority of `NC` faces — explicit abort or post-timeout, recorded in `LiftVoid`) releases the reservation with no settled row. Commit and void are mutually exclusive both ways, and the `C` and `NC` faces sign distinct bytes (the kind is in the record digest) so a commit vote can never be replayed as a void. Because every strand verifies the *same* voter majority over the *same* record, the many edges commit or cancel atomically with no cross-strand transaction.

### Tally close

Either party may wind a tally down by signing a **close request** (`CloseRequest`) — one row, either side, is enough; it is deliberately *unilateral*, and it is **irreversible** (insert-only, no withdrawal). Its presence moves the tally to **Closing** (`CloseState = 'closing'`), where it stays until the balance is zero.

While Closing:

- **Direct chits are not gated.** A chit is its issuer's own promise and is accepted in either direction, as on an open tally.
- **Lifts may only move the balance toward zero.** A lift is automated — no one decides it in the moment — so a closing tally must not be drawn into one that grows it. A new `PendingLift` pledge must move the *reserved* balance toward zero without overshooting it (`PendingLift.ClosingReducesReserved`). A referee-committed finalize is never re-gated: its pledge was checked when made.

A closing tally reaches zero in one of two ways:

1. **Lifts** carry the balance to zero through the graph, so whoever is owed is paid in value from elsewhere.
2. **The party owed issues a chit for the outstanding balance** — the chit lowers what they are owed, which is exactly what a chit's issuer may always do — ideally because the debtor gave consideration for it (goods, services, or payment outside the tally).

The debtor cannot zero the balance with a chit of its own: a debtor's chit adds to its debt. Its ways out are a lift, or the consideration that leads the creditor to issue the closing chit.

The tally becomes **Closed** (`CloseState = 'closed'`) when the **settled** balance is zero *and* no pending lift is still in flight. **Closed is terminal**: the tally accepts no further activity — no chit (however duly signed), no lift pledge, no payment request or decline, no change of credit terms or trading variables (`NotClosed` on each of those tables, reading the `TallyClosed` view of the state *before* the current transaction, so the chit that reaches zero lands and nothing after it does). Requiring a real zero with no pledge open is what keeps a unilateral close from stranding a counterparty's balance, and what makes Closed stable — no late finalize can land on it.

**Zero credit is not close.** Setting `CreditTerms.CreditLimit = 0` leaves the tally **Open**: no `CloseRequest` row exists, the balance may still be paid down, lifts still run, and credit can be restored by a later `CreditTerms` revision. Close is a distinct, separately-signed state, never a terms revision (see [`docs/old/tally.md`](old/tally.md) *§ Important Distinction: Zero Credit vs. Close Request*).

## Lifts and TallyNet

A lift clears credit around a cycle: each participant pays one neighbor and is paid by another, net zero for everyone, but balances move back toward targets. A linear lift (payment) does the same along a chain from payer to payee. Two hard problems:

1. **Route discovery** through a graph nobody sees globally — each party knows only its own tallies — carrying denomination and rate at each hop.
2. **Atomic commit** across many independent tally strands — all lift chits finalize, or none do.

**TallyNet** — Taleus's port of [ChipNet](https://github.com/gotchoices/chipnet) (MIT), living in [`packages/tallynet`](../packages/tallynet) and depending on nothing else in this repo — solves both, so Taleus **reuses** that subsystem rather than rebuilding it on Sereus primitives (see [Why reuse, not reboot](#why-reuse-not-reboot)). TallyNet is a *meta-protocol*: it owns the discovery search and the commit-consensus state machines but delegates communications, state persistence, and the meaning of a link's *terms* to callbacks the host supplies (`QueryPeerFunc`, `TrxParticipant.updatePeer`, `TrxParticipantState`, `NegotiateIntentFunc`, `NegotiatePlanFunc`). Its data model is edges (**links**) between **members**, tagged with **intents** — `C` (communications, on every link) and `L` (lift) — whose **terms** are an opaque `Record<string, unknown>`. Because terms and the transaction `payload` are opaque to TallyNet, denomination, scale, rate, and capacity ride inside them with **no change to TallyNet** — the conversion math lives entirely in Taleus's callbacks. Every impedance point below is therefore an **adapter**, not a fork.

The **lift agent** in each party's cadre plays the role MyCHIPs site servers played — now the party's own always-on node (or the phone, best-effort, when there is no always-on node). It drives discovery and commit from the party's private [portfolio](#portfolio) (`LiftJournal`) and reads/writes the shared tally strands (`LiftLading`, `PendingLift`, `Ledger`). Parties without an always-on node participate opportunistically while awake; routes preferentially flow through continuously reachable agents.

### Identity and address mapping

TallyNet identifies a member by an `Address` (`{ key, cuid? }`) where `key` is an asymmetric public key used for both encryption and signature verification via its `AsymmetricVault`/`Asymmetric` primitives. Taleus binds these as follows:

| TallyNet concept | Taleus binding |
|---|---|
| `Address.key` | the **lift agent's** signing key for the party (an authorized cadre key). *Not* the tally `PartyKey` set directly — the agent signs lift protocol messages; the referee's `Address.key` is what a `PendingLift.RefereeKey` names. |
| `Address.cuid` | optional extra identity, disclosed only where intended (e.g. a payee target advertising itself). |
| `linkId` (real edge id the comms callback dials on) | one **tally strand**: the agent dials the counterparty's cadre over `/tallynet/1.0.0` scoped to that tally. Held only by the agent that owns the edge, via TallyNet's private `nonceToLinkMap`. |
| `nonce` = `base64(sha256(sessionCode ‖ link))` | the **anonymized tally id** seen by intermediaries. A salted per-session hash: a peer can recognize a tally it already knows but learns nothing about tallies it doesn't. This is the graph-privacy property — intermediaries see hashes, never tally identities — matching MyCHIPs' model, no more leakage. |

An `L`-intent link therefore *is* a tally with lift capacity; a `C`-only link is a pure comms/relay hop. Route queries never carry raw tally ids, so discovery leaks no more graph knowledge than MyCHIPs.

### Transport: `/tallynet/1.0.0`

A lightweight libp2p protocol between the two cadres of a tally carries TallyNet's messages. It sits alongside the tally's own strand network (it is a direct cadre-to-cadre request/response channel, not a strand write) and maps TallyNet's two comms callbacks onto request/response frames:

- **`QueryPeerFunc(request, linkId) → QueryResponse`** — discovery. The agent resolves `linkId` to the counterparty's cadre address (Sereus `resolvePeerAddrs`), dials `/tallynet/1.0.0`, and round-trips one `QueryRequest`/`QueryResponse`.
- **`TrxParticipant.updatePeer(record, to) → void`** — commit/consensus. Push a `TrxRecord` to a reachable member `to`; the transport addresses members by their cadre, using `Address`/`topology.members[].physical`.

Which cadre node speaks for a party: the **always-on lift-agent node** by default (it holds the `LiftJournal`, replicates every tally strand, and is continuously dialable). A phone-only party's phone speaks when awake; see [Mobile and offline participation](#mobile-and-offline-participation).

### Denomination-aware discovery

Discovery walks **backward from the payee** (§ [Cross-denomination conversion](#cross-denomination-conversion)). TallyNet carries the mechanics; Taleus fills the `L`-intent terms and the negotiate callbacks:

- Each hop's `L` terms advertise, for that edge: **denomination + divisor** (from the tally's `TallyContract`) and **movable capacity and fee** (from the strand's `LiftLading` view, computed off the *reserved* balance so an open pledge already shrinks the advertised room). The intermediary's exchange-rate quote is **not** advertised.
- **Each converter converts for itself** as a found route returns through it: it takes `req_out` on its downstream edge, applies its own `ExchangeRateQuote` with the exact integer formula `req_in = ceil( req_out · RateNum · d_in / ( RateDen · d_out ) )` — one ceiling per boundary, BigInt intermediate (§ [Cross-denomination conversion](#cross-denomination-conversion); the reduce-to-lowest-terms overflow rule is a `NOTE:` in `packages/taleus-core/schema/portfolio.qsql`). — and writes the resulting `req_in` on its upstream edge. That amount is its commitment; the quote never leaves the node, and the converter re-checks the same amounts against the same quote revision at promise time. Trading-variable fees compose per the existing `LiftLading` rule alongside the conversion. A **missing or expired quote** at a boundary prunes the route — the agent never fabricates a rate.
- The value at the originator's own edge is the exact source-denomination cost, presented before commit. The **originator absorbs the per-edge rounding dust** (payer for a payment, initiator for a circular clearing lift). A single-denomination circular lift is the degenerate case: all rates 1, exactly MyCHIPs behavior.

Landed in [`packages/taleus-core/src/lift/`](../packages/taleus-core/src/lift/): `terms.ts` (L/C term population from `TallyContract`/`LiftLading`/`ExchangeRateQuote`), `discovery.ts` (the pure backward conversion-product + fee accumulator and negotiate callbacks), and `agent.ts` (the unidirectional driver, `LiftJournal`-backed originator state, route selection, source-cost surfacing). As with the transport, the TallyNet **search engine** itself is an injected port (`DiscoveryEngine`) rather than a bound dependency — it is bound into `taleus-core` in `9.2-tallynet-bind-and-settle`, and bidirectional search is unbuilt regardless (a ChipNet design-doc feature that was never implemented) — so production wraps TallyNet's unidirectional search over `/tallynet/1.0.0`, while the accumulation/selection/costing logic is bound and tested now. That code still converts at the originator from quotes advertised in `L` terms; moving the conversion to each converter is `feat-tallynet-multi-denomination`.

### Settlement model and the commit seam

TallyNet's commit phase is **voter-settled**: a lift's **voter set** (participants voting for themselves plus any outside voters they nominate) votes commit (`C`) / void (`NC`) over TallyNet's whole-record digest, and a majority — a strict majority that also meets the lift's threshold (`ConsensusMethod`, default `distinct-voter` 1/2) — is consensus. Both layers settle on that majority: the Taleus **agent layer** verifies it directly (`commit.ts`), and the **schema** (`schema/draft1.qsql`) now recomputes it inside its own `CHECK` constraints (`Ledger.LiftFinalize` for `C`, `LiftVoid.VoidMajority` for `NC`), so there is no agreed single arbiter and no per-edge arbiter signature at either layer. The schema can do this because the signed record digest was cut over from DAG-CBOR to a framed-tuple `digest()` a Quereus `CHECK` can rebuild from table columns (byte-parity pinned by `src/lift/digest-parity.test.ts`; see *The schema enforces the voter majority* below). A one-byte drift between the two sides — the bytes a voter signs off-database and the bytes the schema's `CHECK` recomputes from its own columns — would make every finalize silently fail (never throw, just never settle), which is exactly what that parity test exists to catch. Agent and schema divide the work as follows.

**What a voter learns.** The record digest a voter signs carries no tally identity at all — only `votersRoot` (voter keys) and `linksRoot` (per-session nonces plus settlement terms), never a tally id. A voter therefore cannot tell which tallies a lift touched from what it signs; the old worry that a dedicated referee could harvest tally identities just by voting is closed by this shape, with no separate privacy mechanism needed.

**Who votes.** A voter is a cadre node **agreed during discovery**. Any participant may vote for itself and/or nominate outside voters (TallyNet's voter sets, inherited from ChipNet's referee model); every participant must accept the set in TallyNet's promise phase (its record validation already checks "the voter set is acceptable"), and a participant may reject and force renegotiation or route abandonment. Reference default: the **originator's own always-on agent** (payer's for a payment, initiator's for a circular lift) — the originator has the incentive to complete and bears the dust. A **dedicated referee node** (a public/subscription always-on voter that is not itself a participant, per TallyNet's voter-participation model) is an allowed deployment but not required for v1. A voter must be reachable — directly (public cadre address in `topology.members[].physical`) or over a `C`-intent path — which is another reason routes bias toward always-on agents.

**How a strand settles (agent layer).** Each strand finalizes/voids its edge with **no per-edge signature**, verifying three things against the settled TallyNet record it is handed (`commit.ts`):

- **(a) voter majority** (`verifyVoterMajority`) — a deciding majority of the record's voter set signed `C` / `NC` over TallyNet's record digest, equivocators excluded under the method's rule, the strict-majority + threshold applied via the shared `settlesUnder` helper (the same one TallyNet's `getRecordState` uses, so the tie math can never drift between the two layers);
- **(b) edge-in-record** (`edgeInRecord`) — the strand recomputes its own per-session nonce (`makeNonce(sessionCode, linkId)`), confirms the record's topology carries it, and matches the record payload's settlement terms for that nonce against its own pledge — so a strand settles from the record alone and learns nothing of the rest of the route beyond its own edge;
- **(c) lift-contract policy** (`LiftContractPolicy.accepts`) — host acceptance of the record's optional lift-contract CID (an agent-layer, record-level check).

Every face binds the same immutable core and no promise set (§ Settlement model's digest cutover, above) — a commit (`C`) now verifies the instant it arrives, exactly like a void (`NC`) always did, so neither depends on the promise set's completeness (it can settle even mid-promise-phase, at the voters' deadlines or sooner). Settlement still needs a voter majority, never one early commit. The commit and void preimages are distinct, so a commit signature can never be replayed as a void. The whole lift is correlated by the TallyNet `transactionCode` and the originator's `LiftJournal` row; each edge carries its own `LiftId` (the strand's `PendingLift.LiftId` PK), and the per-edge pledge ids live only on the strands and in the record `payload`.

So **TallyNet = when the lift commits and how that fact propagates; the agent = whether a given strand may settle, from the voter evidence.** Void is symmetric.

**Deadbeat finalise (principle 3, "promised means resolvable").** A Sereus tally is one shared strand either partner may finalise. If the issuing partner goes silent after promising but before writing its own `PendingLift` pledge (a **deadbeat**), the cooperating partner materialises that pledge on the shared strand from the evidence it holds, then finalises: the debtor's issuer-signed pledge rode its phase-1 promise as the promise `Signature`'s opaque `attachment` (never part of any signed digest — the commit preimage drops promise attachments before hashing), so `pledgeFromEvidence` reconstructs a strand-ready pledge row and the commit path writes it before `finalize`. A partner holding no carried pledge simply cannot settle that edge (a liveness gap, never a wrong settlement — the pledge, not the finalise, is what a silent debtor withholds); only a tally with *both* ends silent stays pending, and that harm is contained to those two parties (principle 5). The returning debtor finds its tallies already settled — its own later finalise is an idempotent no-op.

**The schema enforces the voter majority.** Because the signed record digest is now a framed-tuple `digest()` (not DAG-CBOR), a Quereus `CHECK` can rebuild from its own columns exactly what the voters signed. `Ledger.LiftFinalize` recomputes, from the finalize row's columns, that (a) a matching `PendingLift` pledge exists, (b) the settled `Issuer`/`Units`/`Date` equal the pledge's, (c) a strict-majority-plus-threshold voter set (the same `settlesUnder` math, equivocators excluded under the `'neither'` rule) signed a verifying `C` over the record digest, (d) this edge's disclosed leg is in the voter-signed `LinksRoot` with terms matching the pledge, and (e) the disclosed voter set reconstructs the signed `VotersRoot`; `LiftVoid.VoidMajority` is the exact mirror over the `NC` face. The schema does **not** recompute the per-session nonce (`makeNonce` is not a SQL scalar), so nonce↔tally identity stays the agent's check (`edgeInRecord`); the schema binds route identity via (d) instead. `RefereeKey` is now a **frozen, inert settlement-anchor column** — the originator's own key, bound only by the issuer's pledge signature, in no settlement digest, gating nothing at finalize; it is kept (rather than dropped) only so the pledge wire shape and `OpenPendingLift` stay stable. The old `RefereeSignature` column is gone. The agent + the in-memory, schema-emulating strand doubles remain the richest behavioural spec (they also carry lift-contract policy and the nonce check), and the live schema is exercised by `src/store/lift-settlement.test.ts`.

**Cross-primitive constraint.** The voter signatures a strand verifies are produced by TallyNet over its record digest, so TallyNet's hasher and Taleus's crypto must share one hash (sha256) and one signature scheme (ed25519), and the base64url key/signature codec must agree. This is wired once at library setup and proven end-to-end by the real-`ConsensusNode` adapter test.

**The lying-referee tradeoff, by layer.** A single arbiter is a single point of both liveness *and* trust — it could sign commit to some edges and void to others, breaking atomicity (the "lying referee" failure mode) with no majority to outvote it. Neither layer now has that point: both settle on a voter majority, so a minority equivocator is outvoted, and cross-delivery equivocation is detected and refused. The stuck-reservation liveness case (voter unreachable) is `backlog/feat-lift-timeout-release`.

**The dispute file (principle 5, "Containment").** Bad behaviour must be detectable, attributable from signed evidence, and contained — so "each node keeps the evidence it holds (equivocation proofs, promises left unhonoured) as a dispute file" (tallynet design.md principle 5 + § *Equivocation proof kept*). Per lift (per credit payment), `dispute.ts` freezes a `DisputeEvidence` record: the settled voter record (immutable core + `promises` + `commits` votes), any **equivocation proofs** (both faces a voter signed when it voted both ways, retained in TallyNet's durable proof store), and whether a settled-outcome **contradiction** was observed. A user can independently re-verify the outcome from the stored file alone — recompute the record digest, confirm each vote, and check that an equivocation proof holds both faces over their respective preimages — with no live node. The equivocation set is TallyNet side state, not part of the signed record, so it is read **once at resolve time** (a *snapshot*) from the three async `ConsensusNode` methods (`equivocators` / `equivocationProof` / `contradicts`, surfaced as the `DisputeProofSource` port a node satisfies structurally) and frozen into the file, keyed by `transactionCode` (the whole-lift id). A thin `DisputeRecorder` collaborator wires this into the resolve path (`LiftCommit.commit`, `LiftParticipant.ingest`) without touching settlement — recording runs *after* the settle, and a proof-store hiccup is logged, never allowed to fail an already-settled lift. Only a **verified settlement** of an owned edge is frozen (the record's voter majority had to verify), so a forged or relayed-past record can never be stored — and, since the store is keyed by `transactionCode`, never overwrite the genuine file. This layer only **stores and surfaces** the evidence; what a party *does* with a contradiction — stay voided and join a correcting lift, or build a compensating reversal — is host dispute *policy*, deferred to `feat-tallynet-hostile-peers` / `feat-lift-healing`.

### Mobile and offline participation

A hibernating party cannot answer discovery: its `QueryPeerFunc` call times out. TallyNet already tolerates this — each node gives peers a finite time budget and folds late responses into the next phase — so a sleeping edge is simply skipped that round. For **commit**, the agent must be awake: Sereus push-wake (`/sereus/strand-wake/1.0.0` + the `DeviceToken` push channel) brings the phone up for the commit window. Bias toward always-on agents falls out naturally: an always-on node advertises capacity continuously and answers at lower query cost (TallyNet's query economics down-rank slow/absent sub-links), so routes prefer it. A phone-only party is reachable-while-awake for discovery and push-woken for commit; a party that wants reliable lift participation adds an always-on node to its cadre.

### State mapping

TallyNet injects all persistence, so Taleus backs its state interfaces with existing tables — no new store:

- **Originator/agent discovery + correlation state** → the portfolio `LiftJournal` (which lift, which edges, what phase). This is the private map the agent drives discovery and commit from; it is reconstructible only as bookkeeping, so it is not authoritative for settlement.
- **Per-edge participant/commit state** (`TrxParticipantState`) → the tally strand's `PendingLift` (the pledge) and `Ledger` (the finalize), plus `LiftVoid`. The authoritative, consensus-replicated, signature-gated state lives here — the schema, not the agent, is the source of truth for whether an edge settled.

Landed in [`packages/taleus-core/src/lift/`](../packages/taleus-core/src/lift/): `digest.ts` (the cross-primitive issuer-pledge digest — the byte-parity contract with the schema's `digest()`, plus the key/signature codec), `commit.ts` (the pledge writer, the voter-majority settlement core — `verifyVoterMajority` + `edgeInRecord` — the `EdgeStrand`/`ConsensusEngine` ports backing `TrxParticipantState`/`TrxParticipantResource`, the idempotent `LiftParticipant`, and the originator `LiftCommit` driver), `consensus-adapter.ts` (the real `ConsensusEngine` over a TallyNet `ConsensusNode`), `dispute.ts` (the per-lift dispute file — `DisputeEvidence` + `DisputeStore` + the resolve-time `DisputeRecorder`, principle 5), `contract-policy.ts` (check (c)), and `voter-policy.ts` (the per-node host voter-set policy — the promise-time `acceptsProposal` gate that refuses a thin or voter-padded set, plus its discovery-time `acceptsQuery`/`negotiatePlan`/`scorePlan` seams, all wired default-accept before this). As with discovery and the transport, TallyNet's consensus and the Quereus strand are **injected ports** — TallyNet is bound into `taleus-core`, and no production Quereus strand writes settlement rows yet — so the settlement logic (voter-majority verification, record-digest parity with TallyNet, finalize/void exclusion, idempotency, reserved-gate interaction) is bound and tested now against in-memory, schema-emulating doubles and a real in-memory `ConsensusNode`, while the live `draft1` schema's own voter-majority verification is exercised against a real Quereus by `src/store/lift-settlement.test.ts` and the agent↔schema parity test `src/lift/parity.test.ts`; the production strand that maps a resolved record onto that insert lands when that dependency does.

### Why reuse, not reboot

The reboot criterion for this ticket was: if the impedance mismatch (identity model, referee, denomination extension) exceeds the cost of a purpose-built implementation on Sereus primitives, reboot instead. It does not.

- **The mismatches are all adapter-layer.** Comms is a clean callback (`QueryPeerFunc`, `updatePeer`) → a libp2p req/resp protocol. State is injected (`TrxParticipantState`) → `LiftJournal` + `PendingLift`/`Ledger`. Terms and payload are opaque `Record<string, unknown>` → denomination/scale/rate/capacity with **zero** TallyNet change. This is exactly what a meta-protocol is built to accept.
- **The denomination extension — the ticket's specific worry — costs nothing in TallyNet.** The conversion product accumulates in Taleus's negotiate callbacks; TallyNet never sees a rate.
- **The settlement seam is a localized adapter**, not a redesign: the strand verifies TallyNet's voter majority over the record digest, and TallyNet vs. the agent/schema become complementary liveness/safety layers.
- **What a reboot would throw away is the expensive part:** TallyNet's discovery search (unidirectional, time-budgeting, query economics, anti-abuse pathology handling) and its voter-majority consensus (record availability, void-on-timeout, network-split and lying-voter handling, the recovery loop) are substantial and subtle. Reimplementing them would re-litigate solved edge cases to avoid glue that is cheap.

Known limits of the as-built port: **bidirectional search is not implemented** (it was a ChipNet design-doc feature that was never built; unidirectional suffices for v1 payments and circular lifts — the originator searches for the payee, or for itself); **time-sync is loose** (ChipNet's THIST design is not built; timeouts rely on loose sync, acceptable); multi-voter majority settlement is implemented at the agent layer and enforced by the schema's own `CHECK` constraints against a real Quereus (§ *Settlement model*); the remaining gap is the production strand that writes those settlement rows.

## Client Application

The mobile client is the **`taleus-app`** package.

- **TypeScript + React Native** (bare). The app embeds a cadre node directly (`@serfab/cadre-core`), with strand filter `sAppId:taleus` so it only participates in tally strands plus the user's control network. It consumes the platform-neutral **`taleus-core`** library for tally logic, negotiation, and a best-effort lift agent while the phone is awake.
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
