description: TallyNet's status read-out can never tell a payee that it is safe to hand over the goods under the simplest payment design, and under the designs that can, a cancelled payment never reads as finished — so an app has no honest "ship now" or "done" signal in either case.
architecture: packages/tallynet/docs/integration.md#-6-status-events-and-actions
files: packages/tallynet/src/ruleset/status.ts, packages/tallynet/src/ruleset/finality.ts, packages/tallynet/src/ruleset/catalog.ts, packages/tallynet/catalog/payee-decides.md
repro: verified
----

Found by the integration dry run (`tallynet-reference-host`, question log item 35), seen in the reference
host's scenarios and confirmed by reading `src/`.

## Two readings

- **Payee-decides never reads `ship: 'safe'`.** After a settled commit the payee and its tally partner
  read `not-yet` forever (intermediates `n/a`); after a void, `failed`. With no `ship` declared, `shipState`
  falls back to the payee's own tally being strictly `final` (`status.ts` ≈ 212–232), and any `reverse`
  path grades a committed tally `final-unless-double` (`finality.ts` ≈ 314–320). Documented by the `NOTE:`
  at `status.ts` ≈ 223–225 ("such a rule set should declare a `ship` signal") and pinned by
  `status.test.ts` ≈ 128–137, 302. The guide (§ 2, § 6) never tells an app this.
- **A ship-declaring rule set never reaches `settled` after a void.** `liftPhase` reads `settled` only when
  the ship signal holds (`status.ts` ≈ 188–190); a voided escalation-ladder lift reads `decided`,
  `attentionState.settled: false`, and `canFinishByItself` false (`finality.ts` ≈ 378–380), forever.

## Options seen

- Give `payeeDecidesRuleSet` a `ship` (natural signal `decided(commit)`, accessor at `catalog.ts` ≈
  326–328; the payee's vote alone is not enough). Changes its CID and `payeeTimekeeperRefereeRuleSet`'s
  (which copies it), breaking pins in `catalog.test.ts` ≈ 50–53, 120–123, `catalog/payee-decides.md`,
  `catalog/payee-timekeeper-referee.md`, `catalog/README.md`. Alone it would make a voided payee-decides
  lift hit the second reading.
- Change `shipState`'s no-ship fallback instead: no CID change, but contradicts `finality.ts` ≈ 365–369
  and the `status.test.ts` pins.
- Either way `liftPhase` needs a rule for a decided non-commit outcome under a declared ship (a void
  has nothing to ship; it is settled when decided).

The rule sets are catalogued designs (`docs/lift-rules.md` is developer-owned); if the fix stage finds the
choice is a design call rather than a defect, route it to `blocked/` with a brief.
