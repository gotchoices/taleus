# taleus-core — specification

What this package is, what it must never become, and how to tell the difference. Written to
outlast any one iteration: a change that violates something here should be an argued decision, not
an accident.

`docs/architecture.md` (repo root) describes the system. This describes **the boundary of this
package**.

## What it is

The platform-neutral core of Taleus: tally logic, the Quereus sApp schema, crypto, transport and the
lift agent. One library, three kinds of host —

- a **phone**, inside the React Native app;
- a **server**, inside `taleus-node` or a company's ERP/POS integration;
- a **browser**, inside a web client or a test page.

…and one more that matters more than it looks: **an automated test**, with no network and no cadre.
If the core is awkward to drive from a test, it is awkward to drive from an integration, and the
test is the cheaper place to find out.

## What it is not

**It is not shaped by any app's screens.** Not this repo's mobile app, not the MyCHIPs-style UI that
will follow, not an ERP adapter. Those have different screens and different questions, and a core
that fits one fits the others badly. `packages/taleus-app/design/notes/core-asks.md` is one app's
wish-list, kept deliberately outside this package — useful input, not a specification.

The app-specific layer belongs **in the app**. Where a consumer wants `waitingOn: me | them` or a
cross-tally attention list, that is a view model over this core, not a function of it.

## Values

### 1. One API, defined, consistent, boring

A consumer should be able to carry a tally through its whole life without knowing what a strand is,
what Quereus is, or that Optimystic exists. Names mean the same thing everywhere. Shapes are the
same shapes. A thing that can fail returns why rather than throwing an exception the caller must
catalogue.

**Implemented over an in-memory store**: `src/api/` — `types.ts` the surface, `engine.ts` the
implementation, `store-memory.ts` a multi-party `StoreProvider`, `API.md` the argument.
`src/index.ts` exports `src/api/` and nothing from `src/store/` or `src/tally/` — the row builders
speak the schema's language and stay below the seam.

### 2. Asynchronous where anything can happen

Every operation that touches a store, a peer or a signature the caller did not already have is
`async`. Synchronous is reserved for what genuinely terminates immediately: pure computation over
values in hand — digests, encodings, arithmetic, building a row from data the caller supplied.

The test to apply: *could this ever need to wait?* If yes, it is async now, even when today's
implementation happens not to. Widening a sync function to async later breaks every caller.

### 3. No platform-specific dependency, direct or transitive

The core imports nothing from `node:`, nothing from a DOM, nothing from React Native. In particular
**no `Buffer`** — it exists in neither the browser nor React Native without a polyfill, and reaching
for it is the easiest way to break this rule without noticing.

Use `Uint8Array`, `TextEncoder`/`TextDecoder`, and the encoders in `src/lift/digest.ts`.

**This is about what ships, not about the repository.** Tests and test machinery may import
whatever is convenient — they run in Node and nowhere else. Two files are therefore exempt, and both
are excluded from the build by `tsconfig.build.json`:

- `src/store/schema-node.ts` — reads schema files off a filesystem. A React Native host bundles the
  `.qsql` text instead; a browser fetches it. Both call `openStrandFrom`. It ships (a Node consumer
  wants it) but **is exported from no index**, so nothing reaches it by accident.
- `src/store/test-harness.ts` — the two-replica harness. Test machinery that happens to live in
  `src/`, following the convention `src/lift/test-harness.ts` already set.

The guarantee that matters is about the **entry point**: a bundler following `src/index.ts` must
never arrive at `node:` anything. `src/store/spec.test.ts` walks the import graph from there and
asserts it.

### 4. One encoding, one digest, one spelling — and they are the stack's

Where two implementations of the same thing exist, they will diverge, and the failure looks like a
permissions bug rather than an encoding one: signatures stop verifying and nothing says why.

- **The digest and the signature check are `@optimystic/quereus-plugin-crypto`'s** — `digest(…)` and
  `verify(…, 'ed25519')` — which Sereus registers on every strand database. Taleus once carried its
  own `Digest`; the stack now has an injective, type-tagged, framed digest of its own, and keeping a
  second one was not merely redundant (see the next point). `src/lift/digest.ts` and
  `src/store/functions.ts` **delegate** to the plugin; they encode nothing themselves.
- **No Taleus scalar may share a name with the stack's, in any letter case.** Quereus resolves
  function names case-insensitively, so a Taleus `Digest` replaced the plugin's `digest` in every
  schema on the database, Sereus's own membership constraints included. `strand.test.ts` checks.
- **Every `verify` names its curve.** The plugin defaults to secp256k1; Taleus keys are ed25519. A
  call that leaves the curve out refuses every genuine signature. `strand.test.ts` checks.
- **What is signed is a digest's raw bytes**, because the plugin's `verify` decodes the digest text
  back to bytes before checking.
