description: Give the Taleus app a clear, documented way to use TallyNet — a lift-status API that answers "where is this lift, what is mine at stake, is it safe to ship, what can I do", lift events for the attention list, and an integration guide good enough that an agent maintaining the app can wire every catalogued algorithm without reading TallyNet's internals.
prereq: feat-lift-timeout-release, feat-tallynet-rule-set-proposal-acceptance
files: packages/tallynet/src, packages/tallynet/docs/integration.md (new), packages/taleus-core/src/lift, packages/tallynet/README.md
----

## Why

`taleus-core` already drives TallyNet through adapters (`packages/taleus-core/src/lift/consensus-adapter.ts`,
`discovery-adapter.ts`, `dispute.ts`). The app needs more than send-a-payment: app stories 23 (what needs my
attention) and 32 (a lift needs me) need per-lift status, at-stake amounts, finality, the payee's ship signal
and the human actions a rule set offers — for any algorithm in `packages/tallynet/catalog`.

## Scope (to be planned when promoted)

- Lift-status API (per lift, per member), derived through the rule-set evaluator: phase; for this member what
  is set aside or uneven and on which tally; value finality; payee ship state (safe / not yet / failed);
  whether it can still finish by itself; available actions (from the evaluator) with effect and key class;
  who is in the lift and who has not been heard from.
- Events: lift needs attention / no longer needs it / settled with outcome; enough for `feat-attention-signals`.
- Actions: sign an offered licence (routing high-key signing to the host's key custody port).
- `docs/integration.md`: lifecycle diagram; the API; choosing and accepting rule sets (catalog, short names,
  full CIDs, acceptance policy); presenting human actions generically; test fixtures and a simulated lift an
  app can run against; what is node policy vs rule set.
- Export map and a package README pointing at the guide. Platform-neutral (browser, node, NativeScript).
