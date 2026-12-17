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
them directly. The one exception is managing the party's cadre (stories 12–14), which follows the
other Sereus apps over `@serfab/cadre-client`, wired in each target's data layer.

The model is the Taleus *product's* model: every Taleus target (mobile, a future web build) shares it,
and each keeps only its own platform glue — UI bindings, startup, storage, formatting. A different
product built on Taleus builds on `taleus-core` directly instead.

## The party's own records

What belongs to the party rather than to a tally or a device (their name and disclosures, the
settings that follow the person, rates, trusted publishers and agreements, set-asides, invitations
made) is kept in the **portfolio**: the Sereus extension convention (`docs/architecture.md`
§ Portfolio), so it reaches all of the party's machines and nobody else. What is a device's own
(work its agent is carrying out, caches, its name and its own settings) stays on that device. The
apps neither know nor care which: the model keeps each where it belongs.

## Run modes

One switch point, in each target's data layer. **Screens distinguish nothing**: they call the data
layer, which forwards to one `TaleusModel`, and only the switch knows which implementation that is.

| Mode | Behavior |
|------|----------|
| mock | Fixtures from `mock/data/*` with `variant=happy\|empty\|error`. No engine. |
| engine + local store | Engine over a local database, single device, no peers; a simulated counterparty takes up invitations. |
| engine + cadre | Engine over the embedded cadre node: real strands, peers, lifts. |

## What the apps ask of the engine

The app-facing surface is `TaleusModel` in `taleus-model`; its mock and engine implementations answer
the same calls, and the mock fixtures are its examples. Tally states are derived by the engine, never
stored. One property every act carries, because the stories depend on it: an act either happened or
did not (never partially), and the app is told which (story 20 path D).

## Agreements

A tally signs only its agreement's content address; the agreement travels in the tally, and every
copy is checked against its address before it is shown or used. An agreement that cannot be read in
full is never accepted ([`contracts/`](../../../../../contracts/README.md)). The apps keep no list of
agreements of their own; publishers list them.

Three facts about an agreement are shown, and never merged into one verdict
([story 08](../../stories/mobile/08-publishers-i-trust.md)): **the text** is exactly what its address
names; **the publisher stands behind it** (a claim that does not hold is a stronger warning than an
unknown publisher); and **the party trusts that publisher** (their own list, sereus.org built in). A
recommendation by another publisher is information, never trust.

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
