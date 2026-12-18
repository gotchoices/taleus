/**
 * The control tier: the platform-neutral {@link World} session object and its single {@link Command} vocabulary,
 * which every client (an agent over MCP, the CLI, the browser viewer) drives one running simulation through.
 * The World is a thin manager that sequences the existing `tallynet`/tallysim engine calls — it adds no lift /
 * tally / policy logic of its own. See `docs/design.md` § Control / the command set.
 *
 * - `command.ts` — the `Command` / `CommandResult` union + the `Issuer` tag (pure data types).
 * - `fault.ts` — the fault model: compile injected `Fault`s into the clock-gated link + behaviour wiring a build installs.
 * - `plans.ts` — summarise found plans (capacity / hops / voters) for a caller choosing which to settle.
 * - `state-query.ts` — the entity / tally / payment / metrics readers over the ledgers + metrics (end-of-run).
 * - `world.ts` — the `World` class: state, `dispatch`, the command log, and the recorded-trace cursor.
 */

export * from './command.js'
export * from './fault.js'
export * from './plans.js'
export * from './state-query.js'
export * from './world.js'
