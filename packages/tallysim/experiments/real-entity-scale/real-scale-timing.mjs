#!/usr/bin/env node
//
// Real-entity full-payment scale/timing harness (ticket 9.441-tallysim-real-entity-scale).
//
// The SIBLING harness (../entity-scale/scale-timing.mjs) times the FAST entity's *discovery-only* cost
// (materializeNetwork → buildSimNetwork → drawPaymentQueries → runQuery). This one times the REAL
// (`taleus-core`-backed) entity's cost for a WHOLE payment — discover → drive the sign-and-settle lift →
// finalize the committed record onto the shared strands — because the real entity's extra cost over the fast
// entity is the per-committed-tally finalize (`RealStrand` + taleus-core's `applyResolution`) in booking, not
// discovery. It drives the SAME path `real-entity.test.ts`'s `runEntity` drives, from the package's own built
// output, so the numbers reflect what actually ships (not a bespoke re-implementation).
//
// The real entity is for SMALL networks (spec.md § What is real): one shared strand + a real finalize per tally
// is far heavier than the fast entity's balance decrement. This harness puts a number on that ceiling.
//
// Usage (after `yarn build` in packages/tallysim):
//   node experiments/real-entity-scale/real-scale-timing.mjs [--sizes 100,1000,10000] [--queries 20,20,20] \
//       [--edges-per-node 3] [--depth 6] [--amount 10] [--network-seed 1000] [--workload-seed 2000]
//
// `--sizes` and `--queries` are comma-separated and zipped by index (one query count per size); if `--queries`
// has fewer entries than `--sizes` the last value repeats. Prints one progress line per payment (so a long run
// never goes silent) and one summary-table row per size.
//
// The real entity is NODE-ONLY and not in the neutral barrel, so it is imported directly from the CLI-build
// outputs (dist/sim/real-entity.js, dist/sim/register-real.js); everything else comes from the package barrel.

import { performance } from 'node:perf_hooks'
import {
	bookCommittedLift,
	buildSimNetwork,
	drawPaymentQueries,
	materializeNetwork,
	runLiftForOutcome,
	runQuery,
} from '../../dist/index.js'
import { realEntity } from '../../dist/sim/real-entity.js'
import { registerRealEntity } from '../../dist/sim/register-real.js'
import { SeededRandom } from 'tallynet/testing'

/** @typedef {{ sizes: number[]; queries: number[]; edgesPerNode: number; depth: number; amount: number; networkSeed: number; workloadSeed: number }} Args */

/** @returns {Args} */
function parseArgs(argv) {
	const intList = (s) => s.split(',').map((x) => Number.parseInt(x.trim(), 10))
	let sizes = [100, 1_000, 10_000]
	let queries = [20, 20, 20]
	let edgesPerNode = 3
	let depth = 6
	let amount = 10
	let networkSeed = 1000
	let workloadSeed = 2000
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i]
		const next = () => argv[++i]
		switch (arg) {
			case '--sizes': {
				sizes = intList(next())
				break
			}
			case '--queries': {
				queries = intList(next())
				break
			}
			case '--edges-per-node': {
				edgesPerNode = Number.parseInt(next(), 10)
				break
			}
			case '--depth': {
				depth = Number.parseInt(next(), 10)
				break
			}
			case '--amount': {
				amount = Number.parseInt(next(), 10)
				break
			}
			case '--network-seed': {
				networkSeed = Number.parseInt(next(), 10)
				break
			}
			case '--workload-seed': {
				workloadSeed = Number.parseInt(next(), 10)
				break
			}
			default: {
				throw new Error(`unknown arg: ${arg}`)
			}
		}
	}
	if (queries.length < sizes.length) {
		const last = queries[queries.length - 1]
		while (queries.length < sizes.length) {
			queries.push(last)
		}
	}
	return { sizes, queries, edgesPerNode, depth, amount, networkSeed, workloadSeed }
}

function quantile(sorted, p) {
	if (sorted.length === 0) {
		return 0
	}
	const idx = p * (sorted.length - 1)
	const lo = Math.floor(idx)
	const hi = Math.ceil(idx)
	if (lo === hi) {
		return sorted[lo]
	}
	return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo)
}

function fmtMs(ms) {
	return ms.toFixed(1)
}

