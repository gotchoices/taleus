import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The **node-isolation guard**: a static import check that a simulated node's own *runtime* code can never
 * reach the whole-network god's-eye view. It is the automated backstop for `docs/design.md`
 * § Node / manager boundary — "a runtime decision that reaches back into the global `Network` is a bug the
 * isolation guard is built to catch" — so the independence the persistent-nodes work built cannot quietly
 * regress. It is the sibling of `src/no-node-globals.test.ts`: a greppable source-level guard, not a proof.
 *
 * ── The seam ─────────────────────────────────────────────────────────────────────────────────────────────
 * Every module under `src/sim/` is classified **node-runtime** or **observer/setup**:
 *
 * - **Node-runtime** — every export is a per-node decision that runs *during the protocol* and reads only
 *   node-local state (its own tallies, its own key, its own settings). These are tallysim's contribution to
 *   the code Taleus will actually run per node. They may import only node-local dependencies (see
 *   {@link isAllowedNodeRuntimeImport}); importing the whole-graph `Network`, the oracle, or the god-view
 *   route stand-ins is the exact leak this guard exists to catch.
 * - **Observer/setup** — the manager: world setup (`harness.ts`, `well-known.ts`), the booker/projection
 *   (`ledger.ts`), fault injection (`conditions.ts`), the sweep runners, the trace/metrics observers, and the
 *   two **labelled god-view stand-ins** in `route.ts`. These legitimately see everything, so their imports
 *   are unconstrained.
 *
 * The guard asserts three things:
 *   1. **Completeness** — the two lists partition `src/sim/` exactly. A *new* module fails the suite until it
 *      is consciously classified; if it is classified node-runtime, rule 2 then constrains its imports.
 *   2. **Allow-list (positive)** — each node-runtime module imports *only* node-local deps. This is an
 *      allow-list, not a deny-list of a few known-bad names, so an unlisted forbidden import (e.g. a future
 *      `../graph-view.js`) still fails — not just the three god-view specifiers.
 *   3. **God-view (legible deny)** — a readable restatement naming the three forbidden god-view imports, so a
 *      failure says *which* god's-eye thing a node tried to reach, and so a reader sees the point of the seam.
 *
 * ── The two labelled god-view stand-ins ──────────────────────────────────────────────────────────────────
 * `route.ts` holds the two pieces the design labels as manager-supplied stand-ins (not node runtime):
 *   - `buildCircularOutcome` — builds the shortest cycle straight from the graph and hands it to the
 *     originator as a plan (the consensus-tier clearing stand-in; the discovery sweep already finds loops over
 *     the real protocol — wiring that into this path is `feat-tallysim-clearing-trace`).
 *   - `reconstructRoute` — inverts a plan's anonymised nonces back to a concrete tally route by recomputing
 *     them over the whole graph (an observer/booking helper; see ticket 6.63).
 * Both read the whole `Network`, so `route.ts` is classified **observer/setup**. The guard asserts this
 * explicitly — if either symbol were ever moved into a node-runtime module, rule 2 would fire on the
 * `../model.js` import it drags along.
 *
 * ── Limits (same as no-node-globals) ─────────────────────────────────────────────────────────────────────
 * NOTE: this is a module-granular static guard, not a proof. It cannot see *which* named export of an
 * observer/setup module is used, so a module that mixes a whole-graph setup helper with a node-local runtime
 * helper (e.g. `well-known.ts`: `wellKnownEntities` is setup, `makeNomineesFor` is runtime) is classified
 * observer/setup and the burden of keeping its runtime export node-local stays on the author. It also cannot
 * catch a new node-runtime module that is *mis*classified as observer/setup to dodge rule 2. If a future leak
 * slips through either gap, tighten this to an AST/type-level dependency check.
 */

/** The directory of the simulation tier, resolved from the package root (jest runs with cwd = package root). */
const SIM_DIR = join(process.cwd(), 'src', 'sim')

/**
 * The **node-runtime** module set: basename → why it is a per-node runtime decision reading only node-local
 * state. Each must satisfy the import allow-list ({@link isAllowedNodeRuntimeImport}).
 */
