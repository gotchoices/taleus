import { newKey } from '../store/index.js'
import { conditionalChit, liftChit, liftRelease, recordLift, recordLiftFact } from './lifts.js'
import { TODAY, balanceOf, trading } from './test-harness.js'
import { publishTradingVariables } from './trading.js'

/*
 * A lift's rows on one tally (docs/architecture.md § What a lift records on a tally). The schema
 * decides who may move value -- a conditional chit only by an agent of its issuer -- and that an
 * outcome cites facts on the tally; whether the lift committed is the algorithm's to judge.
 */

const facts = (liftId: string, keys: string[]) =>
	keys.map(key => recordLiftFact({ transactionCode: liftId, factKey: key, fact: `fact:${key}` }))

describe('conditional chits', () => {
	it('accepts one signed by an agent of its issuer, and reserves without settling', async () => {
		const { jan, tally, chit, conditional, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		await tally.propose([chit({ seq: 1, units: 18000 })])
		await tally.propose(conditional({ liftId: 'lift:1', issuer: 'S', units: 5000 }))
		await expect(balanceOf(tally, jan)).resolves.toEqual({ Balance: 18000 })
		await expect(tally.seesOne(jan, 'select Balance from App.ReservedBalance')).resolves.toEqual({ Balance: 13000 })
	})

	it('refuses one signed by anyone but an agent of its issuer: the partner’s agent, a person key, a stranger', async () => {
		const { jan, tally, agents, conditional, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		// Sam's agent cannot move value away from Jan, nor can a key nobody authorized.
		await tally.refuses(conditional({ liftId: 'lift:1', issuer: 'S', units: 5000, agent: agents.sam }))
		await tally.refuses(conditional({ liftId: 'lift:2', issuer: 'S', units: 5000, agent: newKey() }))
		// Jan's own person key signs his direct chits, not his lifts: it is not one of his agents.
		await tally.refuses(conditional({ liftId: 'lift:3', issuer: 'S', units: 5000, agent: jan.keys[0] }))
	})

	it('refuses an agent its party has since removed', async () => {
		const { jan, tally, cid, conditional, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		await tally.propose(conditional({ liftId: 'lift:1', issuer: 'S', units: 5000 }))
		await tally.propose([
			publishTradingVariables({ sid: jan.sid, tallyCid: cid, revision: 2, target: 0, bound: 0, reward: 0, clutch: 0, agents: [], signer: jan.keys[0] }),
		])
		await tally.refuses(conditional({ liftId: 'lift:2', issuer: 'S', units: 5000 }))
		// The one signed while it was an agent stands.
		await expect(tally.sees(jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([{ LiftId: 'lift:1' }])
	})

	it('needs its lift recorded on the tally', async () => {
		const { cid, tally, agents, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		const [, chitOnly] = [
			recordLift({ transactionCode: 'lift:1', ruleSet: 'rs', core: 'core' }),
			conditionalChit({ tallyCid: cid, liftId: 'lift:1', liftKey: newKey().publicKey, issuer: 'S', units: 100, date: TODAY, expiry: '2026-04-01', agent: agents.jan }),
		]
		await tally.refuses([chitOnly!])
	})
})

describe('lift outcomes', () => {
	async function opened() {
		const t = await trading()
		await t.tally.propose(t.authorizeAgents())
		await t.tally.propose([t.chit({ seq: 1, units: 18000 })])
		await t.tally.propose(t.conditional({ liftId: 'lift:1', issuer: 'S', units: 5000 }))
		await t.tally.propose(facts('lift:1', ['promise|routine', 'vote.commit|routine']))
		return t
	}
	const made = (t: Awaited<ReturnType<typeof opened>>, over: Partial<Parameters<typeof liftChit>[0]> = {}) =>
		liftChit({
			tallyCid: t.cid,
			liftId: 'lift:1',
			id: 'lift-chit:1',
			contractNumber: 1,
			issuer: 'S',
			units: 5000,
			date: TODAY,
			proof: ['promise|routine', 'vote.commit|routine'],
			agent: t.agents.sam,
			...over,
		})

	it('settles a conditional chit as a lift chit, with the recorder’s claim and its proof', async () => {
		const t = await opened()
		await t.tally.propose([made(t)])
		await expect(balanceOf(t.tally, t.jan)).resolves.toEqual({ Balance: 13000 })
		await expect(t.tally.sees(t.jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
	})

	it('refuses a lift chit that differs from its conditional chit, cites a fact not on the tally, or is not an agent’s', async () => {
		const t = await opened()
		await t.tally.refuses([made(t, { units: 6000 })])
		await t.tally.refuses([made(t, { proof: ['vote.commit|routine', 'not-here|routine'] })])
		await t.tally.refuses([made(t, { proof: [] })])
		await t.tally.refuses([made(t, { agent: t.jan.keys[0] })])
	})

	it('allows one outcome per lift: a release and a lift chit exclude each other', async () => {
		const t = await opened()
		await t.tally.propose(facts('lift:1', ['release|routine']))
		await t.tally.propose([liftRelease({ tallyCid: t.cid, liftId: 'lift:1', proof: ['release|routine'], agent: t.agents.jan })])
		await t.tally.refuses([made(t)])
		await expect(balanceOf(t.tally, t.jan)).resolves.toEqual({ Balance: 18000 })
		await expect(t.tally.seesOne(t.jan, 'select Balance from App.ReservedBalance')).resolves.toEqual({ Balance: 18000 })

		const u = await opened()
		await u.tally.propose([made(u)])
		await u.tally.propose(facts('lift:1', ['release|routine']))
		await u.tally.refuses([liftRelease({ tallyCid: u.cid, liftId: 'lift:1', proof: ['release|routine'], agent: u.agents.jan })])
	})

	it('records each lift fact once, and only for a lift on the tally', async () => {
		const t = await opened()
		await t.tally.refuses(facts('lift:1', ['promise|routine']))
		await t.tally.refuses(facts('lift:unknown', ['promise|routine']))
	})
})

describe('agents in the trading variables', () => {
	it('must be a JSON array of keys', async () => {
		const { jan, cid, tally } = await trading()
		const bad = publishTradingVariables({ sid: jan.sid, tallyCid: cid, revision: 1, target: 0, bound: 0, reward: 0, clutch: 0, agents: [], signer: jan.keys[0] })
		bad.row.Agents = '{"not":"a list"}'
		await tally.refuses([bad])
	})
})
