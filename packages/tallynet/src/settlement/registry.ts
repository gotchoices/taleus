/**
 * The CID→driver registry: how a settlement node finds the {@link Driver} for the rule set a lift
 * runs under (`record.ruleSet`, a content hash — `docs/lift-rules.md` § How a node decides to take
 * part). The lookup happens at proposal time; `undefined` is the **clean refusal**: the node signs
 * nothing, holds no value, and does not stall a peer that does have the driver — it still merges and
 * relays facts (see `./node.ts` ingest, and the `driver-missing` trace event).
 *
 * Which CIDs a host is *willing* to take part in — its acceptance list, and its relation to
 * `taleus-core`'s `defaultLiftRuleSetPolicy` — is host policy layered ABOVE this registry (the
 * sibling plan ticket 13.861 names it). The registry only answers "do we have code for this rule
 * set?"; a host may hold a driver yet still refuse the lift on policy, and the refusal path is the
 * same either way: no signature, no held value, facts still relayed.
 */

import type { Driver } from './driver.js'

/** A node's view of which rule sets it can actively settle. Pure lookup: no IO, no side effects. */
export interface DriverRegistry<TTerms, TPayload> {
	/** The driver for the rule set named by this CID, or `undefined` → the clean-refusal path. */
	get(ruleSetCid: string): Driver<TTerms, TPayload> | undefined
}

/** Reference `Map`-backed {@link DriverRegistry}; hosts register each driver under its rule set's CID. */
export class MapDriverRegistry<TTerms, TPayload> implements DriverRegistry<TTerms, TPayload> {
	private readonly drivers = new Map<string, Driver<TTerms, TPayload>>()

	/** Register `driver` for the rule set whose CID is `ruleSetCid` (replaces any prior entry). */
	register(ruleSetCid: string, driver: Driver<TTerms, TPayload>): void {
		this.drivers.set(ruleSetCid, driver)
	}

	get(ruleSetCid: string): Driver<TTerms, TPayload> | undefined {
		return this.drivers.get(ruleSetCid)
	}
}
