description: The network viewer's Focus control has a small piece of browser-only glue that turns the hide/dim decision into actual styling, and that glue has no automated test — add one so it can't silently break.
files: packages/tallysim-viewer/src/replay/controls.ts, packages/tallysim-viewer/src/replay/paint.ts, packages/tallysim-viewer/src/core/focus.test.ts
difficulty: easy
----

The pure Focus *rule* (`core/focus.ts` `computeFocus` → which entity ids / tally indices to hide or dim) is
well covered by `core/focus.test.ts`. The *fold* that turns that result into overlay styling — `applyFocus`
in `replay/controls.ts` — has no jest coverage: it is build-gated only, because `controls.ts` is browser-only
and closes over `palette` / `currentIsolate()` / `pinned`.

The fold does three things worth a regression guard, all of them pure once separated from the controller state:

- maps each hidden entity id → node key (`entityName`) and each hidden tally index → edge key (`edgeKeyForTally`);
- strips `ring`/`badges` off a hidden node so `marks.ts` drops its floating role mark, while preserving any other
  existing style via the `{...existing}` spread;
- keys each dimmed id to the dim colour, again preserving existing style.

Extract that mapping into a small pure function (overlay + `FocusResult` + a dim colour → mutated overlay) and
test it: a hidden roled node loses ring/badges but keeps its other fields; a dimmed node/edge gets the dim colour
and keeps the rest; a hidden and a dimmed set never collide for a single mode. Leave the controller-state
construction of the `FocusInput` (active-set touched sets, isolate, pinned) where it is — that part stays
build-gated, but the id→key + strip core is the part most likely to regress silently.

Low priority: the fold is thin and currently correct (the neighbourhood pin-repaint bug found in review 8.31 is
already fixed in `controls.ts`). This is hardening, not a live defect.
