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
import type { GenerationReport } from '../population/generate.js'
import type { Population, Profile } from '../population/model.js'
import type { Medium, SearchScenario } from '../scenario.js'
import type { ConditionsSpec } from '../sim/conditions.js'
import type { PlanSummary } from './plans.js'
import type { PaymentAnswer, QueryAnswer } from './state-query.js'

/**
 * The network-conditions a build command (`generate` / `load`) may carry, as a shared fragment the three build
 * variants intersect so they stay DRY. Named and shaped **exactly** as the matching {@link import('../scenario.js').SimScenario}
 * fields, so the {@link import('./world.js').World} copies them straight across and a saved trace header
 * round-trips. Every field is optional; a build carrying **none** of them is byte-identical to the pre-conditions
 * behaviour — the World injects its one default base latency and nothing else (see `World.discover`).
 */
export interface BuildConditions {
	/**
	 * Network conditions — latency distribution, dropped-message rate, sleeping (never-answering) nodes, answer-late
	 * nodes. Omitted ⇒ the World's single default base latency (today's behaviour). A conditions block is used
	 * **verbatim**: the World does NOT merge the default base latency into one that omits `latency`.
	 */
	conditions?: ConditionsSpec
	/** The dedicated conditions-stream seed (independent of the network seed). Omitted ⇒ 0. */
	conditionsSeed?: number
	/** Discovery time budget, mapped onto the originator options. Omitted ⇒ no budget override. */
	budget?: { initialBudgetMs?: number; perHopBudgetMs?: number }
	/** How the parties reach each other (`SimScenario.medium`). Omitted ⇒ the message medium. */
	medium?: Medium
	/** How a search runs on the record medium (`SimScenario.search`); the record medium only. */
	search?: SearchScenario
}

/**
 * Who issued a command. Core trusts the caller's tag; the host sets it per transport (it is never inferred).
 *
 * The three transports are `'agent'` (MCP), `'cli'` (the startup setup / scripted runs) and `'viewer'` (a
 * websocket browser client). A browser client's tag is **per connection**: the first viewer keeps the bare
 * `'viewer'`, later ones get `` `viewer 2` ``, `` `viewer 3` ``, … (the `` `viewer ${number}` `` arm) — so two
 * browsers on one world can tell their own actions apart from each other's (`ws-server.ts` assigns the labels;
 * the viewer renders its own as "you" and every other verbatim). The core only ever **logs** the issuer — it
 * never branches on a specific value — so the per-viewer labels ride the same field with no core logic change.
 */
export type Issuer = 'agent' | 'cli' | 'viewer' | `viewer ${number}`

/**
 * How an injected fault misbehaves (see `docs/design.md` § Control — faults). Entity-targeted kinds take a
 * `{ entity }` target; the two link kinds (`cut-link`, `slow-link`) take a `{ tally }` target.
 *
 * - `offline`   — the entity's BOTH incident links drop from `fromTime` (a sleeping node).
 * - `cut-link`  — the one tally's link drops from `fromTime`.
 * - `slow`      — the entity's BOTH incident links carry a late latency from `fromTime`.
 * - `slow-link` — the one tally's link carries a late latency from `fromTime`.
 * - `refuse`    — the entity signs `NP` (no-promise) from `fromTime`, so the whole lift voids.
 * - `non-relay` — the entity promises, then drops every commit-phase record it would forward, from `fromTime`.
 * - `vote-void` — the entity (as a voter) casts `NC` (no-commit) from `fromTime`.
 * - `silent`    — the entity, once it has promised in a lift, takes no further step in it (the record medium only).
 * - `deadbeat`  — `silent` until the lift's code has expired, then it comes back (the record medium only).
 *
 * On the record medium the behaviour kinds (`refuse`, `non-relay`, `silent`, `deadbeat`) are the party's behaviour on
 * its tallies for the whole attempt (`fromTime: 0`), and `vote-void` has no form (`world/record-attempt.ts`).
 */
export type FaultKind = 'offline' | 'cut-link' | 'slow' | 'slow-link' | 'refuse' | 'non-relay' | 'vote-void' | 'silent' | 'deadbeat'

/** A fault's target: an entity (by integer id) or a single tally (by index). */
export type FaultTarget = { entity: number } | { tally: number }

/**
 * The command set. Each variant is addressed by its `cmd` discriminant and carries only JSON-serialisable
 * data. The lifecycle of one payment attempt is `generate`/`load` → `startPayment` → `discover` → `listPlans`
 * → `proceed` → `query` / `step` / `run` / `save`.
 */
