#!/usr/bin/env node
//
// Standing fast↔real entity cross-check EXPERIMENT (ticket 9.51-tallysim-entity-cross-check-experiment).
//
// The committed, regenerable counterpart to the jest test src/sim/entity-cross-check.test.ts. Both reuse the
// SAME shared comparison core (crossCheckScenario / diffCrossChecks from src/sim/entity-cross-check.ts) — this
// script does NOT re-implement the comparison. They differ only in WHERE they live and HOW FAR they reach:
// this is a committed artifact a human or CI can run to confirm, at a glance, that the fast stand-in still
// matches the real taleus-core engine on the networks the real engine can run.
//
// It runs the fast entity and the real entity over GENERATED line / ring / scale-free networks across several
// seeds and a few small-to-medium sizes the real engine comfortably handles, driving a COOPERATIVE payment
// sequence (a circular clearing lift first on the ring / scale-free shapes, then a seeded linear batch that
// depletes edges so later queries' discovery reads the projected, changed terms), and compares EVERY
// declared-scope metric of EVERY payment through the shared differ.
//
// It is a STANDING GUARD, not a report: on ANY disagreement it prints the first-differing payment (named by the
// differ) and exits non-zero; on full agreement it writes a byte-stable out/summary.json (deterministic
// pass/fail + per-shape/seed counts of payments checked / found / committed / voided — NO wall-clock) that a
// re-run reproduces byte-identically.
//
// Why both entities build the full consensus sim here: the fast entity is NOT discovery-only in a cross-check —
// it runs the real tallynet discovery + the cooperative sign-and-settle lift, and differs from the real entity
// only in the finalize (a balance decrement vs taleus-core's applyResolution). So any divergence this script
// names is a genuine fast-entity bug or an undeclared simplification; the capability-scope guard below pins that
// the scenarios only ever ask what the fast entity declares, so a disagreement is never an out-of-scope ask.
//
// The real and fast entities are NOT in the neutral barrel (it must stay free of taleus-core so the browser
// viewer can bundle it), so they are imported directly from the CLI-build outputs; everything else comes from
// the package barrel.
//
// Usage (after `yarn build` in packages/tallysim):
//   node experiments/entity-cross-check/entity-cross-check.mjs [--seeds 1,2,3]
//
// The real entity is for SMALL networks (spec.md § What is real): the committed set stays small enough to
// finish in ~1–2 min under Node's default heap. See README.md.

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { crossCheckScenario, drawPaymentQueries, FORMAT_VERSION, scaleFree } from '../../dist/index.js'
import { requiredCapabilities } from '../../dist/world/capability.js'
import { fastEntity } from '../../dist/sim/fast-entity.js'
import { realEntity } from '../../dist/sim/real-entity.js'
import { registerRealEntity } from '../../dist/sim/register-real.js'
import { SeededRandom } from 'tallynet/testing'

const HERE = dirname(fileURLToPath(import.meta.url))

// ── The committed scenario matrix (fixed so out/summary.json is byte-stable) ──────────────────────────────
const SEEDS = [1, 2, 3]
const LINE_SIZES = [5, 10] // small — line discovery is a long-path search over the whole chain
const RING_SIZES = [4, 8, 12]
const SF_SIZES = [30, 100, 300, 1000] // the real engine comfortably runs these; the FAST entity is for larger
const SF_EDGES = 2 // Barabási–Albert m=2 (mean degree ≈ 4): hubs, heavy-tailed — the real generator, not a toy
const BATCH = 8 // seeded linear payments per scenario, drawn from the workload stream

/** Build a bare Network from a tally list (a stub `meta`, exactly as the jest test's helper does). */
function network(entityCount, tallies) {
	return { entityCount, tallies, meta: { generator: 'test', params: {}, seed: 0, formatVersion: FORMAT_VERSION } }
}

