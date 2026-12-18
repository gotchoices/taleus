# Taleus Lift Model

How tallies and lifts are meant to work, the incentives behind them, and what harm a misbehaving party can
cause, stated informally. The lift formal model (TLA+, [packages/tallynet/formal/](../packages/tallynet/formal/README.md)) checks
the claims made here; how TallyNet implements them is in
[tallynet design.md](../packages/tallynet/docs/design.md), and the lift fee inputs in
[trading-variables.md](trading-variables.md).

Statements about what a party *does* describe an honest party; nothing can force a remote party to behave so.
What every party can enforce is validity: which signatures count.

Statements carry ids for citation (by the formal model and elsewhere): **A** assumptions, **R** rules, **C** claims,
**H** healing (provisional). Ids are stable: a new statement takes a new number; a removed one leaves a gap.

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
- **Referee** — a voter that is not a participant (a third-party voter).
- **Trading variables** — a party's signed parameters that bound what its software may do on its behalf.

## General

- **A1.** The network is built from tallies, each a contract between two parties.
- **A2.** A local jurisdiction that enforces private contracts is a bonus, but is not always assumed.
- **A3.** Parties that trade regularly and repeatedly are natural tally partners.
- **A4.** A party is unwise to open a direct tally with a stranger, or with anyone else it does not trust.
- **A5.** Tally partners should benefit mutually from their trading relationship.
- **A6.** The natural incentive is to behave honorably, so that beneficial trade can continue.
- **A7.** There are no global rules and no global enforcement.
- **A8.** Parties are expected to enforce the contract with each other.
- **A9.** The primary enforcement is to stop trading with the other party, which removes one of its connections to
  the network.
- **A10.** Where available, civil or criminal recourse may also apply.
- **A19.** We know of no lift protocol that withstands every collusion, and we do not assume one will be found.
- **A20.** The design therefore aims to make bad behavior evident, documentable, consequential, painful and rare.
- **A21.** Where bad behavior still does harm, the harm should be repairable: honest parties can reach the same view of
  the facts, and valid chits can then carry the cost back toward the offender.

## Tallies

- **A11.** A tally comprises an agreement between the partners and a ledger.
- **A12.** The ledger consists of chits: pledges in some unit of account.
- **A13.** A direct chit (from party A to party B on a single tally) is signed cryptographically by the pledging party,
  as its own deliberate act.
- **A14.** A pledge is expected to be satisfied (paid) within its terms (30 days, for example).
- **A15.** It can be satisfied by:
  - lifts (preferred);
  - other forms of money (dollars, crypto, etc.);
  - goods or services acceptable to the creditor.
- **A16.** Defaults (failures to pay) are expected. They are the error signal that drives the feedback that keeps the
  system honest: dishonorable parties become disconnected from the network over time.
- **A17.** Honest partners who suffer loss from a default bear the cost of their own decisions, rather than spreading
  the loss across the whole network.
- **A18.** Tally partners can quantify how much they are willing to risk on a given tally: the amount they are willing
  to lose to test the quality of that relationship.

## Lifts

- **R1.** A credit lift is an organized, atomic transaction in which chits are executed across a chain of tallies so
  that value moves from party A to party B.
- **R2.** If A and B are the same party (on different tallies), the lift is **circular**, or a **clearing** lift: it moves
  value from one of the party's tallies to another.
- **R3.** If A and B are distinct, it is a **linear**, or **payment**, lift: net value moves from one party to another,
  presumably in exchange for goods or services.
- **R4.** The term "lift" implies that credit flows backward from the direction in which it was originally pledged.
- **R5.** A linear lift runs the same protocol as a circular one, minus the final chit back to the originator. In place of
  that tally, the payee's word reaches the payer directly (through a contact point) or back along the route. The
  two endpoints' incentives differ from a relay's: the payee wants the lift to commit, since it is being paid,
  while the payer needs a definite outcome, commit or void, to know whether it has paid.

### Route search

- **R6.** The payer is typically the originator, and starts with a breadth-first search of the network.
- **R7.** All the originator can do directly is query its own tally partners.
- **R8.** Propagating a search is voluntary; no one can enforce how a party responds to a search request. But a party
  has an interest in finding a route, since the lift gives it a chance to (partly) clear balances on two of its
  own tallies. Fees may give it a further reason: its trading variables can charge for a lift (for example, for
  accumulating beyond its `Target`). How fees work in practice is not yet settled. To pay X, the payer would
  learn from the search that a route costs X plus fees, and that total would have to reach the payer's user
  interface before the payer chooses. Fees remain to be modeled.
