description: After pressing "Run it live" on a recorded run, the build form still shows default generator settings instead of the recorded ones, so re-generating produces a different network than the one on screen.
files: packages/tallysim-viewer/src/live/controls.ts
----

Follow-up from the review of `tallysim-viewer-run-it-live`.

## What happens

When a recorded output is turned into a live run via **Run it live**, the live panel rebuilds the recorded world
(by re-running its generator recipe, or loading its network) and draws it. But the form controls on the left —
generator, entities, seed, capacity — are **not** updated to match the recorded run. They keep whatever they were
showing (the defaults: scale-free / 200 entities / seed 1).

The intended next step is to press **Search**, which reads only payer/recipient/amount/depth (all correctly
pre-filled), so the happy path works. The inconsistency only surfaces if the user instead:

- presses **Generate** again — producing a network from the stale form values, not the recorded one, or
- edits a structural field — which drops the panel to "Generate again" and then regenerates the wrong network.

Either way the drawn network silently stops matching what the form claims.

## Why it is only debt (not a bug)

The feature's documented flow is Run-it-live → Search, and that is unaffected. This is a latent display
inconsistency, not a wrong result on the supported path.

## Scope / expected behaviour

For a **generator-recipe** recorded run, sync the form to the recorded scenario when Run-it-live rebuilds: set the
generator select, rebuild its param inputs, and populate entities / seed / capacity from `scenario.network`
(`{ generator, params, capacity, seed }`). Then a later Generate reproduces the same network and the form reads
true.

A **materialized / loaded** network has no generator recipe to display — the form cannot faithfully represent it.
Decide the right treatment (e.g. leave the generator section as-is but make clear a Generate will replace the
loaded network, or disable/annotate it) as part of this work; do not pretend a loaded network came from the shown
generator.

The source-of-truth form readers already exist (`readParams`, `rebuildGenParams`, `rebuildCapParams` in
`controls.ts`); this is wiring the recorded values into them at `runItLive` time, not new machinery.
