/**
 * The shared zod schemas the MCP tool surface (`mcp-server.ts`) validates its tool inputs against. These
 * mirror the `tallysim` command types one-for-one — {@link import('tallysim').CapacityDistribution},
 * {@link import('tallysim').FaultTarget}/`FaultKind`, and {@link import('tallysim').SerializedNetwork} — so a
 * tool call's arguments are rejected at the protocol boundary (the MCP SDK runs these before the handler) and
 * every handler receives already-validated data. Each schema's inferred output type is structurally assignable
 * to the matching `tallysim` type, so the handlers can pass a parsed argument straight into a `Command` with no
 * cast (the type checker enforces the correspondence — change a `tallysim` type and these stop compiling).
 *
 * The SDK takes a **ZodRawShape** (a plain object of zod types) per tool, so a tool composes these schemas as
 * the *values* of its input shape (e.g. `{ capacity: capacityDistributionSchema, seed: z.number() }`); the
 * object schemas here are the reusable pieces, not whole tool shapes.
 */

import type { Command } from 'tallysim'
import { z } from 'zod'

/**
 * A capacity/balance distribution — the `generate` command's `capacity`. A discriminated union on `kind`,
 * matching {@link import('tallysim').CapacityDistribution}: `unlimited` (no params), `constant` (a fixed
 * `limit`, optional `balance`), `uniform` (`[min, max]`, optional `randomizeBalance`), and `lognormal`
 * (`mu`/`sigma`, optional `randomizeBalance`).
 */
export const capacityDistributionSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('unlimited') }),
	z.object({ kind: z.literal('constant'), limit: z.number(), balance: z.number().optional() }),
	z.object({ kind: z.literal('uniform'), min: z.number(), max: z.number(), randomizeBalance: z.boolean().optional() }),
	z.object({ kind: z.literal('lognormal'), mu: z.number(), sigma: z.number(), randomizeBalance: z.boolean().optional() }),
])

/**
 * A base per-link request-latency distribution — a discriminated union on `kind` matching
 * {@link import('tallysim').LatencyDistribution}: `constant` (a fixed `value`), `uniform` (`[min, max]`), and
 * `lognormal` (`mu`/`sigma`). The reusable piece `conditionsSchema` composes for its optional `latency`.
 */
export const latencyDistributionSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('constant'), value: z.number() }),
	z.object({ kind: z.literal('uniform'), min: z.number(), max: z.number() }),
	z.object({ kind: z.literal('lognormal'), mu: z.number(), sigma: z.number() }),
])

/**
 * The declarative network conditions a build command (`generate` / `load`) may carry — latency distribution,
 * dropped-message rate, sleeping (never-answering) nodes, answer-late nodes. Matches
 * {@link import('tallysim').ConditionsSpec}; every field is optional (an empty block is a perfect network).
 */
export const conditionsSchema = z.object({
	latency: latencyDistributionSchema.optional(),
	dropFraction: z.number().optional(),
	sleepingFraction: z.number().optional(),
	lateFraction: z.number().optional(),
	lateLatencyMs: z.number().optional(),
})

/**
 * The discovery time budget a build command may carry — mapped onto the originator options. Matches
 * `SimScenario.budget` / the core `Command`'s `budget` fragment; both fields optional.
 */
export const budgetSchema = z.object({
	initialBudgetMs: z.number().optional(),
	perHopBudgetMs: z.number().optional(),
})

/** A fault's target — an entity (by integer id) or a single tally (by index). Matches {@link import('tallysim').FaultTarget}. */
export const faultTargetSchema = z.union([z.object({ entity: z.number() }), z.object({ tally: z.number() })])

/** The injectable fault kinds. Matches {@link import('tallysim').FaultKind} (the two `*-link` kinds target a tally). */
export const faultKindSchema = z.enum(['offline', 'cut-link', 'slow', 'slow-link', 'refuse', 'non-relay', 'vote-void', 'silent', 'deadbeat'])

/** How the parties reach each other. Matches {@link import('tallysim').Medium}. */
export const mediumSchema = z.enum(['message', 'record'])

/** How a search runs on the record medium. Matches {@link import('tallysim').SearchScenario}. */
export const searchSchema = z.object({
	ends: z.enum(['payer', 'both', 'both+partners']).optional(),
	spread: z.object({ forward: z.number().optional(), reverse: z.number().optional() }).optional(),
})