export type Command =
	// setup — a generator recipe, a profile-aware population recipe, or an already-serialised network (path
	// resolution is the host's job, 8.23; a population recipe's filename → Population and profile-name → Profile
	// resolution is likewise the host's job, done before this command is built — see `tallysim-server`'s
	// `setup-file.ts`). The population variant carries the resolved `profiles` inline (keyed by name), so the core
	// needs no further disk access; it installs the plain `network` the profiled generator produces (the per-entity
	// property table rides alongside via `materializeProfiledNetwork`, read by the trading run, not this command).
	// `entity` names the participant implementation this setup runs on. The World runs the message medium, so only
	// `'fast'` runs here; `'real'` (taleus-core's lift code, which runs on the record medium only) is refused at setup,
	// and so are the bad-actor faults no message-medium entity declares. Omitted ⇒ the World's constructor default. It is pure setup state (not a network-generation input), so it rides the
	// setup command rather than `NetworkSource`, and is stamped into the saved trace header so a replay / Run-it-live
	// rebuilds the same kind. See `docs/spec.md` § Control and `sim/entity.ts` (`resolveEntity`).
	// The three build variants each carry the optional {@link BuildConditions} fragment (symmetric with `entity`,
	// which already rides all three), so a conditioned live run can be made to behave like a recorded sample run.
	| ({ cmd: 'generate'; generator: string; params: Record<string, number>; capacity: CapacityDistribution; seed: number; entity?: 'real' | 'fast' } & BuildConditions)
	| ({ cmd: 'generate'; population: Population; profiles: Record<string, Profile>; seed: number; entity?: 'real' | 'fast' } & BuildConditions)
	| ({ cmd: 'load'; network: SerializedNetwork; entity?: 'real' | 'fast' } & BuildConditions)
	// start one payment attempt (one at a time — a fresh startPayment/generate discards the prior attempt).
	| { cmd: 'startPayment'; from: number; to: number; amount: number; depth: number; shape?: 'linear' | 'circular' }
	| { cmd: 'discover' } // run route discovery on the current payment, recording the discovery trace.
	| { cmd: 'listPlans' } // the found plans, each with capacity, hop count, voters.
	| { cmd: 'proceed'; planIndex?: number } // settle the caller-chosen plan (omit ⇒ the policy's shortest pick).
	| { cmd: 'step'; by: 'event' | 'phase' } // advance the playback cursor over the recorded trace.
	| { cmd: 'run' } // advance the cursor to the end of the recorded trace.
	| { cmd: 'query'; what: 'entity' | 'tally' | 'payment' | 'metrics' | 'network'; id?: number }
	| { cmd: 'save'; what: 'trace' | 'metrics' | 'both' } // returns the bytes; the host writes disk (8.23).
	// Inject a timed fault (returns a `faultId`); `fromTime: 'atCursor'` resolves to the cursor event's time.
	| { cmd: 'injectFault'; target: FaultTarget; kind: FaultKind; fromTime: number | 'atCursor' }
	| { cmd: 'removeFault'; faultId: string } // remove a fault by its id and re-run the attempt without it.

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
	/**
	 * `generate` / `load`: the materialised network's size. For a **population** `generate`, it also carries the
	 * profiled generator's {@link GenerationReport} — the wiring shortfalls and flow-closure verdict — so a human
	 * sees "mix does not close: …" with the setup acknowledgement rather than silently. The other two setup forms
	 * (generator recipe, serialised `load`) carry no profiles, so `report` is absent for them.
	 */
	setup?: { entityCount: number; tallyCount: number; report?: GenerationReport }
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
	/** `injectFault`: the id assigned to the newly-injected fault (addressable by `removeFault`). */
	faultId?: string
}

/** One command-log entry: the issuer and command recorded at a `seq`. The command log is not the recorded trace. */
export interface CommandLogEntry {
	seq: number
	issuer: Issuer
	cmd: Command['cmd']
}

/**
 * One injected fault as a snapshot carries it — the JSON view a reader needs to label the attempt, without the
 * internal wiring. The World's live fault set resolves `'atCursor'` to a concrete `fromTime` at inject time, so
 * the number here is always concrete.
 */
export interface SnapshotFault {
	/** The fault's id (addressable by `removeFault`). */
	id: string
	/** What the fault targets — an entity by id, or a single tally by index. */
	target: FaultTarget
	/** How the fault misbehaves. */
	kind: FaultKind
	/** The simulated time (ms) the fault becomes active. */
	fromTime: number
}

/**
 * A read-only picture of the World's current state, flat and JSON-serialisable, produced by
 * {@link import('./world.js').World.snapshot} **without** touching the command log. It carries exactly what a
 * client attaching to a running session needs to render the current state directly, rather than replaying every
 * event from zero: the installed network (its serialised form, or absent before any `generate` / `load`), the
 * active injected faults, the current payment attempt's state (the same answer `query { what: 'payment' }`
 * returns), and the command log so far. A later live viewer transport hands this to a newly-attached client.
 */
export interface WorldSnapshot {
	/** The installed network in its serialised (JSON-safe) form, or `undefined` before any `generate` / `load`. */
	network?: SerializedNetwork
	/** The faults active on the current attempt, in insertion order (empty when none are injected). */
	faults: SnapshotFault[]
	/** The current payment attempt's found / chosen / outcome state (`active: false` before any `startPayment`). */
	payment: PaymentAnswer
	/** Every command dispatched so far, each with its issuer and `seq` — the command log, not the recorded trace. */
	log: CommandLogEntry[]
}
