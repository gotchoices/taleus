import type { JestConfigWithTsJest } from 'ts-jest'

const jestConfig: JestConfigWithTsJest = {
	extensionsToTreatAsEsm: ['.ts'],
	transform: {
		'^.+\\.ts$': ['ts-jest', { useESM: true }],
	},
	moduleNameMapper: {
		// Resolve the `tallynet` workspace dependency to its TypeScript source, not its built
		// `dist`, so `yarn workspace taleus-core test` is self-contained: ts-jest compiles tallynet
		// on the fly and the tests never depend on tallynet having been pre-built. (A bare
		// `import 'tallynet'` would otherwise resolve through the workspace symlink to
		// `tallynet/dist/index.js`, which is absent on a clean checkout.) The relative-".js" mapper
		// below then rewrites tallynet's own internal imports the same way it does taleus-core's.
		'^tallynet$': '<rootDir>/../tallynet/src/index.ts',
		// The discovery-adapter test drives a real DiscoveryNode graph via the `tallynet/testing` harness
		// (InMemoryNetwork / VirtualClock / SeededRandom); map it to source too so ts-jest compiles the
		// harness on the fly (tallynet's `dist/` is absent on a clean checkout, same reason as the main entry).
		'^tallynet/testing$': '<rootDir>/../tallynet/src/testing/index.ts',
		// Relative imports carry the compiled ".js" extension (Node ESM); map back to source for ts-jest.
		'^(\\.{1,2}/.*)\\.js$': '$1',
	},
	testEnvironment: 'node',
	verbose: true,
	testMatch: ['<rootDir>/src/**/*.test.ts'],
}

export default jestConfig
