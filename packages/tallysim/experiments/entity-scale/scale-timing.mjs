#!/usr/bin/env node
//
// Discovery-only scale/timing harness (ticket 9.31-tallysim-fast-entity-scale).
//
// Measures how large a tally network the discovery-only simulation sustains, and how long one
// payment-discovery query takes at each size, running the SAME discovery path an experiment or the
// viewer would (materializeNetwork → buildSimNetwork → drawPaymentQueries → runQuery), from the
// package's own built output (so it reflects what actually ships, not a bespoke re-implementation).
//
// Usage (after `yarn build` in packages/tallysim):
//   node experiments/entity-scale/scale-timing.mjs [--sizes 10000,50000] [--queries 20,12] \
//       [--edges-per-node 3] [--depth 6] [--amount 10] [--network-seed 1000] [--workload-seed 2000]
//
// `--sizes` and `--queries` are comma-separated and zipped by index (one query count per size); if
// `--queries` has fewer entries than `--sizes` the last value repeats. Prints one progress line per
// query (so a long run never goes silent) and one summary table row per size.
//
// The 50,000-entity size needs a raised V8 heap — the default limit OOMs partway through its batch (see
// ../README.md and docs/design.md § scale). Run it with e.g. `NODE_OPTIONS=--max-old-space-size=12288`.

import { performance } from 'node:perf_hooks'
import { buildSimNetwork, drawPaymentQueries, materializeNetwork, runQuery } from '../../dist/index.js'
import { SeededRandom } from 'tallynet/testing'

/** @typedef {{ sizes: number[]; queries: number[]; edgesPerNode: number; depth: number; amount: number; networkSeed: number; workloadSeed: number }} Args */

/** @returns {Args} */
function parseArgs(argv) {
	const intList = (s) => s.split(',').map((x) => Number.parseInt(x.trim(), 10))
	let sizes = [10_000, 50_000]
	let queries = [20, 12]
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
	console.log(`\n[entity-scale] N=${entityCount}: generating scale-free network (edgesPerNode=${args.edgesPerNode}, seed=${args.networkSeed}) ...`)
	const genStart = performance.now()
	const network = materializeNetwork(
		{ generator: 'scale-free', params: { entityCount, edgesPerNode: args.edgesPerNode }, capacity: { kind: 'unlimited' }, seed: args.networkSeed },
		0,
	)
	const genMs = performance.now() - genStart

	console.log(`[entity-scale] N=${entityCount}: built network with ${network.tallies.length} tallies in ${fmtMs(genMs)}ms; wiring discovery network ...`)
	const buildStart = performance.now()
	const sim = buildSimNetwork(network, {}, 0)
	const buildMs = performance.now() - buildStart

	const workloadRng = new SeededRandom(args.workloadSeed)
	const workload = { kind: 'payment', queries: queryCount, amount: { dist: 'constant', params: { value: args.amount } }, depth: args.depth, seed: args.workloadSeed }
	const queries = drawPaymentQueries(workload, network.entityCount, workloadRng)

	console.log(`[entity-scale] N=${entityCount}: running ${queries.length} discovery-only payment queries at depth=${args.depth}, amount=${args.amount} ...`)
	const timingsMs = []
	let foundCount = 0
	const batchStart = performance.now()
	for (let i = 0; i < queries.length; i++) {
		const query = queries[i]
		const queryStart = performance.now()
		// eslint-disable-next-line no-await-in-loop
		const outcome = await runQuery(sim, query)
		const elapsedMs = performance.now() - queryStart
		timingsMs.push(elapsedMs)
		if (outcome.found) {
			foundCount++
		}
		const rssMb = process.memoryUsage().rss / 1_000_000
		console.log(`[entity-scale] N=${entityCount}: query ${i + 1}/${queries.length} ${fmtMs(elapsedMs)}ms found=${outcome.found} rssMb=${rssMb.toFixed(1)}`)
	}
	const batchMs = performance.now() - batchStart

	const sorted = [...timingsMs].sort((a, b) => a - b)
	const mean = timingsMs.reduce((a, b) => a + b, 0) / timingsMs.length
	const memRssMb = process.memoryUsage().rss / 1_000_000

	return {
		entityCount,
		tallyCount: network.tallies.length,
		queryCount: queries.length,
		foundCount,
		genMs,
		buildMs,
		batchMs,
		meanQueryMs: mean,
		p50QueryMs: quantile(sorted, 0.5),
		p90QueryMs: quantile(sorted, 0.9),
		minQueryMs: sorted[0] ?? 0,
		maxQueryMs: sorted[sorted.length - 1] ?? 0,
		memRssMb,
	}
}

async function main() {
	const args = parseArgs(process.argv.slice(2))
	console.log(`[entity-scale] sizes=${args.sizes.join(',')} queries=${args.queries.join(',')} edgesPerNode=${args.edgesPerNode} depth=${args.depth}`)

	const rows = []
	for (let i = 0; i < args.sizes.length; i++) {
		// eslint-disable-next-line no-await-in-loop
		const row = await runSize(args.sizes[i], args.queries[i], args)
		rows.push(row)
	}

	console.log('\n[entity-scale] summary:')
	console.log('entityCount\ttallyCount\tqueries\tfound\tgenMs\tbuildMs\tmeanQueryMs\tp50QueryMs\tp90QueryMs\tminQueryMs\tmaxQueryMs\tbatchMs\trssMb')
	for (const r of rows) {
		console.log(
			[
				r.entityCount,
				r.tallyCount,
				r.queryCount,
				r.foundCount,
				fmtMs(r.genMs),
				fmtMs(r.buildMs),
				fmtMs(r.meanQueryMs),
				fmtMs(r.p50QueryMs),
				fmtMs(r.p90QueryMs),
				fmtMs(r.minQueryMs),
				fmtMs(r.maxQueryMs),
				fmtMs(r.batchMs),
				r.memRssMb.toFixed(1),
			].join('\t'),
		)
	}
}

main().catch((err) => {
	console.error(err)
	process.exitCode = 1
})
