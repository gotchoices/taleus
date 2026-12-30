/**
 * The capability-gate tests: the scenario→capability mapping ({@link requiredCapabilityReasons} /
 * {@link requiredCapabilities}), the fault→capability mapping ({@link capabilitiesForFaults}), the gap logic
 * ({@link missingCapabilities}), and the human-facing refusal ({@link capabilityRefusal} /
 * {@link assertScenarioRunnable}).
 *
 * Refusal is exercised against a **synthetic narrow stub** entity declaring only `{route-existence, capacity}`,
 * so it is covered independently of what the fast entity happens to declare. A separate group of tests pins the
 * real fast entity's behaviour: it accepts a cooperative consensus + conditions scenario (its declared scope) and
 * refuses the scenarios it cannot answer — `trading`/`deadbeat` (no scenario knob today), `bad-actors` (hostile
 * resource ports) and `voter-nomination` (nominated / non-default voter policy) — matching the spec's "declares
 * which questions it can answer and refuses a scenario that needs more".
 */

import type { EntityCapability, SimEntity } from '../sim/entity.js'
import { fastEntity } from '../sim/fast-entity.js'
import type { NetworkSource, SimScenario } from '../scenario.js'
import type { FaultKind } from './command.js'
import {
	type RequiredCapability,
	assertScenarioRunnable,
	capabilitiesForFaults,
	capabilityRefusal,
	missingCapabilities,
	requiredCapabilities,
	requiredCapabilityReasons,
	scenarioRefusal,
} from './capability.js'

/** A cheap valid network source (never materialised by the gate — it reads only workload/conditions/consensus). */
const NETWORK: NetworkSource = { generator: 'ring', params: { entityCount: 4 }, capacity: { kind: 'constant', limit: 100 }, seed: 1 }

/** A minimal payment scenario; `overrides` layer on the conditions / consensus / workload-metrics knobs. */
function scenario(overrides: Partial<SimScenario> = {}): SimScenario {
	return {
		network: NETWORK,
		workload: { kind: 'payment', queries: 4, amount: { dist: 'constant', params: { value: 1 } }, depth: 4, seed: 1 },
		...overrides,
	}
}

/** A synthetic entity declaring only the always-required capabilities (on the message medium) — for the refusal path. */
const narrow: SimEntity = {
	name: 'narrow',
	capabilities: new Set<EntityCapability>(['route-existence', 'capacity', 'message-medium']),
	instantiate() {
		throw new Error('stub entity: instantiate() must never be reached (the gate refuses before any build)')
	},
}

