# User Story: My prices

## Story Overview

My tallies may not all be in the same unit. If so, I may want to say at what price I will give up one unit for
another, so value can move between them when I want it to, and so my holdings can be compared.

Context: Jan holds mostly dollar tallies, three denominated in Goldbacks (gold-backed notes whose
dollar value moves with the gold market), and one in CHIPs. Until now the Goldback tallies have sat
apart from everything else — not counted in his overall position, and unable to help him pay anyone.

## Roles

Any party holding tallies in more than one unit. These prices are private to that party: no
counterparty sees them, and nobody else's prices are ever applied to this party's holdings.

## Sequence

1. Jan is shown that his Goldback tallies sit outside everything else, and why: he has never named a
   price between Goldbacks and anything else.
2. He sets his price for a Goldback in dollars: what he wants in dollars to give up one Goldback.
   He says $4.20.
3. He is told that a price runs one way. $4.20 is what he wants for parting with a Goldback; it says
   nothing about what he would pay for one. Value can now move out of his Goldback tallies into his
   dollar tallies when a payment needs it to ([30](30-pay-through-the-network.md)), and only that way.
4. He is asked whether he will also take Goldbacks in, and at what price. He sets his price for
   dollars in Goldbacks: he will give up $4.00 for one Goldback. He states it whichever way reads
   naturally ("I'll pay $4.00 for a Goldback"); it is kept as the price for giving up dollars.
5. He is told the scope of what he just did: these are his prices, on every tally he holds in these
   units. They are not a per-partner judgment. If he needs to price something differently depending on
   who he is dealing with, that is a different unit, not a different price.
6. He is told that each price stands only for as long as he says: he gives each one an expiry. After
   it, no value moves at that price until he sets it again, so a price cannot quietly go stale.
7. He signs each price, as with anything governing movement that happens without him being asked
   ([31](31-trading-variables.md)). What he signs is the pair of units, the price and the expiry; his
   own always-on node acts on it only while it is signed and unexpired.
8. Later he can see what his prices are doing: what has been converted, in which direction, and at
   which of his prices.

### Alternative Path A: Jan sets nothing
1.1. Most parties never come here, because most parties hold everything in one unit.
1.2. Nothing is broken. Their tallies settle within their own unit, and their position needs no
     estimating.

### Alternative Path B: a price runs out
1.1. Jan's price for CHIPs in dollars expires while he is away.
1.2. Nothing converts at it from then on, and he is told so when he next looks, with the way to set
     it again. An expired price is not an error; it is the expiry doing its job.
1.3. Setting it again is a signed change, like setting it in the first place.

### Alternative Path C: what a price is not
2.1. Jan wonders whether the app will simply tell him what a Goldback is worth.
2.2. Taleus itself has no opinion. A price is his own, which is why two parties can price identical
     holdings differently and both be right.

### Alternative Path G: becoming an exchange without meaning to
1.1. Jan prices Goldbacks and thinks of it as a display preference.
1.2. It is not. His price is what value will actually convert at through him, until it expires.
     Nobody sees the number, but anyone trading against him discovers it.
1.3. He is told what that makes him: the person taking the other side of every conversion at his
     price, against people who may be watching the gold market far more closely than he is.
1.4. He is shown how to limit that rather than only how to set it — a gap between his two prices
     wide enough to be safe, a short expiry, a ceiling on how much can accumulate this way
     ([31](31-trading-variables.md)), or simply not pricing a direction he does not want to trade in.

### Alternative Path F: a unit only he and one partner use
1.1. Jan and Dave keep a tally denominated in Dave's hours.
1.2. A long expiry is fine here: nobody else uses this unit, so value priced in it only ever moves
     between Jan and Dave.
1.3. That is what makes it different from Goldbacks or CHIPs — units many people hold are the ones
     where a stale price is expensive.
1.4. The same holds for a unit a group of friends invent for themselves: everyone in the circle
     agrees what an hour of help is worth, nobody outside uses it, and there is nobody to arbitrage
     against. This is the safe and interesting case, not a lesser one.

### Alternative Path H: no price between two units, no exchange
1.1. Jan has priced Goldbacks in dollars and CHIPs in dollars, and nothing between Goldbacks and CHIPs.
1.2. No value converts between Goldbacks and CHIPs: Taleus never works a price out through a third
     unit, and never turns one of his prices around to make the opposite direction.
1.3. If he wants that exchange, he sets that price.

### Alternative Path D: a value for his figures only
2.1. Jan wants his CHIPs counted in his overall figure but does not want value moving into or out of
     them.
2.2. He sets a price that has already expired. It never converts anything, but it still values his
     CHIPs in his estimate ([40](40-my-position.md)).
2.3. The same is true of any price after it expires: its last figure goes on serving his estimate,
     marked as such, while no value moves at it.

### Alternative Path E: a unit he has no opinion about
1.1. Someone offers Jan a tally denominated in something he cannot price at all.
1.2. He can hold it. It stays in its own unit, outside his estimate, and outside any automated
     movement — which is a coherent state, not a broken one.
1.3. His overall figure does not pretend otherwise: it names what it left out, so a smaller number
     is never mistaken for a poorer party. → [40](40-my-position.md)

## Acceptance Criteria

- [ ] A price names two units and a direction: what the party wants in one to give up one of the other
- [ ] Value converts only at a price the party set for exactly that direction; nothing is derived
      through a third unit or by turning a price around
- [ ] A price applies to every tally the party holds in that pair of units; per-partner pricing is
      not a price but a different unit
- [ ] Prices are private to the party and never disclosed to a counterparty
- [ ] Every price has an expiry the party chooses; an expired price converts nothing
- [ ] Prices are signed: the two units, the price and the expiry; nothing converts at an unsigned price
- [ ] The display unit plays no part in a price: every price names both its units, and changing the
      display unit changes no price
- [ ] The party is told what setting a price enables: movement in that direction, and inclusion in
      their position
- [ ] A party is never shown a price presented as a market or true value
- [ ] Pricing a widely-traded unit is presented as taking a market position, not as a display setting
- [ ] The party is shown how to limit exposure — the gap between their two prices, a short expiry, a
      ceiling, or not pricing a direction — alongside how to set a price
- [ ] A unit used only within a small circle is presented as the low-risk case it is
- [ ] The party can see which price a conversion used
- [ ] Estimates value a unit at the party's prices for it in the display unit: the one price where only
      one direction is priced, the average of the two where both are; an expired price still serves
      an estimate, marked as last set
- [ ] A price set already expired values a unit for the party's figures without ever converting it
- [ ] A party who sets no prices is fully functional within a single unit
- [ ] Holdings in unpriced units remain usable within their own unit

## Variants
- happy: Goldbacks priced both ways against dollars, folded into position, available for movement
- empty: a party holding one unit — nothing to price
- error: a price that has expired; a unit the party cannot price at all; a party quietly taking on
  market risk they did not intend

## Open

- **Following a market is not the phone's job.** On a phone a party sets a few prices by hand, with
  short expiries, to let some clearing or conversion happen soon. Tracking a market belongs to a
  machine of the party's own cadre (a CLI on a home computer, run by a cron job) that sets signed
  prices on a schedule. Signing takes an owner key, so that machine is enrolled as one of the party's
  owners, not only claimed as a node. A price that follows a published source inside the app, if it
  ever comes, signs the instruction (the source, the margin and the expiry), not each day's figure.
