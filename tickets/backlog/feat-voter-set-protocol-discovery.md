description: The whole-network study showed a lift's route can usually be given a group of voters everyone on it accepts — but it used a global view of the network. This asks whether a real lift proposer, seeing only its own tallies and what route discovery hands back, can actually find such a group.
prereq:
files: packages/tallysim/experiments/voter-set-acceptance/ (the oracle study this follows), packages/tallysim/src/voter-set/ (the oracle-tier existence engine), packages/tallysim/src/sim/plan-select.ts (protocol-tier plan scoring), packages/tallysim/src/sim/consensus-resource.ts (the protocol-tier stacked-voter refusal gate), packages/tallysim/docs/design.md (§ Runner / experiments → Voter-set acceptance, § Node / manager boundary)
difficulty: medium
----

# Can a lift proposer *find* a voter set everyone accepts, seeing only its own view?

## Why

The checked-in `voter-set-acceptance` experiment answered an **existence** question: given the whole network,
does a route have a group of voters that every party on it would accept? The answer is often yes — under a
"trust the well-known hubs" reading a one- to seven-voter group is acceptable on nearly every route, and even
under "trust only your direct partners" a group exists on most short routes and on most routes in dense,
hub-heavy networks.

But that study computed the answer from a **global view of the whole graph** — it is the oracle tier's job to
do exactly that. A real lift proposer does not have that view. It sees only the tallies it holds and whatever
**route discovery** hands back to it. So the natural, and now well-motivated, follow-up is: **can a proposer
working from only its own view find a voter set the whole route will accept, and how often does it find one
when one exists?** This is the protocol-tier counterpart to the oracle-tier existence result, and the existence
result is what makes it worth asking — acceptable sets are common enough that the gap between "exists" and
"findable from a local view" is the interesting question.

This was explicitly out of scope for the oracle study (it is a protocol-tier question, not a network-shape
one), and the study recommended filing it only if acceptable sets turned out common enough to be worth
finding. They did.

## What it would measure

Against the same generated networks, with the proposer restricted to a realistic local view (its own tallies
plus the parties and structure that route discovery surfaces, not the whole graph):

- **Find-rate given existence.** Of the routes where the oracle study says an acceptable voter set exists, on
  what share can a local-view proposer actually assemble one? (The oracle existence result is the ceiling; this
  measures how close a realistic proposer gets.)
- **How the trust reading interacts with discovery.** Under "trust the well-known hubs", a proposer may
  recognise a hub without discovering it on the route; under "trust your partners", the useful voters are the
  route's own parties, which discovery already surfaces. Expect the readings to behave very differently once
  the proposer's knowledge is limited.
- **What extra information closes the gap.** E.g. how much a proposer's find-rate improves if route discovery
  also returns each hop's partners, or a recognised-hub list, versus only the bare route.

## Relationship to existing protocol-tier pieces

The protocol tier already has a **stacked-voter refusal gate** (`sim/consensus-resource.ts`) that *rejects* a
voter set a party distrusts, and a voter-aware **plan scorer** (`sim/plan-select.ts`). This ticket is the
constructive counterpart: not "does a party refuse a bad set?" but "can the proposer *build* a good one from
what it can see?" Any new measurement should reuse those pieces' notion of trust, not invent a third one.

## Out of scope (same as the oracle study)

- Choosing a voting rule or a reading of trust.
- Voters that lie or go silent during a run, and any change to how lifts settle.
- Editing `docs/lift-model.md` (developer-owned); report what the numbers suggest in the ticket output.
