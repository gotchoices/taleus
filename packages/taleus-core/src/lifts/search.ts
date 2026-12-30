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
import { routeAnswer, routeQuery, type AgentSigner } from '../tally/lifts.js'
import { convertBoundary, type RateQuote } from './convert.js'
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
	readonly agentOn: (tally: LiftTally) => AgentSigner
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
	/** The party's rate to take value in `fromDenom` and give it in `toDenom`, from its signed prices (`quotesFrom`); none, no conversion. */
	readonly quote?: (fromDenom: string, toDenom: string) => RateQuote | null
}

/** A row a step recorded: the partner on `tally` takes it up next. */
export interface Recorded {
	readonly tally: LiftTally
	readonly kind: 'query' | 'answer'
	readonly sessionCode: string
}

/** Start a search: record a query on each tally worth one. Routes reachable at once come back too. */
export async function startSearch(party: SearchParty, query: UniQuery<Terms>): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const step = await considerQuery(await portsFor(party, undefined), { query, plan: { path: [], members: [] } })
	if (!step.taken) throw new Error(`search refused at its start: ${step.reason}`)
	return { recorded: await recordOnward(party, step.onward), routes: [...step.answer] }
}

/** The partner's query on `tally` has arrived: answer it, spread it onward, or let it be. */
export async function takeQuery(party: SearchParty, tally: LiftTally, sessionCode: string): Promise<Recorded[]> {
	const query = await queryOn(tally, sessionCode, other(tally.side))
	if (!query) return []
	const step = await considerQuery(await portsFor(party, tally), query, tally.id)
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
	const step = await considerAnswer(await portsFor(party, inbound), onward, await answersOn(tally, sessionCode, other(tally.side)), inbound?.id)
	if (!step.taken) return { recorded: [], routes: [] }
	if (!inbound) return { recorded: [], routes: [...step.answer] }
	return { recorded: await recordAnswer(party, inbound, sessionCode, step.answer), routes: [] }
}

/** Every complete route the searcher's tallies hold answers for, best first: what it chooses a lift from. */
export async function routesFound(party: SearchParty, query: UniQuery<Terms>): Promise<Route[]> {
	const routes: Route[] = []
	for (const tally of party.tallies) routes.push(...(await takeAnswers(party, tally, query.sessionCode)).routes)
	// A route is complete once every party on it has set the amount on its incoming tally.
	return rankPlans(
		routes.filter(route => route.path.every(link => (link.intents.L?.units ?? 0) > 0)),
		query,
	)
}

/**
 * The search's ports for one step of the party's, reached over `inbound` (none at the searcher): its
 * tallies' units, and on the way back, what it can take in on `inbound`.
 */
async function portsFor(party: SearchParty, inbound: LiftTally | undefined): Promise<SearchPorts<Terms, null>> {
	const units = new Map(await Promise.all(party.tallies.map(async tally => [tally.id, await unitOn(tally)] as const)))
	const room = inbound ? await roomOn(inbound, inbound.side) : 0
	const base = party.hooks ?? defaultHooks<Terms, null>()
	return {
		hooks: {
			...base,
			annotateReturn: ctx => {
				const plan = base.annotateReturn ? base.annotateReturn(ctx) : ctx.plan
				return plan && ctx.inboundNonce ? amountIn(party, plan, ctx.inboundNonce, room) : plan
			},
		},
		hasher: nobleHasher,
		findAddress: findAddressFor(party, units),
		now: party.now,
		...(party.ownKeys ? { ownKeys: party.ownKeys } : {}),
	}
}

/**
 * On the way back, the party sets what it takes in on its incoming tally: what it gives on the next
 * one, converted at its own price where the two tallies' units differ (rounded up, so it is never
 * short), or as it stands where the route ends there. A route it cannot convert, or that would take
 * in more than it has room for, is dropped.
 */
function amountIn(party: SearchParty, plan: Route, inboundNonce: string, room: number): Route | undefined {
	const at = plan.path.findIndex(link => link.nonce === inboundNonce)
	const incoming = plan.path[at]?.intents.L
	if (!incoming) return undefined
	const outgoing = plan.path[at + 1]?.intents.L
	const units = outgoing ? convertedIn(party, incoming, outgoing) : incoming.units
	if (units === undefined || units <= 0 || units > room) return undefined
	return { ...plan, path: plan.path.map((link, index) => (index === at ? { ...link, intents: { ...link.intents, L: { ...incoming, units } } } : link)) }
}

