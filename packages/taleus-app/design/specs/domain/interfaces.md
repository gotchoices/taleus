# Interfaces

Where app-observable behavior comes from.

## Canonical sources (do not restate here)

| Concern | Lives in |
|---------|----------|
| System design, formation, negotiation, lifts, recovery | `docs/architecture.md` |
| Data model + constraints | `packages/taleus-core/schema/draft1.qsql` |
| Trading variables | MyCHIPs `schema/tallies.wmt` |

## Engine boundary

Apps read and write tally state only through the app model, package `taleus-model`, which stands on
the `taleus-core` engine. Quereus, Optimystic, and the cadre are engine-internal; no target depends on
them directly.

The model is the Taleus *product's* model: every Taleus target (mobile, a future web build) shares it,
and each keeps only its own platform glue — UI bindings, startup, storage, formatting. A different
product built on Taleus builds on `taleus-core` directly instead.

## Run modes

One switch point, in each target's data layer (`src/data/config.ts` on mobile). **Screens distinguish
nothing**: they call the data layer, which forwards to one `TaleusModel`, and only the switch knows
which implementation that is.

| Mode | Behavior |
|------|----------|
| mock | Fixtures from `mock/data/*` with `variant=happy\|empty\|error`. No engine. |
| engine + local store | Engine over a local database, single device, no peers; a simulated counterparty takes up invitations. |
| engine + cadre | Engine over the embedded cadre node: real strands, peers, lifts. |

## Tally states

Derived by the engine, not stored. The apps display them and build attention lists from them.

| State | Who acts next |
|-------|---------------|
| Forming | the inviting party |
| Offered | the party who has not signed |
| Expired | either — re-offer or abandon |
| Open | either — trade |
| Amending | the party who did not make the later offer |
| Closing | either — settle |
| Closed | nobody |

## What the apps ask of the engine

The engine does not exist yet (`packages/taleus-core/src` is crypto, lift, and transport). Mock mode is
therefore where the app-facing surface gets defined, and this is that surface stated in concepts
rather than types — enough for `feat-engine-tally-api` to build against, and for the app to be
rewired when it differs.

| Ask | Answers | Stories |
|-----|---------|---------|
| my party | who I am, my display unit, what I have disclosed | 10, 11, 42 |
| my tallies | one row per tally: counterparty, unit, balance, state, whose turn, last activity | 04, 06 |
| a tally | terms in force both directions, agreement, counterparty disclosure, close state | 04, 07 |
| a tally's entries | signed entries with running balance, each marked direct or routed | 24 |
| a tally's requests | outstanding and settled requests, what was applied, how long outstanding | 21, 22, 24 |
| what needs me | items across all tallies waiting on this party, with deadline and cost | 23 |
| my position | owed and owing per unit, an estimate in my display unit, spending power | 40, 41 |
| agreements I can offer | my trusted publishers' tally contracts plus any I chose to use: title, publisher | 01, 08 |
| bring in an agreement | from a code or link: fetched whole and checked; who published it and whether I trust them | 01, 08 |
| an agreement | its full text, numbered; its publisher, whether that publisher stands behind it, whether I trust them, who else recommends it, whether it is still recommended; whether it can be read in full at all | 01, 02, 07, 08 |
| publishers I trust | the list, sereus.org fixed in it; trust an agreement or a publisher (usually on accepting); add by name; remove | 02, 08 |
| offer terms | propose, counter, accept, refuse — each a signed act | 01, 02, 03 |
| record value | give value on a tally, optionally answering one or more requests | 20, 22 |
| request value | ask, withdraw, see ageing | 21 |
| close | request (not reversible), see why it has not completed | 05 |
| reach someone | can value reach this payee, how much, at what cost, right now | 30 |

Two properties every ask carries, because the stories depend on them: an act either happened or did
not (never partially), and the app is told which — see story 20 path D.

## Agreements

A tally signs only its agreement's content address; the agreement itself (a Stroc document and the
clauses it includes) travels in the tally, so either party reads it from there, and each keeps a
copy of every agreement it has seen. Publishers (sereus.org to start with) list the agreements meant
for tallies; the apps never hold a list of their own, and a party never needs to know where an
agreement is kept. Every copy is checked against its address before it is shown or used, so a
document that does not match, or a part that cannot be found, makes the agreement unreadable — and
an unreadable agreement is never accepted ([`contracts/`](../../../../../contracts/README.md),
`taleus-model` `contracts/`).

Few parties can judge an agreement by reading it, so the apps say who stands behind it, and leave
the choice to the party ([story 08](../../stories/mobile/08-publishers-i-trust.md)). Three separate
facts, never merged into one verdict:

- **the text** is exactly what its address names — checked on every copy, never a judgement;
- **the publisher stands behind it** — the domain the agreement names lists it as its own (a claim
  that does not hold is a stronger warning than an unknown publisher);
- **the party trusts that publisher** — their own list, sereus.org built in, kept for them as they
  decide on agreements. A recommendation by another publisher (a catalog `endorse`) is reported as
  information, never as trust.

## Dates and instants

Two different things, and the apps must not confuse them. A **date** is a day in the calendar — when
terms take effect, when notice runs out — and reads the same to both parties wherever they are. An
**instant** is a moment — when an entry was signed, when a request was made — and reads in each
party's own zone. The engine says which it is handing over; the apps never format one as the other.

## Amounts, as the apps handle them

An amount is a whole number of a unit's smallest part, plus the unit and its scale — `18000` of
`iso4217:USD` at scale 2 is one hundred eighty dollars. The apps never do arithmetic on a decimal,
and never combine amounts in different units except through an explicit estimate
([rules.md](rules.md)). How such a figure is written for a person is
[amounts.md](amounts.md) — deliberately not with a decimal point.

## Units

A unit says how many of its smallest parts make one whole — its **divisor**, any whole number:
`iso4217:USD` at 100 is a hundred cents to the dollar, an hour at 60 is sixty minutes. The tally's
contract fixes it; it decides both the arithmetic and how a figure is written ([amounts.md](amounts.md)).

A unit the app cannot recognise also needs a **code**, and may have a **mark** — the short forms the
parties write it with. Both belong to the tally, because the parties agreed the unit. A unit that *is*
recognised takes its code and mark from the standard instead, never from the tally: a
counterparty-supplied `$` on a unit that is not dollars would misstate money
([amounts.md](amounts.md) § Writing the unit).

**Open with the engine:** whether a unit declares `divisor` outright — the app side's preference — or
`scale` remains the contract with non-decimal units unsupported; and whether a unit's mark rides on
the tally. Until settled, the apps take `10 ** scale` as the divisor and read an optional mark off
the unit.

## Vocabulary

The app uses the real terms of Taleus, MyCHIPs and Sereus as names, and teaches them as the party
meets them ([`mobile/global/ui.md`](../mobile/global/ui.md#words-and-help)). It never substitutes a
paraphrase. Definitions come from their sources: Taleus and MyCHIPs terms from `docs/architecture.md`,
Sereus terms from Sereus's glossary (`sereus/docs/concepts.md`).

Where there is a choice of name, the app uses these:

- **Tally**, not strand, for a two-party strand
- **Partner** for the other party on a tally
- **Cadron** for every machine of the party's cadre, devices and nodes alike
- **Invitation** for Sereus's formation invitation; **standing invitation** for one anyone may use
- **Recovery key** for Sereus's backup grant
