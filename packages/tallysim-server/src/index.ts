/**
 * TallySim Server: the Node host around the platform-neutral `tallysim` {@link World}. It holds one running
 * simulation and exposes the World command set as MCP tools over stdio, so an AI agent drives a network
 * generation, a payment, fault injection and state reads one tool call at a time. This package owns disk and
 * transport; the simulation logic lives in `tallysim`. See `README.md` and `docs/design.md` § Control.
 *
 * The executable is `bin.ts` (the `tallysim-server` command); this barrel is the library surface — the host,
 * the tool-server builder, the CLI-arg parser, and the disk/dispatch/version plumbing — for tests and for the
 * 8.24 websocket transport, which drives the **same** {@link WorldHost} + {@link DispatchQueue}.
 */

export * from './world-host.js'
export * from './mcp-server.js'
export * from './ws-server.js'
export * from './cli-args.js'
export * from './dispatch-queue.js'
export * from './paths.js'
export * from './versions.js'
export * from './schemas.js'
export * from './setup-file.js'