describe('requiredCapabilities — the scenario → capability mapping', () => {
	it('a discovery-only scenario needs exactly route-existence + capacity on its medium (NOT consensus-commit)', () => {
		expect(requiredCapabilities(scenario())).toEqual(new Set<EntityCapability>(['route-existence', 'capacity', 'message-medium']))
		expect(requiredCapabilities(scenario({ medium: 'record' }))).toEqual(new Set<EntityCapability>(['route-existence', 'capacity', 'record-medium']))
	})

	it('a consensus block (even empty) adds consensus-commit', () => {
		expect(requiredCapabilities(scenario({ consensus: {} }))).toEqual(
			new Set<EntityCapability>(['route-existence', 'capacity', 'message-medium', 'consensus-commit']),
		)
	})

	it('the settlement path needs settlement instead of consensus-commit, and the fast entity has it', () => {
		const s = scenario({ consensus: { path: 'settlement', ruleSet: { name: 'payee-decides' } } })
		expect(requiredCapabilityReasons(s)).toEqual<RequiredCapability[]>([
			{ capability: 'route-existence', knob: 'workload' },
			{ capability: 'capacity', knob: 'workload' },
			{ capability: 'message-medium', knob: 'medium' },
			{ capability: 'settlement', knob: 'consensus.path' },
		])
		expect(missingCapabilities(fastEntity, requiredCapabilityReasons(s))).toEqual([])
	})

	it('opt-in discovery metrics add discovery-reach / discovery-cost', () => {
		const s = scenario({
			workload: { kind: 'payment', queries: 4, amount: { dist: 'constant', params: { value: 1 } }, depth: 4, seed: 1, metrics: ['discovery-reach', 'discovery-cost'] },
		})
		expect(requiredCapabilities(s)).toEqual(
			new Set<EntityCapability>(['route-existence', 'capacity', 'discovery-reach', 'discovery-cost', 'message-medium']),
		)
	})

	it.each(['sleepingFraction', 'lateFraction', 'dropFraction'] as const)(
		'conditions.%s > 0 adds network-conditions',
		(knob) => {
			expect(requiredCapabilities(scenario({ conditions: { [knob]: 0.5 } }))).toContain('network-conditions')
		},
	)

	it('base conditions.latency alone does NOT add network-conditions', () => {
		const s = scenario({ conditions: { latency: { kind: 'constant', value: 50 } } })
		expect(requiredCapabilities(s).has('network-conditions')).toBe(false)
	})

	it.each(['refuserFraction', 'nonRelayerFraction', 'silentAfterPromiseFraction', 'stackedVoters'] as const)(
		'consensus.%s > 0 adds bad-actors',
		(knob) => {
			const s = scenario({ consensus: { [knob]: knob === 'stackedVoters' ? 2 : 0.3 } })
			expect(requiredCapabilities(s)).toContain('bad-actors')
		},
	)

	it('consensus.deadbeatFraction > 0 adds deadbeat, NOT bad-actors', () => {
		const s = scenario({ consensus: { deadbeatFraction: 0.3 } })
		expect(requiredCapabilities(s)).toContain('deadbeat')
		expect(requiredCapabilities(s).has('bad-actors')).toBe(false)
	})

	it('consensus.deadbeatFraction 0 / absent does not add deadbeat', () => {
		expect(requiredCapabilities(scenario({ consensus: { deadbeatFraction: 0 } })).has('deadbeat')).toBe(false)
		expect(requiredCapabilities(scenario({ consensus: {} })).has('deadbeat')).toBe(false)
	})

	it('tags the deadbeat capability with consensus.deadbeatFraction', () => {
		const reasons = requiredCapabilityReasons(scenario({ consensus: { deadbeatFraction: 0.3 } }))
		expect(reasons).toContainEqual<RequiredCapability>({ capability: 'deadbeat', knob: 'consensus.deadbeatFraction' })
	})

	it('consensus.voterNomination = well-known adds voter-nomination (but self does not)', () => {
		expect(requiredCapabilities(scenario({ consensus: { voterNomination: 'well-known' } }))).toContain('voter-nomination')
		expect(requiredCapabilities(scenario({ consensus: { voterNomination: 'self' } })).has('voter-nomination')).toBe(false)
	})

	it('a non-default consensusMethod adds voter-nomination', () => {
		const s = scenario({ consensus: { consensusMethod: { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3 } } })
		expect(requiredCapabilities(s)).toContain('voter-nomination')
	})

	it('a scenario exercising several knobs is the union of their capabilities', () => {
		const s = scenario({
			conditions: { sleepingFraction: 0.1 },
			consensus: { refuserFraction: 0.2 },
		})
		expect(requiredCapabilities(s)).toEqual(
			new Set<EntityCapability>(['route-existence', 'capacity', 'message-medium', 'consensus-commit', 'network-conditions', 'bad-actors']),
		)
	})

	it('tags each required capability with the knob that needed it', () => {
		const reasons = requiredCapabilityReasons(scenario({ conditions: { dropFraction: 0.5 } }))
		expect(reasons).toContainEqual<RequiredCapability>({ capability: 'network-conditions', knob: 'conditions.dropFraction' })
		expect(reasons).toContainEqual<RequiredCapability>({ capability: 'route-existence', knob: 'workload' })
	})
})

