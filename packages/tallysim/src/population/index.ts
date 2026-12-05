/**
 * The population tier: the editable file formats for simulated economic personalities (**profiles**) and
 * **population** mixes, their neutral per-entity defaults, and the pure plain-language validators. This is
 * the data-model foundation the profile-aware generator (part 2) and the trading run (the economy half)
 * build on; nothing already shipped reads it. See `docs/design.md` § Population.
 *
 * - `model.ts` — the types (`EntityProperties`, `Profile`, `Population`, `Range`, `Enum`, …),
 *   `DEFAULT_PROPERTIES` and `MIX_SUM_TOLERANCE`.
 * - `validate.ts` — `validateProfile` and `validatePopulation`, each returning plain-language problems.
 */

export * from './model.js'
export * from './validate.js'
