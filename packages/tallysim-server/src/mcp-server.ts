/**
 * The MCP tool surface over a {@link WorldHost}: {@link buildMcpServer} registers **one tool per
 * {@link import('tallysim').Command}** on an {@link McpServer}, so an AI agent drives one running simulation
 * by tool calls (snake_case tool names → the camelCase command discriminants). The host owns the world, the
 * dispatch queue, and disk; this module is the thin translation from a validated tool call to a host call and
 * back to a JSON result. See `docs/design.md` § Control / the command set.
 *
 * ── Two conventions the whole surface follows ──────────────────────────────────────────────────────────────
 * - **Every tool tags the issuer `'agent'`.** The host never infers it; MCP is the agent transport (the
 *   websocket tags each browser connection its own per-connection viewer label onto the same host).
 * - **A command failure is a normal result, not a protocol error.** The handler returns the host's
 *   `{ ok:false, error }` payload as the tool result's JSON text; it never sets `isError`. The agent reads
 *   `ok`/`error` from the parsed payload and recovers. Only *schema-invalid* input is rejected (by the SDK, at
 *   the boundary, before the handler runs) — an in-range-but-doomed command (proceed-before-discover, a route
 *   that does not exist) comes back as `ok:false` so the agent learns the ordering/graph, not a thrown error.
 *
 * Input validation lives in `schemas.ts` (the shared zod pieces); each tool's own input **shape** is inline
 * here so the handler's `args` stay statically typed off that shape (no `any`).
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { GENERATOR_PARAMS, type Command, type CommandResult } from 'tallysim'
import { z } from 'zod'
import { budgetSchema, capacityDistributionSchema, conditionsSchema, faultKindSchema, faultTargetSchema, mediumSchema, searchSchema, serializedNetworkSchema } from './schemas.js'
import { serverVersion } from './versions.js'
import type { WorldHost } from './world-host.js'

/** Wrap a JSON-serialisable payload as a one-block text tool result (explicit return type so `type:'text'` stays literal). */
function jsonResult(payload: unknown): CallToolResult {
	return { content: [{ type: 'text', text: JSON.stringify(payload) }] }
}

/**
 * Render each generator's required `params` keys (with their constraint) from {@link GENERATOR_PARAMS} — the
 * generators' own source of truth — so the `generate` tool description can't drift from what the generators
 * actually validate.
 */
// NOTE: at 4 generators this renders to ~440 chars, fine for a tool description sent on every listing. If a
// future generator pushes this noticeably longer, consider trimming hints or a more compact format.
function generatorParamsDescription(): string {
	return Object.entries(GENERATOR_PARAMS)
		.map(([id, params]) => `${id} needs ${params.map((p) => `${p.name} (${p.hint})`).join(', ')}`)
		.join('; ')
}

/**
 * Dispatch `command`, then (unless `play` is explicitly `false`, or the command failed) a follow-up `run`
 * through the **same** host so both dispatch in `seq` order and a watching viewer sees the command's frame
 * then the events it just recorded. The returned result is the command's own payload with `run`'s cursor
 * merged in, so the agent still sees the command's own fields alongside where playback landed. Shared by
 * `discover`, `proceed`, `inject_fault` and `remove_fault` — each rebuilds or appends to the recorded trace
 * and leaves the cursor behind unless played.
 */
async function dispatchAndPlay(host: WorldHost, command: Command, play: boolean | undefined): Promise<CommandResult> {
	const result = await host.dispatch(command, 'agent')
	if (play === false || !result.ok) {
		return result
	}
	const ran = await host.dispatch({ cmd: 'run' }, 'agent')
	return { ...result, cursor: ran.cursor }
}

/**
 * Build the MCP server for one {@link WorldHost}: register the twelve tools of the command surface and return
 * the (not-yet-connected) {@link McpServer}. The caller connects it to a transport (`bin.ts` uses stdio; a
 * test uses an in-memory or spawned transport). `version` defaults to this package's own version.
 */
