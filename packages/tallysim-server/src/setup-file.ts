/**
 * Classify a startup `--setup <path>` file's JSON into the one {@link Command} that installs it. The host
 * reads the file (path-checked against the root), `JSON.parse`s it, and hands the parsed value here; the
 * returned command is dispatched before any client attaches, so the server comes up with a world already
 * loaded. Four accepted shapes:
 *
 * - a **serialised network** (`{ entityCount, tallies, meta }`) → a `load` command;
 * - a **scenario** (`{ network, workload, … }`, e.g. a {@link import('tallysim').SimScenario}) whose
 *   `network` is a generator recipe → a `generate` command;
 * - a bare **generator recipe** (`{ generator, params, capacity, seed }`) → a `generate` command;
 * - a **population recipe** — a bare `{ population, seed }`, or a scenario whose `network` is one — where
 *   `population` is either an inline {@link Population} object or a **filename** (a file in the root's
 *   `populations/` directory). This resolves the population's mix profiles from `profiles/<name>.json` under
 *   the root, runs {@link validatePopulation}, and → a `generate` command carrying the self-contained
 *   `{ population, profiles, seed }` source (the resolved profiles inline). An invalid population is refused
 *   here, before any world is built, with {@link validatePopulation}'s plain-language sentences.
 *
 * A scenario whose `network` is a `{ materialized }` object is rejected with a clear message (JSON cannot
 * carry the `Infinity` credit limits a live `Network` may hold; save it as a serialised network instead).
 *
 * Disk access is **injected** ({@link PopulationResolve}) rather than imported, so this module stays free of
 * `node:fs` (cross-platform, and unit-testable with a plain fixture map): the host passes a `readFileSync`-backed
 * reader; a test passes a map. The three non-population shapes need no disk, so they classify with no resolver —
 * only a population recipe requires one. Path confinement is {@link resolveWithinRoot} (the one choke point, so a
 * population or profile path escaping the root is rejected with the existing message).
 */

import type { Command, Population, Profile, SerializedNetwork } from 'tallysim'
import { validatePopulation } from 'tallysim'
import { resolveWithinRoot } from './paths.js'

/** A generator-recipe network source: the generator `generate` command's payload minus its `cmd` tag. */
type GenerateRecipe = Omit<Extract<Command, { cmd: 'generate'; generator: string }>, 'cmd'>

/**
 * The injected disk access a **population recipe** needs to resolve its population filename and its mix's
 * profile files. The host passes a `node:fs`-backed `readJson` (read + `JSON.parse` at an absolute path); a
 * test passes a fixture-map-backed one. `root` is the configured disk root every resolved path is confined to.
 */
export interface PopulationResolve {
	/** The configured disk root; every resolved population/profile path must stay under it. */
	root: string
	/** Read and JSON-parse the file at an absolute path. Throws (ENOENT, bad JSON) exactly as the fs read would. */
	readJson: (absPath: string) => unknown
}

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

/** True when `value` looks like a population recipe: it carries a `population` (a filename string or inline object). */
function isPopulationRecipe(value: Record<string, unknown>): boolean {
	return 'population' in value
}

/** Build the `generate` command from a validated recipe object (shape trusted; the World validates params). */
function generateCommand(recipe: Record<string, unknown>): Command {
	const { generator, params, capacity, seed } = recipe as unknown as GenerateRecipe
	return { cmd: 'generate', generator, params, capacity, seed }
}

/** Resolve a population recipe's `population` field: a filename (a `populations/` file) or an inline object. */
function resolvePopulation(population: unknown, resolve: PopulationResolve): Population {
	if (typeof population === 'string') {
		const abs = resolveWithinRoot(resolve.root, `populations/${population}`)
		return resolve.readJson(abs) as Population
	}
	if (isObject(population)) {
		return population as unknown as Population
	}
	throw new Error('setup population must be a filename (a string naming a file in populations/) or an inline population object')
}

/** The distinct profile names a population's mix references, in mix (file) order — duplicates collapse. */
function mixProfileNames(population: Population): string[] {
	const names: string[] = []
	for (const entry of population.mix ?? []) {
		if (typeof entry?.profile === 'string' && !names.includes(entry.profile)) {
			names.push(entry.profile)
		}
	}
	return names
}