const NODE_RUNTIME: Record<string, string> = {
	'plan-select.ts': "the originator's runtime plan scorer/selector (voterAwareScorePlan) over a query's own found plans — ranks from node-local inputs (the plans, the node's well-known set), never the graph",
	'consensus-resource.ts': "a node's own promise/release/vote resource port and its stacked-voter refusal policy (refusesStackedVoterSet) — a node decides from its own LiftTerms and well-known set; fault-injected refusers still decide node-locally",
	'terms.ts': "the node-local discovery link-term type (LiftTerms) and the per-node capacity hooks — a node's own forward-capacity view of a link, never a whole-graph read",
	'naming.ts': 'the pure node↔entity-name bijection and tally→link-id naming — plain string math, no state at all',
	'identity.ts': "a node's deterministic ed25519 signer/verifier derived from (identitySeed, name) only — the key a node signs records with at runtime, never a graph read",
	'settlement-hold.ts': "a settlement node's own resource port: records its own holds and releases from the context the node hands it, never a graph read",
	'record-step.ts': "a party's one settlement step on a fresh SettlementNode over its own stored state: what it would send and when it next wakes, never a graph read",
}

/**
 * The **observer/setup** module set: basename → why it legitimately sees the whole graph. The manager tier —
 * world setup, booking/projection, fault injection, sweep runners, trace/metrics observers, and the two
 * labelled god-view stand-ins. Imports here are unconstrained by this guard.
 */
