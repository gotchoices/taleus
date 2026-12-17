# taleus-core — the API surface

**Status: implemented over the in-memory strand fabric.** `src/api/types.ts` is the surface,
`src/api/engine.ts` the implementation, and `src/api/store-memory.ts` a `StoreProvider` that runs
several parties' replicas in one process. `src/api/engine.test.ts` carries two parties from an
invitation through payment, requests, credit revision, key rotation and close — 18 tests, all
through the API, none of them naming a table. The Sereus-backed `StoreProvider` is
`taleus-sereus` (`cadreStoreProvider`): each tally a closed two-party strand on a running
`CadreNode`. A host implementing a store uses `taleus-core/host` (the transaction batch, the schema's
table list, the table watcher), so every store writes and watches the same way.

This document is the argument for the shape — why these calls and not others, and what each one is
hiding.

`SPEC.md` says what this package is and must never become. This says what a consumer touches.

## Who it is for

Three hosts, none privileged:

- a **phone** — this repo's React Native app, and the MyCHIPs-style UI that follows it
- a **server** — `taleus-node`, or a company wiring tallies into an ERP, POS or accounting system
- a **test** — no network, no cadre, no clock it does not control

The app was *consulted* and is not the client. A screen wants `waitingOn: me | them`, a badge
count, a cross-tally attention list. Those are view models, and they belong in the app
(`SPEC.md` § What it is not). What all three hosts share is smaller and more durable: **enumerate
tallies, observe change, act on one.** That is the whole surface.

MyCHIPs is the other input. Its lesson is mostly about what to leave out — the API does not carry
draft chits, does not expose the `S`/`F` side codes, and does not make the caller reason in the
stock party's sign convention.

## The seven decisions

### 1. Everything is from the acting party's perspective

The schema stores one signed balance in the stock party's frame; the foil reads its negation.
That convention is load-bearing *below* the seam and meaningless above it. A consumer asks "what
am I owed" and gets a number that is positive when they are owed.

So: no `Side` in the surface, no sign convention to remember, no `Ledger.Number`. `Role` exists —
`stock | foil`, spelled out — because a party genuinely needs to know which seat they hold. The
`'S'`/`'F'` codes do not escape `src/tally/`.

### 2. A refusal is a value; a fault is an exception

Every act is proposed to two engines that re-validate it independently. The counterparty's engine
declining is not exceptional — it is the system working — so it comes back as `Result<T>` carrying
a `Refusal`. A store that cannot be reached, or a programming mistake, throws.

`Refusal` keeps **both** a stable `code` to branch on and the schema `constraint` that fired. The
second is not debug decoration. The row-level suite asserts on constraint names, and that has
already caught a test passing on a SQL typo and a constraint that was dead code. An API reporting
only `{ kind: 'refused' }` would make the suite weaker the moment it moves up.

`refusedBy` distinguishes the ordinary case (`counterparty` — well-formed here, not agreed there)
from the serious one (`code: 'disagreement'` — the replicas reached different verdicts, and
neither copy should be trusted until someone understands why).

### 3. The core asserts time; the schema never reads it

Every replica re-validates every write, so a constraint that read a clock would have replicas
disagree about the same row (`SPEC.md` § 5). The rule runs one way only: **the creator asserts and
signs a date, and the counterparty judges whether it is reasonable** (`docs/timestamps.md`).

That assertion has to be made somewhere, and making every caller pass a date for every act is how
an API becomes unpleasant enough that people work around it. So the clock is in `Environment`,
defaulted, and overridable per act via `ActOptions.on`. A test fixes it and can then assert on a
signature.

`ActOptions.id` is there for the same reason in reverse: a record's identity is *inside* the
digest its signer signs, so the store cannot generate it. The core supplies one; a caller wanting
an idempotent retry or a reproducible test supplies its own.

That retry is a real guarantee, not a convention, and it matters on a network: a write can fail
without settling whether it landed — the commit accepted, the reply lost. Mint the id once per
payment, when the person first asks, and present the same id on every attempt. `pay` and
`requestPayment` read before they write, so an attempt that already landed is reported rather than
repeated, and `Ledger.Id` is unique, so even a lookup that wrongly came back empty ends in a refused
insert, never a second payment. Release the id only when the event is settled or abandoned: an
edited payment is a new event and needs a new id, and reusing one for different content is refused
as `already-exists`. This is the rule Sereus's schema guide gives under "Client-Generated Keys and
Retrying a Write", and the reference apps' composers implement it.

### 4. Signing is an interface, not a key pair

`Signer` is `{ publicKey, sign(bytes): Promise<CryptoText> }` and nothing more. A phone's secure enclave,
a hardware token and a remote signing service can all implement it, and none of them will hand
over a secret. `sign` is async because those are.

Today the engine takes the narrower `LocalSigner`, which also carries the secret — because the row
builders in `src/tally/` sign synchronously, and widening them is a real refactor. That narrowing
is **in the types**, so nobody discovers it by passing an enclave and getting a runtime error.