describe('missingCapabilities + capabilityRefusal — the gap logic and message (narrow stub)', () => {
	it('a consensus scenario is missing consensus-commit; the message names entity, capability AND knob', () => {
		const missing = missingCapabilities(narrow, requiredCapabilityReasons(scenario({ consensus: {} })))
		expect(missing.map((m) => m.capability)).toEqual(['consensus-commit'])
		const message = capabilityRefusal(narrow.name, missing)
		expect(message).toContain('narrow')
		expect(message).toContain('consensus-commit')
		expect(message).toContain('consensus')
	})

	it('a conditions scenario is missing network-conditions', () => {
		const missing = missingCapabilities(narrow, requiredCapabilityReasons(scenario({ conditions: { sleepingFraction: 0.5 } })))
		expect(missing.map((m) => m.capability)).toEqual(['network-conditions'])
		expect(capabilityRefusal(narrow.name, missing)).toContain('conditions.sleepingFraction')
	})

	it('a refuser scenario is missing bad-actors', () => {
		const missing = missingCapabilities(narrow, requiredCapabilityReasons(scenario({ consensus: { refuserFraction: 0.3 } })))
		expect(missing.map((m) => m.capability)).toContain('bad-actors')
		expect(capabilityRefusal(narrow.name, missing)).toContain('consensus.refuserFraction')
	})

	it('a voter-nomination scenario is missing voter-nomination; the message names the knob', () => {
		const missing = missingCapabilities(narrow, requiredCapabilityReasons(scenario({ consensus: { voterNomination: 'well-known' } })))
		expect(missing.map((m) => m.capability)).toContain('voter-nomination')
		expect(capabilityRefusal(narrow.name, missing)).toContain('consensus.voterNomination')
	})

	it('reports ALL missing capabilities (not just the first) when a scenario needs several', () => {
		const s = scenario({ conditions: { sleepingFraction: 0.1 }, consensus: { refuserFraction: 0.2 } })
		const missing = missingCapabilities(narrow, requiredCapabilityReasons(s))
		const caps = new Set(missing.map((m) => m.capability))
		expect(caps).toEqual(new Set<EntityCapability>(['consensus-commit', 'network-conditions', 'bad-actors']))
		const message = capabilityRefusal(narrow.name, missing) ?? ''
		expect(message).toContain('consensus-commit')
		expect(message).toContain('network-conditions')
		expect(message).toContain('bad-actors')
	})

	it('groups repeated knobs under one capability clause', () => {
		// Two bad-actor knobs → the message lists both under a single "bad-actors" clause.
		const s = scenario({ consensus: { refuserFraction: 0.1, nonRelayerFraction: 0.1 } })
		const missing = missingCapabilities(narrow, requiredCapabilityReasons(s))
		const message = capabilityRefusal(narrow.name, missing) ?? ''
		expect(message).toContain('consensus.refuserFraction')
		expect(message).toContain('consensus.nonRelayerFraction')
		// "bad-actors" names the capability once, even with two knobs requiring it.
		expect(message.match(/"bad-actors"/g)?.length).toBe(1)
	})

	it('an entity that satisfies every reason yields no refusal', () => {
		expect(capabilityRefusal(narrow.name, missingCapabilities(narrow, requiredCapabilityReasons(scenario())))).toBeUndefined()
	})

	it('assertScenarioRunnable throws the refusal message for an out-of-scope scenario', () => {
		expect(() => assertScenarioRunnable(narrow, scenario({ consensus: {} }))).toThrow(/narrow.*consensus-commit/s)
	})

	it('assertScenarioRunnable is a no-op for an in-scope scenario', () => {
		expect(() => assertScenarioRunnable(narrow, scenario())).not.toThrow()
	})

	it('assertScenarioRunnable honours extra reasons (e.g. a World fault)', () => {
		const extra = capabilitiesForFaults([{ kind: 'refuse' }])
		expect(() => assertScenarioRunnable(narrow, scenario(), extra)).toThrow(/bad-actors/)
	})

	it('scenarioRefusal (the non-throwing World path) folds scenario + fault reasons into one message', () => {
		// The exact composition World uses: an in-scope scenario plus a bad-actor fault → one refusal for the stub.
		const refusal = scenarioRefusal(narrow, scenario(), capabilitiesForFaults([{ kind: 'offline' }]))
		expect(refusal).toContain('narrow')
		expect(refusal).toContain('network-conditions')
		expect(refusal).toContain('offline fault')
		// Runnable (no extra reasons) → undefined, so World's `fail(...)` branch is skipped.
		expect(scenarioRefusal(narrow, scenario())).toBeUndefined()
	})
})

