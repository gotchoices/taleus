import { ruleSetUsesHighKey } from './high-key.js'
import { escalationLadderRuleSet, payeeDecidesRuleSet, repairableReleaseRuleSet } from './catalog.js'
import type { Licence, RuleSet } from './model.js'
import { app, sym } from './expr.js'

describe('ruleSetUsesHighKey — detects a rule set that needs a person-held high key', () => {
	it('is true for the escalation ladder (convene/abandon/abandon(e) are key: high)', () => {
		expect(ruleSetUsesHighKey(escalationLadderRuleSet)).toBe(true)
	})

	it('is false for payee-decides (its one licence is routine by default)', () => {
		expect(ruleSetUsesHighKey(payeeDecidesRuleSet)).toBe(false)
	})

	it('is false for repairable-release (every licence routine)', () => {
		expect(ruleSetUsesHighKey(repairableReleaseRuleSet)).toBe(false)
	})

	it('is false for a rule set with no licences at all', () => {
		const noLicences: RuleSet = { ...payeeDecidesRuleSet, licences: undefined }
		expect(ruleSetUsesHighKey(noLicences)).toBe(false)
	})

	it('is true for an "also:" list form when ANY entry is high', () => {
		const routine: Licence = { by: sym('payee') }
		const high: Licence = { by: app('giver', sym('e')), key: 'high', human: true }
		const listForm: RuleSet = { ...payeeDecidesRuleSet, licences: { 'reverse(e)': [routine, high] } }
		expect(ruleSetUsesHighKey(listForm)).toBe(true)
	})

	it('is false for an "also:" list form whose every entry is routine', () => {
		const routineList: RuleSet = {
			...payeeDecidesRuleSet,
			licences: { 'reverse(e)': [{ by: sym('payee') }, { by: app('giver', sym('e')), key: 'routine' }] },
		}
		expect(ruleSetUsesHighKey(routineList)).toBe(false)
	})
})
