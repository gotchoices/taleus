description: The viewer's first-load welcome screen has several styles that silently never apply, so its layout and text sizing come out wrong.
prereq:
files: packages/tallysim-viewer/src/app/styles.ts (lines ~244, 251, 285, 296, 319), packages/tallysim-viewer/src/app/shell.ts (`el()` helper ~line 164, start-card construction ~lines 600-650)
difficulty: easy
----
## The bug

Same class of defect just fixed for the help overlay (ticket `tallysim-viewer-help-overlay-backdrop`), in a
different UI region: the first-load **start / empty-state card** — the "See how payments find their way across a
network of tallies." welcome screen with the three choice cards, the "More samples:" row, and the drop hint.

`shell.ts`'s `el(tag, 'name')` helper assigns its second argument to `node.id` only — never `className`. Five
elements in the start card are built with `el(tag, 'name')` (id only) but styled with **class** selectors in
`styles.ts`, so those rules match nothing in the live DOM and the styling is silently dropped:

| Selector (styles.ts) | Element (shell.ts) | What's lost |
| --- | --- | --- |
| `.tsv-start-headline` (~244) | `id="tsv-start-headline"` (~603) | font-size, max-width, text colour |
| `.tsv-start-cards` (~251) | `id="tsv-start-cards"` (~606) | `display:flex`/wrap — the three choice cards stack vertically instead of a centered row |
| `.tsv-start-more` (~285) | `id="tsv-start-more"` (~635) | flex layout + sizing of the "More samples:" row |
| `.tsv-start-more-label` (~296) | `id="tsv-start-more-label"` (~636) | `font-weight:600` on the label |
| `.tsv-start-drophint` (~319) | `id="tsv-start-drophint"` (~647) | font-size/colour of the drop hint |

All cosmetic — none as severe as the help-panel bleed-through — but the empty state renders visibly unstyled:
the choice cards stack vertically rather than flex-wrapping into a row, and the headline / more-samples label /
drop hint lose their intended sizing and weight.

Verified by two independent sweeps (regex over `el(tag, 'name')` ids cross-referenced against class selectors
in `styles.ts`, excluding any name ever set via `.className =`): these five are the complete set of still-broken
selectors in the package — the help-overlay four are now fixed, and `.tsv-start-choice*` / `.tsv-start-link` /
`.tsv-conn` are NOT affected (those elements set `className` explicitly, so their class rules match).

## The fix

Change the five selectors in `styles.ts` from class form (`.tsv-start-…`) to id form (`#tsv-start-…`), matching
how `el()` tags these elements — exactly the `.` → `#` change made for the help overlay. Pure CSS-selector edit,
no markup/JS change. Then confirm visually: load the viewer with no file (the empty state shows at init), the
three choice cards should sit in a centered wrapping row and the headline / labels / drop hint should carry their
intended sizing.

There is a `NOTE:` comment at the `el()` helper (`shell.ts`) documenting this id-vs-class trap — leave it in
place; it is the standing guard against reintroducing this pattern.

## Validation
- `yarn lint`, `yarn build`, `yarn test` in `packages/tallysim-viewer` — all must stay green (no test exercises
  rendered CSS, so none will catch this; the check is visual).