- **The text form for keys, signatures and digests is base64url, canonical** (`toText` / `fromText`).
  base64url's last character can carry unused bits, so several strings decode to one signature; the
  plugin's `verify` refuses all but the canonical one, and `fromText` must refuse them too, or Taleus
  trusts a signature every replica rejects. Plain hex (`bytesToHex`) remains for identifiers only.

Each of these has been violated at least once and caught by a test — the hex/base64url choice twice,
a second digest once, the name collision once, a lenient decoder once. Assume it will happen again.

### 5. Deterministic where a replica re-validates

Every replica of a strand re-validates every write. A constraint that read a clock or a random
source would have replicas disagree about the same row, and the strand would diverge.

So: no `now()`, no random defaults, no non-deterministic host scalar inside a `CHECK` or a column
default. Dates compare as `YYYY-MM-DD` text and shift by a `timespan`, both pure; `date('now')` is
volatile and belongs only in a plain view. There
is deliberately no spelling that lets a constraint read the clock by accident. Row identifiers are
supplied by the caller, because they are inside the digest their signer signs.

See `docs/timestamps.md` for what follows from this.

### 6. Sereus is hidden, not bypassed

A consumer never touches a cadre, a strand handle, Optimystic or Quereus. It also must not be
*prevented* from doing anything Sereus can do — hiding the machinery cannot mean losing the
capability.

The point of the seam is version independence: when Sereus changes its plugin, its formation
contract or its transactor, the change lands in one adapter here rather than in every app.

**Status: both halves exist; nothing joins them.** `TallyStore` / `StoreProvider` in
`src/api/types.ts` are what a Sereus-backed store must implement — the API draft determined their
shape. Upstream, `@serfab/quereus-plugin-sereus` already binds a Quereus database to a strand,
composes the Optimystic and crypto plugins, and applies a sApp schema. What is missing is only the
adapter *here* that implements the former in terms of the latter. `openStrandFrom` still opens a
bare in-memory database and binds no strand. See § Where Sereus plugs in.

### 7. Tests drive the shape

A feature arrives because a test asked for it. Negotiation is tested with **two parties, each on
their own replica**, because that is what the system is: an act is proposed to both, each engine
re-validates against its own copy of the schema, and the row stands only if both accept. A test on
one shared database tests a system nobody will run.

Every refusal asserts **which** constraint refused it. "Something failed" passes for the wrong
reason eventually — one test in this suite already did, failing on a duplicate column in its own SQL
while claiming to prove an authorization rule.

## Layout

| Path | What | May import `node:`? |
|---|---|---|
| `src/crypto/` | key generation, sign, verify, sha256 | no |
| `src/lift/` | discovery, agent, referee, commit, **the canonical digest and encodings** | no |
| `src/transport/` | TallyNet protocol and comms | no |
| `src/store/` | the Quereus strand: host scalars, statement loading, row writes | no |
| `src/store/schema-node.ts` | reading `.qsql` off a filesystem | **yes — only here** |
| `src/tally/` | formation, keys, negotiation, chits — **schema-facing row builders** | no |
| `src/api/` | the consumer surface and its engine (`API.md`) — names no table, column or constraint | no |
| `schema/*.qsql` | the sApp schema — the deployable artifact, and the source of truth | — |

## Where Sereus plugs in

Not built. Recorded so the shape is not invented twice.

A tally is a Sereus strand (`docs/architecture.md` § A Tally Is a Strand). Sereus already has the
machinery this core must sit on rather than reinvent: `formStrand()` and `OpenInvitation` for
formation, `registerMember`, the formation-approval hook, and `quereus-plugin-sereus` for binding a
Quereus database to a replicated strand.

**Question 1 is settled** — see [`docs/formation.md`](../../docs/formation.md). Taleus's seating
sits *inside* Sereus's formation and shares its invitation key: `Stock.InvitationKey` **is**
`Strand.Invite.Key`, one keypair used at two layers. The Taleus schema becomes an sApp schema
(`declare schema App`) applied beside `Strand` in one strand database, and `TallyContract` is gated
on the strand being sealed — verified: a sApp CHECK can read the `Strand` namespace. Gating
`TallyContract` on the seal is not built yet.

Three things were checked upstream rather than assumed, and all three came back better than this
section used to claim:

- **The transactor is not a trap.** `StrandConnectionOptions.transactor` is a closed union
  (`'local' | 'network' | 'test'`), every member of which commits through Optimystic's transactor
  stack and so through Quereus DML, firing constraints. It defaults to `'network'`; an unrecognised
  value throws. `quereus-sync` is a different package and is not a dependency of the plugin.
- **Multi-row acts can be atomic.** `OptimysticVirtualTable` implements `begin` / `commit` /
  `rollback`, which is what `TallyStore.apply` needs — a seating is several rows and one act.
- **Deferred CHECKs with `committed.*` refs work over the backend.** The Optimystic module has an
  explicit read-committed path for exactly that, citing Sereus's own `FormationUsage.Monotonic` as
  the case it serves. This schema uses the same pattern in `PartyKey` and `CreditTerms`.

