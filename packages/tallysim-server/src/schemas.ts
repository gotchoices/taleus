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

/** A fault's target — an entity (by integer id) or a single tally (by index). Matches {@link import('tallysim').FaultTarget}. */
export const faultTargetSchema = z.union([z.object({ entity: z.number() }), z.object({ tally: z.number() })])

/** The seven injectable fault kinds. Matches {@link import('tallysim').FaultKind} (the two `*-link` kinds target a tally). */
export const faultKindSchema = z.enum(['offline', 'cut-link', 'slow', 'slow-link', 'refuse', 'non-relay', 'vote-void'])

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
