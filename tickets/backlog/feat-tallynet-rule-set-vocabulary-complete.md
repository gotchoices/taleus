description: Complete the draft rule-set language with the terms the late-commit, seal and escalation-ladder studies found missing, so every catalogued design (human steps included) can be written as a rule set and given a CID — one language, still a draft, released later as version 1.
prereq: tallynet-lift-algorithm-catalog
files: packages/tallynet/src/ruleset, packages/tallynet/docs/lift-rules.md, packages/tallynet/catalog
----

## Why

`packages/tallynet/src/ruleset` encodes the draft language as `lift-rules.md` first wrote it. `lift-rules.md`
§ Gaps found by the appendix, item 6, lists the terms the formal studies needed beyond it. Without them the
shortlisted escalation ladder (and the human stall, secession, sequential signing, …) cannot be written as rule
sets, so they cannot be proposed, accepted, or offered to a person by an app
(`feat-tallynet-rule-set-proposal-acceptance`, app story
`packages/taleus-app/design/stories/mobile/32-a-lift-needs-me.md`).

## Versioning (decided 2026-12-13)

One language. It stays a **draft** (`language: tallynet.rules/0`, short names `tr0:`) and may change freely —
terms, encoding, and therefore every CID — until its first stable release, which is `tallynet.rules/1`
(`lift-rules.md` § Encoding and CID). No compatibility with earlier draft CIDs: when this ticket changes the
language, the catalog's fixtures, CIDs and short names are regenerated and the pinning tests updated.

## Scope (to be planned when promoted)

- **The syntax is the developer's.** `lift-rules.md` is developer-owned and names the terms, not their written
  form. The syntax is drafted by the developer with the interactive agent and written into `lift-rules.md` (and
  this ticket) before the ticket is promoted; the runner implements it, it does not invent syntax.
- Terms, from item 6: key classes in licences; high public keys named in `promise`; declared conflicting fact
  pairs for `double`; a participant-count term; a human-action marker on licences; multi-signed facts (or
  per-signer facts counted); `state(prev(e))` and the route/membership terms; `release-request`;
  `names-stuck-party`; the shared ranking tag for agreed finality vs a later double-signature proof.
- Write rule-set fixtures for every catalog entry that lists `missing-terms` and can now be expressed; clear
  their `missing-terms`; regenerate the index.
- Tests: every fixture round-trips with a deterministic CID and validates; the language still holds no
  order-dependent or absence-testing condition.
