/**
 * The rule sets the reference host runs: the three catalog designs that ship a settlement driver.
 * One call gives a host everything § 4 of the integration guide asks for — the CID→driver registry,
 * the resolver, and an acceptance policy that takes part under exactly these three and nothing else.
 */
import {
	MapDriverRegistry,
	catalogResolver,
	cidOf,
	defaultAcceptancePolicy,
	escalationLadderDriver,
	escalationLadderRuleSet,
	payeeDecidesDriver,
	payeeDecidesRuleSet,
	repairableReleaseDriver,
	repairableReleaseRuleSet,
	type AcceptancePolicy,
	type EscalationLadderOptions,
	type PayeeDecidesOptions,
	type RepairableReleaseOptions,
	type RuleSetResolver,
} from 'tallynet'

export interface DriverRuleSetCids {
	readonly payeeDecides: string
	readonly escalationLadder: string
	readonly repairableRelease: string
}

/** Per-driver options, e.g. a payee's vote policy for a scenario that must void or wait. */
export interface DriverRuleSetOptions<TTerms, TPayload> {
	readonly payeeDecides?: PayeeDecidesOptions<TTerms, TPayload>
	readonly escalationLadder?: EscalationLadderOptions<TTerms, TPayload>
	readonly repairableRelease?: RepairableReleaseOptions<TTerms, TPayload>
}

export interface DriverRuleSets<TTerms, TPayload> {
	readonly registry: MapDriverRegistry<TTerms, TPayload>
	readonly resolver: RuleSetResolver
	readonly cids: DriverRuleSetCids
	readonly acceptance: AcceptancePolicy
}

export function driverRuleSets<TTerms, TPayload>(options: DriverRuleSetOptions<TTerms, TPayload> = {}): DriverRuleSets<TTerms, TPayload> {
	const cids: DriverRuleSetCids = {
		payeeDecides: cidOf(payeeDecidesRuleSet),
		escalationLadder: cidOf(escalationLadderRuleSet),
		repairableRelease: cidOf(repairableReleaseRuleSet),
	}
	const registry = new MapDriverRegistry<TTerms, TPayload>()
	registry.register(cids.payeeDecides, payeeDecidesDriver(options.payeeDecides))
	registry.register(cids.escalationLadder, escalationLadderDriver(options.escalationLadder))
	registry.register(cids.repairableRelease, repairableReleaseDriver(options.repairableRelease))
	const resolver = catalogResolver()
	const acceptance = defaultAcceptancePolicy({ knownCids: Object.values(cids), resolver })
	return { registry, resolver, cids, acceptance }
}
