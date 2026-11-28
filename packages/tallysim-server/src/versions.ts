/**
 * Resolve the `tallysim` + `tallynet` package versions the host stamps into a saved trace header
 * ({@link import('tallysim').WorldVersions}). Mirrors `tallysim`'s own `cli/trace.ts` `packageVersions`, but
 * resolved from this package's node_modules so the host does not reach into `tallysim`'s non-exported CLI.
 * Read lazily (not at import time) so importing the host stays side-effect-free.
 */

import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { WorldVersions } from 'tallysim'

/** Climb from `startDir` to the nearest `package.json` and read its `version`. */
function readVersionAbove(startDir: string, label: string): string {
	let dir = startDir
	for (;;) {
		const candidate = join(dir, 'package.json')
		if (existsSync(candidate)) {
			return (JSON.parse(readFileSync(candidate, 'utf8')) as { version: string }).version
		}
		const parent = dirname(dir)
		if (parent === dir) {
			throw new Error(`tallysim-server: no package.json found above ${startDir} (for ${label})`)
		}
		dir = parent
	}
}

/**
 * The `tallysim` + `tallynet` versions, resolved from this package's dependency graph, for a trace header.
 * `tallynet` is resolved from `tallysim`'s own module context (it is `tallysim`'s dependency, not necessarily
 * a direct one of this package), so hoisting layout cannot break the lookup.
 */
export function packageVersions(): WorldVersions {
	const require = createRequire(import.meta.url)
	const tallysimEntry = require.resolve('tallysim')
	const tallysimRequire = createRequire(tallysimEntry)
	return {
		tallysimVersion: readVersionAbove(dirname(tallysimEntry), 'tallysim'),
		tallynetVersion: readVersionAbove(dirname(tallysimRequire.resolve('tallynet')), 'tallynet'),
	}
}

/**
 * This package's own version, for the MCP server's advertised `version`. Climbs from this module's location
 * (`src/` under ts-jest, `dist/` once built — both one level below the package root) to the nearest
 * `package.json`. Read lazily so importing the host stays side-effect-free.
 */
export function serverVersion(): string {
	return readVersionAbove(dirname(fileURLToPath(import.meta.url)), 'tallysim-server')
}
