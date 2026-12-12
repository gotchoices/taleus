description: Wire TallyNet's lift status and events into the Taleus model and app, so the attention list shows lifts that need a person and the lift screen behaves as app story 32 describes, whatever lift algorithm is in use.
prereq: feat-tallynet-app-integration, feat-attention-signals
files: packages/taleus-model/src, packages/taleus-core/src/lift, packages/taleus-app/design
----

## Why

App stories `packages/taleus-app/design/stories/mobile/23-what-needs-my-attention.md` and
`32-a-lift-needs-me.md` need lift items: stuck lifts, the payee's ship state, actions a rule set offers, catch-up
after absence. TallyNet will expose these (`feat-tallynet-app-integration`); the model (`taleus-model`
`attentionModel`) and the mock fixtures must carry them for every app target.

## Scope (to be planned when promoted)

- Model: lift attention items and a lift detail view from the TallyNet status API; mock fixtures covering every
  story-32 path (self-heal, stronger-key decision, away and catching up, partner problem, proven double signer,
  final small loss, payee states).
- Actions route through the model to the engine; high-key actions through key custody
  (`feat-master-key-custody`).
- No algorithm-specific screens: everything comes from the generic status and action list.
