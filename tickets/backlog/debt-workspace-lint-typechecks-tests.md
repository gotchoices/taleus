description: Make every package's lint step type-check its test files, so a test fixture that no longer matches the code's types is caught instead of passing silently; one package already has two such broken fixtures.
files: packages/taleus-core/package.json, packages/taleus-core/src/transport/tallynet-protocol.test.ts, packages/taleus-sereus/package.json, packages/taleus-node/package.json, packages/taleus-model/package.json, packages/tallysim-server/package.json
tradeoffs: Adds a full `tsc --noEmit` pass to each package's lint (seconds per package), and jest already runs the tests green, so the broken fixtures cause no wrong result today.
----

`yarn build` compiles each package through `tsconfig.build.json`, which excludes `*.test.ts`, and jest runs
the tests through ts-jest without failing on type errors. So in a package whose `lint` is `eslint ./src` alone,
nothing type-checks the test tree: when a wire type gains a required field, old test literals keep compiling
and passing while no longer describing a valid value.

`tallynet` closed this with `"typecheck": "tsc -p tsconfig.json --noEmit"` and `"lint": "yarn typecheck &&
eslint ./src"`; `tallysim` followed in the `tallysim-settlement-plumbing` review (two stale fixtures fixed).
The rest still run eslint only.

## Evidence (measured 2026-12-17, `npx tsc -p tsconfig.json --noEmit` in each package)

- `taleus-core`: 2 errors, both in `src/transport/tallynet-protocol.test.ts` — line 25, a `UniQuery` literal
  missing `ruleSet`/`ruleSetValues`; line 47, a `TrxRecord` literal whose optional `ruleSet` does not satisfy
  the now-required field.
- `taleus-model`, `taleus-node`, `taleus-sereus`, `tallysim-server`: 0 errors today, but ungated.
- `tallysim-viewer`: already type-checks in its `build` (`tsc --noEmit -p tsconfig.json`).

## Expected

Every package with a test tree type-checks it in `lint` (the `tallynet` script shape), and the current errors
are fixed so `yarn lint` stays green.
