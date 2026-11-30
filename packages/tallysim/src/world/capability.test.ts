/**
 * The capability-gate tests: the scenario→capability mapping ({@link requiredCapabilityReasons} /
 * {@link requiredCapabilities}), the fault→capability mapping ({@link capabilitiesForFaults}), the gap logic
 * ({@link missingCapabilities}), and the human-facing refusal ({@link capabilityRefusal} /
 * {@link assertScenarioRunnable}).
 *
 * Refusal is exercised against a **synthetic narrow stub** entity declaring only `{route-existence, capacity}`,
 * so it is covered independently of what the fast entity happens to declare. A separate pair of tests pins the
 * real fast entity's behaviour: it refuses a `trading`/`deadbeat` scenario (its genuine gap) and accepts every
 * in-scope scenario (consensus + conditions + bad-actors), matching the spec's "declares which questions it can
 * answer and refuses a scenario that needs more".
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

/** A synthetic entity declaring only the two always-required capabilities — for the refusal path. */
const narrow: SimEntity = {
	name: 'narrow',
	capabilities: new Set<EntityCapability>(['route-existence', 'capacity']),
	instantiate() {
		throw new Error('stub entity: instantiate() must never be reached (the gate refuses before any build)')
	},
}

describe('requiredCapabilities — the scenario → capability mapping', () => {
	it('a discovery-only scenario needs exactly route-existence + capacity (NOT consensus-commit)', () => {
		expect(requiredCapabilities(scenario())).toEqual(new Set<EntityCapability>(['route-existence', 'capacity']))
	})

	it('a consensus block (even empty) adds consensus-commit', () => {
		expect(requiredCapabilities(scenario({ consensus: {} }))).toEqual(
			new Set<EntityCapability>(['route-existence', 'capacity', 'consensus-commit']),
		)
	})

	it('opt-in discovery metrics add discovery-reach / discovery-cost', () => {
		const s = scenario({
			workload: { kind: 'payment', queries: 4, amount: { dist: 'constant', params: { value: 1 } }, depth: 4, seed: 1, metrics: ['discovery-reach', 'discovery-cost'] },
		})
		expect(requiredCapabilities(s)).toEqual(
			new Set<EntityCapability>(['route-existence', 'capacity', 'discovery-reach', 'discovery-cost']),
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

	it('a scenario exercising several knobs is the union of their capabilities', () => {
		const s = scenario({
			conditions: { sleepingFraction: 0.1 },
			consensus: { refuserFraction: 0.2 },
		})
		expect(requiredCapabilities(s)).toEqual(
			new Set<EntityCapability>(['route-existence', 'capacity', 'consensus-commit', 'network-conditions', 'bad-actors']),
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

	it('accepts an in-scope consensus + conditions + bad-actors scenario', () => {
		const s = scenario({
			conditions: { sleepingFraction: 0.1, lateFraction: 0.1, dropFraction: 0.1 },
			consensus: { refuserFraction: 0.1, nonRelayerFraction: 0.1, silentAfterPromiseFraction: 0.1, stackedVoters: 2 },
		})
		expect(missingCapabilities(fastEntity, requiredCapabilityReasons(s))).toEqual([])
		expect(() => assertScenarioRunnable(fastEntity, s)).not.toThrow()
	})
})