/**
 * One on-disk tally in a serialised network: the two endpoints, the signed balance, and the two credit limits
 * where `null` is the `Infinity` (unlimited) sentinel JSON cannot carry. Matches
 * {@link import('tallysim').SerializedTally}.
 */
export const serializedTallySchema = z.object({
	stock: z.number(),
	foil: z.number(),
	balance: z.number(),
	stockCreditLimit: z.number().nullable(),
	foilCreditLimit: z.number().nullable(),
})

/** A serialised network's provenance block (which generator, params, seed, on-disk format version). */
export const networkMetaSchema = z.object({
	generator: z.string(),
	params: z.record(z.number()),
	seed: z.number(),
	formatVersion: z.number(),
})

/**
 * A whole serialised network — the `load` command's inline `network` input. Matches
 * {@link import('tallysim').SerializedNetwork}; the World's `networkFromSerialized` still checks the format
 * version, so a well-shaped but wrong-version network is a clean `ok:false`, not a schema rejection.
 */
export const serializedNetworkSchema = z.object({
	entityCount: z.number(),
	tallies: z.array(serializedTallySchema),
	meta: networkMetaSchema,
})

/**
 * The whole {@link import('tallysim').Command} union as a zod schema — the validator the websocket transport
 * (`ws-server.ts`) runs over a client's `command` frame, the direct analogue of the MCP tool-input shapes but
 * for one combined union (a browser sends a raw camelCase `Command`, not a per-tool call). A discriminated union
 * on `cmd`, one member per `Command` variant, reusing the object schemas above. A failed parse becomes an
 * `{ type: 'error' }` reply to the one offending client — never a thrown socket error, and the world and the
 * other clients are untouched.
 *
 * **The `load` variant is inline `network` only.** The core `Command`'s `load` carries a `SerializedNetwork`
 * and has no `path`, so a browser can never ask the server to read its disk (the host's `--root`-confined `path`
 * form is an MCP/host-side affordance, not part of the wire `Command`).
 *
 * {@link assertCommandAssignable} is the compile-time guard that this schema's inferred output stays structurally
 * assignable to `Command` with no cast — change a `Command` member and the build breaks here, exactly like the
 * MCP input shapes.
 */
export const commandSchema = z.discriminatedUnion('cmd', [
	z.object({ cmd: z.literal('generate'), generator: z.string(), params: z.record(z.number()), capacity: capacityDistributionSchema, seed: z.number(), entity: z.enum(['real', 'fast']).optional(), conditions: conditionsSchema.optional(), conditionsSeed: z.number().optional(), budget: budgetSchema.optional(), medium: mediumSchema.optional(), search: searchSchema.optional() }),
	z.object({ cmd: z.literal('load'), network: serializedNetworkSchema, entity: z.enum(['real', 'fast']).optional(), conditions: conditionsSchema.optional(), conditionsSeed: z.number().optional(), budget: budgetSchema.optional(), medium: mediumSchema.optional(), search: searchSchema.optional() }),
	z.object({ cmd: z.literal('startPayment'), from: z.number(), to: z.number(), amount: z.number(), depth: z.number(), shape: z.enum(['linear', 'circular']).optional() }),
	z.object({ cmd: z.literal('discover') }),
	z.object({ cmd: z.literal('listPlans') }),
	z.object({ cmd: z.literal('proceed'), planIndex: z.number().optional() }),
	z.object({ cmd: z.literal('step'), by: z.enum(['event', 'phase']) }),
	z.object({ cmd: z.literal('run') }),
	z.object({ cmd: z.literal('query'), what: z.enum(['entity', 'tally', 'payment', 'metrics', 'network']), id: z.number().optional() }),
	z.object({ cmd: z.literal('save'), what: z.enum(['trace', 'metrics', 'both']) }),
	z.object({ cmd: z.literal('injectFault'), target: faultTargetSchema, kind: faultKindSchema, fromTime: z.union([z.number(), z.literal('atCursor')]) }),
	z.object({ cmd: z.literal('removeFault'), faultId: z.string() }),
])

/** Compile-time only: `commandSchema`'s parsed output must be assignable to the core `Command` union, no cast. */
function assertCommandAssignable(parsed: z.infer<typeof commandSchema>): Command {
	return parsed
}
void assertCommandAssignable
