# Taleus Lift Model (informal)

How tallies and lifts are meant to work, the incentives behind them, and what harm a misbehaving party can
cause. This is the informal statement the lift formal model (TLA+) checks.

## Terms

- **Party** — an entity (person, group, corporation) that holds tallies.
- **Tally** — a contract between two parties (**tally partners**): an agreement plus a ledger of chits.
- **Chit** — a signed pledge of value, in some unit of account, recorded on one tally.
- **Lift** — an atomic set of chits across a chain of tallies that moves value from one party to another
  (**linear**) or between two of one party's tallies (**circular**).
- **Originator** — the party that searches for a route and proposes the lift (usually the payer).
- **Participant** — a party on the lift's route; it promises or refuses. A party may be both a participant and
  a voter.
- **Voter** — a party whose vote (commit or void) decides the lift; voters may include third parties.
- **Trading variables** — a party's signed parameters that bound what its software may do on its behalf.

## General

- The network is built from tallies, each a contract between two parties.
- A local jurisdiction that enforces private contracts is a bonus, but is not always assumed.
- Parties that trade regularly and repeatedly are natural tally partners.
- A party is unwise to open a direct tally with a stranger, or with anyone else it does not trust.
- Tally partners should benefit mutually from their trading relationship.
- The natural incentive is to behave honorably, so that beneficial trade can continue.
- There are no global rules and no global enforcement.
- Parties are expected to enforce the contract with each other.
- The primary enforcement is to stop trading with the other party, which removes one of its connections to
  the network.
- Where available, civil or criminal recourse may also apply.

## Tallies

- A tally comprises an agreement between the partners and a ledger.
- The ledger consists of chits: pledges in some unit of account.
- A direct chit (from party A to party B on a single tally) is signed cryptographically by the pledging party,
  as its own deliberate act.
- A pledge is expected to be satisfied (paid) within its terms (30 days, for example).
- It can be satisfied by:
  - lifts (preferred);
  - other forms of money (dollars, crypto, etc.);
  - goods or services acceptable to the creditor.
- Defaults (failures to pay) are expected. They are the error signal that drives the feedback that keeps the
  system honest: dishonorable parties become disconnected from the network over time.
- Honest partners who suffer loss from a default bear the cost of their own decisions, rather than spreading
  the loss across the whole network.
- Tally partners can quantify how much they are willing to risk on a given tally: the amount they are willing
  to lose to test the quality of that relationship.

## Lifts

- A credit lift is an organized, atomic transaction in which chits are executed across a chain of tallies so
  that value moves from party A to party B.
- If A and B are the same party (on different tallies), the lift is **circular**, or a **clearing** lift: it moves
  value from one of the party's tallies to another.
- If A and B are distinct, it is a **linear**, or **payment**, lift: net value moves from one party to another,
  presumably in exchange for goods or services.
- The term "lift" implies that credit flows backward from the direction in which it was originally pledged.

### Route search

- The payer is typically the originator, and starts with a breadth-first search of the network.
- All the originator can do directly is query its own tally partners.
- Propagating a search is voluntary; no one can enforce how a party responds to a search request. But a party
  has an interest in finding a route, since the lift gives it a chance to (partly) clear balances on two of its
  own tallies.
- The simplest propagation is to forward the search to every other tally partner whose tally has capacity for
  the intended lift. With hundreds or thousands of such partners, some optimization is wise, but it cannot be
  enforced. A cache of past routes helps focus on partners with known good pathways.
- Ideally, a party stops propagating a search at a suggested depth. This, too, cannot be enforced.
- When the search reaches the intended recipient, that is reported back to the originator, presumably the way it
  came. Several routes may be found at a given depth.
- Once the originator has one or more suitable routes, it can propose a lift along the one it chooses.

## Lift processing

### Automation and trading variables

- Lifts are normally carried out autonomously, without the party explicitly signing anything.
- So the party's software is meant to act within predefined trading variables that the party has set and signed
  with its signing key.
- Trading variables are recorded on the tally, so only the other partner on that tally can enforce compliance
  with them.
