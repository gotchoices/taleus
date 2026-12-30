/**
 * Run-wide overrides a sweep CLI applies to its spec's base scenario from the command line: which medium the
 * parties reach each other over (`--medium`) and which entity implementation runs (`--entity`). The spec file
 * stays the record of the experiment; a flag only saves editing it for a one-off run.
 */
import type { Medium, SimSweepSpec } from '../index.js'

export interface BaseOverrides {
	medium?: Medium
	entity?: string
}

/** `--medium`'s value, checked. */
export function parseMedium(value: string): Medium {
	if (value !== 'message' && value !== 'record') throw new Error(`--medium must be "message" or "record", got "${value}"`)
	return value
}

/** `spec` with its base scenario's medium and entity set where the flags gave them. */
export function applyOverrides(spec: SimSweepSpec, overrides: BaseOverrides): SimSweepSpec {
	return {
		...spec,
		base: {
			...spec.base,
			...(overrides.medium !== undefined ? { medium: overrides.medium } : {}),
			...(overrides.entity !== undefined ? { entity: overrides.entity } : {}),
		},
	}
}