const OBSERVER_SETUP: Record<string, string> = {
	'harness.ts': 'world setup: buildSimNetwork materialises the whole graph into a running discovery/consensus network',
	'sim-build.ts': 'the instantiate→build convenience: calls resolveEntity().instantiate then buildSimNetwork — a manager-side wiring helper',
	'conditions.ts': 'fault injection: compiles a conditions spec over the whole graph into the per-link condition map',
	'well-known.ts': 'world setup: degree math over the whole graph (wellKnownEntities); also holds the node-local runtime nomination helper makeNomineesFor, which reads a pre-resolved hub accessor, not the graph',
	'entity.ts': 'the entity interface types + the name→entity registry; EntitySetup references the whole-graph Network, so observer/setup',
	'entity-cross-check.ts': 'the fast↔real cross-check (manager): reads the whole graph, drives BOTH entities over one sequence, aggregates per-payment records and diffs them — observer/setup by construction (takes SimEntity instances, never imports real-entity.ts)',
	'fast-entity.ts': 'the fast entity factory: reads the whole-graph Network at setup (buildTallyStore) and owns the discovery/consensus port construction (consensusHooks/consensusPorts), delegating to the node-runtime producers',
	'ledger.ts': "the fast entity's tally store (manager booker/projection): books a whole committed route into one shared record per tally and reads tally topology off the Network",
	'real-strand.ts': "the real entity's schema-emulating shared tally record (an in-memory EdgeStrand): a manager-side store component, not a per-node protocol decision — and it imports taleus-core, which the node-runtime import allow-list does not permit",
	'real-entity.ts': "the real entity factory: reads the whole-graph Network at setup (one shared RealStrand per tally, like fast-entity.ts) and imports taleus-core (applyResolution / pledges), which the node-runtime import allow-list forbids — so observer/setup",
	'register-real.ts': 'the Node-only registration shim: pulls in real-entity.ts (and its taleus-core dependency) so resolveEntity("real") resolves, kept out of the neutral barrel — a manager-side wiring helper, observer/setup',
	'route.ts': 'the TWO labelled god-view stand-ins — buildCircularOutcome (clearing-discovery stand-in) and reconstructRoute (nonce→route inversion) — both read the whole Network',
	'consensus-harness.ts': 'observer/driver: reconstructs the concrete route (reconstructRoute) and drives one found plan through the real lift, then books the money move',
	'consensus-runner.ts': 'the sequential consensus sweep runner (manager): builds outcomes via buildCircularOutcome and sweeps cells × seeds',
	'late-commit-runner.ts': 'the sequential late-commit sweep runner (manager): reuses the consensus runner\'s drive machinery (buildPersistentLiftContext / runLiftForOutcome), feeds each lift\'s trace to late-commit.ts, and sweeps cells × seeds — observer/setup',
	'sim-runner.ts': 'the discovery sweep runner (manager): reads the oracle for ground truth and sweeps cells × seeds',
	'sweep-clone.ts': 'shared sweep plumbing for the two SimScenario sweep runners (manager): clones a base scenario per swept cell and validates the sweep spec — plain scenario-data transforms, no node-runtime decision, no graph read',
	'hostile-records.ts': 'hostile-actor test tooling: god-mints forged/equivocating records from the sim-held keys to attack a real node (a manager concern, not node runtime)',
	'trace-format.ts': 'observer: serialises the whole-network snapshot and the trace-line union',
	'trace-writer.ts': 'observer: streams a header + network snapshot + per-event trace lines',
	'protocol-metrics.ts': 'observer: summarises a whole discovery run (trace + outcome + oracle verdict)',
	'consensus-metrics.ts': 'observer: summarises a whole consensus run (trace + lift result)',
	'late-commit.ts': 'observer: extracts a committed lift\'s commit-delivery timing from its trace and classifies late/dark seats (pure, no graph read)',
	'trading-run.ts': 'the period-stepped trading driver (manager): reads the whole profiled network + per-entity property table and sequences every payment lift through the persistent context — observer/setup',
	'trading-metrics.ts': "observer: aggregates a trading period's classified payment attempts + the store's balances into period metrics",
	'settlement-transport.ts': "the settlement path's in-process fact wire (the world, like InMemoryNetwork): delivers between entities under the run's link conditions, and builds each entity's nonce→tally lookup from the whole Network at setup",
	'settlement-host.ts': "observer/driver for the settlement path: wires every entity's SettlementNode, chooses the plan, reconstructs the route (reconstructRoute) and books each tally from the holds",
	'record-entity.ts': 'the record-medium entity interface types; RecordSetup references the whole-graph Network, so observer/setup (like entity.ts)',
	'record-medium.ts': "the record medium (the world): carries a record across a tally to its partner on the run's clock under the link conditions, reading tally endpoints off the Network",
	'record-fast.ts': "the fast entity's record population: reads the whole Network at setup to build one shared record per tally and each party's own tally list; each party's steps then read only its own tallies",
	'record-real.ts': "the real entity's record population: forms every tally between its parties' engines from the whole Network at setup, and imports taleus-core, which the node-runtime import allow-list forbids — so observer/setup",
	'record-cross-check.ts': 'the fast↔real cross-check on the record medium (manager): drives whole runs of two entities over one network and diffs each payment — takes SimEntity instances, never imports the real entity',
	'record-host.ts': 'observer/driver for the record medium: starts searches and lifts, carries every record to its partner, reconstructs the route (reconstructRoute) and reads each tally\'s verdict',
	'index.ts': 'the barrel re-exporting the whole tier',
}

/**
 * The god-view specifiers a node-runtime module may never import, each named for a legible failure message.
 * This is a *subset* of what the allow-list forbids — the readable restatement of the seam's whole point.
 */
const GOD_VIEW_IMPORTS: { spec: string; why: string }[] = [
	{ spec: '../model.js', why: "the whole-graph Network (the god's-eye tally graph)" },
	{ spec: '../oracle.js', why: 'the all-seeing routing oracle' },
	{ spec: './route.js', why: 'the god-view stand-ins buildCircularOutcome / reconstructRoute' },
]

/** External packages a node-runtime module may import in full (node-local by construction). */
const ALLOWED_EXTERNAL = new Set(['tallynet', '@optimystic/quereus-plugin-crypto'])

/** External package prefixes a node-runtime module may import (pure, platform-neutral, node-local). */
const ALLOWED_EXTERNAL_PREFIXES = ['@noble/curves/']

