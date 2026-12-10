----
description: Model a lift whose referee was nominated by someone other than the party being paid, so we can check that a cheating referee's loss really lands on whoever vouched for it rather than on an innocent bystander.
files: packages/tallynet/formal/PayeeReferee.tla, packages/tallynet/docs/lift-rules.md
----

## What and why

In the "payee decides + timekeeper referee" lift design, a referee that signs both a *receipt* and an
*expired* notice has produced a provable double signature. The rule-set language
(`packages/tallynet/docs/lift-rules.md` Appendix A5) says that proof should route the resulting unwind
**"against the nominator"** — the party that vouched for this referee and put it in the voter set — on the
lift-model principle that consequences fall on the party who accepted the risk (C6/C7).

Every formal run of this design so far (tickets 13.4891, 13.4892, 13.48954, 13.61) uses the narrow case
where **the party being paid (the payee) is also the party that nominated the referee.** In that case
"recovery against the nominator" and the ordinary payee-forfeits unwind land on the *same* node, so the
model cannot tell the two rules apart — it confirms no *innocent* party is stranded, but it never actually
exercises routing the loss to a nominator who is someone else.

This ticket is to build the case where **the nominator is not the payee** (e.g. an intermediary, or the
payer, vouched for the referee), so the model can check that a cheating referee's double-signature loss
really lands on that nominator and not on an honest bystander — and that the harm stays contained to the
party that accepted the risk (C4/C5/C7).

## Why it's parked (not in 13.61's scope)

13.61 tests the *order-free* reverse licence on the existing candidate-2 setup (payee = nominator). Changing
*who nominates the referee* needs a different route/voter/nomination model — a new way to express `nominator(R)`
as a node distinct from the payee, and a reversal boundary (or recovery routing) keyed on that node rather
than on the payee's position. That is a separate modelling effort, not a variant switch on the current module.

## What a future worker would need to establish (specification, not a plan)

- A nomination relation in the model: which node vouched for `R`, independent of who is paid.
- The double-signature rank actually routes the unwind/recovery so the **nominator** bears the loss.
- No honest party *other than* the nominator is left short (C4/C5 containment), including on routes of 5+
  parties where the nominator is not adjacent to the referee's action.
- How this interacts with the order-free reverse licence from 13.61 (does the loss still land correctly when
  the reverse is keyed on holding "expired" alone?).

Open question for whoever picks this up: on the current linear route the unwind boundary is a *position*
(the payee's). Routing recovery to an arbitrary nominator may need the equivocation-style recovery geometry
(boundary at the offender/nominator) rather than the payee-fixed boundary — worth settling before building.
