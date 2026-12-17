description: Under the escalation-ladder payment design, every member's app flags "your attention is needed" from the moment all have joined a payment, even when nothing has gone wrong — decide whether that early flag is intended or should wait for a sign of trouble.
architecture: packages/tallynet/docs/integration.md#-6-status-events-and-actions
files: packages/tallynet/src/ruleset/status.ts, packages/tallynet/src/ruleset/catalog.ts, packages/tallynet/src/settlement/drivers/escalation-ladder.ts, packages/tallynet/src/reference-host/ladder.test.ts, packages/tallynet/catalog/escalation-ladder.md, packages/tallynet/docs/integration.md
needs: decision
question: Should the ladder's optional "convene" step flag every member for attention on a healthy payment, before anything has stalled?
options:
  - A: Keep it — the ladder has no clock, so convene is offered once every promise is in; the guide tells apps to debounce. → complete
  - B: Add a clock to convene (a stall deadline in its licence) so it is offered only after a wait — changes the ladder's rule-set CID and its "no clock" design. → plan
  - C: Keep the offer but don't count convene toward attention while machines can still finish — a silent payee never reads stuck, so nobody is told to convene. → implement
recommend: A — it is the ladder's documented design (live iff people act); B and C trade it for a clock or a blind spot.
if-nothing: Today's behaviour stays: a short attention flag on every healthy ladder payment, ending at the seal once `tallynet-status-inert-actions` lands.
reversible: yes — later choosing B or C changes only the rule set or the status projection; nothing is stored.
confidence: high
checked: 2026-12-17
----

Category: specification silent on a product question — what the escalation ladder's attention signal should mean
on a healthy payment. Unblocked by a choice among the options above.

## What happens today

Under `escalationLadderRuleSet` the `convene` licence is `by: participant`, `key: high`, `human: true`,
`requires: all(promise, participant)`, `expects: not(all(seal, participant))` (`catalog.ts` ≈ 787–793). From the
moment every participant has promised until the last seal, every participant may convene, so `liftStatus`
lists `convene` and `attentionState` reads `human-step` / `needsAttention: true` for all of them. The settlement
node agrees: the ladder driver offers `convene` in the same window (trace `human-step-offered`). On the reference
host the window is the promise → decision span, because each node seals as it learns the commit
(`ladder.test.ts` seal path). The guide documents it (`integration.md` § 2 ladder paragraph, § 6 last lines of
*A rule set that offers no human actions*).

`tallynet-status-inert-actions` (in implement) ends the flag at the seal and after an abandon majority; it does
not touch this pre-stall window.

## The options in detail

- **A — keep.** No code change. The ladder deliberately has no clock (`catalog/escalation-ladder.md`: "Each rung is
  a human licence with no clock"), so the engine cannot tell a slow payee from a stalled one; offering the escape
  as soon as it is legal is the only clock-free answer. An app that wants a quieter inbox delays its own
  notification (it has a clock). Record that guidance in `integration.md` § 6 if chosen.
- **B — clock on convene.** Add `after(expiry + grace)` (or a new `stallAfter` param) to `convene`'s `expects`.
  Signer-only, so validators are untouched, but the rule set's CID changes and its pins move (`catalog.test.ts`,
  `catalog/escalation-ladder.md`, `catalog/README.md`), the formal ladder findings were measured without it, and
  status still has no clock — `liftStatus` would need a `now` argument or the three-valued `expects` reading
  would keep listing it (unknown), so the attention change would only show through the node's offer.
- **C — attention ignores optional rungs while machines can finish.** Count a `human: true` step toward
  `needsAttention` only when `canFinishByItself` is `false`. Under the ladder a payee that never votes is still,
  in the model, a machine that could vote, so `canFinish` stays `true` and nobody is ever told to convene — the
  rung the ladder exists for becomes invisible.