describe('capabilitiesForFaults — the fault → capability mapping', () => {
	it.each<[FaultKind, EntityCapability]>([
		['refuse', 'bad-actors'],
		['vote-void', 'bad-actors'],
		['non-relay', 'bad-actors'],
		['offline', 'network-conditions'],
		['slow', 'network-conditions'],
		['cut-link', 'network-conditions'],
		['slow-link', 'network-conditions'],
	])('%s fault requires %s', (kind, capability) => {
		const [reason] = capabilitiesForFaults([{ kind }])
		expect(reason.capability).toBe(capability)
		expect(reason.knob).toBe(`${kind} fault`)
	})

	it('maps every injected fault (empty in → empty out)', () => {
		expect(capabilitiesForFaults([])).toEqual([])
		expect(capabilitiesForFaults([{ kind: 'refuse' }, { kind: 'offline' }]).map((r) => r.capability)).toEqual([
			'bad-actors',
			'network-conditions',
		])
	})
})

describe('the fast entity — its real declared gap', () => {
	it('refuses a trading / deadbeat scenario (the two capabilities it omits)', () => {
		const reasons: RequiredCapability[] = [
			{ capability: 'trading', knob: 'trading model' },
			{ capability: 'deadbeat', knob: 'deadbeat behaviour' },
		]
		const missing = missingCapabilities(fastEntity, reasons)
		expect(new Set(missing.map((m) => m.capability))).toEqual(new Set<EntityCapability>(['trading', 'deadbeat']))
		const message = capabilityRefusal(fastEntity.name, missing) ?? ''
		expect(message).toContain('fast')
		expect(message).toContain('trading')
		expect(message).toContain('deadbeat')
	})

	it('accepts a cooperative in-scope consensus + conditions scenario', () => {
		const s = scenario({
			conditions: { sleepingFraction: 0.1, lateFraction: 0.1, dropFraction: 0.1 },
			consensus: { voterNomination: 'self' }, // the default self-vote — not voter-nomination
		})
		expect(missingCapabilities(fastEntity, requiredCapabilityReasons(s))).toEqual([])
		expect(() => assertScenarioRunnable(fastEntity, s)).not.toThrow()
	})

	it('refuses a bad-actors scenario — the message names fast, bad-actors AND the knob', () => {
		const s = scenario({ consensus: { refuserFraction: 0.3 } })
		const missing = missingCapabilities(fastEntity, requiredCapabilityReasons(s))
		expect(missing.map((m) => m.capability)).toContain('bad-actors')
		const message = capabilityRefusal(fastEntity.name, missing) ?? ''
		expect(message).toContain('fast')
		expect(message).toContain('bad-actors')
		expect(message).toContain('consensus.refuserFraction')
		expect(() => assertScenarioRunnable(fastEntity, s)).toThrow(/fast.*bad-actors/s)
	})

	it('refuses a consensus.deadbeatFraction scenario — the message names fast, deadbeat AND the knob', () => {
		const s = scenario({ consensus: { deadbeatFraction: 0.3 } })
		const missing = missingCapabilities(fastEntity, requiredCapabilityReasons(s))
		expect(missing.map((m) => m.capability)).toContain('deadbeat')
		const message = capabilityRefusal(fastEntity.name, missing) ?? ''
		expect(message).toContain('fast')
		expect(message).toContain('deadbeat')
		expect(message).toContain('consensus.deadbeatFraction')
		expect(() => assertScenarioRunnable(fastEntity, s)).toThrow(/fast.*deadbeat/s)
	})

	it('refuses a voter-nomination scenario (well-known voters / non-default threshold)', () => {
		const wellKnown = scenario({ consensus: { voterNomination: 'well-known' } })
		const missingWK = missingCapabilities(fastEntity, requiredCapabilityReasons(wellKnown))
		expect(missingWK.map((m) => m.capability)).toContain('voter-nomination')
		const messageWK = capabilityRefusal(fastEntity.name, missingWK) ?? ''
		expect(messageWK).toContain('fast')
		expect(messageWK).toContain('voter-nomination')
		expect(messageWK).toContain('consensus.voterNomination')

		const method = scenario({ consensus: { consensusMethod: { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3 } } })
		const missingM = missingCapabilities(fastEntity, requiredCapabilityReasons(method))
		expect(missingM.map((m) => m.capability)).toContain('voter-nomination')
		expect(capabilityRefusal(fastEntity.name, missingM) ?? '').toContain('consensus.consensusMethod')
	})
})
