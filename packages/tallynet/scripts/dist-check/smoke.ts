/**
 * The dist check's runtime half (the type half is `tsc -p scripts/dist-check/tsconfig.json`): proves the
 * built entries load under Node with every host-facing value defined and nothing test-only on the root,
 * and that a bundler with no Node built-ins can take the whole import graph. Run after `tsc` emits
 * `dist/`, as the tail of `yarn build`; exits non-zero listing every failure.
 *
 * Why not jest: jest runs from `src/` (consumers map `tallynet` to source), so it cannot see the emitted
 * files or the package `exports` map this checks.
 */

import { builtinModules } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type BuildFailure, type Message, type Plugin } from 'esbuild'
import * as root from 'tallynet'
import * as testing from 'tallynet/testing'
import { rootValues, rulesetValues, termsValues, testingValues } from './consumer.js'

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const entryPoints = ['dist/index.js', 'dist/ruleset/index.js', 'dist/terms/index.js', 'dist/testing/index.js']
const builtins = new Set(builtinModules)

/** One import of a Node built-in found in the bundled graph. */
interface BuiltinEdge {
	importer: string
	specifier: string
}

/**
 * Node built-in imports the neutral bundle is allowed to reach. Matched on the importer's path suffix,
 * since where yarn hoists `multiformats` varies.
 *
 * NOTE: one upstream edge, not TallyNet's own code: `@optimystic/quereus-plugin-crypto` → `uint8arrays` →
 * `multiformats/dist/src/basics.js` → `hashes/sha2.js`, which imports `node:crypto` unless the bundler
 * resolves multiformats' `browser` condition (to `sha2-browser.js`). Node and browser bundlers do; a
 * bundler resolving neither (React Native's Metro) must alias it -- docs/integration.md § 9. Revisit when
 * multiformats gains a `react-native` condition or the chain stops reaching `basics.js`: the check then
 * fails on the unseen entry, so drop it here.
 */
const neutralAllowlist: readonly BuiltinEdge[] = [
	{ importer: 'node_modules/multiformats/dist/src/hashes/sha2.js', specifier: 'node:crypto' },
]

function isBuiltin(specifier: string): boolean {
	return specifier.startsWith('node:') || builtins.has(specifier)
}

/** Marks every Node built-in external (so the bundle completes) and records who imported it. */
function recordBuiltins(edges: BuiltinEdge[]): Plugin {
	return {
		name: 'record-builtins',
		setup(pluginBuild) {
			pluginBuild.onResolve({ filter: /.*/ }, (args) => {
				if (!isBuiltin(args.path)) {
					return undefined
				}
				edges.push({ importer: path.relative(packageRoot, args.importer), specifier: args.path })
				return { path: args.path, external: true }
			})
		},
	}
}

function formatMessage(message: Message): string {
	const where = message.location ? `${message.location.file}:${message.location.line}: ` : ''
	return `${where}${message.text}`
}

function isBuildFailure(error: unknown): error is BuildFailure {
	return error instanceof Error && Array.isArray((error as Partial<BuildFailure>).errors)
}

/** Bundles every entry for `platform`; returns the built-in imports seen, or throws with esbuild's errors. */
async function bundleBuiltins(platform: 'browser' | 'neutral'): Promise<BuiltinEdge[]> {
	const edges: BuiltinEdge[] = []
	try {
		await build({
			absWorkingDir: packageRoot,
			entryPoints,
			outdir: 'dist-check.out',
			bundle: true,
			write: false,
			format: 'esm',
			logLevel: 'silent',
			platform,
			...(platform === 'neutral' ? { mainFields: ['module', 'main'] } : {}),
			plugins: [recordBuiltins(edges)],
		})
	} catch (error) {
		if (isBuildFailure(error)) {
			throw new Error(`esbuild (${platform}) failed:\n    ${error.errors.map(formatMessage).join('\n    ')}`)
		}
		throw error
	}
	return edges
}

function matches(edge: BuiltinEdge, allowed: BuiltinEdge): boolean {
	return edge.specifier === allowed.specifier && edge.importer.endsWith(allowed.importer)
}

function allowlisted(edge: BuiltinEdge): boolean {
	return neutralAllowlist.some((allowed) => matches(edge, allowed))
}

function describeEdge(edge: BuiltinEdge): string {
	return `${edge.importer} → ${edge.specifier}`
}

function checkDefined(entry: string, values: Record<string, unknown>): string[] {
	return Object.entries(values)
		.filter(([, value]) => value === undefined)
		.map(([name]) => `${entry}: ${name} is undefined at runtime`)
}

/** Every runtime name the testing entry exports, so a test double added there can never also leak onto the root. */
function checkNotOnRoot(): string[] {
	return Object.keys(testing)
		.filter((name) => name in root)
		.map((name) => `tallynet: ${name} is on the root entry; it belongs to tallynet/testing only`)
}

async function checkBrowserBundle(): Promise<string[]> {
	const edges = await bundleBuiltins('browser')
	return edges.map((edge) => `browser bundle imports a Node built-in: ${describeEdge(edge)}`)
}

async function checkNeutralBundle(): Promise<string[]> {
	const edges = await bundleBuiltins('neutral')
	const unexpected = edges.filter((edge) => !allowlisted(edge))
	const unseen = neutralAllowlist.filter((allowed) => !edges.some((edge) => matches(edge, allowed)))
	return [
		...unexpected.map((edge) => `neutral bundle imports a Node built-in not on the allowlist: ${describeEdge(edge)}`),
		...unseen.map((edge) => `neutral allowlist entry no longer seen (drop it from smoke.ts): ${describeEdge(edge)}`),
	]
}

/** Runs a check, turning a throw into a reported failure so every check still runs. */
async function collect(check: () => string[] | Promise<string[]>): Promise<string[]> {
	try {
		return await check()
	} catch (error) {
		return [error instanceof Error ? error.message : String(error)]
	}
}

async function main(): Promise<void> {
	const failures = [
		...(await collect(() => checkDefined('tallynet', rootValues))),
		...(await collect(() => checkDefined('tallynet/ruleset', rulesetValues))),
		...(await collect(() => checkDefined('tallynet/terms', termsValues))),
		...(await collect(() => checkDefined('tallynet/testing', testingValues))),
		...(await collect(checkNotOnRoot)),
		...(await collect(checkBrowserBundle)),
		...(await collect(checkNeutralBundle)),
	]
	if (failures.length > 0) {
		console.error(`check:dist failed (${failures.length}):\n  - ${failures.join('\n  - ')}`)
		process.exit(1)
	}
	console.log('check:dist ok: entries load, root carries no test doubles, browser and neutral bundles clean')
}

await main()
