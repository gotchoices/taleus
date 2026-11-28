/**
 * Classify a startup `--setup <path>` file's JSON into the one {@link Command} that installs it. The host
 * reads the file (path-checked against the root), `JSON.parse`s it, and hands the parsed value here; the
 * returned command is dispatched before any client attaches, so the server comes up with a world already
 * loaded. Three accepted shapes:
 *
 * - a **serialised network** (`{ entityCount, tallies, meta }`) → a `load` command;
 * - a **scenario** (`{ network, workload, … }`, e.g. a {@link import('tallysim').SimScenario}) whose
 *   `network` is a generator recipe → a `generate` command;
 * - a bare **generator recipe** (`{ generator, params, capacity, seed }`) → a `generate` command.
 *
 * A scenario whose `network` is a `{ materialized }` object is rejected with a clear message (JSON cannot
 * carry the `Infinity` credit limits a live `Network` may hold; save it as a serialised network instead).
 * This is pure classification — no disk, no world — so it is unit-testable with plain objects.
 */

import type { Command, SerializedNetwork } from 'tallysim'

/** A generator-recipe network source: the `generate` command's payload minus its `cmd` tag. */
type GenerateRecipe = Omit<Extract<Command, { cmd: 'generate' }>, 'cmd'>

/** True when `value` is a non-null object (so `in` checks below are sound). */
function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null
}

/** True when `value` looks like a serialised network: it carries `entityCount` and a `tallies` array. */
function isSerializedNetwork(value: Record<string, unknown>): boolean {
	return 'entityCount' in value && Array.isArray(value.tallies)
}

/** True when `value` looks like a generator recipe: it carries a `generator` id. */
function isGeneratorRecipe(value: Record<string, unknown>): boolean {
	return typeof value.generator === 'string'
}

/** Build the `generate` command from a validated recipe object (shape trusted; the World validates params). */
function generateCommand(recipe: Record<string, unknown>): Command {
	const { generator, params, capacity, seed } = recipe as unknown as GenerateRecipe
	return { cmd: 'generate', generator, params, capacity, seed }
}

/**
 * Map a parsed setup file to the {@link Command} that installs its world. Throws a plain-language error for an
 * unrecognised shape or a materialised-network scenario (see the module doc).
 */
export function setupCommandFromJson(json: unknown): Command {
	if (!isObject(json)) {
		throw new Error('setup file must be a JSON object (a serialised network, a scenario, or a generator recipe)')
	}
	if (isSerializedNetwork(json)) {
		return { cmd: 'load', network: json as unknown as SerializedNetwork }
	}
	if ('network' in json) {
		const source = json.network
		if (isObject(source) && isGeneratorRecipe(source)) {
			return generateCommand(source)
		}
		throw new Error(
			"setup scenario's `network` must be a generator recipe; to load a materialised network, pass a serialised network file",
		)
	}
	if (isGeneratorRecipe(json)) {
		return generateCommand(json)
	}
	throw new Error('unrecognised setup file: expected a serialised network, a scenario, or a generator recipe')
}
