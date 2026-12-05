description: The profiled network generator was meant to let new per-entity property fields be added without changing which participants get connected to whom, but that guarantee does not actually hold today — adding a field can quietly reshuffle the whole network.
files: packages/tallysim/src/population/generate.ts, packages/tallysim/src/population/generate.test.ts, packages/tallysim/docs/design.md
difficulty: medium
----

## Background

`generateProfiledNetwork` (`packages/tallysim/src/population/generate.ts`) draws from two seeded random
streams: a **property stream** (per-entity economic values like credit limits, income, `reach`) and a
**wiring stream** (how many tallies each entity wants and which partners it links to). The point of
splitting them was so that *growing the property schema* — adding a new `EntityProperties` field later —
would not disturb the generated network topology (which pairs of entities get a tally, in what order and
orientation). The parent implement ticket explicitly asked for a test that "adding a trailing property
draw leaves the wiring byte-identical."

## The problem

That isolation is not real. Two coupling points defeat it:

1. **Partner selection reads a property-stream value.** When the wiring step picks which partner an entity
   links to, it biases the pick by that entity's drawn `reach` (`reachIndex` → `properties[stockId].reach`
   in `wireEdges`). `reach` is drawn on the *property* stream. So the realized topology depends on property
   values, not just on the wiring stream.

2. **All entities share one property stream.** Every entity draws from the same `SeededRandom` instance in
   id order, so adding (or growing) any field shifts *every later entity's* draws — including their `reach`.

Combined: appending a new property field shifts later entities' `reach` values, which changes which
partners they select, which changes the topology. Demonstrated directly — with a `reach` range of `0..1`,
adding a weighted `hostility` field (one extra tail draw per entity) changes the generated tally list
entirely. It only *looks* stable in the current guard test because that test pins `reach` to a fixed value
(`min === max`), so `reach` never varies regardless of stream position. Every one of the nine committed
profiles uses a `reach` *range*, so the intended guarantee fails for all real data.

This is latent, not a live bug: the generator is fully deterministic and correct for a given
`(population, profiles, seed)`. It only bites when someone adds a property field in the future and expects
the topology to stay put (e.g. to keep committed fixtures or regression baselines stable). The now-false
documentation and the too-weak guard test were corrected inline during review; this ticket is about
whether to restore the *stronger* guarantee the implement ticket originally wanted.

## What to decide / build

Pick one:

- **Restore strict invariance (preferred):** give each entity its own property sub-stream so a field
  appended to the per-entity draw order never shifts another entity's draws. The straightforward form is
  per-entity seeding (e.g. a dedicated stream that derives each entity's seed, rather than one shared
  `SeededRandom` walked in id order). Watch for seed-correlation between adjacent entities — mulberry32
  (`SeededRandom`) scrambles adjacent seeds well, but confirm with the determinism/divergence tests. This
  changes every generated value and the committed-population expectations, so re-verify the whole
  `src/population/generate.test.ts` suite (apportionment and placement are unaffected; property values,
  credit limits and topology all move). Add a real guard test: with a **varying** `reach` range, appending
  a tail property draw must leave the topology byte-identical.

- **Or formally accept the coupling** and close this ticket as "won't fix" — the inline doc/test fixes
  already describe the real behavior honestly, so no code change is strictly required. The cost of
  accepting it is that future schema growth silently reshuffles the network.

Note that `reach` *should* influence topology — that is its entire purpose (local vs network-wide
partners). The defect is only that an *unrelated* new field perturbs it via the shared stream; per-entity
streams fix that without removing `reach`'s intended effect.
