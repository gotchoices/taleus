/**
 * TallyNet: the lift protocol library for Taleus — route discovery across the tally graph and
 * atomic promise/commit of a lift across many tally strands. A port of ChipNet. See docs/design.md.
 *
 * This barrel ships the shared building blocks — the crypto ports, self-expiring session codes, edge
 * nonces, the canonical digest, step sequencing, and the rule engine — plus the route-discovery engine
 * (`discovery/`), the rule-set layer (`ruleset/`), the fact-driven settlement node (`settlement/`) and
 * the legacy voter-majority consensus engine (`consensus/`, its entry points marked `@deprecated`).
 *
 * Three package entries: `tallynet` (this barrel) is the production surface a host runs;
 * `tallynet/ruleset` is the rule-set layer alone (also re-exported here); `tallynet/testing` holds
 * everything in-memory, virtual, seeded or golden -- the `Memory*` stores included, which never ship here.
 * See docs/integration.md § What to import.
 */

export * from './clock.js'
export * from './trace.js'
export * from './crypto.js'
export * from './session-code.js'
export * from './nonce.js'
export * from './digest.js'
export * from './sequencing.js'
export * from './rule.js'
export * from './ruleset/index.js'
export * from './discovery/index.js'
export * from './consensus/index.js'
export * from './settlement/index.js'
export * from './terms/index.js'