/** Non-test `.ts` files directly under `src/sim/`, as basenames. */
function simSourceFiles(): string[] {
	return readdirSync(SIM_DIR, { withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
		.map((entry) => entry.name)
		.sort()
}

/**
 * Subdirectory names directly under `src/sim/`. The completeness scan and the basename-keyed classification
 * maps assume a flat tier, so a nested module would silently escape the guard — this surfaces any subdir so it
 * is a conscious decision (flatten it, or extend the scan + maps to handle nesting) rather than a silent hole.
 */
function simSubdirs(): string[] {
	return readdirSync(SIM_DIR, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
}

/**
 * Every module specifier `source` imports or re-exports. Matches an `import`/`export … from '…'` statement
 * (named imports may span multiple lines — the `[^;'"]*?` run spans newlines but cannot cross a previous
 * statement's closing quote), so a `from '…'` inside a prose comment is never mistaken for an import. Exposed
 * for the guard's own self-tests.
 */
function importSpecifiers(source: string): string[] {
	const specs: string[] = []
	const pattern = /\b(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/g
	let match: RegExpExecArray | null
	while ((match = pattern.exec(source)) !== null) {
		specs.push(match[1])
	}
	return specs
}

/** A sibling `src/sim/` basename for a `./x.js` specifier, or `null` for a non-sibling specifier. */
function siblingBasename(spec: string): string | null {
	const match = /^\.\/([^/]+)\.js$/.exec(spec)
	return match ? `${match[1]}.ts` : null
}

/**
 * May a node-runtime module import `spec`? Only an allow-listed external package, an allow-listed external
 * prefix, or another **node-runtime** sibling. Everything else — the whole-graph `../model.js`, the
 * `../oracle.js`, the `./route.js` stand-ins, `tallynet/testing` (which exports the whole-network
 * `InMemoryNetwork`), any `../*` neutral-core helper, or any observer/setup sibling — fails.
 */
function isAllowedNodeRuntimeImport(spec: string): boolean {
	if (ALLOWED_EXTERNAL.has(spec)) {
		return true
	}
	if (ALLOWED_EXTERNAL_PREFIXES.some((prefix) => spec.startsWith(prefix))) {
		return true
	}
	const sibling = siblingBasename(spec)
	return sibling !== null && sibling in NODE_RUNTIME
}

/**
 * The first import in `source` a node-runtime module may not have, or `null`. A god-view specifier is
 * reported with its named reason (the legible message); any other disallowed specifier is reported as
 * outside the allow-list. Exposed for the guard's own self-tests.
 */
function forbiddenNodeRuntimeImport(source: string): { spec: string; reason: string } | null {
	for (const spec of importSpecifiers(source)) {
		const godView = GOD_VIEW_IMPORTS.find((entry) => entry.spec === spec)
		if (godView) {
			return { spec, reason: `reaches the god-view: ${godView.why}` }
		}
		if (!isAllowedNodeRuntimeImport(spec)) {
			return { spec, reason: 'not in the node-runtime import allow-list (node-runtime code must read only node-local deps)' }
		}
	}
	return null
}

/** The god-view specifier (if any) `source` imports, with its reason — the legible deny restatement. */
function godViewImport(source: string): { spec: string; why: string } | null {
	const specs = new Set(importSpecifiers(source))
	return GOD_VIEW_IMPORTS.find((entry) => specs.has(entry.spec)) ?? null
}

function readSimModule(name: string): string {
	return readFileSync(join(SIM_DIR, name), 'utf8')
}

describe('node isolation guard (src/sim/)', () => {
	it('has sim modules to scan', () => {
		expect(simSourceFiles().length).toBeGreaterThan(0)
	})

	it('classifies every src/sim module as node-runtime XOR observer/setup (completeness)', () => {
		const classified = new Set([...Object.keys(NODE_RUNTIME), ...Object.keys(OBSERVER_SETUP)])
		const onDisk = new Set(simSourceFiles())
		// A new module must be consciously classified; a stale list entry must name a real file.
		expect([...onDisk].filter((name) => !classified.has(name))).toEqual([])
		expect([...classified].filter((name) => !onDisk.has(name))).toEqual([])
	})

	it('scans a flat tier — a src/sim subdirectory would escape the completeness check', () => {
		// The scan and classification maps are basename-keyed and non-recursive; a nested module must not
		// slip past the guard unseen. If this fails, flatten the subdir or extend the scan + maps to nesting.
		expect(simSubdirs()).toEqual([])
	})

	it('classifies node-runtime and observer/setup disjointly', () => {
		const overlap = Object.keys(NODE_RUNTIME).filter((name) => name in OBSERVER_SETUP)
		expect(overlap).toEqual([])
	})

	it.each(Object.keys(NODE_RUNTIME))('%s (node-runtime) imports only node-local deps (allow-list)', (name) => {
		expect({ module: name, violation: forbiddenNodeRuntimeImport(readSimModule(name)) }).toEqual({
			module: name,
			violation: null,
		})
	})

	it.each(Object.keys(NODE_RUNTIME))('%s (node-runtime) reaches no god-view module (legible deny)', (name) => {
		expect({ module: name, godView: godViewImport(readSimModule(name)) }).toEqual({
			module: name,
			godView: null,
		})
	})

	it('keeps the two god-view stand-ins in route.ts, classified observer/setup (not node-runtime)', () => {
		expect('route.ts' in OBSERVER_SETUP).toBe(true)
		expect('route.ts' in NODE_RUNTIME).toBe(false)
		const route = readSimModule('route.ts')
		// Anchor the guard to the real symbols: if a stand-in is renamed or moved, this flags the drift.
		expect(route).toMatch(/export function buildCircularOutcome\b/)
		expect(route).toMatch(/export function reconstructRoute\b/)
		// route.ts is observer precisely because it holds the whole-graph Network — the very god-view import a
		// node-runtime module may not have. (As an observer, route.ts is unconstrained by rule 2.)
		expect(importSpecifiers(route)).toContain('../model.js')
	})

	it('keeps the fast entity factory in fast-entity.ts, classified observer/setup, delegating to the node-runtime port producers', () => {
		expect('fast-entity.ts' in OBSERVER_SETUP).toBe(true)
		expect('fast-entity.ts' in NODE_RUNTIME).toBe(false)
		const fast = readSimModule('fast-entity.ts')
		expect(fast).toMatch(/makeCapacityHooks\b/) // ports delegate, not inlined
		expect(fast).toMatch(/signerForSeed\b/)
		expect(importSpecifiers(fast)).toContain('../model.js') // the factory reads the whole graph at setup
	})

	// ── Self-tests: prove the extractor + allow-list on synthetic sources ───────────────────────────────────

	it('flags a node-runtime module that reaches the whole-graph Network', () => {
		const leak = "import type { Network } from '../model.js'\nexport const f = (n: Network) => n"
		expect(forbiddenNodeRuntimeImport(leak)).toEqual({
			spec: '../model.js',
			reason: "reaches the god-view: the whole-graph Network (the god's-eye tally graph)",
		})
	})

	it('flags a node-runtime module that reaches the oracle or the route stand-ins', () => {
		expect(forbiddenNodeRuntimeImport("import { Oracle } from '../oracle.js'")?.spec).toBe('../oracle.js')
		expect(forbiddenNodeRuntimeImport("import { reconstructRoute } from './route.js'")?.spec).toBe('./route.js')
	})

	it('flags an unlisted import the three named god-view specifiers would miss (positive allow-list)', () => {
		// Not a god-view name, but still outside the allow-list → still fails (this is why it is an allow-list).
		const sneaky = "import { buildGraphView } from '../graph-view.js'"
		expect(forbiddenNodeRuntimeImport(sneaky)).toEqual({
			spec: '../graph-view.js',
			reason: 'not in the node-runtime import allow-list (node-runtime code must read only node-local deps)',
		})
		// tallynet/testing is external but exports the whole-network InMemoryNetwork, so it is NOT allow-listed.
		expect(forbiddenNodeRuntimeImport("import { InMemoryNetwork } from 'tallynet/testing'")?.spec).toBe('tallynet/testing')
	})

	it('accepts a node-runtime module importing only tallynet, @noble, and node-runtime siblings', () => {
		const clean = [
			"import { MemberTypes } from 'tallynet'",
			"import { ed25519 } from '@noble/curves/ed25519.js'",
			"import type { LiftTerms } from './terms.js'",
			"import { selectPlan } from './plan-select.js'",
		].join('\n')
		expect(forbiddenNodeRuntimeImport(clean)).toBeNull()
	})

	it('extracts specifiers from import and export-from, single- and multi-line, ignoring prose from', () => {
		const source = [
			'// derived from (identitySeed, name), lifted out from that test — prose, not an import',
			"import { a } from 'tallynet'",
			'import {',
			'  b,',
			'  c,',
			"} from './terms.js'",
			"export * from './naming.js'",
		].join('\n')
		expect(importSpecifiers(source)).toEqual(['tallynet', './terms.js', './naming.js'])
	})
})

/**
 * The control tier (`src/world/`) is the {@link World} manager: it sequences the engine calls and adds no
 * node-local decision logic, so **every** world module is observer/setup (the same classification as the sim
 * tier's runners / observers). This is a separate basename-keyed map from the sim tier's — both tiers have an
 * `index.ts`, so one shared map would collide. The guard asserts the map partitions `src/world/` exactly (a new
 * world module fails the suite until it is consciously classified) and that the tier stays flat. The import
 * allow-list is NOT applied here: observer/setup code is unconstrained, and `src/world/` is auto-covered by the
 * recursive `no-node-globals` guard, so its platform-neutrality is enforced there.
 */
const WORLD_DIR = join(process.cwd(), 'src', 'world')

/** The **observer/setup** world modules: basename → why it is manager code (every world module is observer/setup). */
const WORLD_OBSERVER_SETUP: Record<string, string> = {
	'capability.ts': 'the capability gate: derives the capabilities a scenario / fault needs from plain scenario data and the entity\'s declared set, and builds the refusal message — a pre-run manager check, no node-runtime decision, no graph read',
	'command.ts': 'pure data types: the Command / CommandResult union and the Issuer tag — no logic, no graph read',
	'fault.ts': 'manager/setup fault installer: reads the whole Network at setup to resolve each link fault\'s incident links, then returns clock-gated node-local predicates (its runtime predicates never re-read the graph) — observer/setup',
	'plans.ts': "summarises a query's found plans (capacity / hops / voters) from the plan's own negotiated terms and folded members — a caller-choice helper, not a node-runtime decision",
	'state-query.ts': "the manager's readers over the shared tally store + the run metrics (the booker/projection view, end-of-run) — observer, not node runtime",
	'world.ts': 'the World manager: sequences buildSim / runQuery / runLiftForOutcome / bookCommittedLift, holds the whole network + oracle, and drives one attempt — observer/setup by construction',
	'index.ts': 'the barrel re-exporting the control tier',
}

/** Non-test `.ts` files directly under `src/world/`, as basenames. */
function worldSourceFiles(): string[] {
	return readdirSync(WORLD_DIR, { withFileTypes: true })
		.filter((entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts'))
		.map((entry) => entry.name)
		.sort()
}

/** Subdirectory names directly under `src/world/` (the maps assume a flat tier). */
function worldSubdirs(): string[] {
	return readdirSync(WORLD_DIR, { withFileTypes: true })
		.filter((entry) => entry.isDirectory())
		.map((entry) => entry.name)
		.sort()
}

describe('node isolation guard (src/world/)', () => {
	it('has world modules to scan', () => {
		expect(worldSourceFiles().length).toBeGreaterThan(0)
	})

	it('classifies every src/world module as observer/setup (completeness)', () => {
		const classified = new Set(Object.keys(WORLD_OBSERVER_SETUP))
		const onDisk = new Set(worldSourceFiles())
		// A new world module must be consciously classified; a stale list entry must name a real file.
		expect([...onDisk].filter((name) => !classified.has(name))).toEqual([])
		expect([...classified].filter((name) => !onDisk.has(name))).toEqual([])
	})

	it('scans a flat tier — a src/world subdirectory would escape the completeness check', () => {
		expect(worldSubdirs()).toEqual([])
	})
})
