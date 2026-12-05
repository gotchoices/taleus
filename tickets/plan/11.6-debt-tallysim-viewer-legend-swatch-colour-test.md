description: The legend panel picks each swatch's colour by copying the same colour-meaning rules the graph painter uses, but there is no test holding the two copies in agreement, so they could silently drift apart and show different colours for the same thing.
files: packages/tallysim-viewer/src/replay/controls.ts, packages/tallysim-viewer/src/replay/paint.ts, packages/tallysim-viewer/src/app/theme.ts, packages/tallysim-viewer/src/graph/marks.ts, packages/tallysim-viewer/src/replay/paint.test.ts
difficulty: medium
----

## The gap

`replay/controls.ts` resolves a legend row's swatch colour (`legendSwatch` and its helpers
`fillSwatchColour` / `hopVariantIndex` / the badge-colour and ring-spec choices) by **duplicating the
colour conventions by convention** — the same meaning-to-colour mapping that `replay/paint.ts`,
`app/theme.ts`, and `graph/marks.ts` already encode for the actual graph marks. This is intentional (the
legend resolves from a `LegendRow`; the marks resolve from an overlay — they are not shared code), but
nothing asserts the two agree. If a contributor changes a hue in `paint.ts`/`theme.ts` (say the void-flash
badge colour, or the hop-ramp index mapping) without touching `legendSwatch`, the legend quietly shows a
swatch that disagrees with the graph — a silent visual-correctness bug, not a compile error.

`paint.ts`'s colour logic **is** jest-covered (`paint.test.ts`). `legendSwatch`'s is not, because it builds
DOM (`document.createElement`) and the viewer's jest config is the Node environment (`src/core/**` plus the
headless `replay/**` logic) with **no jsdom** — a deliberate choice (DOM tiers gate on the Vite build, not
jest). So a straight DOM test is the wrong tool here.

## The shape to aim for

Extract the **pure colour-resolution** out of the DOM-building code so it can be unit-tested in the Node
environment without a `document`:

- A pure `swatchColour(row: LegendRow, palette: Palette): string` (plus the ring style/width as plain data)
  that returns the resolved colour/spec — no element creation. `fillSwatchColour` and `hopVariantIndex` are
  already side-effect-free and can move wholesale; the badge-colour `switch` and the ring `spec` choice lift
  out of `buildBadgeSwatch` / `buildRingSwatch`, which then only apply the returned values to the element.
- A jest test asserting, for a representative `LegendRow` of each channel/variant, that `swatchColour`
  returns the **same** palette colour the graph painter uses for that meaning — ideally sharing or
  cross-checking against the constants `paint.ts` reads, so a future hue change forces both to move. Cover at
  least: hop ramp (`hop-1..hop-6plus` → `hopScale[0..5]`, `hop-6plus` clamps to the last step, `unreached` →
  neutral `node`), payment-state (`promised`/`committed`/`voided` → `promised`/`committed`/`voidFlash`), the
  badges (`C`→committed, `V`→voidFlash, `!`→equivocator, `↓`→pulled), and `rejected`→`pruned`.

This also hardens the **part-2 contract**: the sibling `tallysim-viewer-visual-legend` imports `legendSwatch`
for the Help overlay, so a pinned colour map protects both call sites at once.

No behaviour change intended — pure refactor-for-testability plus the guard test.
