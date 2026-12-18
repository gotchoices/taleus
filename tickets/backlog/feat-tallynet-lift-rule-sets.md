description: Design a machine-readable, content-addressed lift rule set — a deterministic document whose CID is its name — expressive enough to state every settlement candidate the formal model analysed, so a node can decide from the CID and parameters alone whether it can and will take part in a lift.
files: packages/tallynet/docs/lift-rules.md (new), packages/tallynet/docs/design.md, packages/tallynet/src/discovery/types.ts, contracts/Lift_Contract.yaml, packages/tallynet/formal/findings/summary.md
difficulty: hard
----

**Worked by the developer with the agent, not by the tess runner** (kept in `backlog/` for that reason). Design
only; implementation tickets come out of it.

## Why
There are no global rules: every lift rule is a parameter each node accepts or refuses (design.md § Lift proposal
and settlement). Today that is a fixed `ConsensusMethod` object plus an optional prose `liftContract` CID. The
formal model studied a dozen settlement designs that differ in ways `ConsensusMethod` cannot state
([`formal/findings/summary.md`](../../packages/tallynet/formal/findings/summary.md) § The candidate designs side
by side). We want rule sets to compete in the open:
- proposers choose one;
- participants accept or refuse it;
- weaknesses found in use lead to new versions.

All of this happens without anyone publishing an official list.

**Two documents, two jobs.**
- The **prose lift contract** binds the parties (people) to the conduct the algorithm relies on: duties, ethics,
  remedies.
- The **machine rule set** defines how each party's lift engine conducts and adjudicates a lift on that party's
  behalf.

## The idea to develop

- **A rule set is a document.** It is serialized deterministically (DAG-CBOR: canonical map order, integers and
  rationals only, no floats, durations as integer milliseconds). Its CID is the hash of those bytes.
- **The CID is the name.** Nothing else is needed to identify it, and anyone can mint one. Any human-readable label
  is a local nickname or an unbound hint inside the document.
- **The document links what it depends on by CID:** the Stroc prose (obligations, duties, remedies) and,
  optionally, the formal model and findings it was checked against. The CID therefore binds the whole set.
- **A node records the CIDs it will use.** Experts review unknown ones and say so in signed recommendations. This
  is the same trust model as Stroc publishers in the app: trust whoever you choose, with no central list.
- **A new version is a new CID.** An optional `supersedes: <CID>` records lineage without anyone owning a name.

## Questions to settle

1. **Vocabulary.** What building blocks do validity rules need? The candidate axes:
   - who decides and by what count;
   - what a refusal means;
   - which signed fact outranks which;
   - timeout releases (who signs, when, the deadline schedule, whether a release passes along);
   - what counts as proof (double signatures, chits carrying proof);
   - caps, grace and the delivery bound.

   Separate **validity** (mechanically checkable; the tally schema must enforce it) from **duties** (behaviour the
   software performs: answer by your deadline, forward promptly, apply what you hold). Duties are stated in the
   prose and enforced by reputation.
2. **Expressiveness test.** Write every analysed candidate in the vocabulary: ChipNet/today, corrected majority,
   commit-wins, recovery, payee decides, payee + timekeeper, silence, local L0/L1/L2a/L2b, and the release rule as
   written. Any that can't be written show where the vocabulary is incomplete. Quantify each: variants that differ
   only in values (corrected majority at 2/3 vs 3/5) should be one rule set with different parameters, and the
   ranges the model actually checked should be recorded with it.
