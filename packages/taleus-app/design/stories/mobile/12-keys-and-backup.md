# User Story: Keys and backup

## Story Overview

My **owner key** — what lets me add and remove the machines of my cadre — lives on this phone. I want
to know that, know what happens if I lose it, and be able to do something about it before I find out
the hard way.

Context: Steve set up an identity in [10](10-first-run.md) and now has two tallies with real value
on them. He has never thought about what his phone is actually holding.

## Roles

Any party. In Taleus a party is not one key on one device — a party is a **cadre** of machines, its
**cadrons**, so this story overlaps [13](13-my-devices.md) and
[50](50-recover-after-losing-a-device.md).

## Sequence

1. Steve can see what protects him today: one cadron, this phone, holding his owner key. The phone
   alone is not enough — someone holding it still has to unlock it.
2. He is told what that means in his terms — if this phone is lost, his partners still hold his
   tallies and their history, but he cannot agree to anything new on them until he does something
   about it.
3. He is offered the ways Sereus gives him to be safer, each named and explained by what it protects
   him from:
   - **another cadron** — a tablet, or a node that stays on — so losing one machine is an
     inconvenience rather than a crisis;
   - **an exported owner key**, locked with a passphrase, kept off his devices;
   - **a recovery key** (in Sereus, a backup grant), kept on paper or in a file, that lets a new
     device rejoin his cadre through any cadron still running.
4. He is told plainly how each must be kept. An exported key is useless without its passphrase. A
   recovery key has no passphrase: whoever holds it can become an owner, so it is kept like cash —
   not photographed, not run through an office printer. He can withdraw a recovery key at any time.
5. Steve adds his tablet. Now two cadrons can act for him. → [13](13-my-devices.md)
6. He can see, at any point, what he is relying on: his cadrons, which hold an owner key, and which
   recovery keys are outstanding.
7. The app stops asking. Having been told once and acted on it, Steve is not nagged again.

### Alternative Path A: Steve does nothing
3.1. Steve declines to set anything up.
3.2. He is not blocked from using the app — but as value accumulates on his tallies, he is reminded,
     proportionately, that a single cadron is all that stands between him and a problem.
3.3. The reminder says what he stands to lose, in terms of his actual tallies, not in the abstract.

### Alternative Path B: Steve loses the phone and still has the tablet
1.1. Steve's phone goes into a river. His tablet is still a cadron of his.
1.2. He can carry on, and can remove the lost phone from his cadre.
1.3. He is told what removing it does and does not do: it stops that device acting in future; it
     does not undo anything already agreed. → [50](50-recover-after-losing-a-device.md)

### Alternative Path C: Steve loses his phone and tablet, but kept a recovery key
1.1. Phone and tablet both gone. A node of his is still running. Steve retrieves his recovery key.
1.2. He installs the app on a new phone and rejoins his cadre with it, on his own, without asking
     anyone. He then removes the lost machines.
1.3. If no cadron of his is left running, a recovery key has nothing to rejoin. He is told that when
     he makes one, not when he needs it. → path D

### Alternative Path D: Steve loses everything that could bring him back
1.1. No cadron left running, or nothing put away.
1.2. What his partners owe him is not lost, but his ability to act on any of it is — getting back to
     trading means going to those people directly, outside the app.
1.3. The app says so plainly rather than implying a button exists for this.
     → [50](50-recover-after-losing-a-device.md)

### Alternative Path E: getting a new phone on purpose
1.1. Steve upgrades and wants his new phone in his cadre.
1.2. He adds it from a cadron he still has, without involving any partner.
1.3. He can remove the old one afterward, and is prompted to, so a phone he has traded in cannot act
     for him.

### Alternative Path F: the last one
1.1. Steve tries to remove his only cadron, or the last owner key.
1.2. He cannot — he is prevented, and told why: doing so would leave nothing able to act for him.

## Acceptance Criteria

- [ ] A party can see their cadrons and which of them hold an owner key
- [ ] Acting as the party requires both their device and them — a device alone is not enough
- [ ] Each protection is named by its term and explained by what it protects against
- [ ] An exported owner key is offered only locked with a passphrase, and the party is told it is
      useless without it
- [ ] A recovery key's holder can become an owner, and the party is told so when it is made
- [ ] A recovery key can be withdrawn
- [ ] A recovery key is described as needing a running cadron to rejoin through
- [ ] The consequence of losing a device is stated in terms of what the party can and cannot do
- [ ] A party can add another cadron
- [ ] A party can remove a cadron, and is told what removing does and does not undo
- [ ] A party cannot remove their last cadron or last owner key
- [ ] A party who declines to protect themselves is not blocked, but is reminded as value grows
- [ ] Reminders reference the party's actual holdings rather than generic warnings
- [ ] A party who has protected themselves is not repeatedly prompted
- [ ] Losing every means of coming back loses the ability to act, not the value partners owe
- [ ] Recovery from that is presented as something arranged directly with partners, outside the app

## Variants
- happy: one cadron, then two, a recovery key made, and a clear picture of what is relied on
- empty: a brand-new party with nothing at stake yet
- error: a cadron that can no longer be reached to be removed

## Open

Built on Sereus's owner keys (`sereus/docs/cadre/owner-keys.md`): owner-key export with a
passphrase, backup grants, and removing a machine and its owner key. How a party with only a phone
can come back after losing it is Taleus's own question — partner-attested key adoption
(`docs/identity.md`) — and is story [50](50-recover-after-losing-a-device.md)'s.
