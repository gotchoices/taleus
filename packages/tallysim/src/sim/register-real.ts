/**
 * Registers the real (`taleus-core`-backed) entity into the entity registry. This is the ONE place the node-only
 * `real-entity.ts` (and its taleus-core dependency) is pulled in — on purpose: `entity.ts` holds only the
 * name→entity map and never statically imports the real entity, so the neutral `sim/index.ts` barrel (and the
 * browser viewer that bundles it) stay free of taleus-core. A Node host that wants `resolveEntity('real')` to
 * resolve calls {@link registerRealEntity} once at startup; the consensus CLI (`cli/consensus.ts`) does so, which
 * is what emits this module (and its transitive `real-entity.ts` → `real-strand.ts`) into the CLI build.
 */

import { registerEntity } from './entity.js'
import { realEntity } from './real-entity.js'

/** Register the real entity so `resolveEntity('real')` resolves. Idempotent (re-registers the same instance). */
export function registerRealEntity(): void {
	registerEntity(realEntity)
}