/** A line `0 — 1 — … — (n-1)`, one tally per consecutive pair, symmetric credit limits. */
function lineNet(n, limit) {
	const tallies = []
	for (let i = 0; i + 1 < n; i++) {
		tallies.push({ stock: i, foil: i + 1, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/** A ring `0 — 1 — … — (n-1) — 0`, one tally per consecutive pair plus the closing edge; symmetric limits. */
function ringNet(n, limit) {
	const tallies = []
	for (let i = 0; i < n; i++) {
		tallies.push({ stock: i, foil: (i + 1) % n, balance: 0, stockCreditLimit: limit, foilCreditLimit: limit })
	}
	return network(n, tallies)
}

/** A scale-free (Barabási–Albert) network with constant symmetric credit limits (balances start square). */
function scaleFreeNet(entityCount, edgesPerNode, limit, seed) {
	return scaleFree({ entityCount, edgesPerNode, capacity: { kind: 'constant', limit }, seed })
}

/**
 * The cooperative scenario a cross-check run corresponds to — a consensus payment workload over `net`, no fault
 * knobs. Used ONLY to assert `requiredCapabilities(scenario) ⊆ fastEntity.capabilities`; the actual run is
 * driven by crossCheckScenario. Mirrors the jest test's `cooperativeScenario`.
 */
function cooperativeScenario(net, queries, conditions) {
	const scenario = {
		network: { materialized: net },
		workload: { kind: 'payment', queries: queries.length, amount: { dist: 'constant', params: { value: 1 } }, depth: 8, seed: 0 },
		consensus: { identitySeed: 7 },
	}
	if (conditions) {
		scenario.conditions = conditions
	}
	return scenario
}

/** Throw if a scenario asks for anything the fast entity does not declare (so a disagreement is never out-of-scope). */
function assertScopeWithinFast(label, net, queries, conditions) {
	const missing = [...requiredCapabilities(cooperativeScenario(net, queries, conditions))].filter((capability) => !fastEntity.capabilities.has(capability))
	if (missing.length > 0) {
		throw new Error(`${label}: scenario escapes the fast entity's declared scope (missing: ${missing.join(', ')}). The cross-check is cooperative-only — do not add a knob the fast entity refuses.`)
	}
}

/** Build the fixed scenario list for the given seeds. Each entry carries its display label, counts coordinates, the network, the query sequence and the CrossCheckOptions. */
function buildScenarios(seeds) {
	const scenarios = []
	// line — linear cooperative payments that deplete edges, yielding a mix of commits and depleted-edge refusals.
	for (const n of LINE_SIZES) {
		for (const seed of seeds) {
			const net = lineNet(n, 10)
			const queries = drawPaymentQueries({ kind: 'payment', queries: BATCH, amount: { dist: 'constant', params: { value: 4 } }, depth: n, seed }, net.entityCount, new SeededRandom(seed))
			scenarios.push({ label: `line n=${n} seed=${seed}`, shape: 'line', entityCount: n, seed, conditions: 'ideal', net, queries, options: {} })
		}
	}
	// ring — a circular clearing lift FIRST on fresh balances (buildCircularOutcome builds the cycle from
	// topology, not capacity, so it must precede any depletion), then a seeded linear batch that reroutes across
	// the two arcs as one depletes.
	for (const n of RING_SIZES) {
		for (const seed of seeds) {
			const net = ringNet(n, 10)
			const batch = drawPaymentQueries({ kind: 'payment', queries: BATCH, amount: { dist: 'constant', params: { value: 4 } }, depth: n, seed }, net.entityCount, new SeededRandom(seed))
			const queries = [{ from: 0, to: 0, amount: 2, depth: n }, ...batch]
			scenarios.push({ label: `ring n=${n} seed=${seed}`, shape: 'ring', entityCount: n, seed, conditions: 'ideal', net, queries, options: {} })
		}
	}
	// scale-free — a clearing lift at hub 0 first (fresh balances), then a seeded batch so hub edges see repeated
	// traffic and deplete (later queries' discovery then reads the projected, changed terms).
	// NOTE: at these sizes a BA(m=2) graph routes EVERY random pair, so scale-free payments are all-found here —
	// this proves metric agreement (route/path/messages/rounds/pruneReasons/timing/balances) at scale, but the
	// route-existence found↔not-found AGREEMENT at scale is NOT exercised (the line scenarios cover not-found;
	// random pairs spread load, so capacity rarely bottlenecks a whole route). If route-existence agreement at
	// scale ever needs its own coverage, add a directed-bottleneck scale-free scenario (repeated payments through
	// one low-capacity cut) rather than hoping random pairs deplete a route.
	for (const n of SF_SIZES) {
		for (const seed of seeds) {
			const net = scaleFreeNet(n, SF_EDGES, 8, seed)
			const batch = drawPaymentQueries({ kind: 'payment', queries: BATCH, amount: { dist: 'constant', params: { value: 3 } }, depth: 8, seed }, net.entityCount, new SeededRandom(seed))
			const queries = [{ from: 0, to: 0, amount: 2, depth: 8 }, ...batch]
			scenarios.push({ label: `scale-free n=${n} seed=${seed}`, shape: 'scale-free', entityCount: n, seed, conditions: 'ideal', net, queries, options: {} })
		}
	}
	// one raised-base-latency line — confirms the simulated discovery TIMING metrics (timeToFirstPlanMs /
	// timeToCompletionMs) track identically. A raised base latency does NOT trip the network-conditions
	// capability, so the scenario stays in the fast entity's declared scope.
	{
		const net = lineNet(5, 40)
		const queries = [{ from: 0, to: 4, amount: 6, depth: 5 }, { from: 0, to: 4, amount: 6, depth: 5 }]
		const options = { conditions: { latency: { kind: 'constant', value: 50 } }, conditionsSeed: 1 }
		scenarios.push({ label: 'line n=5 seed=1 latency=50', shape: 'line', entityCount: 5, seed: 1, conditions: 'latency=50', net, queries, options })
	}
	return scenarios
}

/** Count payments / found / committed / voided / pending over one entity's per-payment records (fast and real agree, so either serves). */
function tallyCounts(records) {
	return {
		payments: records.length,
		found: records.filter((payment) => payment.found).length,
		committed: records.filter((payment) => payment.outcome === 'commit').length,
		voided: records.filter((payment) => payment.outcome === 'void').length,
		pending: records.filter((payment) => payment.outcome === 'pending').length,
	}
}

function sumField(records, key) {
	return records.reduce((total, record) => total + record[key], 0)
}

/** Write the deterministic, byte-pinnable summary (counts only — no wall-clock, RSS or iteration order). */
function writeSummary(records) {
	const totals = {
		scenarios: records.length,
		payments: sumField(records, 'payments'),
		found: sumField(records, 'found'),
		committed: sumField(records, 'committed'),
		voided: sumField(records, 'voided'),
		pending: sumField(records, 'pending'),
	}
	const summary = {
		experiment: 'entity-cross-check',
		question: 'Do the fast stand-in entity and the real taleus-core engine give the SAME answers on every declared-scope metric of every cooperative payment, across line / ring / scale-free networks × seeds × small-to-medium sizes?',
		scope: 'cooperative only; requiredCapabilities(scenario) ⊆ fastEntity.capabilities for every scenario; compared via the shared crossCheckScenario / diffCrossChecks core (src/sim/entity-cross-check.ts) — the same comparison the jest test uses',
		allAgree: records.every((record) => record.agree),
		totals,
		scenarios: records,
	}
	const outDir = join(HERE, 'out')
	mkdirSync(outDir, { recursive: true })
	writeFileSync(join(outDir, 'summary.json'), `${JSON.stringify(summary, null, '\t')}\n`)
}

function parseSeeds(argv) {
	let seeds = SEEDS
	for (let i = 0; i < argv.length; i++) {
		if (argv[i] === '--seeds') {
			seeds = argv[++i].split(',').map((value) => Number.parseInt(value.trim(), 10))
		} else {
			throw new Error(`unknown arg: ${argv[i]}`)
		}
	}
	return seeds
}

async function main() {
	// Make `realEntity` resolvable by name, as a real host/CLI does at startup (we drive it directly here regardless).
	registerRealEntity()
	const seeds = parseSeeds(process.argv.slice(2))
	const scenarios = buildScenarios(seeds)
	console.log(`[entity-cross-check] ${scenarios.length} scenarios (line/ring/scale-free × seeds=${seeds.join(',')}); fast vs real, cooperative, comparing every declared-scope metric of every payment`)

	const records = []
	const failures = []
	for (const scenario of scenarios) {
		assertScopeWithinFast(scenario.label, scenario.net, scenario.queries, scenario.options.conditions)
		const started = performance.now()
		// eslint-disable-next-line no-await-in-loop
		const { fast, mismatch } = await crossCheckScenario(fastEntity, realEntity, scenario.net, scenario.queries, scenario.label, scenario.options)
		const elapsedMs = performance.now() - started
		const counts = tallyCounts(fast)
		if (mismatch) {
			failures.push(mismatch)
			console.log(`[entity-cross-check] ✗ ${scenario.label} (${counts.payments} payments, ${elapsedMs.toFixed(0)}ms) — DISAGREEMENT: ${mismatch}`)
		} else {
			console.log(`[entity-cross-check] ✓ ${scenario.label} (${counts.payments} payments, found=${counts.found} commit=${counts.committed} void=${counts.voided}, ${elapsedMs.toFixed(0)}ms)`)
		}
		records.push({ label: scenario.label, shape: scenario.shape, entityCount: scenario.entityCount, seed: scenario.seed, conditions: scenario.conditions, ...counts, agree: mismatch === null })
	}

	if (failures.length > 0) {
		console.error(`\n[entity-cross-check] FAILED — ${failures.length} scenario(s) disagree. The fast entity diverged from the real engine INSIDE its declared scope:`)
		for (const message of failures) {
			console.error(`  - ${message}`)
		}
		console.error('[entity-cross-check] Do NOT suppress this: a disagreement means the fast entity over-claims. Narrow its declared capability set and record exactly WHAT and WHY in docs/design.md § The entity interface → Standing cross-check (and add the case to the jest test), as the prereq describes — never loosen the comparison.')
		process.exitCode = 1
		return
	}

	writeSummary(records)
	console.log(`\n[entity-cross-check] all ${records.length} scenarios agree on every declared-scope metric of every payment.`)
	console.log(`[entity-cross-check] wrote ${join(HERE, 'out', 'summary.json')}`)
}

main().catch((err) => {
	console.error(err)
	process.exitCode = 1
})