- A lift chit is signed by the party's cadre node(s). Confirming that the cadre acted as the party intended means
  checking the chit against the party's trading variables.

### Promise and commit

- A lift proposal carries a reference to a lift contract, an expiration time, the originator's promise
  signature, and optionally additional third-party voters.
- The lift contract should specify the voting rules, the parties' rights, and so on.
- In the first phase, each **participant** signs a promise if and when it agrees to proceed.
- A participant's refusal is grounds for the voters to void: an honest voter that holds a refusal, and has not
  yet seen the complete promise set, votes to void. As with every outcome, the lift is decided only by a deciding
  majority, never by a refusal alone. So a participant that signs both a promise and a refusal can at worst stall
  the lift, not split it.
- A participant may refuse at any time before it promises. A prudent one refuses when little time remains
  before expiration, since a late promise would tie up its credit with little chance of a timely commit.
- A participant that never answers signs nothing. An **honest voter** that has not voted by expiration votes
  to void, so silence, like refusal, leads to a void.
- An honest voter holding the complete set of promise signatures before expiration votes to commit.
- Two honest voters can therefore disagree: one sees the complete promise set before expiration and votes to
  commit, while another does not and votes to void. No single voter decides the lift (unless it is the only
  voter). The proposal's voting rules define a **deciding majority** for each outcome, and they must make it
  impossible for a commit majority and a void majority to both exist. The lift commits or voids when a deciding
  majority for that outcome has signed. Whether those rules may differ by outcome (asymmetric), how they apply
  to very small voter sets, and when they can leave honest voters in a stalemate are open questions for the
  formal model.
- Any party holding a deciding majority of commit votes may record the commit on both of its tallies involved,
  achieving good chits that accomplish the clearing it wanted.

### Spreading the result

- Next to that party are (generally) two others whose tallies receive committed chits as a result: one a
  **receiver**, one a **grantor**.
- The receiver has no hard incentive to do anything more but, as a team player, may pass the signature block on,
  making good its own pledge to the next party in the chain.
- The grantor is more interesting. It has already granted value through the first good chit, and the only way to
  be made whole is to pass the signature block to the next party in the chain, which makes good the value it is
  owed.
- So the economic incentives run in one direction around the circuit: each party that has granted value needs to
  act to be made whole. Every party wants the lift to complete, and so has reason to keep querying its neighbors,
  the reachable lift participants, or the voters until it obtains the ratifying (or voiding) signatures.

## Rules for harm

- Parties may act competently and in good faith. They may also act incompetently or maliciously; both count as
  acting badly.
- Ideally, the consequences fall on the party that acts badly — if not in the short run, then in the long run.
- Unfortunately, and by design, short-term harm falls on that party's immediate partners.
- That harm should be limited to the immediate partner, and to the risk the partner accepted on the tally.
- Harm should not propagate beyond a direct partner.

## Principles to consider

- A lift promised by all its participants constitutes good, committed chits along the whole chain once it carries
  the required signatures of its voters.
- A lift can therefore complete, to the satisfaction of the honest parties, without all its voters taking part in
  the final phase.
- A party that fails to record the signature block should harm only itself and/or its partners.
- Ideally, a fully promised lift can break only if a majority of its voters colludes, or otherwise fails, to
  record _any_ answer (commit or void).
- That could happen through malicious collusion or a network partition.
- A broken lift should probably be escalated to the user, in the user interface.

## Healing a broken lift

- Mechanisms for healing a broken lift are worth exploring.
- They would probably involve the parties' real signing keys, phone calls, letters, etc.
- The guiding principles run along these lines:
  - If a lift has been fully promised but cannot be determined committed or void, because too few voters took
    part for either outcome to prevail, the remaining honest parties should have a way to opt out of (secede
    from) the lift, under certain conditions:
    - ideally, a long (human) time has passed since expiration;
    - the honest parties have coordinated and signed their secession;
    - they execute further lifts that either cancel or complete the open (pending) chits in question.
  - The non-compliant parties are left with open (pending) chits. Their interest is to void, which makes
    everything right.
  - Should they commit instead, they are left with a net winner and a net loser among them, consistent with the
    rules for harm. If they choose to repair that, they may.