/** What taking in on `incoming` costs, for giving `outgoing`: the same amount in the same unit, or converted at the party's price. */
function convertedIn(party: SearchParty, incoming: Terms, outgoing: Terms): number | undefined {
	if (outgoing.units <= 0) return undefined
	if (sameUnit(incoming, outgoing)) return outgoing.units
	// One denomination at two divisors converts by the divisors alone; two denominations need a price.
	const quote = incoming.denom === outgoing.denom ? { rateNum: 1n, rateDen: 1n } : party.quote?.(incoming.denom, outgoing.denom)
	if (!quote) return undefined
	return Number(
		convertBoundary({ reqOut: BigInt(outgoing.units), rateNum: quote.rateNum, rateDen: quote.rateDen, divisorIn: incoming.divisor, divisorOut: outgoing.divisor }),
	)
}

/**
 * The party's part in a search, from its tallies: itself as a member (the payee decides, so a target
 * votes), whether it is the target, which partners may answer for it (their answerable targets), and
 * which tallies are worth a query.
 */
function findAddressFor(party: SearchParty, units: ReadonlyMap<string, Unit>): FindAddressFunc<Terms, null> {
	return async (query, inLinkId) => {
		const target = query.target.address.key
		const isTarget = party.targets.includes(target)
		const inbound = inLinkId === undefined ? undefined : units.get(inLinkId)
		const offers = await Promise.all(party.tallies.map(async tally => ({ tally, terms: await offerOn(party, tally, units.get(tally.id)!, query, inbound) })))
		const open = offers.filter((offer): offer is { tally: LiftTally; terms: Record<string, Terms> } => offer.terms !== undefined)
		const exact = open.filter(offer => sameUnit(offer.terms.L, query.intents.L))
		const answering = await Promise.all(exact.map(async offer => ((await partnerAnswersFor(offer.tally, target, party.today())) ? offer : undefined)))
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

/**
 * The terms the party offers on `tally` on the way out. Only the landing amount is known then, in
 * the landing unit: a tally in that unit is offered that amount, if the partner has room for it; a
 * tally in another unit is offered with its amount to be set on the way back, if the partner has any
 * room at all, and only where the party can convert into it from the unit it was reached in.
 */
async function offerOn(party: SearchParty, tally: LiftTally, unit: Unit, query: UniQuery<Terms>, inbound: Unit | undefined): Promise<Record<string, Terms> | undefined> {
	const landing = query.intents.L
	if (!landing) return undefined
	if (inbound && inbound.denom !== unit.denom && !party.quote?.(inbound.denom, unit.denom)) return undefined
	const exact = sameUnit(unit, landing)
	if ((await roomOn(tally, other(tally.side))) < (exact ? landing.units : 1)) return undefined
	return { L: { units: exact ? landing.units : 0, denom: unit.denom, divisor: unit.divisor } }
}

/** How much `receiver` can take in on `tally` through lifts (its `LiftLading`). */
async function roomOn(tally: LiftTally, receiver: 'S' | 'F'): Promise<number> {
	const [room] = await tally.read<{ Units: number }>(
		`select FreeUnits + RewardedUnits as Units from App.LiftLading
			where ReceiverSid = (select case when ? = 'S' then StockSid else FoilSid end from App.TallyCore)`,
		[receiver],
	)
	return room?.Units ?? 0
}

/** The tally's unit of account, as its latest contract states it. */
async function unitOn(tally: LiftTally): Promise<Unit> {
	const [contract] = await tally.read<{ Denomination: string; DenominationDivisor: number }>(
		'select Denomination, DenominationDivisor from App.TallyContract order by Number desc limit 1',
	)
	if (!contract) throw new Error(`tally ${tally.id} has no contract`)
	return { denom: contract.Denomination, divisor: contract.DenominationDivisor }
}

type Unit = Pick<Terms, 'denom' | 'divisor'>

const sameUnit = (a: Unit, b: Unit) => a.denom === b.denom && a.divisor === b.divisor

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
			await routeQuery({ tallyCid: tally.id, sessionCode, asker: tally.side, query: encodeValue(record), at: isoAt(party), agent: party.agentOn(tally) }),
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
		await routeAnswer({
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
