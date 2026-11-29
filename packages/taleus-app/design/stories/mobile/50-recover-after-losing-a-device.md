# User Story: Recover after losing a device

## Story Overview

I lost the phone I do this on. I want to get back to being able to act as myself — and to know that
what I hold is not gone with it.

Context: Sam's phone is stolen on a trip. His tallies with Jan, Mara, and a supplier hold real value.
This story also covers Steve, who lost every device he had ([12](12-keys-and-backup.md)). The
total-loss half is told from both sides, because it asks something real of the other party — and
because it happens outside the app entirely.

## Roles

| Role | Who |
|------|-----|
| Recovering party | Sam, then Steve |
| Surviving counterparty | Jan — approached directly by Steve, outside the app |

## Sequence

1. Sam realises the phone is gone. The first thing he wants is for it to stop being able to act as
   him.
2. From his tablet, he removes the lost phone. A thief could not have acted as Sam anyway without
   being able to unlock it; removing it closes the question rather than leaving him to hope.
3. He is told what that did and did not do: nothing signed on that phone from now on will be
   accepted as his; anything it already committed stands. Something it signed but never got onto the
   record cannot be slipped in afterwards.
4. Sam checks what he still has. His tallies, balances, history, and terms are all intact — his
   tablet and his counterparties hold them too, so losing the phone loses none of it. Anything the
   phone had taken in but not yet passed on is the exception, and he can see where that leaves him.
5. He sets up a replacement phone from his tablet, without involving anyone he trades with.
6. He is back to normal, and can see that two devices can sign as him again — which is what he
   needs for everything except the settling that runs on its own under the settings he already
   signed. → [13](13-my-devices.md), [31](31-trading-variables.md)

### Alternative Path A: Steve has nothing left, but planned ahead
1.1. Steve lost every device he carries and has no second one to work from. A node of his is still
     running.
1.2. He retrieves his recovery key ([12](12-keys-and-backup.md)) and rejoins his cadre on a new device
     with it.
1.3. He does this alone. Nobody he trades with is involved or even aware.

### Alternative Path B: Steve has nothing left and did not plan ahead
1.1. No cadron left, and no recovery key.
1.2. His tallies still exist — they live with his counterparties as much as with him — but he has no
     way to act on them.
1.3. Nothing about this is solved inside the app. Steve contacts Jan the way he would if a bank card
     had gone missing: he calls him, or turns up. No request arrives in Jan's app asking him to
     authorize anybody, and the app never presents one — a message claiming to be a recovery request
     would be the easiest way to rob him.
1.4. **Jan's side.** Jan satisfies himself, by his own means, that this is really Steve. That
     judgment is entirely his and happens entirely outside the app.
1.5. Once satisfied, Jan can act. What he owes Steve does not evaporate because Steve lost a phone:
     he can settle what is between them and open a fresh tally with Steve's new identity, so the
     value survives even though the old tally does not.
1.6. When he does, he notes on the new tally that it stands in place of the old one, and what was
     carried across. Neither of them expects to need that later; both would want it if this ever has
     to be explained to somebody else.
1.6. Steve is back in business with Jan, on a new footing, and repeats this with anyone else he
     traded with.

### Alternative Path C: Jan cannot satisfy himself
1.1. Jan is not sure, or does not want the responsibility.
1.2. He is under no obligation and nothing in the app pressures him. He can still settle what he owes
     and leave it there.
1.3. Steve's other tallies are untouched; he can approach each counterparty separately, and one
     saying no does not affect the rest.

### Alternative Path D: someone pretending to be Steve
1.1. A stranger calls Jan claiming to be Steve, needing help getting back in.
1.2. Because nothing in the app carries such a request, there is no official-looking prompt for the
     stranger to hide behind. Jan is dealing with a phone call, and treats it as one.
1.3. If Jan is fooled, what he has done is trade with a stranger — bounded by the terms he sets on
     that new tally — rather than hand over Steve's whole identity.

### Alternative Path E: the thief moves first
2.1. Sam cannot reach any device to remove the stolen phone — he is somewhere without connectivity.
2.2. The app is honest that removing cannot take effect until he can reach the network, and does not
     claim it has been done when it has not.

### Alternative Path F: getting the old phone back
2.1. The phone turns up a week later, after Sam removed it.
2.2. It cannot sign as him any more, and removing is not undone. If he wants the phone back in
     service he adds it afresh as a new cadron, not a resurrection of the old one.

## Acceptance Criteria

**Recovering party**
- [ ] Removing a lost device is reachable from any other device the party controls
- [ ] The party is told what removing does and does not undo, including that work already committed
      stands and work signed but never recorded cannot be added later
- [ ] A removed device can only return by being added afresh as a new cadron, never by reversing
      the removal
- [ ] A tally opened to replace a lost one records what it replaces and what was carried across
- [ ] Tallies, balances, history, and terms survive the loss of any or all devices
- [ ] A party with another device can restore themselves without involving a counterparty
- [ ] A party with a recovery key and a running cadron can restore themselves without involving a
      counterparty
- [ ] A party with neither is directed to their counterparties directly, outside the app
- [ ] Losing everything costs the party their ability to act, not the value their counterparties owe
- [ ] Removing that cannot yet take effect is reported honestly, never as done

**Surviving counterparty**
- [ ] The app never presents an unsolicited request to re-authorize or vouch for anyone
- [ ] A counterparty who has satisfied themselves out of band can settle up and start a fresh tally
- [ ] A counterparty is never pressured to help, and declining harms nothing
- [ ] What one counterparty decides does not affect the party's other tallies

## Variants
- happy: lost phone removed, replacement set up from a second device
- empty: a party with a single device and no recovery key — the hardest case
- error: no connectivity to remove; a caller who cannot be verified

## Open

What a party can put away in advance is Sereus's: owner-key export and backup grants
([12](12-keys-and-backup.md)). One thing is deliberately left to the engine project, and this story
is written to survive either answer:

- Whether a surviving counterparty can ever admit a *new* signing identity to an *existing* tally,
  rather than settling up and starting a fresh one. That would preserve the relationship's history,
  but it is an identity-substitution path and needs a security analysis before it is designed —
  `feat-total-loss-recovery`. Until then this story takes the conservative route: a new tally.