Every act takes an optional `signer` because **a party holds several keys and chooses which one
signs** — a master key kept cold, a device key used daily (`docs/identity.md`; master-key
custody is not built yet). An API that bound one key per engine would make key rotation
impossible to express.

### 5. Two signatures means two calls

Three records need a signature from each party: the contract, a key adoption, and (later) a lift
commit. In each, one half is made by someone who does not hold the other's key. So the surface
splits them: the first party produces something signed, it travels out of band, the second party
relays it alongside their own.

`claimKey` / `adoptCounterpartyKey` is the visible case — a party who has lost every device makes
the claim, and the counterparty attests it. Neither alone is enough, which is what makes recovery a
negotiation rather than an assertion. There is no other authority in a two-party strand.

Relaying a signature is safe wherever the digest covers every field, which it does in both cases: a
relayed contract signature cannot be attached to different terms, and a relayed key claim cannot be
attached to a different party.

### 6. What is bilateral belongs on the contract

Credit limits are unilateral — a party says alone how much it will be owed — so `offerCredit` is a
single-signature act and the counterparty's agreement is not sought. The **denomination** is not:
it is one shared value both parties sign, fixed for the tally's life. So it is a field of
`offerContract`, not of `invite`. An invitation may *advertise* a unit so an invitee knows what is
being proposed; nothing is agreed until the contract is.

### 7. Three balances, because one number answers the question badly

```
settled    signed, done, authoritative
projected  settled + every open lift pledge — where it lands if what is promised resolves
requested  open payment requests either way — binds nobody, gates nothing
```

This is the distinction MyCHIPs drew between good and pending chits, redrawn along a better line.
MyCHIPs split on **signature state** (draft / pending / good). Taleus splits on **obligation**: a
lift pledge is fully signed *and still conditional*, which is the honest description of a lift
leg, and a payment request is barely binding at all. An unsigned draft chit is a UI concept and
does not belong in a shared database.

`capacity` — what is left before a credit limit stops the next act, each direction — is derived
and is what a "can I spend this" check actually wants.

Two honesty notes the implementation must carry, not bury:

- `capacity` is an **optimistic** bound until `feat-schema-directional-reserve` lands: the engine's
  gates read the netted projection, so two lifts crossing in opposite directions can settle past a
  limit.
- An open pledge is never released on expiry (`feat-lift-timeout-release`), so a stale pledge
  depresses `projected` indefinitely.

## The shape

```ts
interface Taleus {
  identity: PartyIdentity
  tallies(): Promise<TallySummary[]>
  open(ref): Promise<Tally>
  invite(request): Promise<Result<PendingInvitation>>
  accept(ticket, request?): Promise<Result<Tally>>
  watch(listener): Unsubscribe
  close(): Promise<void>
}

interface Tally {
  read() / balances() / history() / requests() / keys()
  establish()
  offerCredit() / setTradingPolicy() / offerContract() / acceptContract()
  pay() / requestPayment() / declinePayment()
  publishCertificate()
  addKey() / revokeKey() / claimKey() / adoptCounterpartyKey()
  requestClose()
  lifts: { pending(), capacity(), propose() }
  watch(listener): Unsubscribe
}
```

`watch` is on both, and it is the piece that would have been easy to leave out. All three hosts
need to know something moved without polling: a phone wakes a screen, a server posts to an ERP, a
test awaits the counterparty's acceptance. The event is deliberately thin — *that* a tally changed
and roughly where — and the consumer re-reads what it cares about.

**Trading variables** are here as `setTradingPolicy` and `lifts.capacity()`, even though no lift can
be proposed yet. They are a party's published, unilateral policy for what automated clearing may do
to its balance — eight values per tally, four per party, because balance is one signed number but
each party governs its own side of zero. The one departure from MyCHIPs is that a variable means the
same thing whichever seat publishes it; MyCHIPs made the same field a "lift margin" on a foil and a
"drop margin" on a stock, and dropping that flip costs no expressive power.

**Certificates** are how a party says who they are in the real world. A `Sid` is deliberately
anonymous and strand-local — one person is not one identity — so a certificate is opaque payload the
parties judge for themselves, and no protocol rule reads it. Exchanged during seating or published
later.

Lifts are **declared and mostly not built**. `lifts.pending()` works, because an open pledge already
moves `projected` and already constrains what else a party may do; a consumer that could not see
one would be unable to explain its own balance. `lifts.propose()` returns
`{ code: 'unsupported' }`. Declaring the seam beats omitting it: a consumer can render "not yet"
rather than discover the capability is missing.

## A tally's whole life

Taken from `src/api/engine.test.ts`, which runs it.

