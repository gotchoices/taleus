/**
 * The four seeded network generators, their params types, and their stable `meta.generator` ids. Each
 * generator is `(params, rng?) => Network`; `rng` defaults to a fresh {@link SeededRandom} seeded from
 * `params.seed`, so `same seed ⇒ byte-identical Network`. See `docs/design.md` § Generators.
 */

export { type GeneratorParamsBase, type ParamDoc } from './shared.js'
export { uniform, type UniformParams, UNIFORM_ID, UNIFORM_PARAMS } from './uniform.js'
export { scaleFree, type ScaleFreeParams, SCALE_FREE_ID, SCALE_FREE_PARAMS } from './scale-free.js'
export { clustered, type ClusteredParams, CLUSTERED_ID, CLUSTERED_PARAMS } from './clustered.js'
export { smallWorld, type SmallWorldParams, SMALL_WORLD_ID, SMALL_WORLD_PARAMS } from './small-world.js'

import { type ParamDoc } from './shared.js'
import { UNIFORM_ID, UNIFORM_PARAMS } from './uniform.js'
import { SCALE_FREE_ID, SCALE_FREE_PARAMS } from './scale-free.js'
import { CLUSTERED_ID, CLUSTERED_PARAMS } from './clustered.js'
import { SMALL_WORLD_ID, SMALL_WORLD_PARAMS } from './small-world.js'

/** Every generator's `params` keys, keyed by its `meta.generator` id — the source a tool description reads. */
export const GENERATOR_PARAMS: Readonly<Record<string, readonly ParamDoc[]>> = {
	[UNIFORM_ID]: UNIFORM_PARAMS,
	[SCALE_FREE_ID]: SCALE_FREE_PARAMS,
	[CLUSTERED_ID]: CLUSTERED_PARAMS,
	[SMALL_WORLD_ID]: SMALL_WORLD_PARAMS,
}