- **R9.** The simplest propagation is to forward the search to every other tally partner whose tally has capacity for
  the intended lift. With hundreds or thousands of such partners, some optimization is wise, but it cannot be
  enforced. A cache of past routes helps focus on partners with known good pathways.
- **R10.** Ideally, a party stops propagating a search at a suggested depth. This, too, cannot be enforced.
- **R11.** When the search reaches the intended recipient, that is reported back to the originator, presumably the way it
  came. Several routes may be found at a given depth.
- **R12.** Once the originator has one or more suitable routes, it can propose a lift along the one it chooses.

## Lift processing

### Automation and trading variables

- **R13.** Lifts are normally carried out autonomously, without the party explicitly signing anything.
- **R14.** So the party's software is meant to act within predefined trading variables that the party has set and signed
  with its signing key.
- **R15.** Trading variables are recorded on the tally, so only the other partner on that tally can enforce compliance
  with them.
- **R16.** A lift chit is signed by the party's cadre node(s). Confirming that the cadre acted as the party intended means
  checking the chit against the party's trading variables.

### Promise and commit

- **R17.** A lift proposal carries its terms: the voter set, the voting rules, the expiration time, and a reference to a
  lift contract, along with the originator's promise signature. Participants may nominate voters as the route
  forms.
- **R18.** There are no global lift rules. Each participant judges the proposal's terms before promising, and its promise
  is its acceptance of them. A lift contract may supply default terms and state the parties' rights.
- **R19.** In the first phase, each **participant** signs a promise if and when it agrees to proceed.
- **R20.** A participant's refusal is grounds for the voters to void: an honest voter that holds a refusal, and has not
  yet seen the complete promise set, votes to void. As with every outcome, the lift is decided only by a deciding
  majority, never by a refusal alone. So a participant that signs both a promise and a refusal can at worst stall
  the lift, not split it.
- **R21.** A participant may refuse at any time before it promises. A prudent one refuses when little time remains
  before expiration, since a late promise would tie up its credit with little chance of a timely commit.
- **R22.** A participant that never answers signs nothing. An **honest voter** that has not voted by expiration votes
  to void, so silence, like refusal, leads to a void.
- **R23.** An honest voter holding the complete set of promise signatures before expiration votes to commit.
- **R24.** Two honest voters can therefore disagree: one sees the complete promise set before expiration and votes to
  commit, while another does not and votes to void. No single voter decides the lift (unless it is the only
  voter). The proposal's voting rules define a **deciding majority** for each outcome, and they must make it
  impossible for a commit majority and a void majority to both exist. The lift commits or voids when a deciding
  majority for that outcome has signed. Whether those rules may differ by outcome (asymmetric), how they apply
  to very small voter sets, and when they can leave honest voters in a stalemate are open questions for the
  formal model.
- **R25.** Any party holding a deciding majority of commit votes may record the commit on both of its tallies involved,
  achieving good chits that accomplish the clearing it wanted.

### Spreading the result

**R26.** The signature block proves itself, so a party can use it no matter who delivered it. It can reach a party in
three ways, which differ in how far they can be relied on:

- **R27.** **Bound to propagate (self-interest).** Each party has an interest in recording the commit on the tally where
  it receives value. Since the partners share the tally, recording it there discloses the signature block to that
  partner. That partner has now given value on that tally, so it has the same interest in recording on its own
  receiving tally. The result therefore propagates one direction around the chain, from each party to the partner
  that gave it value, as each acts for its own good.
- **R28.** **Obliged to answer (role).** An honest third-party voter answers anyone on the lift who asks for the outcome;
  its reputation depends on it.
- **R29.** **May answer (courtesy).** A cooperative neighbor or other participant may answer a request. A neighbor acting
  in its own interest will usually have recorded the result already, where their shared tally shows it.
- **R30.** A party that has given value wants the lift to complete, so it has reason to keep asking its neighbors, the
  reachable participants and the voters until it obtains the deciding signatures.
