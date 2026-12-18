/**
 * Tests for the generic acceptance policy (`accept.ts`): the default policy's five-step sequence
 * (known → resolvable → evaluable language → well-formed → legal values) and its "never throws"
 * contract. Each refusal carries a distinct, named reason.
 */

import { correctedMajorityRuleSet, defaultAcceptancePolicy, escalationLadderRuleSet, type RuleSetResolver } from './index.js'
import { app, param, sym } from './expr.js'
import { cidOf } from './encode.js'
import { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
import type { ParameterValues } from './values.js'
import type { RuleSet } from './model.js'

const CORRECTED_CID = cidOf(correctedMajorityRuleSet)
const LEADING_CID = cidOf(leadingCandidateRuleSet)

/** Legal values for the corrected-majority rule set (`equivocators` takes its default, 0). */
function correctedValues(cid: string = CORRECTED_CID): ParameterValues {
	return { cid, values: { voter: ['E', 'B', 'A'], expiry: 60000, commitNeed: 2, voidNeed: 2 } }
}

describe('defaultAcceptancePolicy', () => {
	it('refuses an unknown CID (not in the accepted set), without resolving', () => {
		const policy = defaultAcceptancePolicy({ knownCids: [] })
		const result = policy.accepts(CORRECTED_CID, correctedValues())
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('unknown rule set')
		expect(result.ruleSet).toBeUndefined()
	})

	it('accepts a known, resolvable, well-formed CID with legal values, returning the rule set', () => {
		const policy = defaultAcceptancePolicy({ knownCids: [CORRECTED_CID] })
		const result = policy.accepts(CORRECTED_CID, correctedValues())
		expect(result.accepted).toBe(true)
		expect(result.reason).toBeUndefined()
		expect(result.ruleSet?.language).toBe('tallynet.rules/0')
	})

	it('refuses a known-but-unresolvable CID with a distinct reason', () => {
		const orphanCid = cidOf({ ...chipnetRuleSet, label: 'orphan-not-in-the-catalog' })
		const policy = defaultAcceptancePolicy({ knownCids: [orphanCid] })
		const result = policy.accepts(orphanCid, { cid: orphanCid, values: {} })
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('cannot resolve its document')
		expect(result.ruleSet).toBeUndefined()
	})

	it('refuses a known CID whose language this node cannot evaluate', () => {
		const badLang: RuleSet = { ...chipnetRuleSet, language: 'tallynet.rules/99' }
		const badCid = 'bafy-future-language'
		const resolver: RuleSetResolver = { resolve: (c) => (c === badCid ? badLang : undefined) }
		const policy = defaultAcceptancePolicy({ knownCids: [badCid], resolver })
		const result = policy.accepts(badCid, { cid: badCid, values: {} })
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('tallynet.rules/99')
		expect(result.reason).toContain('cannot evaluate')
		expect(result.ruleSet).toBeDefined()
	})

	it('refuses well-formed rule set with illegal values (a value failure, not well-formedness)', () => {
		const policy = defaultAcceptancePolicy({ knownCids: [CORRECTED_CID] })
		// Missing the required 'expiry' parameter.
		const result = policy.accepts(CORRECTED_CID, { cid: CORRECTED_CID, values: { voter: ['E', 'B', 'A'], commitNeed: 2, voidNeed: 2 } })
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('parameter values are not legal')
		expect(result.reason).toContain('expiry')
		expect(result.ruleSet).toBeDefined()
	})

	it('refuses — without throwing — values bound to a different rule set', () => {
		const policy = defaultAcceptancePolicy({ knownCids: [CORRECTED_CID] })
		// Values bound to the leading-candidate CID handed to the corrected-majority rule set.
		const result = policy.accepts(CORRECTED_CID, correctedValues(LEADING_CID))
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('bound to a different rule set')
		expect(result.ruleSet).toBeDefined()
	})

	it('accepts a CID via a trusted review even when it is not on the allowlist', () => {
		const policy = defaultAcceptancePolicy({
			knownCids: [],
			reviews: { acceptedByReview: (c) => c === CORRECTED_CID },
		})
		const result = policy.accepts(CORRECTED_CID, correctedValues())
		expect(result.accepted).toBe(true)
		expect(result.ruleSet?.language).toBe('tallynet.rules/0')
	})

	it('still refuses a review-trusted CID that fails a later check (review only clears step 1)', () => {
		const orphanCid = cidOf({ ...chipnetRuleSet, label: 'reviewed-but-unresolvable' })
		const policy = defaultAcceptancePolicy({
			knownCids: [],
			reviews: { acceptedByReview: () => true },
		})
		const result = policy.accepts(orphanCid, { cid: orphanCid, values: {} })
		expect(result.accepted).toBe(false)
		expect(result.reason).toContain('cannot resolve its document')
	})

	it('accepts an otherwise-legal rule set whose value constraint reads a route term (position(e)), deferring it rather than refusing', () => {
		// A corrected-majority clone carrying one extra value constraint that reads `position(e)` — a route
		// term undecidable until a route is chosen. At acceptance (no route) it must be deferred, not refused.
		const routeConstrained: RuleSet = {
			...correctedMajorityRuleSet,
			label: 'route-constrained-acceptance-test',
			constraints: [...(correctedMajorityRuleSet.constraints ?? []), app('>', param('expiry'), app('position', sym('e')))],
		}
		const cid = cidOf(routeConstrained)
		const resolver: RuleSetResolver = { resolve: (c) => (c === cid ? routeConstrained : undefined) }
		const policy = defaultAcceptancePolicy({ knownCids: [cid], resolver })
		const result = policy.accepts(cid, correctedValues(cid))
		expect(result.accepted).toBe(true)
		expect(result.reason).toBeUndefined()
	})

	it('accepts the escalation ladder (size(participant) constraints) with legal values, resolved from the catalog', () => {
		// The ladder's two value constraints both read `size(participant)`, a route term; deferring them
		// at acceptance lets a default node take part under the ladder instead of refusing it every run.
		const ladderCid = cidOf(escalationLadderRuleSet)
		const policy = defaultAcceptancePolicy({ knownCids: [ladderCid] })
		const result = policy.accepts(ladderCid, { cid: ladderCid, values: { abandonNeed: 2 } })
		expect(result.accepted).toBe(true)
		expect(result.reason).toBeUndefined()
		expect(result.ruleSet?.label).toBe('seal-ladder')
	})

	it('refuses — without throwing — a resolver that returns a structurally broken document', () => {
		// A resolver may be supplied by a later engine binding and fetch documents it did not re-validate.
		// A doc that passes the language check (step 3) but is not shape-valid must be refused at the
		// structural step, never crash validateWellFormed (which assumes shape validity).
		const brokenCid = 'bafy-broken-shape'
		const broken = { language: 'tallynet.rules/0' } as unknown as RuleSet // no deciders/rank/params
		const resolver: RuleSetResolver = { resolve: (c) => (c === brokenCid ? broken : undefined) }
		const policy = defaultAcceptancePolicy({ knownCids: [brokenCid], resolver })
		let result: ReturnType<typeof policy.accepts> | undefined
		expect(() => {
			result = policy.accepts(brokenCid, { cid: brokenCid, values: {} })
		}).not.toThrow()
		expect(result?.accepted).toBe(false)
		expect(result?.reason).toContain('CID could not be computed')
	})
})
