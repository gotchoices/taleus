import { newKey } from '../store/identity.js'
import { trading } from '../tally/test-harness.js'
import { publishTradingVariables } from '../tally/trading.js'
import { isAgentOn } from './agents.js'
import type { LiftTally } from './tally.js'

describe('an agent of its party on a tally', () => {
	it('is a key its party’s current trading variables name, and no longer once a revision drops it', async () => {
		const t = await trading()
		await t.tally.propose(t.authorizeAgents())
		const jan: LiftTally = { id: t.cid, side: 'S', read: (sql, params) => t.tally.sees(t.jan, sql, params), write: rows => t.tally.propose(rows) }
		expect(await isAgentOn(jan, t.agents.jan.publicKey)).toBe(true)
		// Sam's agent is not Jan's, and a key nobody named is nobody's.
		expect(await isAgentOn(jan, t.agents.sam.publicKey)).toBe(false)
		expect(await isAgentOn(jan, t.agents.sam.publicKey, 'F')).toBe(true)
		expect(await isAgentOn(jan, newKey().publicKey)).toBe(false)
		await t.tally.propose([
			publishTradingVariables({ sid: t.jan.sid, tallyCid: t.cid, revision: 2, target: 0, bound: 0, reward: 0, clutch: 0, agents: [], signer: t.jan.keys[0] }),
		])
		expect(await isAgentOn(jan, t.agents.jan.publicKey)).toBe(false)
	})
})