3. **Rule set vs. lift parameters.** Values must not be fixed in the hash; otherwise every lift gets a new CID and
   allowlists stop working. Example: an originator picks its own expiry (an hour, a day). The approach to develop:
   - **The rule set declares its parameters:** each parameter's name, type, allowed range and default. Any property
     can be made a parameter, including ones nobody has thought of yet, because a new rule set simply declares new
     ones. No global parameter list is needed.
   - **The values sit outside the hash.** The originator proposes them; each participant accepts or refuses them
     against its own limits. Values and the rule set CID both ride the promise-signed record core.
   - **Constraints between parameters are part of the rule set.** Safety depends on relations, not only on ranges.
     The model shows the release spacing must exceed the delivery bound (`Step ≥ Delay + 1`), or honest parties
     end short. A node checks the proposed values against these constraints.
   - **Some values vary per participant**, e.g. the release deadline at each position along the route. Decide how
     per-hop values are stated.
   - **Mechanisms stay inside the hash.** Anything that changes the safety class belongs in the hashed document:
     who decides, what outranks what, what counts as proof. Tuning values may sit outside. Making "commit wins or
     void wins" a free parameter would let one CID span designs with different safety, and a review of that CID
     would mean little.
4. **Capability check.** Should a rule set declare required and optional features, the way Lightning BOLT 9 does
   (refuse unknown required features, ignore unknown optional ones)? That would let older software take part in a
   new rule set built only from blocks it knows.
5. **Condition language.** Do we need a small, non-Turing-complete predicate language like Miniscript or
   Interledger Crypto-Conditions (thresholds, signatures, time locks, ordered precedence), or is a fixed
   enumerated vocabulary enough for now? The parameter constraints in question 3 already need an expression form.
   Constraint: every block must be verifiable by the Quereus schema's checks.
6. **Safety posture.** The model showed that small parameter changes break safety (2 of 4 either way splits).
   - How does a node tell a rule set that was checked from one that wasn't?
   - Should it accept only reviewed CIDs by default, and require opt-in for others?
   - What does a "review" attest to (the spec CID, the parameter ranges checked)?
7. **Prose and machine rules together.**
   - *The prose must adopt the machine rules:* the lift is carried out under the rule set named in the lift record,
     and the outcomes it produces bind the parties.
   - *The engine is each party's agent:* a party is bound by what its software signs on its behalf.
   - *Direction of reference:* the two documents can't contain each other's hash. Proposed: the rule set references
     the prose by CID (one prose contract can serve many rule sets); the lift record carries the rule set CID; the
     prose refers generically to "the rule set named in the lift".
   - *Duties live in the prose* as obligations, because they can't be enforced mechanically. In a dispute, the
     signed record plus the rule set is the evidence and the prose decides the consequence.
8. **Migration.** `ConsensusMethod` and `liftContract` become fields of, or are replaced by, the rule set. No
   backwards compatibility is needed yet.

## Deliverables

- `packages/tallynet/docs/lift-rules.md`: the vocabulary, the document shape and encoding, how the CID is
  computed, parameter declarations and constraints, how a node accepts or refuses a lift, how the prose and the
  rule set relate, and the review/trust model, each with a worked example.
- An appendix writing each analysed candidate as a rule set (the expressiveness test), noting gaps.
- design.md § Lift proposal and settlement updated to point at it.
- Follow-up tickets (tess-suitable once the vocabulary is drafted):
  - the expressiveness appendix: each candidate written in the draft vocabulary, gaps reported;
  - the encoding and CID library, with tests that re-serialising a rule set gives the same CID;
  - the proposal fields, node acceptance policy and schema checks;
  - **a general TLA+ model that takes a rule set as input**: building blocks become model switches, and a config is
    generated from a rule set document plus parameter ranges. Unknown rule sets can then be checked at small sizes,
    and a review can attach findings (ranges checked, what held) to the rule set's CID;
  - **once-for-the-language guarantees**, e.g. convergence: if every validity rule depends only on evidence held,
    and the ranking always picks one winner between conflicting facts, every node reaches the same tally values
    whatever order messages arrive in. Shown once, it need not be re-checked per rule set, and reviews focus on
    harm (who ends short, what a cheat gains, what stays stuck).

  Design the vocabulary so both are possible: a vocabulary the model can't express would undercut the review story.

