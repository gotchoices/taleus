description: After a payment has finished, TallyNet's status read-out still offers every member actions that do nothing or would be cheating (refusing a payment they already promised), and under one design keeps telling a person their attention is needed forever — an app built on it would show dead buttons or, worse, let the engine sign them.
architecture: packages/tallynet/docs/integration.md#-6-status-events-and-actions
files: packages/tallynet/src/ruleset/finality.ts, packages/tallynet/src/ruleset/evaluator.ts, packages/tallynet/src/ruleset/status.ts, packages/tallynet/src/ruleset/catalog.ts, packages/tallynet/src/reference-host/scenarios.test.ts
repro: verified
----

Found by the integration dry run (`tallynet-reference-host`, question log item 36), seen in the reference
host's scenarios and confirmed by reading `src/`.

## What a member reads

Under payee-decides, after a lift settles (commit or void), `liftStatus(ctx, me).actions` lists for every
member `refuse` and bare `reverse`, and for every non-payee also `vote.commit` and `vote.void` — all
`key: 'routine'`, `human: false`, `effect: []`. The guide's § 6 says an app renders actions "from these
fields alone" and the engine may auto-run a `human: false` one; § 2 says a `refuse` after `promise`
equivocates. An engine following the guide literally would sign an equivocation. Separately, a fully
sealed escalation-ladder lift still offers `convene` (`human: true`) to a member (seen for B), so
`attentionState` reports `needsAttention: true` with `human-step` forever after settlement.

## Where it comes from (read, not yet fixed)

- `affordances` (`finality.ts` ≈ 346–362) is the member's honest frontier and checks neither phase nor
  outcome; `liftStatus` maps it one-to-one (`status.ts` ≈ 269–289, 340).
- A declared fact kind with no licence entry gets an any-signer routine default licence
  (`evaluator.ts` ≈ 1399–1407, 1444–1446); `declaredFaces` (`finality.ts` ≈ 96–115) enumerates the bare
  face. So the listed `reverse` is the bare `facts` face (`catalog.ts` ≈ 172), not the giver's
  `reverse(e)`; repairable-release lists bare `release` / `reassert` the same way.
- `refuse`/`promise` is not a conflict pair (only the vote pair is, `evaluator.ts` ≈ 1225–1231); non-payee
  votes are inert because every condition reads only `any(…, payee)`.

## Fixes ruled out

- Dropping empty-`effect` actions would hide the ladder's `seal` (always empty effect, yet it completes
  the ship signal) and partial `abandon(e)` / `convene` steps.
- Dropping every action once `settled` would hide real later moves: payee-decides' recovery `reverse(e)`
  after a double vote (that lift reads `settled`, `status.test.ts` ≈ 320–326), and repairable-release's
  `release(e)` then `reassert(e)` after it settles on decide (its driver signs them).

## Expected

`actions` lists only moves that can change something a rule reads, and never a face that equivocates
the member's own earlier signature. Candidate site: stop the bare default-licensed face where only a
bound licence exists for that kind, and filter faces no condition can read (or give the rule sets
licences/conflicts — which changes catalog CIDs and their pinned tests). The ladder `convene`-after-seal
case needs its own look (rule-set licence vs. status projection). Once fixed, the reference host's
`scenarios.test.ts` can assert `actions` on a settled lift (it deliberately does not today).

## Arm: dry-run evidence (from `tallynet-dry-run-src-check`, 2026-12-17)

- **Ladder `convene` before any stall (questions 42 / 53).** The licence is any-participant by design
  (`catalog.ts` `escalationLadderRuleSet.licences.convene`: `by: participant`, `requires: all(promise,
  participant)`; its "seal not complete" condition sits in `expects`, which the frontier never reads). So from
  the moment every promise is in, every participant is offered a `human: true` `convene` and `attentionState`
  reads `human-step` for all — on a healthy lift, before any stall, and (already known above) after the seal.
  Same projection question as the convene-after-seal paragraph: should attention count an optional escape rung
  as needing a person? Pinned today by `reference-host/ladder.test.ts` (every member offered `convene`).
- **Unlicensed / non-payee votes and bare bound kinds listed (questions 55 / 63).** Ladder: every member lists
  `vote.commit`, `vote.void`, `refuse` after promising. Repairable release (`timed-release.test.ts` chain
  A → B → C → D): bare `release`, `reassert`, `reverse`, `refuse` and the votes, each with an unlicensed `clause`
  and an empty `effect`. Same site as the bare-default-licensed-face paragraph above.
