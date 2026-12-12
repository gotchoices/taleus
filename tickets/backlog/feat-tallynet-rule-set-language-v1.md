description: Extend the rule-set language and its typed model from vocabulary 0 to version 1, adding the terms the late-commit, seal and escalation-ladder studies found missing, so every measured settlement candidate (human steps included) can be written as a rule set and given a CID.
prereq: tallynet-lift-algorithm-catalog
files: packages/tallynet/src/ruleset, packages/tallynet/docs/lift-rules.md
----

## Why

`packages/tallynet/src/ruleset` (13.695/13.696) encodes vocabulary 0. `docs/lift-rules.md` § Gaps found by the
appendix, item 6, lists the terms the formal studies needed beyond it. Without them the human-stall and
seal + ladder candidates cannot be written as rule sets, so they cannot be proposed, accepted, or offered to a
person by an app (`feat-tallynet-rule-set-proposal-acceptance`, app story
`packages/taleus-app/design/stories/mobile/32-a-lift-needs-me.md`).

## Scope (to be planned when promoted)

- **The syntax is the developer's.** `lift-rules.md` is developer-owned and names the terms, not their
  written form. The version-1 syntax is drafted by the developer with the interactive agent and written into
  this ticket (and `lift-rules.md`) before the ticket is promoted; the runner implements it, it does not invent
  syntax.
- Terms, from item 6: key classes in licences; high public keys named in `promise`; declared conflicting fact
  pairs for `double`; a participant-count term; a human-action marker on licences; multi-signed facts (or
  per-signer facts counted); `state(prev(e))` and the route/membership terms; `release-request`;
  `names-stuck-party`; the shared ranking tag for agreed finality vs a later double-signature proof.
- Language string `tallynet.rules/1`; vocabulary-0 documents keep their CIDs (no backwards-compatibility layer
  beyond the version string).
- Add the version-1 rule-set documents for every catalog entry that needed vocabulary 1
  (`packages/tallynet/catalog`), with CIDs and short names.
- Tests: each measured candidate written as a version-1 rule set, round-trips with a stable CID and validates;
  the language still holds no order-dependent or absence-testing condition.
