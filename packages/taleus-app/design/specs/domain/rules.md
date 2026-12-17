# Rules

App-facing rules of play. Engine semantics live in `docs/architecture.md`; this file states only
what the apps must get right.

## Amounts

Each tally is denominated in one unit, fixed for its life. A party holds tallies in different units,
and no unit is privileged — there is no single party-level balance.

A party may pick a display unit. It is a display preference and nothing else: it never prices
anything, and changing it changes no price. Cross-unit figures are estimates at the party's own
prices, shown as estimates, never replacing the per-unit figures: a holding in A is valued at the
party's price between A and the display unit, the average of the two where both directions are
priced. An expired price still serves an estimate, as last set; it converts nothing, so a price set
already expired is how a party values a unit for their figures only. An estimate states what it
covers and names any holding it left out for want of a price.

## Prices

A **price** names two units and a direction: what the party wants in one unit (B) to give up one of
another (A). It is theirs alone, private, and applies to every tally they hold in that pair.

- **Explicit and directional.** Value converts from A to B only at a price the party set for giving
  up A for B. Nothing is derived through a third unit, and a price is never turned around to make the
  opposite direction. Two units with no price between them settle separately.
- **Expiring.** Every price carries an expiry the party chose; an expired price converts nothing.
- **Signed.** The party signs the two units, the price and the expiry. Their machines act only on a
  price signed by one of the party's current owner keys and not yet expired; any machine of the
  party can store a price, but none can forge one.
- **A market position.** Pricing a unit others trade widely is a position, not a display choice: the
  price is what value converts at until it expires, against counterparties who may follow that market
  far more closely. Treat it as a decision with exposure, and say so.

## Credit

Two limits per tally, one per direction, each set by the party being asked to trust. They need not
match and either may be zero. Zero credit is not a closed tally.

A limit says what a party agreed to be owed. It does not stop the other party pledging more: a
pledge is the pledger's own promise, and the party holding it has given up nothing. Both sides are
warned when a pledge goes beyond the limit — the one making it, and the one deciding whether to
hand over goods for it. Lifts are governed by each party's lift settings (trading variables), not by
the limits. A close request is irreversible: the tally winds down, accepting chits either way but
lifts only toward zero (a chit that grows the balance is recorded, with a warning), and once it
reaches zero it is closed for good — nothing more is recorded.

## Agreements

Every tally is governed by an agreement both parties accept — chosen when the tally is offered, from
agreements someone has published and stands behind. Terms (limits, notice) are arguments to it. A
party can read it before accepting and can refuse it.

Notice is offered at 30 days wherever a party sets it, inviting or accepting: the customary term for
credit between people who trade. Either party changes it before agreeing.

## Requests

A request for payment is not an offer and does not behave like one.

- It commits nobody. Until the payer gives value, the amount asked is a statement of what the
  requester wants.
- It does not expire. It stands until answered or withdrawn, and both parties can see how long it has
  been outstanding.
- The requester may withdraw it at any time; the payer sees it withdrawn.
- The payer may answer in full, in part, or not at all, and may answer several requests with one
  payment.
- A part-answered request shows what was applied and what is still asked for.

## Signing

Two kinds of act, and the app has to keep them apart:

- **The party signs it, then and there.** Terms, offers and acceptances, manual payments,
  disclosures, close requests, corrections, and changes to the party's own lift settings. Nothing of
  this kind happens on a party's behalf or as a side effect of something else.
- **The party authorized it earlier.** Lifts. A party's signed lift settings say how much movement it
  will accept and at what price; lifts then happen within those settings without prompting, including
  while the party is asleep.

So the app never asks a party to approve a lift, and never fails to ask before anything else. What a
party's settings currently permit is something they can see and change; changing them is itself an
act they sign.

## Delivery

A party's own act is saved on their device first and reaches the counterparty afterwards (story 15;
the mechanics are Sereus's: `sereus/docs/strands/writes.md` § Offline mode and § A commit's
durability). Each of the party's own acts carries one of these states, which the app shows and
never computes: **waiting** (flagged when the counterparty can still make it fail), **sending**,
**here-only**, **unconfirmed** (never called stuck), **delivered** (shown as nothing: the normal
case), and **not-recorded** (leaves the record; listed with its reason until the party has seen it).

- States only move forward. **Sending** means it may already be with them: the platform says an
  attempt may have landed, or part of it is committed. Attempts that did not reach them leave it
  **waiting**, however many the platform makes, so an act never swings between the two.
- Waiting while their side cannot be reached is normal and says only that. The tally says why: this
  device is offline, or nothing of theirs answers. Neither is an alarm.
- An act still waiting, sending or here-only after a while (three minutes) with their side
  *reachable* is stalled: marked on the act and the tally, and listed for attention.
  Only connected time counts toward it.
- The counterparty's acts carry no state; they appear when they arrive.
- An amount that the counterparty does not hold yet is stated on its own, as movement, never as a part of the balance owed.
- The receiver of value acts on their own side's record, never on the giver's screen. The app says
  so where it matters (the giver's confirmation).
- A date is its signer's. The counterparty's entry dated ahead of this device's clock is recorded
  and marked, not refused.

## Offers

- An offer is not an agreement until both parties sign it.
- More than one offer may be outstanding; any unexpired one may be accepted.
- If two end up signed by both parties, the later-drafted one governs.
- Offers expire, and can also be refused outright. A refusal reaches the offerer; being ignored
  only tells them time ran out.
- A refused offer is finished and cannot be revived. A fresh offer can always be made.
- Exit is by close, not by retraction.
