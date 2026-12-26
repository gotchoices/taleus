/**
 * Route search on a party's tallies (docs/architecture.md § Route search). A query its partner
 * recorded on a tally, or answers to a query it recorded there, are what the party takes up; each
 * step runs TallyNet's `considerQuery` / `considerAnswer` over what the tallies hold, and records what
 * they return: onward queries on its other tallies, answers on the tally a query came in on. Nothing
 * is kept between steps but those rows, and taking a step twice records once.
 */
import {
	considerAnswer,
	considerQuery,
	defaultHooks,
	makeNonce,
	MemberTypes,
	nobleHasher,
	planKey,
	rankPlans,
	type DiscoveryHooks,
	type FindAddressFunc,
	type FindResult,
	type OnwardQuery,
	type Plan,
	type RouteQuery,
	type SearchPorts,
	type UniQuery,
} from 'tallynet'
import type { KeyPairText } from '../store/identity.js'
import { routeAnswer, routeQuery } from '../tally/lifts.js'
import { decodeValue, encodeValue } from './encoding.js'
import type { LiftLinkTerms } from './hold.js'
import type { LiftTally } from './tally.js'

type Terms = LiftLinkTerms
type Route = Plan<Terms, null>
type Query = RouteQuery<Terms, null>

/** What a party's search steps need of it. */
export interface SearchParty {
	readonly tallies: readonly LiftTally[]
	/** The party's agent key on `tally`: one its trading variables there name. */
	readonly agentOn: (tally: LiftTally) => KeyPairText
	/** The party's key in one search's lift: its per-lift key, made once per session. */
	readonly memberKey: (sessionCode: string) => string
	/** Target keys the party itself answers for (the payments it is to receive). */
	readonly targets: readonly string[]
	/** The party's static keys, so it knows a hint that names it. */
	readonly ownKeys?: readonly string[]
	/** The current time, in ms. */
	readonly now: () => number
	/** Today, as a tally dates its rows (`YYYY-MM-DD`). */
	readonly today: () => string
	readonly hooks?: DiscoveryHooks<Terms, null>
}

/** A row a step recorded: the partner on `tally` takes it up next. */
export interface Recorded {
	readonly tally: LiftTally
	readonly kind: 'query' | 'answer'
	readonly sessionCode: string
}

/** Start a search: record a query on each tally worth one. Routes reachable at once come back too. */
export async function startSearch(party: SearchParty, query: UniQuery<Terms>): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const step = await considerQuery(portsFor(party), { query, plan: { path: [], members: [] } })
	if (!step.taken) throw new Error(`search refused at its start: ${step.reason}`)
	return { recorded: await recordOnward(party, step.onward), routes: [...step.answer] }
}

/** The partner's query on `tally` has arrived: answer it, spread it onward, or let it be. */
export async function takeQuery(party: SearchParty, tally: LiftTally, sessionCode: string): Promise<Recorded[]> {
	const query = await queryOn(tally, sessionCode, other(tally.side))
	if (!query) return []
	const step = await considerQuery(portsFor(party), query, tally.id)
	if (!step.taken) return []
	const answered = await recordAnswer(party, tally, sessionCode, step.answer)
	return [...answered, ...(await recordOnward(party, step.onward))]
}

/**
 * The partner has answered the party's query on `tally`: answer on in turn on the tally the party's
 * own query came in on. At the searcher there is none, and the routes come back instead.
 */
export async function takeAnswers(party: SearchParty, tally: LiftTally, sessionCode: string): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const onward = await queryOn(tally, sessionCode, tally.side)
	if (!onward) return { recorded: [], routes: [] }
	const inbound = inboundOf(party, onward)
	const step = await considerAnswer(portsFor(party), onward, await answersOn(tally, sessionCode, other(tally.side)), inbound?.id)
	if (!step.taken) return { recorded: [], routes: [] }
	if (!inbound) return { recorded: [], routes: [...step.answer] }
	return { recorded: await recordAnswer(party, inbound, sessionCode, step.answer), routes: [] }
}

/** Every route the searcher's tallies hold answers for, best first: what it chooses a lift from. */
export async function routesFound(party: SearchParty, query: UniQuery<Terms>): Promise<Route[]> {
	const routes: Route[] = []
	for (const tally of party.tallies) routes.push(...(await takeAnswers(party, tally, query.sessionCode)).routes)
	return rankPlans(routes, query)
}

function portsFor(party: SearchParty): SearchPorts<Terms, null> {
	return {
		hooks: party.hooks ?? defaultHooks<Terms, null>(),
		hasher: nobleHasher,
		findAddress: findAddressFor(party),
		now: party.now,
		...(party.ownKeys ? { ownKeys: party.ownKeys } : {}),
	}
}

/**
 * The party's part in a search, from its tallies: itself as a member (the payee decides, so a target
 * votes), whether it is the target, which partners may answer for it (their answerable targets), and
 * which tallies have room for the amount.
 */
