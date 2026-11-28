/**
 * The command vocabulary a {@link World} session speaks. Commands are **data** (JSON in, JSON out): a client
 * — an agent over MCP, the CLI, or the browser viewer — drives one running simulation by sending a
 * {@link Command} and reading back a {@link CommandResult}. Entities are addressed by integer id; nothing in a
 * command or result carries a Node global or a live object, so the whole surface is platform-neutral and
 * serialisable. See `docs/design.md` § Control / the command set.
 *
 * This module is pure types — the {@link World} (`world.ts`) interprets them. Each command is appended to the
 * World's command log with its {@link Issuer} and a strictly-increasing `seq`, and the matching
 * {@link CommandResult} carries exactly **one** typed payload field for the command that was dispatched (plus
 * the always-present `ok` / `seq` / `issuer` / `cmd`). The `step`/`run` cursor payload is a cursor over the
 * **recorded trace** — the ordered {@link TraceEvent} stream the World captured while running the attempt to
 * completion internally — not a paused clock (the whole simulator is deterministic, so a phase is run to the
 * end and its events are replayed by a presentation cursor).
 */

import type { TraceEvent } from 'tallynet'
import type { CapacityDistribution } from '../distributions.js'
import type { SerializedNetwork } from '../model.js'
import type { PlanSummary } from './plans.js'
import type { QueryAnswer } from './state-query.js'

/** Who issued a command. Core trusts the caller's tag; the host sets it per transport (it is never inferred). */
export type Issuer = 'agent' | 'cli' | 'viewer'

/**
 * The command set. Each variant is addressed by its `cmd` discriminant and carries only JSON-serialisable
 * data. The lifecycle of one payment attempt is `generate`/`load` → `startPayment` → `discover` → `listPlans`
 * → `proceed` → `query` / `step` / `run` / `save`.
 */
export type Command =
	// setup — a generator recipe, or an already-serialised network (path resolution is the host's job, 8.23).
	| { cmd: 'generate'; generator: string; params: Record<string, number>; capacity: CapacityDistribution; seed: number }
	| { cmd: 'load'; network: SerializedNetwork }
	// start one payment attempt (one at a time — a fresh startPayment/generate discards the prior attempt).
	| { cmd: 'startPayment'; from: number; to: number; amount: number; depth: number; shape?: 'linear' | 'circular' }
	| { cmd: 'discover' } // run route discovery on the current payment, recording the discovery trace.
	| { cmd: 'listPlans' } // the found plans, each with capacity, hop count, voters.
	| { cmd: 'proceed'; planIndex?: number } // settle the caller-chosen plan (omit ⇒ the policy's shortest pick).
	| { cmd: 'step'; by: 'event' | 'phase' } // advance the playback cursor over the recorded trace.
	| { cmd: 'run' } // advance the cursor to the end of the recorded trace.
	| { cmd: 'query'; what: 'entity' | 'tally' | 'payment' | 'metrics'; id?: number }
	| { cmd: 'save'; what: 'trace' | 'metrics' | 'both' } // returns the bytes; the host writes disk (8.23).

/**
 * The result of dispatching one {@link Command}. Flat and JSON-serialisable: the four header fields are always
 * present, `error` is present iff `!ok`, and **one** optional payload field is set — the one for the dispatched
 * `cmd`. A failing command sets `ok: false` + `error` and never throws across the command boundary.
 */
export interface CommandResult {
	/** Whether the command succeeded. A reachable failure (e.g. proceed-before-discover) is `false`, not a throw. */
	ok: boolean
	/** This command's position in the command log — strictly increasing from 0. */
	seq: number
	/** The caller's issuer tag, echoed back. */
	issuer: Issuer
	/** The dispatched command's discriminant. */
	cmd: Command['cmd']
	/** Present iff `!ok`: a plain-language reason. */
	error?: string
	/** `generate` / `load`: the materialised network's size. */
	setup?: { entityCount: number; tallyCount: number }
	/** `discover`: whether a route was found and how many plans. */
	discovered?: { found: boolean; planCount: number }
	/** `listPlans`: one summary per found plan, in discovery order. */
	plans?: PlanSummary[]
	/** `proceed`: the settled plan index and its outcome (`skipped` when there was no plan to settle). */
	settled?: { planIndex: number; outcome: 'commit' | 'void' | 'pending' | 'skipped' }
	/** `step` / `run`: the cursor position, the recorded-trace length, and the events just crossed. */
	cursor?: { position: number; total: number; crossed: TraceEvent[] }
	/** `query`: the typed answer (a union on the query's `what`). */
	answer?: QueryAnswer
	/** `save`: the requested bytes as strings (the host writes them to disk). */
	saved?: { trace?: string; metrics?: string }
}

/** One command-log entry: the issuer and command recorded at a `seq`. The command log is not the recorded trace. */
export interface CommandLogEntry {
	seq: number
	issuer: Issuer
	cmd: Command['cmd']
}
