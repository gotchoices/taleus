import { newKey } from '../store/index.js'
import { answerableTarget, conditionalChit, keyAgent, liftChit, liftRelease, recordLift, recordLiftFact, routeAnswer, routeQuery } from './lifts.js'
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
		await tally.propose(await conditional({ liftId: 'lift:1', issuer: 'S', units: 5000 }))
		await expect(balanceOf(tally, jan)).resolves.toEqual({ Balance: 18000 })
		await expect(tally.seesOne(jan, 'select Balance from App.ReservedBalance')).resolves.toEqual({ Balance: 13000 })
	})

	it('refuses one signed by anyone but an agent of its issuer: the partner’s agent, a person key, a stranger', async () => {
		const { jan, tally, agents, conditional, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		// Sam's agent cannot move value away from Jan, nor can a key nobody authorized.
		await tally.refuses(await conditional({ liftId: 'lift:1', issuer: 'S', units: 5000, agent: agents.sam }))
		await tally.refuses(await conditional({ liftId: 'lift:2', issuer: 'S', units: 5000, agent: newKey() }))
		// Jan's own person key signs his direct chits, not his lifts: it is not one of his agents.
		await tally.refuses(await conditional({ liftId: 'lift:3', issuer: 'S', units: 5000, agent: jan.keys[0] }))
	})

	it('refuses an agent its party has since removed', async () => {
		const { jan, tally, cid, conditional, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		await tally.propose(await conditional({ liftId: 'lift:1', issuer: 'S', units: 5000 }))
		await tally.propose([
			publishTradingVariables({ sid: jan.sid, tallyCid: cid, revision: 2, target: 0, bound: 0, reward: 0, clutch: 0, agents: [], signer: jan.keys[0] }),
		])
		await tally.refuses(await conditional({ liftId: 'lift:2', issuer: 'S', units: 5000 }))
		// The one signed while it was an agent stands.
		await expect(tally.sees(jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([{ LiftId: 'lift:1' }])
	})

	it('needs its lift recorded on the tally', async () => {
		const { cid, tally, agents, authorizeAgents } = await trading()
		await tally.propose(authorizeAgents())
		const [, chitOnly] = [
			recordLift({ transactionCode: 'lift:1', ruleSet: 'rs', core: 'core' }),
			await conditionalChit({ tallyCid: cid, liftId: 'lift:1', liftKey: newKey().publicKey, issuer: 'S', units: 100, date: TODAY, expiry: '2026-04-01', agent: keyAgent(agents.jan) }),
		]
		await tally.refuses([chitOnly])
	})
})

describe('lift outcomes', () => {
	async function opened() {
		const t = await trading()
		await t.tally.propose(t.authorizeAgents())
		await t.tally.propose([t.chit({ seq: 1, units: 18000 })])
		await t.tally.propose(await t.conditional({ liftId: 'lift:1', issuer: 'S', units: 5000 }))
		await t.tally.propose(facts('lift:1', ['promise|routine', 'vote.commit|routine']))
		return t
	}
	const made = async (t: Awaited<ReturnType<typeof opened>>, over: Partial<Parameters<typeof liftChit>[0]> = {}) =>
		liftChit({
			tallyCid: t.cid,
			liftId: 'lift:1',
			id: 'lift-chit:1',
			contractNumber: 1,
			issuer: 'S',
			units: 5000,
			date: TODAY,
			proof: ['promise|routine', 'vote.commit|routine'],
			agent: keyAgent(t.agents.sam),
			...over,
		})

	it('settles a conditional chit as a lift chit, with the recorder’s claim and its proof', async () => {
		const t = await opened()
		await t.tally.propose([await made(t)])
		await expect(balanceOf(t.tally, t.jan)).resolves.toEqual({ Balance: 13000 })
		await expect(t.tally.sees(t.jan, 'select LiftId from App.OpenPendingLift')).resolves.toEqual([])
	})

	it('refuses a lift chit that differs from its conditional chit, cites a fact not on the tally, or is not an agent’s', async () => {
		const t = await opened()
		await t.tally.refuses([await made(t, { units: 6000 })])
		await t.tally.refuses([await made(t, { proof: ['vote.commit|routine', 'not-here|routine'] })])
		await t.tally.refuses([await made(t, { proof: [] })])
		await t.tally.refuses([await made(t, { agent: keyAgent(t.jan.keys[0]) })])
	})

	it('allows one outcome per lift: a release and a lift chit exclude each other', async () => {
		const t = await opened()
		await t.tally.propose(facts('lift:1', ['release|routine']))
		await t.tally.propose([await liftRelease({ tallyCid: t.cid, liftId: 'lift:1', proof: ['release|routine'], agent: keyAgent(t.agents.jan) })])
		await t.tally.refuses([await made(t)])
		await expect(balanceOf(t.tally, t.jan)).resolves.toEqual({ Balance: 18000 })
		await expect(t.tally.seesOne(t.jan, 'select Balance from App.ReservedBalance')).resolves.toEqual({ Balance: 18000 })

		const u = await opened()
		await u.tally.propose([await made(u)])
		await u.tally.propose(facts('lift:1', ['release|routine']))
		await u.tally.refuses([await liftRelease({ tallyCid: u.cid, liftId: 'lift:1', proof: ['release|routine'], agent: keyAgent(u.agents.jan) })])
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

describe('route search records', () => {
	const AT = '2026-03-02T12:00:00.000Z'
	async function authorized() {
		const t = await trading()
		await t.tally.propose(t.authorizeAgents())
		return t
	}

	it('records one query per search per side, signed by an agent of the asker', async () => {
		const { tally, cid, agents, jan } = await authorized()
		const query = (asker: 'S' | 'F', agent = asker === 'S' ? agents.jan : agents.sam) =>
			routeQuery({ tallyCid: cid, sessionCode: 'session:1', asker, query: 'q', at: AT, agent: keyAgent(agent) })
		await tally.propose([await query('S')])
		// The same search may come back the other way; never twice the same way, and never in another's name.
		await tally.refuses([await query('S')])
		await tally.refuses([await query('F', agents.jan)])
		await tally.propose([await query('F')])
		await expect(tally.sees(jan, 'select Asker from App.LiftQuery order by Asker')).resolves.toEqual([{ Asker: 'F' }, { Asker: 'S' }])
	})

	it('keeps a reverse query apart from a forward one, each once per search per side, and answers only a forward one', async () => {
		const { tally, cid, agents } = await authorized()
		const query = (reverse: boolean) =>
			routeQuery({ tallyCid: cid, sessionCode: 'session:1', asker: 'S', reverse, query: 'q', at: AT, agent: keyAgent(agents.jan) })
		await tally.propose([await query(true)])
		const answer = await routeAnswer({ tallyCid: cid, sessionCode: 'session:1', answerer: 'F', number: 1, answer: '[]', at: AT, agent: keyAgent(agents.sam) })
		await tally.refuses([answer]) // a reverse query is not answered
		await tally.refuses([await query(true)])
		await tally.propose([await query(false)])
		await tally.propose([answer])
	})

	it('appends answers beside the other side’s query, and only there', async () => {
		const { tally, cid, agents } = await authorized()
		const answer = (number: number, answerer: 'S' | 'F' = 'F') =>
			routeAnswer({ tallyCid: cid, sessionCode: 'session:1', answerer, number, answer: '[]', at: AT, agent: keyAgent(answerer === 'F' ? agents.sam : agents.jan) })
		await tally.refuses([await answer(1)]) // no query yet
		await tally.propose([await routeQuery({ tallyCid: cid, sessionCode: 'session:1', asker: 'S', query: 'q', at: AT, agent: keyAgent(agents.jan) })])
		await tally.refuses([await answer(1, 'S')]) // the asker does not answer itself
		await tally.propose([await answer(1)])
		await tally.propose([await answer(2)])
		await tally.refuses([await answer(2)])
	})

	it('records an answerable target by an agent of its holder, with or without an end, under a member key', async () => {
		const { tally, cid, agents, sam } = await authorized()
		const target = (id: string, memberKey: string, at: string, agent = agents.sam, until?: string) =>
			answerableTarget({ tallyCid: cid, target: id, holder: 'F', memberKey, at, agent: keyAgent(agent), ...(until ? { until } : {}) })
		await tally.propose([await target('minted', 'key-1', AT, agents.sam, '2026-04-01')])
		await tally.propose([await target('public', 'key-1', AT)])
		await tally.refuses([await target('theirs', 'key-1', AT, agents.jan)])
		// Another machine of the holder's records its own key for the same ID; both rows stand, the latest governs.
		await tally.propose([await target('public', 'key-2', '2026-03-02T13:00:00.000Z')])
		await expect(tally.sees(sam, 'select Target, MemberKey, Until from App.AnswerableTarget order by Target, At')).resolves.toEqual([
			{ Target: 'minted', MemberKey: 'key-1', Until: '2026-04-01' },
			{ Target: 'public', MemberKey: 'key-1', Until: null },
			{ Target: 'public', MemberKey: 'key-2', Until: null },
		])
	})
})
