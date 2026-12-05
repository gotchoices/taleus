description: Two small helper functions that the payment viewer's foundation code needs live in a higher-level rendering file, so the foundation reaches "upward" to use them; move them down to where they belong.
prereq:
files: packages/tallysim-viewer/src/replay/routes.ts, packages/tallysim-viewer/src/core/steps.ts, packages/tallysim-viewer/src/replay/controls.ts, packages/tallysim-viewer/src/replay/routes.test.ts
difficulty: easy
----

## What's wrong

The viewer is layered: `src/core/` is the platform-neutral foundation (pure, headless, unit-tested);
`src/replay/` is a rendering tier built **on top of** core (transport loop + panels). Dependencies should
point `replay → core`, never the reverse.

`src/core/steps.ts` (landed in `tallysim-viewer-step-narration-core`) imports `liftRoute`, `liftOutcome`
and their types `LiftRoute`, `LiftOutcome` from `../replay/routes.js` — a **layering inversion** (core
reaching up into replay). It is flagged with a `NOTE:` at the import site.

It is not a build hazard today: there is no import cycle (`routes.ts` imports only core *types*), and the
four symbols are pure header/decision readers — they take a `TraceLiftEntry` (tallysim) and a
`ConsensusDecision` (core/timeline) and return plain data, with no DOM and no sigma. That is exactly why
they belong in core. Left as-is, the inversion normalises: the next core module that needs a lift helper
will reach into replay too.

## The move

- Create `src/core/lift.ts` (or fold into an existing core module) holding `LiftRoute`, `LiftOutcome`,
  `liftRoute`, `liftOutcome`.
- Point `src/core/steps.ts` at `./lift.js` and drop the `NOTE:`.
- `src/replay/routes.ts` keeps `liftIsolate` and `liftVoterSummary` (they return replay-tier types); it no
  longer defines the four moved symbols.
- Update the remaining consumer, `src/replay/controls.ts`, to import the four from `../core/lift.js`.
- Move the `liftRoute`/`liftOutcome` unit tests out of `src/replay/routes.test.ts` into a new
  `src/core/lift.test.ts`; `routes.test.ts` keeps the `liftIsolate` tests.

Mechanical and fully covered by existing tests — no behaviour change. Confirm `yarn workspace
tallysim-viewer lint && test && build` stays green.