async function runSize(entityCount, queryCount, args) {
	console.log(`\n[real-entity-scale] N=${entityCount}: generating scale-free network (edgesPerNode=${args.edgesPerNode}, seed=${args.networkSeed}) ...`)
	const genStart = performance.now()
	const network = materializeNetwork(
		{ generator: 'scale-free', params: { entityCount, edgesPerNode: args.edgesPerNode }, capacity: { kind: 'unlimited' }, seed: args.networkSeed },
		0,
	)
	const genMs = performance.now() - genStart

	console.log(`[real-entity-scale] N=${entityCount}: built network with ${network.tallies.length} tallies in ${fmtMs(genMs)}ms; instantiating real entity + wiring consensus network ...`)
	const buildStart = performance.now()
	// The originator self-votes per payment (the voter-set-of-one default, folded by discovery) — exactly how the
	// sweep runner and real-entity.test.ts's `runEntity` wire it. `currentOrigin` is reassigned per payment and
	// `selfVotesFor` closes over it, so ONE instantiate + ONE persistent sim serve the whole batch (the shared
	// strands then deplete across payments, as a real sequential load would, instead of resetting each payment).
	let currentOrigin = -1
	const consensus = { identitySeed: 7, selfVotesFor: (id) => id === currentOrigin }
	const population = realEntity.instantiate({ network, consensus })
	const sim = buildSimNetwork(network, {}, 0, population.hooks, population.consensusPorts, () => {})
	const liftOptions = population.buildPayload ? { buildPayload: population.buildPayload } : {}
	const buildMs = performance.now() - buildStart

	const workloadRng = new SeededRandom(args.workloadSeed)
	const workload = { kind: 'payment', queries: queryCount, amount: { dist: 'constant', params: { value: args.amount } }, depth: args.depth, seed: args.workloadSeed }
	const drawn = drawPaymentQueries(workload, network.entityCount, workloadRng)

	console.log(`[real-entity-scale] N=${entityCount}: running ${drawn.length} FULL real-entity payments (discover → lift → finalize) at depth=${args.depth}, amount=${args.amount} ...`)
	const timingsMs = []
	let foundCount = 0
	let committedCount = 0
	let peakRssMb = 0
	// Phase batch totals, so run.log itself shows WHERE a payment's time goes (the point of this experiment:
	// discovery is shared with the fast entity; `finalize` is the real engine's distinctive per-tally cost).
	let discoverMs = 0
	let liftMs = 0
	let finalizeMs = 0
	const batchStart = performance.now()
	for (let i = 0; i < drawn.length; i++) {
		const query = drawn[i]
		currentOrigin = query.from
		const paymentStart = performance.now()
		const d0 = performance.now()
		// eslint-disable-next-line no-await-in-loop
		const outcome = await runQuery(sim, query)
		discoverMs += performance.now() - d0
		let found = outcome.found
		let committed = false
		if (found) {
			const l0 = performance.now()
			// eslint-disable-next-line no-await-in-loop
			const result = await runLiftForOutcome(sim, network, outcome, query, liftOptions)
			liftMs += performance.now() - l0
			if (result) {
				if (result.outcome === 'commit') {
					const f0 = performance.now()
					// eslint-disable-next-line no-await-in-loop
					await bookCommittedLift(sim, network, population.store, result)
					finalizeMs += performance.now() - f0
					committed = true
				}
			} else {
				found = false
			}
		}
		const elapsedMs = performance.now() - paymentStart
		timingsMs.push(elapsedMs)
		if (found) {
			foundCount++
		}
		if (committed) {
			committedCount++
		}
		const rssMb = process.memoryUsage().rss / 1_000_000
		peakRssMb = Math.max(peakRssMb, rssMb)
		console.log(`[real-entity-scale] N=${entityCount}: payment ${i + 1}/${drawn.length} ${fmtMs(elapsedMs)}ms found=${found} committed=${committed} rssMb=${rssMb.toFixed(1)}`)
	}
	const batchMs = performance.now() - batchStart
	console.log(
		`[real-entity-scale] N=${entityCount}: phase batch totals — discover=${fmtMs(discoverMs)}ms lift=${fmtMs(liftMs)}ms finalize=${fmtMs(finalizeMs)}ms` +
			` (finalize ≈ ${committedCount > 0 ? fmtMs(finalizeMs / committedCount) : '0.0'}ms/committed-payment — the real engine's distinctive cost over the fast store's decrement)`,
	)

	const sorted = [...timingsMs].sort((a, b) => a - b)
	const mean = timingsMs.reduce((a, b) => a + b, 0) / timingsMs.length

	return {
		entityCount,
		tallyCount: network.tallies.length,
		queryCount: drawn.length,
		foundCount,
		committedCount,
		genMs,
		buildMs,
		batchMs,
		discoverMs,
		liftMs,
		finalizeMs,
		meanPayMs: mean,
		p50PayMs: quantile(sorted, 0.5),
		p90PayMs: quantile(sorted, 0.9),
		minPayMs: sorted[0] ?? 0,
		maxPayMs: sorted[sorted.length - 1] ?? 0,
		peakRssMb,
	}
}

async function main() {
	// Make `realEntity` resolvable by name for any downstream path, and keep this harness symmetric with a real
	// host/CLI (which calls `registerRealEntity()` at startup). We drive `realEntity` directly here regardless.
	registerRealEntity()
	const args = parseArgs(process.argv.slice(2))
	console.log(`[real-entity-scale] sizes=${args.sizes.join(',')} queries=${args.queries.join(',')} edgesPerNode=${args.edgesPerNode} depth=${args.depth} capacity=unlimited`)

	const rows = []
	for (let i = 0; i < args.sizes.length; i++) {
		// eslint-disable-next-line no-await-in-loop
		const row = await runSize(args.sizes[i], args.queries[i], args)
		rows.push(row)
	}

	console.log('\n[real-entity-scale] summary:')
	console.log('entityCount\ttallyCount\tqueries\tfound\tcommitted\tgenMs\tbuildMs\tdiscoverMs\tliftMs\tfinalizeMs\tmeanPayMs\tp50PayMs\tp90PayMs\tminPayMs\tmaxPayMs\tbatchMs\tpeakRssMb')
	for (const r of rows) {
		console.log(
			[
				r.entityCount,
				r.tallyCount,
				r.queryCount,
				r.foundCount,
				r.committedCount,
				fmtMs(r.genMs),
				fmtMs(r.buildMs),
				fmtMs(r.discoverMs),
				fmtMs(r.liftMs),
				fmtMs(r.finalizeMs),
				fmtMs(r.meanPayMs),
				fmtMs(r.p50PayMs),
				fmtMs(r.p90PayMs),
				fmtMs(r.minPayMs),
				fmtMs(r.maxPayMs),
				fmtMs(r.batchMs),
				r.peakRssMb.toFixed(1),
			].join('\t'),
		)
	}
}

main().catch((err) => {
	console.error(err)
	process.exitCode = 1
})