### Prescribed usage, as of Sereus 1.8 / Optimystic 1.8 / Quereus 4.20

What the adapter has to do, taken from Sereus's release notes, `docs/schema-guide.md` and the
reference apps rather than inferred. The in-memory store already does every item that applies to it,
so the suite exercises the same rules.

- **One copy of each stack package.** Sereus composes Optimystic with whatever copy it resolves; a
  nested older `@optimystic/*` or `@quereus/quereus` silently gives old behaviour. Check with
  `yarn why` after every upgrade.
- **The schema is an sApp body**: bare `table` / `index` / `unique index` / `view` items, passed as
  the plugin's `schema` option. Sereus wraps it as `App` and, since 1.8, refuses any item Quereus does
  not recognize. `applyAppSchema` in `src/store/strand.ts` applies it the same way.
- **App code qualifies its tables** (`App.Ledger`), as the reference apps do; `appTable()` and the
  engine's SQL follow that.
- **The schema calls only Quereus built-ins and the stack's crypto.** Every node that holds a
  replica re-validates every write, including always-on cadre machines that run no Taleus code, so
  the schema registers nothing of its own. Sereus registers the crypto plugin itself; registering it
  again, or anything named like it, is the bug in § 4.
- **An event's key is minted once and held across attempts; a retry reads before it re-writes.** A
  strand write can fail without settling whether it landed (`TornActionError` not marked final,
  `SyncRetryExhaustedError`, a lost reply), and strand writes get no retry funnel. `pay` and
  `requestPayment` follow the rule; `Ledger.Id` is the primary key so a retry cannot become a second chit.
  Never `insert or ignore`: it skips CHECK and NOT NULL failures silently too.
- **"At most one" is a declared `unique`, never a `count(*)` CHECK.** Sereus guarantees exactly one of
  two racing rows commits for a primary key or secondary unique index; a counting CHECK gets no such
  guarantee. A concurrent refusal can arrive as a plain `Error` with the constraint text on its
  `cause` chain, so `refusal.ts` reads the whole chain.
- **No key two writers can both claim.** The ledger is a set keyed by fresh issuer-generated ids
  (`"optimystic.fresh" = true`), with no running number or stored running balance: a balance is a sum
  (`SettledBalance`), computed on read. So two parties writing at once never collide, and a chit queued
  offline is `assured` unless it answers a request (`LedgerByInvoice`).
- **Atomic acts**: `exec(sql, params, { transaction: true })` for a batch the caller owns. Explicit
  `begin`/`commit` only where a Sereus writer joins the transaction (`joinOpenTransaction`), as
  seating does with `consumeInvite`.
- **First sync can take minutes over a relay.** `addStrand` waits up to 300 s and then throws a
  retryable `StrandAwaitingFirstSyncError`; `whenStrandWritable(strandId)` / `strand:writable` wait
  further.
- **The host owns durable state the adapter must not hide**: a durable strand peer book
  (`strandPeers: { store }`) and a durable `keyStore` (which records strands joined from another
  party — every tally the invitee accepts). Left in memory, a restarted node loses its counterparty.
- **`network.linkRoundTripMs` must be the same on every machine of a party.**
- **Strand ids are lowercase** (`a–z 0–9 . _ -`, not starting `control-`); Sereus mints them.
- **Upgrading a node across 1.8 recreates the party's control store** — a host concern, not the
  core's, but every Taleus app inherits it.

What remains to settle before writing the adapter:

1. **Can redemption and Taleus seating be one act?** If not, a strand can hold a member who is not
   yet a party, and the seam must reconcile it. `begin`/`commit` above makes this look answerable
   in the affirmative, but it has not been tried.
2. **Remote change notification.** `Database.watch(scope, handler)` fires post-commit for *local*
   commits, and `notifyExternalTableChange(table)` exists as the injection point for changes that
   arrive from a peer — but nothing in the replication path calls it yet. Until it does,
   `Tally.watch` / `Taleus.watch` report this host's own acts and not the counterparty's. That is a
   real limitation for a phone and an ERP listener; it is invisible to the test host, which drives
   both sides itself.

## Compliance checks

Cheap, mechanical, and worth running before believing any of the above:

```sh
grep -rn "from 'node:" src/ | grep -v schema-node     # § 3 — must be empty
grep -rn "Buffer" src/ | grep -v '\*'                  # § 3 — must be empty
grep -rnE "julianday|RandomUUID|now\(\)" schema/       # § 5 — must be empty
grep -rnE "^create " schema/                           # sApp form — must be empty
yarn why @quereus/quereus; yarn why @optimystic/quereus-plugin-crypto   # one copy each
yarn workspace taleus-core test                        # § 7
```

The schema-scanning tests in `src/store/strand.test.ts` cover § 5 and the host-scalar contract;
`test/STATUS.md` tracks what is tested and what has been found.
