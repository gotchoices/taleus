description: A settlement fact signed with a node's everyday key can be counted toward decisions that are supposed to require a person's separately-held key, because stored facts are counted without checking which key class the rule demanded.
files: packages/tallynet/src/settlement/node.ts, packages/tallynet/src/ruleset/evaluator.ts, packages/tallynet/src/ruleset/chit-proof.ts, packages/tallynet/src/ruleset/catalog.ts
----

## The problem

The escalation-ladder rule set (and any future design with `key: 'high'` licences) promises that its
human rungs — `convene`, `abandon`, `abandon(e)` — can only be signed with a member's **high key**, a
key the person custodies apart from the always-on node. The formal profile leans on this: "a
routine-key cheat gains only silence — it can sign no rung fact"
(`packages/tallynet/catalog/escalation-ladder.md` § What was measured).

Today that promise holds only at the licence read-out, not in what actually gets counted:

- `SettlementNode.ingest` (node.ts) verifies each incoming fact's **authenticity only**
  (`chitProofAuthentic`: the signature matches the key the signer resolves to for the fact's own
  claimed key class). A fact `{kind: 'abandon', signer: M, key: 'routine'}` signed with M's routine
  key is authentic — it is stored and relayed. Ingest never asks whether any licence accepts that key
  class for that kind.
- The evaluator's counting ops (`count`, `countx`, `all`, `any`, `present` in evaluator.ts) match
  facts by kind/binding/signer and **ignore the fact's `key` field**. So the stored routine-keyed
  `abandon` is counted by the rank's majority rule
  (`count(abandon, participant) >= abandonNeed`) exactly like a genuine high-keyed one.

Net effect: a compromised or malicious **node** (no human, no high key) can manufacture bare
`abandon` facts in its own name that count toward the majority void. The worst case is bounded — a
majority void moves no value (the null outcome; the payer is refunded by the same fact) — but it
converts "attention, not permission: a person must act" into "any `abandonNeed` colluding *nodes* can
kill a lift", which is not the measured design. The same applies to `convene` and to the bilateral
`abandon(e)` (a pair of colluding routine nodes could void their shared tally without any person
signing).

Note what is NOT broken: `licenceValid`/`authorisations` (evaluator.ts) correctly reject a
routine-keyed fact under a `key: 'high'` licence, so the node never *signs* such a fact itself
(`authorisedNow` gates its own proposals), and `chitProofSufficient` would reject it as a chit. The
gap is only for facts that arrive from peers and are then read by rank/decider conditions.

## Expected behavior

A fact whose kind+binding shape is licensed only under a stronger key class than the fact carries
should never influence a rank rule or decider condition. Two candidate homes for the fix (a design
choice to make, not made here):

1. **Ingest-side**: drop (or quarantine) an authentic fact whose key class no licence of its shape
   could ever accept. This is statically decidable per fact (unlike `requires`, which legitimately
   may not hold *yet* — order independence forbids gating ingest on `requires`).
2. **Evaluator-side**: make fact matching key-class aware — a fact counts toward a term only if some
   licence for its shape accepts its key class. Keeps ingest dumb and convergence untouched, but
   touches the convergence core.

Either way the existing order-independence and merge-convergence guarantees must be preserved, and a
test should pin: a routine-keyed bare `abandon` from a peer never satisfies
`count(abandon, participant) >= abandonNeed`.

## How this was found

Code reading during the escalation-ladder driver implement ticket
(`implement-settlement-driver-escalation-ladder`): its "routine-key cheat gains only silence"
scenario is only true today at the licence read-out, not at the rank count.