```ts
const { sid, signer } = createPartyIdentity()   // once; the host keeps the secret in its key store
const jan = await openTaleus({ store: fabric.provider('jan'), signer, sid })

// Jan forms a tally and holds a seat for Sam.
const invited = must(await jan.invite({ as: 'stock', denomination: 'iso4217:USD' }))
show(invited.ticket.encoded)                 // a QR, a link, an email

// Sam redeems it: the strand admits him and he takes the open seat.
const samTally = must(await sam.accept(invited.ticket))
const janTally = await jan.open(invited.ref)

// Only now can the tally be named — its id is a digest over both parties — and only stock
// signs it. Until this lands, nothing else can be signed, because every other signature
// binds that id.
must(await janTally.establish())

// Credit is unilateral; the contract is bilateral and carries the unit of account.
must(await janTally.offerCredit({ limit: usd(50000), callDays: 21 }))
must(await samTally.offerCredit({ limit: usd(0), callDays: 21 }))
must(await janTally.offerContract({ contractCid: 'cid:standard-tally-v1',
                                    denomination: 'iso4217:USD', denominationDivisor: 100 }))
must(await samTally.acceptContract())        // state: 'open'

// Value moves. A chit is never refused for its amount: a credit limit says what the other party will
// extend for goods or services, not what may be promised.
must(await samTally.pay({ amount: usd(12000), memo: 'March hours' }))
;(await janTally.balances()).settled         // +12000 — Jan is owed
;(await samTally.balances()).settled         // -12000 — the same fact, his side of it

// Asking is not the same as being paid.
const asked = must(await janTally.requestPayment({ amount: usd(8000) }))
const paid = await samTally.pay({ amount: usd(8000), answers: asked.id })
if (!paid.ok) {
  // A refusal names its rule: `refusal.code` to branch on, `refusal.constraint` for the exact
  // schema rule (e.g. 'InvoiceLink' for a payment that does not answer the request it names).
}

// Winding down: unilateral and irreversible. Closing gates lifts toward zero, never a chit, so it
// cannot trap the counterparty; the party owed may close it with a chit for the balance.
must(await janTally.requestClose())
must(await janTally.pay({ amount: usd(30000) }))
;(await samTally.read()).state               // 'closed', at an actual settled zero -- terminal
;(await samTally.pay({ amount: usd(1) })).ok  // false: refusal.code 'closed'
```

## What is still open

- **Joining a strand and taking a seat are two acts.** A Sereus store's `join` redeems the strand
  invitation that travels as the ticket's `ref.address`; the engine then seats the party with the
  credential in `ticket.encoded`. They do not commit as one act (the question `SPEC.md` § Where Sereus
  plugs in asked): a party can hold the strand without having taken its seat, and the engine reads
  that state as forming.
- **`watch` is built on the real path, and the distributed half of it is upstream work.**
  `TallyStore.subscribe` registers a Quereus `Database.watch` over the schema's base tables on the
  member's own replica, and the engine maps the tables a commit touched to a `ChangeKind`. That is
  the whole mechanism. In memory it delivers the counterparty's acts because every replica commits
  in process. On a Sereus strand it delivers them because Optimystic reports a replicated commit
  through Quereus's `notifyExternalChange`; `taleus-sereus`'s test opens a tally between two
  nodes with no polling at all. The cadre store adds a slow backstop poll (10 s) in case a commit
  ever arrives without a watch.
- **`TallyState` is computed here**, because the schema does not materialize a negotiation state
  (a schema-level tally state is not built yet). `forming` and `offered` are inferences from what
  has been signed. First thing to revisit when the schema gains one.
- **`invite` does not carry opening terms, by design.** Credit terms are signed against the tally's
  id, which does not exist until both parties are seated, so `InviteRequest.offering` could never
  have worked and is gone. An app that wants an invitee to see terms before joining carries them as
  unsigned payload beside the ticket, and has them signed once the tally exists -- which is what
  `taleus-model`'s invitation envelope does.
- **`Taleus.watch` covers tallies this engine makes after the call, but not ones it learns of
  otherwise.** `invite` and `accept` attach every live listener to the new tally before its first
  write -- which is what an inviter needs to hear its invitee arrive, and was missing until the app
  model needed it. A tally that appears another way (joined on another of the party's devices, say)
  is not covered until the store layer offers one stream per member.
- **`PaymentRequest` cannot be withdrawn**, only declined by the payer, and it expires rather than
  ages (a fuller invoice lifecycle is not built yet). The surface reflects today's schema; `requestPayment` gains a
  `withdraw` sibling when that lands.
- **No counter-offer.** `offerContract` overwrites a single mutable proposal row, so there is no
  offer history and no way to hold two live proposals (the offer lifecycle, not built yet).

## Migrating the tests

`test/STATUS.md` § Roadmap step 4 has the analysis. The dividing line is **not** happy path versus
refusal — most refusals express fine through an API, because the API takes signers as parameters.
The line is: *does the API compute the field under test?* Roughly 36 tests move up and read better
for it; 9 stay below, where the API computes the thing under attack or the concept is row-shaped;
~27 store-level tests never had an API to move to.