export function buildMcpServer(host: WorldHost, version: string = serverVersion()): McpServer {
	const server = new McpServer({ name: 'tallysim-server', version })

	// ── setup: install a network ────────────────────────────────────────────────────────────────────────────
	server.registerTool(
		'generate',
		{
			description:
				'Generate a network from a seeded generator and install it as the current world (discards any prior attempt). ' +
				`params are the generator's numeric structural knobs, all required, no defaults: ${generatorParamsDescription()}. ` +
				'capacity (the credit-limit/balance distribution) and seed are also required, with no default. ' +
'medium picks how the parties reach each other: "message" (the default) — TallyNet\'s request/response search and pushed settlement facts — or "record" — every search and lift step a record on a tally the two partners share, as Taleus runs a lift; search (record only) sets its ends ("payer", "both", "both+partners") and each party\'s spread. ' +
				'entity picks the participant: "fast" (the default) runs on both media; "real" (taleus-core\'s lift code over real-schema tallies) runs on the record medium only. The bad-actor faults (refuse, non-relay, silent, deadbeat) run on the record medium; on the message medium they are refused, and vote-void runs on neither. ' +
				'conditions (optional) imposes network conditions — latency distribution, dropFraction, sleepingFraction, lateFraction/lateLatencyMs — with conditionsSeed its dedicated replay seed; budget (optional) sets the discovery time budget (initialBudgetMs, perHopBudgetMs). Omit all three for an instant, reliable network.',
			inputSchema: {
				generator: z.string(),
				params: z.record(z.number()),
				capacity: capacityDistributionSchema,
				seed: z.number(),
				entity: z.enum(['real', 'fast']).optional(),
				conditions: conditionsSchema.optional(),
				conditionsSeed: z.number().optional(),
				budget: budgetSchema.optional(),
				medium: mediumSchema.optional(),
				search: searchSchema.optional(),
			},
		},
		async ({ generator, params, capacity, seed, entity, conditions, conditionsSeed, budget, medium, search }) =>
			jsonResult(await host.dispatch({ cmd: 'generate', generator, params, capacity, seed, entity, conditions, conditionsSeed, budget, medium, search }, 'agent')),
	)

	server.registerTool(
		'load',
		{
			description:
				'Install a pre-built network as the current world, from an inline serialised network OR a path to a serialised-network JSON file (confined to the server root). Pass exactly one of network / path. ' +
'medium picks how the parties reach each other: "message" (the default) — TallyNet\'s request/response search and pushed settlement facts — or "record" — every search and lift step a record on a tally the two partners share, as Taleus runs a lift; search (record only) sets its ends ("payer", "both", "both+partners") and each party\'s spread. ' +
				'entity picks the participant: "fast" (the default) runs on both media; "real" (taleus-core\'s lift code over real-schema tallies) runs on the record medium only. The bad-actor faults (refuse, non-relay, silent, deadbeat) run on the record medium; on the message medium they are refused, and vote-void runs on neither.',
			inputSchema: {
				network: serializedNetworkSchema.optional(),
				path: z.string().optional(),
				entity: z.enum(['real', 'fast']).optional(),
				medium: mediumSchema.optional(),
				search: searchSchema.optional(),
			},
		},
		async ({ network, path, entity, medium, search }) => jsonResult(await host.load({ network, path, entity, medium, search }, 'agent')),
	)

	// ── start one payment attempt ───────────────────────────────────────────────────────────────────────────
	server.registerTool(
		'start_payment',
		{
			description:
				'Start one payment attempt from entity `from` to entity `to` for `amount`, searching up to `depth` hops (discards any prior attempt). shape "circular" (default "linear") routes a self-payment as a ring back to the origin.',
			inputSchema: {
				from: z.number(),
				to: z.number(),
				amount: z.number(),
				depth: z.number(),
				shape: z.enum(['linear', 'circular']).optional(),
			},
		},
		async ({ from, to, amount, depth, shape }) => jsonResult(await host.dispatch({ cmd: 'startPayment', from, to, amount, depth, shape }, 'agent')),
	)

	server.registerTool(
		'discover',
		{
			description:
				'Run route discovery on the current payment attempt, recording its trace. Returns whether a route was found and how many plans. ' +
				'By default also plays the recorded trace to the end (so a watching viewer sees the search animate) — pass play:false to hold the cursor and step/run manually.',
			inputSchema: { play: z.boolean().optional() },
		},
		async ({ play }) => jsonResult(await dispatchAndPlay(host, { cmd: 'discover' }, play)),
	)

	server.registerTool(
		'list_plans',
		{ description: 'List the plans discovery found for the current attempt, each with its ordered link nonces (path), per-hop terms, capacity, hop count and voters, in discovery order.' },
		async () => jsonResult(await host.dispatch({ cmd: 'listPlans' }, 'agent')),
	)

	server.registerTool(
		'proceed',
		{
			description:
				'Settle a discovered plan, booking the commit into the ledgers. Omit planIndex to settle the policy default (the shortest plan); pass a planIndex (from list_plans) to settle a specific route. ' +
				'By default also plays the newly-recorded settlement events to the end (so a watching viewer sees them animate) — pass play:false to hold the cursor and step/run manually.',
			inputSchema: { planIndex: z.number().optional(), play: z.boolean().optional() },
		},
		async ({ planIndex, play }) => jsonResult(await dispatchAndPlay(host, { cmd: 'proceed', planIndex }, play)),
	)

	// ── read / replay ───────────────────────────────────────────────────────────────────────────────────────
	server.registerTool(
		'step',
		{
			description: 'Advance the recorded-trace playback cursor one event ("event") or one whole protocol phase ("phase"). Returns the cursor position and the events just crossed.',
			inputSchema: { by: z.enum(['event', 'phase']) },
		},
		async ({ by }) => jsonResult(await host.dispatch({ cmd: 'step', by }, 'agent')),
	)

	server.registerTool(
		'run',
		{ description: 'Advance the recorded-trace playback cursor to the end, returning every remaining event at once.' },
		async () => jsonResult(await host.dispatch({ cmd: 'run' }, 'agent')),
	)

	server.registerTool(
		'query',
		{
			description:
				'Read the current attempt\'s end-of-run state: "entity" (an entity\'s ledger view of its tallies — needs id), "tally" (a tally\'s balance + directed capacities — needs id), "payment" (the attempt\'s found/chosen/outcome status), "metrics" (per-query and per-lift metrics), or "network" (the installed network in its serialised form, absent before any generate/load).',
			inputSchema: {
				what: z.enum(['entity', 'tally', 'payment', 'metrics', 'network']),
				id: z.number().optional(),
			},
		},
		async ({ what, id }) => jsonResult(await host.dispatch({ cmd: 'query', what, id }, 'agent')),
	)

	server.registerTool(
		'save',
		{
			description:
				'Save the attempt\'s recorded trace and/or metrics to the server out dir. Returns a path reference per file, plus the file\'s inline content when it is small (<= 64 KiB) — a large trace is a path only.',
			inputSchema: { what: z.enum(['trace', 'metrics', 'both']) },
		},
		async ({ what }) => jsonResult(await host.save(what, 'agent')),
	)

	// ── faults ──────────────────────────────────────────────────────────────────────────────────────────────
	server.registerTool(
		'inject_fault',
		{
			description:
				'Inject a timed fault and re-run the current attempt with it active. target is an entity ({entity}) for most kinds or a tally ({tally}) for the *-link kinds. fromTime is a simulated time, or "atCursor" to resolve to the playback cursor\'s event time now. Returns the new fault\'s id. On the record medium refuse, non-relay, silent and deadbeat are the party\'s behaviour for the whole attempt (fromTime 0); on the message medium they are refused, and vote-void runs on neither. ' +
				'By default also plays the re-run\'s trace to the end (so a watching viewer sees it animate) — pass play:false to hold the cursor and step/run manually.',
			inputSchema: {
				target: faultTargetSchema,
				kind: faultKindSchema,
				fromTime: z.union([z.number(), z.literal('atCursor')]),
				play: z.boolean().optional(),
			},
		},
		async ({ target, kind, fromTime, play }) => jsonResult(await dispatchAndPlay(host, { cmd: 'injectFault', target, kind, fromTime }, play)),
	)

	server.registerTool(
		'remove_fault',
		{
			description:
				'Remove a previously-injected fault by its id and re-run the current attempt without it. ' +
				'By default also plays the re-run\'s trace to the end (so a watching viewer sees it animate) — pass play:false to hold the cursor and step/run manually.',
			inputSchema: { faultId: z.string(), play: z.boolean().optional() },
		},
		async ({ faultId, play }) => jsonResult(await dispatchAndPlay(host, { cmd: 'removeFault', faultId }, play)),
	)

	return server
}
