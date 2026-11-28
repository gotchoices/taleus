import type { JestConfigWithTsJest } from 'ts-jest'

const jestConfig: JestConfigWithTsJest = {
	extensionsToTreatAsEsm: ['.ts'],
	transform: {
		'^.+\\.ts$': ['ts-jest', { useESM: true }],
	},
	moduleNameMapper: {
		// Relative imports carry the compiled ".js" extension (Node ESM); map back to source for ts-jest.
		'^(\\.{1,2}/.*)\\.js$': '$1',
		// NOTE: `tallysim` (and `tallynet`) is NOT mapped to source — it resolves via its built `dist/` (package
		// `exports`). So these tests run against the LAST BUILD of tallysim/tallynet: after any upstream source
		// change, `yarn build` (topological) before this suite, or the host exercises stale engine behaviour.
	},
	testEnvironment: 'node',
	verbose: true,
	// TEMPORARY (remove once the real suites land — see 8.23-tallysim-server-mcp-finish): the MCP + E2E test
	// files are the core remaining work of this package; until they exist, keep `yarn test` green at the root
	// rather than failing jest's default "no tests found". This is NOT a skipped test — there is no test yet.
	passWithNoTests: true,
	// The spawn-based E2E suite compiles this package and drives a real child process speaking the MCP protocol;
	// each spawn does ed25519 keygen for a tiny consensus run. Generous headroom keeps them from flaking under the
	// full-suite parallel load while staying short enough to catch a genuine hang.
	testTimeout: 60000,
	testMatch: ['<rootDir>/src/**/*.test.ts'],
}

export default jestConfig
