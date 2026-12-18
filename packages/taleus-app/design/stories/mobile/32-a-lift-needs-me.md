# User Story: A lift needs me

## Story Overview

Almost every payment through the network finishes on its own, and I never hear about it. Once in a
while one does not: a party along the way goes quiet, a message is lost, or somebody misbehaves. The software
will not guess its way out of that. It holds things safely where they are and asks the people involved. When
that happens to a lift I am part of, tell me plainly what is stuck, what it is costing me, who else is in it,
and what I can do. Then let me do it, or leave it to fix itself.

Context: Jan paid a supplier, Ola, $500 through the network on Monday. The money went from Jan to Sam, from Sam
to Mara, and from Mara to Ola. Jan relays for others all week without noticing. This week two lifts did not
finish cleanly: Jan's own payment to Ola, and one he was only relaying through.

## Roles

- **Payer**: started the payment and wants to know whether it went through.
- **Payee**: is being paid and needs to know whether it is safe to hand over the goods.
- **Relay**: neither paid nor was paid. Credit passed through two of their tallies, and is now held or uneven
  because of someone else's lift.

The same person can be any of these. Which one they are changes what is at stake for them, not how they are
told.

## Sequence

1. On Tuesday morning Jan's attention list shows that his payment to Ola has not finished.
   → [23](23-what-needs-my-attention.md)
2. He opens it. In plain words: the payment is neither done nor undone. Nothing has been lost. $500 of his
   credit with Sam is set aside until it settles one way or the other.
3. He sees who is in the lift, in route order, without needing to know anything about routing: himself, Sam,
   Mara and Ola. He sees who has done their part and who has not been heard from. Mara has been quiet since
   Monday evening.
4. He is told what happens next if he does nothing. Either it may still finish by itself when Mara's node comes
   back, or it is now waiting for people to decide.
5. He is shown what he can do, and what each choice would mean for him and for the others:
   - wait;
   - contact someone directly (he knows Sam; he does not know Mara);
   - take a formal step the lift allows.

   Each choice is described by its effect, never by the protocol's name for it.
6. Jan calls Sam, and Sam reaches Mara. Mara's node reconnects, the payment finishes by itself, and the item
   leaves Jan's list. He is told that it settled, with its outcome.
7. Ola, the payee, was told from the start not to ship yet. When it finished, she was told it is now safe to
   ship.

### Alternative Path A: it fixes itself first
1.1. The lift is stuck for a few minutes and then finishes on its own.
1.2. Jan is not interrupted. Something that resolves before a person could usefully act never asks anything of
     anyone. It shows up only in the lift's history.

### Alternative Path B: a formal step needs my stronger key
5.1. Days pass and Mara is still unreachable. The others decide something must be done.
5.2. Jan is asked to take part in a decision about the lift. He is told:
     - what the decision is;
     - who else is being asked, and how many must agree;
     - what it will change on his tallies;
     - what it will not change;
     - how long people have to answer.
5.3. Taking part is an action with his stronger, less-often-used key, not the everyday one that lets value move
     under his settings. It feels heavier than paying a partner, on purpose.
     → [12](12-keys-and-backup.md)
5.4. He can decline to take part. Declining is an answer, and it is recorded as one.

### Alternative Path C: I was away
1.1. Jan's phone was off for three days. While he was gone the others resolved a lift he was relaying.
1.2. When he returns he is told what was decided, who decided it, and what it changed on his tallies. If he can
     check the decision, it is shown as checked. He is not asked to approve something that is already final.
1.3. If he still has a right to act, he is told what it is and how long he has.

### Alternative Path D: the problem is my own partner
1.1. On a lift Jan relayed, the only party who can fix his side is his own tally partner, Sam. Sam will not
     answer, or cannot.
1.2. Jan is told this plainly. The network cannot settle it. It is between him and Sam, under the agreement
     they both signed. → [07](07-review-the-agreement.md)
1.3. He can see exactly what is uneven on that tally and why, in a form he could show to Sam or to anyone
     else they agreed to involve.

### Alternative Path E: someone may be cheating
1.1. A lift shows signs that a party signed two contradictory things.
1.2. Jan is told that the record proves it, and who it names. He is told what the rules do about it
     automatically and what, if anything, is left to him.
1.3. Nothing is presented as an accusation that the record does not prove.

### Alternative Path F: it cost me something
1.1. A lift ends with Jan's tally with Sam uneven by a small amount. Under the rules that lift ran on, that
     outcome is final.
1.2. Jan is told how much, why, which lift caused it, and what remedy he has. That might be a conversation
     with his partner, a claim under the tally agreement, or nothing at all.
1.3. The amount shows in his tally history as its own entry with its cause, never folded silently into his
     balance. → [24](24-tally-history.md)

### Alternative Path G: the payee's question
2.1. Ola is owed $500 and has goods waiting.
2.2. At every moment she can tell which of three states the payment is in:
     - safe to ship;
     - not yet, keep waiting;
     - it failed, do not ship, and the payer may try again.

     She never has to infer this from anything else.

## Acceptance Criteria

- [ ] A stuck lift appears in the attention list only if a person can usefully act; one that resolves itself
      first never interrupts anyone
- [ ] Each stuck lift states, for this party: whether anything is lost, what is set aside, and how much
- [ ] The parties in the lift are shown in route order, with who has done their part and who has not been heard
      from
- [ ] What happens if nobody acts is stated: whether it can still finish by itself, or now waits on people
- [ ] The available actions come from the rules the lift is running under, are described by their effect, and
      never by protocol terms
- [ ] Contacting a partner directly is always offered where the party knows who to contact
- [ ] Any formal step states who else is asked, how many must agree, what changes, what does not, and the
      deadline to answer
- [ ] Formal steps that need the stronger key are visibly heavier than everyday actions; declining is a
      recorded answer
- [ ] A returning party is told what was decided in their absence, by whom, with what effect, and what right to
      act (if any) remains
- [ ] When only a tally partner can resolve a party's side, the app says so and shows what is uneven, in a form
      fit to share
- [ ] Proven misbehaviour is named only when the record proves it
- [ ] Any lasting cost appears in tally history as its own entry, with its cause and the remedy available
- [ ] The payee can always tell "safe to ship", "not yet" and "failed, do not ship" apart
- [ ] None of the above depends on which lift rules are in use; a lift whose rules offer no human step says so

## Variants
- happy: a stuck lift heals itself when a quiet party reconnects
- empty: the ordinary week; lifts run through the party's tallies and none needs them
- error: a party gone for days, people decide; a partner who will not answer; a proven double signer; a
  final small loss