- **R31.** In a circular lift, the self-interested path runs all the way around, so with the circuit intact every party
  obtains the signatures. A linear lift closes the same loop through the communication between its two
  endpoints. A party that goes silent breaks the circuit: the parties beyond it in that direction lose nothing
  but stay pending, unless a voter or a contact point reaches them.
- **R32.** A participant may publish a reachable address (a **contact point**) in the lift proposal, committing to act as
  a cooperative neighbor for anyone on the lift who asks. Before promising, a participant may judge a proposal
  partly by these sources: its voters, its contact points, and the length of the chain.

## Rules for harm

- **C1.** Parties may act competently and in good faith. They may also act incompetently or maliciously; both count as
  acting badly.
- **C2.** Ideally, the consequences fall on the party that acts badly — if not in the short run, then in the long run.
- **C3.** Unfortunately, and by design, short-term harm falls on that party's immediate partners.
- **C4.** That harm should be limited to the immediate partner, and to the risk the partner accepted on the tally: its
  credit limit for direct chits, and its trading variables for lifts.
- **C5.** Harm should not propagate beyond a direct partner.
- **C6.** Voters are the exception. A deciding majority of voters that colludes, or goes silent, can stall the lift for
  every participant, remote ones included. It cannot take value (once all have promised, either outcome is
  legitimate), but it can hold everyone's credit indefinitely. A participant-voter at least has a stake in the
  lift and tally contracts with its neighbors. A **referee** (third-party voter) has neither, and answers only to
  its reputation and to whoever nominated it. Participants accept this risk when they accept the voter set before
  promising.
- **C7.** A prudent participant refuses a voter set in which voters it does not trust could form a deciding majority
  without any voter it does trust (itself included). Within that test, different voter sets suit different
  circumstances. When every participant votes, there are no outsiders, but the lift needs much of the route
  online. A single well-trusted referee is simple and fast, but is a single point of trust. Which voter sets are
  safe, and for whom, is a question for the formal model and the simulator.

## Claims

What the design aims to make true; the formal model checks each.

- **C8.** A lift's outcome is fixed the moment it exists in signatures: committed once every participant has promised and
  a deciding majority has signed commit, void once a deciding majority has signed void. This holds whether or not
  any party has yet seen those signatures; until then the lift is pending. A committed lift is good, committed
  chits along the whole chain, even on tallies whose partners have not yet heard.
- **C9.** So no party can safely conclude a lift is void from silence or from its deadline passing: a commit majority it
  has not seen may exist. Only evidence settles a lift.
- **C10.** A lift can therefore complete, to the satisfaction of the honest parties, without all its voters taking part in
  the final phase.
- **C11.** Clocks need not agree. Every tally settling alike must hold whatever any party's clock says. Expiration, and
  differences between clocks, affect only whether and when a lift resolves. Each party judges expiration by its
  own clock, allowing a margin for other clocks to differ.
- **C12.** A party that fails to record the signature block should harm only itself and/or its partners.
- **C13.** Ideally, a fully promised lift can break (stay pending) only when the votes cast cannot reach a deciding majority
  on either side. That happens when voters collude or fail to record any answer, when voters equivocate (a voter
  that signs both commit and void counts for neither side), or when the voting rules leave room for a stalemate
  among honest voters split by the deadline race.
- **C14.** That could happen through malicious collusion, equivocation, or a network partition.
- **C15.** A broken lift should probably be escalated to the user, in the user interface.

## Healing a broken lift

_Provisional._ Everything in this section, the unreserve aside, is an idea for the formal model to test, not
settled design; how (and whether) secession works will follow from what the model shows.

- **H1.** A lighter step than secession: a party may stop holding lift capacity for a stuck chit (an **unreserve**). The
  chit stays on record and still applies if the lift later commits, so every tally still settles alike. In
  effect, the party relaxes its own trading variables for that one chit: a late commit may leave its balance past
  its own `Bound` for a while. That is a risk it chooses for itself, like any change to its trading variables.
- **H2.** Mechanisms for healing a broken lift are worth exploring.
- **H3.** Healing would involve the parties themselves, not just their software. Secession falls outside any party's
  trading variables, so its cadre could not do it alone: it would need the party's own authority (its master
  signing key, or a human decision), plus whatever phone calls or letters it takes to coordinate with the others.
- **H4.** The guiding principles run along these lines:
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
