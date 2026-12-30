/**
 * The **real entity**: `taleus-core`'s own lift code behind the {@link SimEntity} interface. It runs on the record
 * medium only (docs/design.md § Record medium): every tally a real-schema Taleus tally, every lift step
 * `taleus-core`'s search, step and value-hold code over it (`record-real.ts`). It has no message-medium
 * population, so the capability gate refuses a message-medium scenario on it, naming `medium`.
 *
 * Node-only: it imports `taleus-core` (through `record-real.ts`), which must never enter the browser bundle, so it is
 * excluded from `tsconfig.build.json` and the no-node-globals guard and registered through `registerRealEntity()`
 * (`register-real.ts`) rather than a static barrel import.
 */
import type { EntityCapability, SimEntity } from './entity.js'
import { realRecordPopulation } from './record-real.js'

const CAPABILITIES = new Set<EntityCapability>(['route-existence', 'capacity', 'discovery-reach', 'discovery-cost', 'network-conditions', 'record-medium'])

export const realEntity: SimEntity = {
	name: 'real',
	capabilities: CAPABILITIES,
	records: realRecordPopulation,
}
