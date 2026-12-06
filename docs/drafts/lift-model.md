#Tally Network Formal Model

## Brainstorming

### General
- The network is built on individual tallies, a contract between two entities (person, group, corporation).
- Local jurisdiction that enforces private contracts is a bonus, but not (always) assumed
- Parties who engage in regular, repeating transactions are natural tally partners
- Parties are not wise to execute direct tallies with strangers or those who are otherwise not trusted
- Tally partners should benefit mutually from their trading relationship
- The natural incentive is to be honorable so that beneficial trade can continue
- There are no global rules or enforcement
- Parties are expected to enforce the contract with each other
- The primary enforcement mechanism is to cease trading with the other party which removes (one of) their connection to the network
- Where available, civil and/or criminal recourse may also be applicable

### Tallies
- The tally includes a ledger and an agreement between the parties
- The ledger consists of chits, or pledges in some Unit of Account
- Direct chits (from party A to party B, on a single tally) are cryptographically signed manually by the pledging party
- The pledge is expected to be honored for some brief time (30 day terms, for example)
- The pledge is expected to be satisfied (paid) within terms
- This satisfaction can come by:
  - Executing lifts (preferred)
  - Giving other forms of money (dollars, crypto, etc)
  - Giving goods, services (as agreeable to the creditor)
- Defaults (failure to pay) are expected
- Defaults are the error signal which drives the feedback which keeps the system honest.  Dishonorable parties become disconnected from the network over time.
- Honest partners who experience loss due to defaults bear the cost of their individual decisions, rather than amortizing those losses across the whole of the network.
- Tally partners can quantify the magnitude they are willing to risk on any given tally.  This should represent the amount they are willing to lose in order to test the quality of the particular relationship.

### Lifts
- A credit lift is an organized, atomic transaction whereby multiple chits are executed across a string of tallies such that value is transferred from a party A to a party B.
- If A and B are the same party (just different tallies), this is considered circular, or a clearing lift.  It has the effect of moving value from one of the party's tallies to another.
- Where A and B are distinct, this is considered a linear or payment lift whereby net value moves from one party to another, presumably in exchange for goods or services.
- The term "lift" is meant to imply that credit is caused to flow backwards from the conventional direction it was originally pledged.
- The payor typically becomes the initiator of a lift by first performing a breadth-first search of the network.
- All that is in his power is to query his direct tally partners.
- Propagation of a lift search is voluntary.  There is no way to enforce how a party may respond to a lift search request.  But it is in the party's interest to find a pathway for the lift as it gives an opportunity to (partially) clear credit balances on two of their own tallies.
- The simplest propagation pattern is to simply propagate to all other tally partners where the tally balance has capacity for the intended lift.  If there are hundreds or thousands of these, some degree of optimization would be wise but can not be enforced.  Obviously, a cash memory of past paths would be helpful here in order to focus attention on partners with known, good pathways.
- If/when the search reaches the intended recipient, this is transmitted back to the initiator, presumably the way it came.  Multiple paths are possible at a given depth.
- Ideally parties will cease to propagate searches at a suggested depth count.  This too cannot be enforced.
- When the initiator has one or more suitable pathways, it can now initiate a lift request along the intended path.

### Lift Processing
- Lifts are presumably carried out autonomously (without the party explicitly signing anything).
- This means that the party's processes/programs must operate according to a set of pre-defined trading parameters (variables) established by the party and signed by that party's signing key.
- Trading variables are recorded on the tally and so compliance with them can only be enforced by the other party to the tally.
- A duly signed lift chit would be signed by the party's cadre node(s).  One would have to refer to the trading variables to confirm that the cadre carried out the lift in accordance with the party's intended parameters.
- A lift request comes with a proposed lift contract reference, an expiration time, the initiator's promise signature, and optional other third-party voters (referees).
- The lift contract should specify voting rules, party rights, etc.
- The first phase of the lift is signed by each party along the chain if/as they agree to proceed.
- If any party signs refusal, the lift is provably dead.
- If any party fails to sign by expiration, any other voter may vote to void the lift.
- Any party in possession of a block of unanimous promise signatures, may affix a vote to commit.
- Any party in possession of a block of commit votes, sufficient to win (by the contract), may record the commit in its two databases, thus achieving its aim of good chits that accomplish the desired clearing function for that party.
- Adjacent to that party are (generally) two other parties who receive committed chits to their tallies as a consequence of the recordation.  One is a receiver and one is a grantor.
- The receiver has no hard incentive to do further processing, but if a team player, may propagate the signature block, making good its own pledge to its next party in the chain.
- The grantor is where things are more interesting.  It already has granted value due to the first good chit.  The only way to be made whole is to propagate the signature block to its next party so as to make good the value it must receive to be made whole.  
- Thus, economic incentives work in one direction around the circuit.  Any party, having its own loss made good, needs to take action to be made whole.  Each party wants the lift to complete and responsible to query neighbors, lift participants (who are reachable), or refereees until the ratifying (or voiding) signatures can be obtained.

### Rules for Harm
- Parties may act in good faith and competently
- They might act incompetently, or they might act maliciously (together badly).
- Ideally, harm (i.e. consequences) will come to the party who acts badly, if not in the short run, at least in the long run.
- Unfortunately, but by design, short-term harm will come to the immediate partner of the bad acting party.
- That harm should be limited to the immediate partner and it should be limited to the quantified risk the partner signed up for in the tally.
- Harm should not propagate beyong a direct partner.

### Principles to Consider
- A lift, promised by all its participants constitutes good, committed chits all along the chain once accompanied by the required signatures of the voting parties.
- A lift can therefore complete, to the satisfaction of the honest parties, without all its voters participating in the final phase.
- Parties who fail to record the vote block should be harming themselves and/or their partners only.
- Ideally, a promised lift can only be broken if: A winning voting block (i.e. majority) colludes or otherwise fails to record _any_ answer (commit or void).
- This could happen as a result of malicious collusion or by a network partition.
- A broken lift should probably escalate to a real user UI level.

### Healing a Broken Lift
- It is of interest to explore mechanisms for healing a broken lift
- This should probably involve real signing keys, phone calls, letters, etc
- The guiding principles are along the following lines:
- If a lift has been fully promised but can not be determined committed nor void due to non-participation by enough voters to prevail, the remaining honest actors should have a way to opt out (seceed) from the lift under certain conditions.
- Ideally, a long (human) time has passed since expiration.
- The honest parties have coordinated and signed their secession.
- They execute additional lifts which either cancel or complete the open/pending chits in question.
- The non-compliant nodes are left with open/pending chits.  Their interest is to void (which will make all right).
- Should they commit, they will be left among them a net winner and a net loser, which should be according to the Rules for Harm.  Should they choose to repair, that, they may.
