# User Story: My devices

## Story Overview

My phone and my tablet are both **cadrons** — machines of my cadre that act for me. I want to see
them, add and remove them, and understand that whether any of them is running decides whether my
tallies keep working while I am not looking.

Context: Steve has a phone and a tablet ([12](12-keys-and-backup.md)). He has begun to notice that
his balances move when he is using the app and sit still when he is not.

## Roles

Any party. A party is not one device — several cadrons act for the same person, and what a party
can do depends on at least one of them being available. Devices and nodes are the same thing to
Sereus, and appear together as one list of cadrons ([14](14-my-cadre.md)).

## Sequence

1. Steve can see his cadrons — his phone and his tablet — recognisable as the things he owns: each
   shows a name he can change, and which one is the device in his hand.
2. For each one he can tell when it was last seen, so a device he has not carried in months is
   obvious, and at a glance whether it is connected right now.
3. He learns something he had not realised: settling value with people he is not directly connected
   to happens on its own, but only while a cadron of his is running and reachable. His phone in his
   pocket, asleep, is not that.
4. He is told what that costs him in his own terms — trades that could have settled overnight waited
   for him instead.
5. He is offered the fix: add a **node** — a cadron that stays on and is not his phone.
   → [14](14-my-cadre.md)
6. He sells the tablet. Before he removes it, he is told what else removing changes: invitations it
   could have used to come back are withdrawn, and the key the tablet held on each tally is replaced.
   He removes it, and it can no longer act for him.

### Alternative Path A: only a phone
3.1. Steve never adds anything. The app does not pretend this is broken.
3.2. It is honest about the consequence: things that need him will wait until he opens the app, and
     he may miss chances to settle that were only available while he was asleep.

### Alternative Path B: something is quiet
2.1. Steve's tablet sits in a drawer for a month.
2.2. What he can see is when it was last seen. Whether it is unplugged, out of signal, or gone for
     good is not something the app can know, and it does not guess on his behalf.
2.3. Knowing how long it has been quiet is enough for him to decide whether to go and look at it.

### Alternative Path C: a device he no longer controls
1.1. Steve's phone is stolen.
1.2. Removing it is the urgent thing, and the app treats it that way — it can be done from any other
     cadron of his, and it does not need the stolen phone to answer.
     → [50](50-recover-after-losing-a-device.md)
1.3. He is told what removing achieves and what it cannot: the thief can do nothing further as him;
     anything already done stands. If the phone held an owner key, that key is removed with it.
1.4. Where a tally's partner has to admit his replacement key before the old one is shut out, he is
     told so, and for how many tallies.

### Alternative Path D: the last one
1.1. Steve tries to remove his only cadron.
1.2. He is prevented, and told why. → [12](12-keys-and-backup.md)

### Alternative Path E: the one in his hand
1.1. Steve wants to remove the phone he is holding while he has other cadrons.
1.2. It is not offered here; he is told to remove it from one of his other cadrons.

## Acceptance Criteria

- [ ] A party can see every cadron, recognisably, with the one in hand marked
- [ ] A party can name their own cadrons
- [ ] Each cadron shows when it was last seen and whether it is connected now, without the app
      claiming to know why one is quiet
- [ ] The party is told that automatic settlement depends on a cadron of theirs being available
- [ ] The consequence of having only a phone is stated in terms of what the party misses, not as an
      error or a defect
- [ ] A party can remove a cadron from any other cadron, whether or not it answers
- [ ] Removing is described accurately: it stops future acts, it undoes nothing already done
- [ ] Before removing, the party is told what else it changes, and confirms
- [ ] Tallies whose partner must admit a replacement key are counted and named
- [ ] A party cannot remove their last cadron
- [ ] The device in hand is removed from another cadron, not from itself

## Variants
- happy: phone and tablet, one quiet
- empty: a party with a single phone and nothing else
- error: a cadron that cannot be reached at the moment it needs removing — it is removed anyway

## Open

Built on `@serfab/cadre-client`: the cadron list and presence, naming, `planRemoval` and
`removeMachine`. Its example screens (`packages/cadre-client/examples/`) are the pattern, as in the
other Sereus apps.
