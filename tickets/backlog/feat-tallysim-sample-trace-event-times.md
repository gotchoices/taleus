----
description: The bundled sample payments the viewer ships all finish instantly, so the "watch it spread over ~20 seconds" animation never plays; give the sample runs realistic timing so the payment visibly unfolds.
prereq:
files: packages/tallysim-viewer/public/samples/, packages/tallysim-viewer/public/samples/scenarios/, packages/tallysim-viewer/public/samples/README.md, packages/tallysim/docs/design.md, packages/tallysim-viewer/src/replay/controls.ts, packages/tallysim-viewer/docs/ux.md
difficulty: medium
----

## What's wrong

The tallysim-viewer's headline experience is watching a payment search spread across a network — colour
rippling out from the payer, a route lighting up, then settling green over about 20 seconds (ux.md § First use
and the guided first run). The viewer's replay transport and its autoplay path are wired correctly for this.

But all four bundled sample traces shipped in `packages/tallysim-viewer/public/samples/`
(`commit`, `void`, `no-path`, `large`) record **every event at `time: 0`**. The simulator that produced them
runs synchronously and the sample scenarios set no latency, so the trace's logical clock never advances. The
replay time span is therefore zero: autoplay starts, the first animation frame is already "at the end", and it
auto-pauses at once — at any speed — and the scrub bar has nowhere to travel. The committed end-state simply
appears all at once.

So the viewer's single most compelling demo is, on the data it ships with, a still image. This is not a viewer
bug — the viewer animates the moment a trace carries real per-event times — it is a property of the sample data.

## What we want

The bundled sample payments should carry realistic per-event times so that loading one (from the start card's
"Watch a sample payment", or Open ▸ Samples) plays back as a payment visibly unfolding over a handful of
seconds, matching what ux.md describes.

Two candidate approaches — the plan/implement stage picks one (or a better third):

- **Emit timing from the simulator.** Have the tallysim discovery+consensus run stamp each `TraceEvent` with a
  time derived from its round / hop / a modelled per-message latency, even when the run itself is synchronous.
  This is the more general fix: any trace, not just the four samples, would then animate.
- **Add latency to the sample scenarios.** Give the sample scenarios a latency / `conditions` profile so the
  existing emit path produces spread-out times.

Whichever is chosen must preserve the samples' pinned, byte-deterministic outcomes that
`packages/tallysim-viewer/public/samples/README.md` and the regenerate script guard — the *who-pays-whom* and
*commit/void/no-path* results must not change, only the timestamps. Do **not** fix this by faking time inside the
viewer.

## Context already in place

- The viewer side is done and correct; nothing there needs to change for the animation to work (though the
  autoplay speed, currently a conservative 0.25×, may want tuning against real spans once they exist — see
  `AUTOPLAY_SPEED` in `packages/tallysim-viewer/src/app/shell.ts`).
- The limitation is documented today in three places so no one is surprised: a `NOTE` on `AUTOPLAY_SPEED` in
  `shell.ts`, a "Known limitation (phase 1)" callout in `docs/ux.md` § First use, and a caveat on acceptance
  item 1 of the guided first run.
- Related recorded format gap: a trace cannot reconstruct a found route's path (plan-found is path-less), see
  backlog `feat-trace-plan-found-path`.
