# User Story: My cadre

## Story Overview

I want my own records kept somewhere safer than one phone, and I want my tallies to keep working
while that phone is in my pocket — without handing my financial life to anybody.

Context: Jan has been trading for a year. His tallies are busy; his phone is not always on. He has
heard he can add a **node** of his own and wants to know what that would actually do for him.

## Roles

Any party. A **cadre** is the set of machines acting for one person — nobody else's. Each machine
is a **cadron**: a phone, a tablet, or a node that stays on. The cadre screen lists all of them
([13](13-my-devices.md)).

## Sequence

1. Jan can see what his cadre consists of today: one cadron, his phone.
2. He is told what that means, split honestly in two.
3. **His tallies are the less fragile part.** Each tally is a **strand** — a database shared by
   exactly the two parties on it — so his partner's machines hold it as well as his own, and the
   record of what he owes and is owed survives his phone going under a bus. That safety is
   borrowed, though: it rests on the other party keeping their copy and being willing to produce it.
   Nobody can quietly alter it — every entry carries the signature of whoever made it — but a
   partner who vanishes, or who keeps careless records, leaves Jan with nothing of his own to point
   at. His own copy is what makes the record his evidence rather than their favor.
4. **His own private records are the fragile part.** What he has valued things at, what he prefers,
   his own view of everything he holds — nobody else has a copy of that, because none of it is any
   partner's business. It lives only on his own cadrons.
5. He adds a node — one he stood up with a provider, or runs himself — by scanning or pasting the
   code it shows, and approving what he is shown about it before it joins.
6. He sees his cadre become two, and what each cadron contributes: his private records now exist in
   more than one place, and something of his is available around the clock
   ([13](13-my-devices.md)).
7. He can remove a node later, and is told what he would be giving up if that leaves him with one.

### Alternative Path A: only ever a phone
1.1. Jan never adds anything.
1.2. This is not blocked and not nagged at. It is stated once, accurately: his tallies survive with
     his partners — as far as those partners are diligent and honest — while his own private records
     survive nowhere but here.
1.3. He is told what he could lose — his rates, his preferences, his own view of his affairs —
     with the terms named: a cadre of one cadron has one copy.

### Alternative Path B: a node on someone else's machine
1.1. A friend with a machine that is always on offers to run a node for Jan.
1.2. It is still Jan's node, in Jan's cadre. Jan is told plainly what it means: his private records
     would sit on hardware his friend controls. That is a different decision from a machine of his
     own, and the app does not blur them.
1.3. If he does it anyway, it is because he decided to, knowing that.

### Alternative Path C: a node that goes away
1.1. Jan's provider shuts down, or he stops paying.
1.2. His node goes quiet, and he can see how long ago it was last seen. He is told what that leaves
     him with if it does not come back.
1.3. Nothing is lost while any cadron of his remains.

### Alternative Path D: what he does not have to arrange
1.1. Jan wonders whether he must add his partners' machines to anything, or they his.
1.2. He does not. A tally's strand is already shared between exactly the two of them; that
     arrangement needs no administration and is not something he assembles.

### Alternative Path E: moving on
1.1. Jan replaces his phone and his node in the same month.
1.2. As long as one cadron of his is present at a time, his records move with him and nothing needs
     rebuilding. → [50](50-recover-after-losing-a-device.md)

## Acceptance Criteria

- [ ] A party can see the cadrons that make up their cadre
- [ ] The party is told which of their records survive elsewhere and which exist only on their own
      cadrons
- [ ] Survival elsewhere is described as depending on the partner keeping and producing their
      copy — not as a guarantee the system makes
- [ ] A party can add a node by its code, hosted by a provider or self-run, after approving what
      they are shown about it
- [ ] The contribution of each cadron is stated: durability, availability, or both
- [ ] A party can remove a node, and is told the consequence when it leaves them with one
- [ ] A party running only a phone is told the consequence once, accurately, without nagging
- [ ] Consequences are stated in terms of what the party would lose, with the terms named
- [ ] A node on someone else's machine is presented as a distinct decision, with its privacy cost
      stated
- [ ] The party is not asked to arrange anything for tally replication with partners
- [ ] Records move with the party as cadrons are replaced, provided one remains

## Variants
- happy: phone plus an always-on node, and a clear picture of what each does
- empty: a party with a single phone
- error: a node gone quiet; a party down to one cadron

## Open

Built on `@serfab/cadre-client` (claiming a node by its code, presence, removal) and laid out like
the other Sereus apps' cadre screens. The private records live in the party's portfolio, a strand
of one party across its cadrons (`docs/architecture.md` § Portfolio); until the engine keeps it,
they live on the device in hand.