/**
 * Read every profile a population's mix names from `profiles/<name>.json` under the root. Returns the resolved
 * map plus one plain-language problem per name whose file could not be read (naming the resolved path), so the
 * caller surfaces those alongside {@link validatePopulation}'s own problems. A path escaping the root throws
 * (via {@link resolveWithinRoot}) rather than becoming a problem — that is a hard security rejection.
 */
function resolveProfiles(population: Population, resolve: PopulationResolve): { profiles: Map<string, Profile>; problems: string[] } {
	const profiles = new Map<string, Profile>()
	const problems: string[] = []
	// NOTE: the map is keyed by the mix name (which also names the file: profiles/<mixName>.json), not by the
	// profile JSON's own `name` field. A file whose internal `name` disagrees with its filename resolves fine
	// (every lookup is by mix name); the mismatch only surfaces in validateProfile's messages, which cite the
	// file's `name`. If a future check wants filename/`name` agreement, add it here.
	for (const name of mixProfileNames(population)) {
		const abs = resolveWithinRoot(resolve.root, `profiles/${name}.json`)
		let parsed: unknown
		try {
			parsed = resolve.readJson(abs)
		} catch (error) {
			problems.push(`profile "${name}" (named by the population mix) could not be read from ${abs}: ${(error as Error).message}`)
			continue
		}
		profiles.set(name, parsed as Profile)
	}
	return { profiles, problems }
}

/**
 * Build a population `generate` command from a population recipe (`{ population, seed }`): resolve the population
 * (inline or a `populations/` filename), resolve its mix profiles from `profiles/<name>.json`, validate, and
 * attach the resolved profiles inline so the core needs no further disk access. Throws — before any world is
 * built — with the resolver's / validator's plain-language problems when the population is missing files or is
 * invalid.
 */
function populationCommand(recipe: Record<string, unknown>, resolve: PopulationResolve | undefined): Command {
	if (resolve === undefined) {
		throw new Error('setup population recipe needs disk resolution; the host must pass a PopulationResolve')
	}
	const seed = recipe.seed
	if (typeof seed !== 'number') {
		throw new Error('setup population recipe needs a numeric `seed`')
	}
	const population = resolvePopulation(recipe.population, resolve)
	const { profiles, problems: fileProblems } = resolveProfiles(population, resolve)
	const problems = [...fileProblems, ...validatePopulation(population, profiles)]
	if (problems.length > 0) {
		throw new Error(`setup population is invalid:\n  - ${problems.join('\n  - ')}`)
	}
	return { cmd: 'generate', population, profiles: Object.fromEntries(profiles), seed }
}

/**
 * Map a parsed setup file to the {@link Command} that installs its world. `resolve` is the injected disk access a
 * population recipe needs (the other three shapes ignore it). Throws a plain-language error for an unrecognised
 * shape, a materialised-network scenario, or an invalid/unresolvable population (see the module doc).
 */
export function setupCommandFromJson(json: unknown, resolve?: PopulationResolve): Command {
	if (!isObject(json)) {
		throw new Error('setup file must be a JSON object (a serialised network, a scenario, a generator recipe, or a population recipe)')
	}
	if (isSerializedNetwork(json)) {
		return { cmd: 'load', network: json as unknown as SerializedNetwork }
	}
	if ('network' in json) {
		const source = json.network
		if (isObject(source) && isGeneratorRecipe(source)) {
			return generateCommand(source)
		}
		if (isObject(source) && isPopulationRecipe(source)) {
			return populationCommand(source, resolve)
		}
		throw new Error(
			"setup scenario's `network` must be a generator recipe or a population recipe; to load a materialised network, pass a serialised network file",
		)
	}
	if (isGeneratorRecipe(json)) {
		return generateCommand(json)
	}
	if (isPopulationRecipe(json)) {
		return populationCommand(json, resolve)
	}
	throw new Error('unrecognised setup file: expected a serialised network, a scenario, a generator recipe, or a population recipe')
}