function findAddressFor(party: SearchParty): FindAddressFunc<Terms, null> {
	return async query => {
		const target = query.target.address.key
		const isTarget = party.targets.includes(target)
		const offers = await Promise.all(party.tallies.map(async tally => ({ tally, terms: await offerOn(tally, query) })))
		const open = offers.filter((offer): offer is { tally: LiftTally; terms: Record<string, Terms> } => offer.terms !== undefined)
		const answering = await Promise.all(open.map(async offer => ((await partnerAnswersFor(offer.tally, target, party.today())) ? offer : undefined)))
		const result: FindResult<Terms, null> = {
			self: { member: { types: isTarget ? [MemberTypes.participant, MemberTypes.voter] : [MemberTypes.participant], address: { key: party.memberKey(query.sessionCode) } } },
			selfIsMatch: isTarget,
			peerMatch: answering
				.filter(offer => offer !== undefined)
				.map(offer => ({
					match: { member: { types: [MemberTypes.participant, MemberTypes.voter], address: { key: target } } },
					link: { id: offer.tally.id, intents: offer.terms },
				})),
			candidates: open.map(offer => ({ id: offer.tally.id, intents: offer.terms })),
		}
		return result
	}
}

/** The terms the party offers on `tally` for the query's amount: that amount, if the partner has room to take it in. */
async function offerOn(tally: LiftTally, query: UniQuery<Terms>): Promise<Record<string, Terms> | undefined> {
	const units = query.intents.L?.units
	if (units === undefined) return undefined
	const [room] = await tally.read<{ Units: number }>(
		`select FreeUnits + RewardedUnits as Units from App.LiftLading
			where ReceiverSid = (select case when ? = 'S' then FoilSid else StockSid end from App.TallyCore)`,
		[tally.side],
	)
	return room && room.Units >= units ? { L: { units } } : undefined
}

/** Whether the partner on `tally` recorded `target` as one this party may answer for, still standing today. */
async function partnerAnswersFor(tally: LiftTally, target: string, today: string): Promise<boolean> {
	const rows = await tally.read('select 1 from App.AnswerableTarget where Target = ? and Holder = ? and (Until is null or Until >= ?)', [
		target,
		other(tally.side),
		today,
	])
	return rows.length > 0
}

/** Record each onward query on a tally that carries none of this search from the party yet: one per search per tally. */
async function recordOnward(party: SearchParty, onward: readonly OnwardQuery<Terms, null>[]): Promise<Recorded[]> {
	const recorded: Recorded[] = []
	for (const { linkId, record } of onward) {
		const tally = party.tallies.find(t => t.id === linkId)
		const sessionCode = record.query.sessionCode
		if (!tally || (await queryOn(tally, sessionCode, tally.side))) continue
		await tally.write([
			routeQuery({ tallyCid: tally.id, sessionCode, asker: tally.side, query: encodeValue(record), at: isoAt(party), agent: party.agentOn(tally) }),
		])
		recorded.push({ tally, kind: 'query', sessionCode })
	}
	return recorded
}

/** Append, beside the partner's query on `tally`, the routes not answered there yet. */
async function recordAnswer(party: SearchParty, tally: LiftTally, sessionCode: string, routes: readonly Route[]): Promise<Recorded[]> {
	const given = await answersOn(tally, sessionCode, tally.side)
	const answered = new Set(given.map(planKey))
	const fresh = routes.filter(route => !answered.has(planKey(route)))
	if (fresh.length === 0) return []
	const numbers = await tally.read<{ N: number }>('select count(*) as N from App.LiftAnswer where SessionCode = ? and Answerer = ?', [sessionCode, tally.side])
	await tally.write([
		routeAnswer({
			tallyCid: tally.id,
			sessionCode,
			answerer: tally.side,
			number: (numbers[0]?.N ?? 0) + 1,
			answer: encodeValue(fresh),
			at: isoAt(party),
			agent: party.agentOn(tally),
		}),
	])
	return [{ tally, kind: 'answer', sessionCode }]
}

/** The tally the party's own query was spread from: the one whose nonce precedes it on the route. */
function inboundOf(party: SearchParty, onward: Query): LiftTally | undefined {
	const path = onward.plan.path
	if (path.length < 2) return undefined
	const nonce = path[path.length - 2].nonce
	return party.tallies.find(tally => makeNonce(onward.query.sessionCode, tally.id) === nonce)
}

async function queryOn(tally: LiftTally, sessionCode: string, asker: 'S' | 'F'): Promise<Query | undefined> {
	const [row] = await tally.read<{ Query: string }>('select Query from App.LiftQuery where SessionCode = ? and Asker = ?', [sessionCode, asker])
	return row ? (decodeValue(row.Query) as Query) : undefined
}

async function answersOn(tally: LiftTally, sessionCode: string, answerer: 'S' | 'F'): Promise<Route[]> {
	const rows = await tally.read<{ Answer: string }>('select Answer from App.LiftAnswer where SessionCode = ? and Answerer = ? order by Number', [
		sessionCode,
		answerer,
	])
	return rows.flatMap(row => decodeValue(row.Answer) as Route[])
}

const other = (side: 'S' | 'F'): 'S' | 'F' => (side === 'S' ? 'F' : 'S')

const isoAt = (party: SearchParty) => new Date(party.now()).toISOString()
