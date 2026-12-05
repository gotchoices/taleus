description: Clean up two bits of now-dead and duplicated code in the payment-viewer that were left behind when the left panel was rebuilt into the five-step walkthrough.
files: packages/tallysim-viewer/src/replay/paint.ts, packages/tallysim-viewer/src/replay/paint.test.ts, packages/tallysim-viewer/src/core/narration.ts, packages/tallysim-viewer/src/core/steps.ts, packages/tallysim-viewer/src/replay/controls.ts
difficulty: easy
----

## Why

The `tallysim-viewer-task-steps` ticket replaced the old session-picker + found-routes list in the
viewer's left panel with the five-step payment walkthrough. That removed the last real callers of two
pieces of code, and added a third copy of a trivial helper. Neither is a bug — both are small cleanups,
left out of the review pass because they touch files outside that ticket's diff. Grouped here because both
are leftovers from the same rewrite.

## Two cleanups

### 1. The colour-by-session overlay machinery is now production-dead

`mergeOverlays` (in `replay/paint.ts`) and `buildOverlay`'s `sessionColor` parameter existed only to tint
and merge several sessions' overlays at once — the "colour by session" feature. That feature was removed
for good (ux.md change-list item 7: "one payment is studied at a time"), and the step panel now drives a
single session at a time. No production code calls `mergeOverlays` or passes `sessionColor` any more — only
`replay/paint.test.ts` still exercises them.

Decide: delete `mergeOverlays` + the `sessionColor` path (and their tests), **or** keep them with a comment
stating they are retained deliberately for a future multi-session view. The ux.md design gives no such
future caller, so deletion is the likely call — confirm nothing phase-2+ in the viewer roadmap needs
simultaneous multi-payment overlays before removing.

### 2. `plural(n, singular)` is now defined three times

The same two-line helper (`"n thing"` / `"n things"`) is copy-pasted in `core/narration.ts`,
`core/steps.ts`, and `replay/controls.ts`. The step-panel ticket added the third copy. Promote it to one
shared helper (e.g. a `core/format.ts`) and import it in all three — both core modules and the replay
module can reach a `core/` util. Low value, but the repo rule is "Stay DRY".

## Not in scope

The stalled-lift label wording divergence (picker says "unsettled", the collapsed step-1 summary appends
nothing) is parked as a `NOTE:` at `paymentLabel` in `controls.ts`, not here — it only surfaces if a stalled
trace ever ships, and no sample produces one.
