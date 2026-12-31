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
	considerReverse,
	startReverse,
	startReverseFor,
	type HeldQuery,
	type ReverseStep,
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
import { isAgentOn, mustBeAgentOn } from './agents.js'
import { carried, intakeOf, other, payeeIntake, roomOn, sameUnit, standingOn, unitOn, type Quote, type Unit } from './amounts.js'
import type { Intake } from './fees.js'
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
	/** The party's rate to convert between units, from its signed prices (`quotesFrom`); none, no conversion. */
	readonly quote?: Quote
	/** The query of a search the party started itself, by its session code. */
	readonly searchOf?: (sessionCode: string) => UniQuery<Terms> | undefined
	/**
	 * How far the party carries a search, each way: the most tallies a route may have for it to record a
	 * query onward. A search started from several ends can keep each one short. Unlimited where absent.
	 */
	readonly spread?: { readonly forward?: number; readonly reverse?: number }
}

/** A row a step recorded: the partner on `tally` takes it up next. */
export interface Recorded {
	readonly tally: LiftTally
	readonly kind: 'query' | 'reverse' | 'answer'
	readonly sessionCode: string
}

/** Start a search: record a query on each tally worth one. Routes reachable at once come back too. */
export async function startSearch(party: SearchParty, query: UniQuery<Terms>): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const step = await considerQuery(await portsFor(party, query.sessionCode), { query, plan: { path: [], members: [] } })
	if (!step.taken) throw new Error(`search refused at its start: ${step.reason}`)
	return { recorded: await recordOnward(party, step.onward, false), routes: [...step.answer] }
}

/**
 * The payee, handed a search's query by its searcher (outside the tallies), searches from its own end:
 * a reverse query on each tally it would take the value in on.
 */
export async function startReverseSearch(party: SearchParty, query: UniQuery<Terms>): Promise<Recorded[]> {
	const step = await startReverse(await portsFor(party, query.sessionCode), query)
	if (!step.taken) throw new Error(`reverse search refused at its start: ${step.reason}`)
	return recordOnward(party, step.onward, true)
}

/** The partner's query on `tally` has arrived: answer it (joining any reverse query the party holds), spread it onward, or let it be. */
export async function takeQuery(party: SearchParty, tally: LiftTally, sessionCode: string): Promise<Recorded[]> {
	const query = await queryOn(tally, sessionCode, other(tally.side), false)
	if (!query) return []
	await mustBeAgentOn(tally, party.agentOn(tally).publicKey)
	const step = await considerQuery(await portsFor(party, sessionCode), query, tally.id, await heldBy(party, sessionCode, true))
	if (!step.taken) return []
	const answered = await recordAnswer(party, tally, sessionCode, step.answer)
	return [...answered, ...(await recordOnward(party, step.onward, false))]
}

/**
 * The partner's reverse query on `tally` has arrived: where the party holds the searcher's query too,
 * answer it with the whole route (at the searcher, the routes come back); otherwise spread it upstream.
 */
export async function takeReverseQuery(party: SearchParty, tally: LiftTally, sessionCode: string): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const record = await queryOn(tally, sessionCode, other(tally.side), true)
	if (!record) return { recorded: [], routes: [] }
	return reverseStep(party, tally, sessionCode, (ports, forward) => considerReverse(ports, record, tally.id, forward))
}

/**
 * A payer reached this party, a tally partner of the payee holding the payee's ID as an answerable target
 * on `payeeTally`, and it agreed to search for the payment from there: it starts where the payee's own
 * reverse query would arrive, a route of one tally to the payee under the key the payee is paid under,
 * and carries it upstream as if that query had come.
 */
export async function startReverseSearchFor(party: SearchParty, query: UniQuery<Terms>, payeeTally: LiftTally): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const landing = query.intents.L
	const memberKey = await partnerMemberKeyFor(payeeTally, query.target.address.key, party.today())
	if (!landing || !memberKey) throw new Error(`the payee holds no answerable target for this ID on tally ${payeeTally.id}`)
	const unit = await unitOn(payeeTally)
	if (!sameUnit(unit, landing) || (await roomOn(payeeTally, other(payeeTally.side))) < landing.units) return { recorded: [], routes: [] }
	const payee = { member: { types: [MemberTypes.participant, MemberTypes.voter], address: { key: memberKey } } }
	return reverseStep(party, payeeTally, query.sessionCode, (ports, forward) =>
		startReverseFor(ports, query, { linkId: payeeTally.id, intents: { L: landing }, payee }, forward),
	)
}

/**
 * A reverse step on `tally`, from a reverse query there or a start on the payee's behalf: joined to the
 * searcher's query the party holds and answered, or carried upstream.
 */
async function reverseStep(
	party: SearchParty,
	tally: LiftTally,
	sessionCode: string,
	take: (ports: SearchPorts<Terms, null>, forward: HeldQuery<Terms, null>[]) => Promise<ReverseStep<Terms, null>>,
): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	await mustBeAgentOn(tally, party.agentOn(tally).publicKey)
	const forward = [...ownStart(party, sessionCode), ...(await heldBy(party, sessionCode, false))]
	const step = await take(await portsFor(party, sessionCode), forward)
	if (!step.taken) return { recorded: [], routes: [] }
	const recorded: Recorded[] = []
	const routes: Route[] = []
	for (const join of step.joins) {
		const answering = join.linkId === undefined ? undefined : party.tallies.find(t => t.id === join.linkId)
		if (answering) recorded.push(...(await recordAnswer(party, answering, sessionCode, join.plans)))
		else routes.push(...join.plans)
	}
	return { recorded: [...recorded, ...(await recordOnward(party, step.onward, true))], routes }
}

/**
 * The partner has answered the party's query on `tally`: answer on in turn on the tally the party's
 * own query came in on. At the searcher there is none, and the routes come back instead.
 */
export async function takeAnswers(party: SearchParty, tally: LiftTally, sessionCode: string): Promise<{ recorded: Recorded[]; routes: Route[] }> {
	const onward = await queryOn(tally, sessionCode, tally.side, false)
	if (!onward) return { recorded: [], routes: [] }
	const inbound = inboundOf(party, onward)
	if (inbound) await mustBeAgentOn(inbound, party.agentOn(inbound).publicKey)
	const step = await considerAnswer(await portsFor(party, sessionCode), onward, await answersOn(tally, sessionCode, other(tally.side)), inbound?.id)
	if (!step.taken) return { recorded: [], routes: [] }
	if (!inbound) return { recorded: [], routes: [...step.answer] }
	return { recorded: await recordAnswer(party, inbound, sessionCode, step.answer), routes: [] }
}

/**
 * Every complete route the searcher's tallies hold, best first: what it chooses a lift from. Answers
 * to its queries, and routes the payee's end brought all the way back to it.
 */
export async function routesFound(party: SearchParty, query: UniQuery<Terms>): Promise<Route[]> {
	const routes: Route[] = []
	for (const tally of party.tallies) routes.push(...(await takeAnswers(party, tally, query.sessionCode)).routes)
	const ports = await portsFor(party, query.sessionCode)
	for (const held of await heldBy(party, query.sessionCode, true)) {
		const step = await considerReverse(ports, held.record, held.linkId!, [{ record: { query, plan: { path: [], members: [] } } }])
		if (step.taken) routes.push(...step.joins.flatMap(join => join.plans))
	}
	// A route is complete once every party on it has set the amount on its incoming tally.
	return rankPlans(
		routes.filter(route => route.path.every(link => (link.intents.L?.units ?? 0) > 0)),
		query,
	)
}

/** The party's tallies on which this machine is one of its agents. */
async function actingOn(party: SearchParty): Promise<LiftTally[]> {
	const acting = await Promise.all(party.tallies.map(async tally => ((await isAgentOn(tally, party.agentOn(tally).publicKey)) ? tally : undefined)))
	return acting.filter(tally => tally !== undefined)
}

/** The search the party started itself, as a held query with no tally, if this is one. */
function ownStart(party: SearchParty, sessionCode: string): HeldQuery<Terms, null>[] {
	const query = party.searchOf?.(sessionCode)
	return query ? [{ record: { query, plan: { path: [], members: [] } } }] : []
}

/** The queries of a search the party's partners recorded on its tallies, one way. */
async function heldBy(party: SearchParty, sessionCode: string, reverse: boolean): Promise<HeldQuery<Terms, null>[]> {
	const held: HeldQuery<Terms, null>[] = []
	for (const tally of party.tallies) {
		const record = await queryOn(tally, sessionCode, other(tally.side), reverse)
		if (record) held.push({ linkId: tally.id, record })
	}
	return held
}

/**
 * The search's ports for one step of the party's in search `sessionCode`: its tallies' units, and for
 * setting amounts, what it can take in and its clutch on each of its tallies, by nonce.
 */
async function portsFor(party: SearchParty, sessionCode: string): Promise<SearchPorts<Terms, null>> {
	const units = new Map(await Promise.all(party.tallies.map(async tally => [tally.id, await unitOn(tally)] as const)))
	const standings = await Promise.all(party.tallies.map(async tally => [makeNonce(sessionCode, tally.id), await standingOn(tally, tally.side)] as const))
	const charges: Charges = {
		intake: new Map(standings.map(([nonce, standing]) => [nonce, intakeOf(standing)])),
		clutch: new Map(standings.map(([nonce, standing]) => [nonce, standing.clutch])),
	}
	const base = party.hooks ?? defaultHooks<Terms, null>()
	return {
		hooks: {
			...base,
			annotateReturn: ctx => {
				const plan = base.annotateReturn ? base.annotateReturn(ctx) : ctx.plan
				return plan && ctx.inboundNonce ? amountIn(party, plan, ctx.inboundNonce, charges) : plan
			},
		},
		hasher: nobleHasher,
		// Only the tallies this machine may act for its party on are offered: its rows elsewhere would not stand.
		findAddress: findAddressFor({ ...party, tallies: await actingOn(party) }, units),
		now: party.now,
		...(party.ownKeys ? { ownKeys: party.ownKeys } : {}),
		...(party.spread ? { spread: party.spread } : {}),
	}
}

/** What a party takes in and charges on each of its tallies, by nonce. */
interface Charges {
	readonly intake: ReadonlyMap<string, Intake>
	readonly clutch: ReadonlyMap<string, number>
}

const NO_INTAKE: Intake = { free: 0, rewarded: 0, rewardPpm: 0 }

/**
 * On the way back, the party sets what it takes in on its incoming tally (`fees.ts`): what it gives
 * on the next one, with its clutch there, converted at its own price where the two tallies' units
 * differ, with its reward on the incoming tally on what goes past its target. Where the route ends at
 * the party (it is the payee) it takes in the amount as it stands. A route it cannot convert, or that
 * would take in more than its bound allows, is dropped.
 */
function amountIn(party: SearchParty, plan: Route, inboundNonce: string, charges: Charges): Route | undefined {
	const at = plan.path.findIndex(link => link.nonce === inboundNonce)
	const incoming = plan.path[at]?.intents.L
	if (!incoming) return undefined
	const next = plan.path[at + 1]
	const intake = charges.intake.get(inboundNonce) ?? NO_INTAKE
	const units = next?.intents.L ? carried(party.quote, incoming, next.intents.L, charges.clutch.get(next.nonce) ?? 0, intake) : payeeIntake(incoming.units, intake)
	if (units === undefined || units <= 0n) return undefined
	return { ...plan, path: plan.path.map((link, index) => (index === at ? { ...link, intents: { ...link.intents, L: { ...incoming, units: Number(units) } } } : link)) }
}

/**
 * The party's part in a search, from its tallies: itself as a member (the payee decides, so a target
 * votes), whether it is the target, which partners may answer for it (their answerable targets), and
 * which tallies are worth a query.
 */
function findAddressFor(party: SearchParty, units: ReadonlyMap<string, Unit>): FindAddressFunc<Terms, null> {
	return async (query, inLinkId, direction) => {
		if (direction === 'reverse') return reverseAddress(party, units, query, inLinkId)
		const target = query.target.address.key
		const payee = await asPayee(party, target)
		// The payee is the target only where it is reached over a tally it chose to be paid on.
		const isTarget = payee !== undefined && (payee.tallies.size === 0 || (inLinkId !== undefined && payee.tallies.has(inLinkId)))
		const inbound = inLinkId === undefined ? undefined : units.get(inLinkId)
		const offers = await Promise.all(party.tallies.map(async tally => ({ tally, terms: await offerOn(party, tally, units.get(tally.id)!, query, inbound) })))
		const open = offers.filter((offer): offer is { tally: LiftTally; terms: Record<string, Terms> } => offer.terms !== undefined)
		const exact = open.filter(offer => sameUnit(offer.terms.L, query.intents.L))
		const answering = await Promise.all(exact.map(async offer => ({ offer, memberKey: await partnerMemberKeyFor(offer.tally, target, party.today()) })))
		const result: FindResult<Terms, null> = {
			self: {
				member: {
					types: isTarget ? [MemberTypes.participant, MemberTypes.voter] : [MemberTypes.participant],
					address: { key: (isTarget && payee.memberKey) || party.memberKey(query.sessionCode) },
				},
			},
			selfIsMatch: isTarget,
			peerMatch: answering.flatMap(({ offer, memberKey }) =>
				memberKey === undefined
					? []
					: [{ match: { member: { types: [MemberTypes.participant, MemberTypes.voter], address: { key: memberKey } } }, link: { id: offer.tally.id, intents: offer.terms } }],
			),
			candidates: open.map(offer => ({ id: offer.tally.id, intents: offer.terms })),
		}
		return result
	}
}

/**
 * The party's part in a search from the payee's end: itself as a member, and the tallies it could take
 * the value in on. The payee takes in the landing amount, on a tally in the landing unit it has room
 * for; a party further up offers any tally it has room on and can convert from into the unit it gives
 * in, its amount set as it adds itself.
 */
async function reverseAddress(party: SearchParty, units: ReadonlyMap<string, Unit>, query: UniQuery<Terms>, outLinkId: string | undefined): Promise<FindResult<Terms, null>> {
	const landing = query.intents.L
	const payee = await asPayee(party, query.target.address.key)
	const outgoing = outLinkId === undefined ? undefined : units.get(outLinkId)
	const candidates: { id: string; intents: Record<string, Terms> }[] = []
	for (const tally of party.tallies) {
		if (tally.id === outLinkId) continue
		// The payee starts only from the tallies it chose to be paid on, where it chose any.
		if (!outgoing && payee && payee.tallies.size > 0 && !payee.tallies.has(tally.id)) continue
		const unit = units.get(tally.id)!
		const terms = outgoing ? reverseOffer(party, unit, outgoing) : sameUnit(unit, landing) ? { units: landing.units, ...unit } : undefined
		if (terms && (await roomOn(tally, tally.side)) >= Math.max(terms.units, 1)) candidates.push({ id: tally.id, intents: { L: terms } })
	}
	return {
		self: {
			member: {
				types: payee ? [MemberTypes.participant, MemberTypes.voter] : [MemberTypes.participant],
				address: { key: payee?.memberKey ?? party.memberKey(query.sessionCode) },
			},
		},
		selfIsMatch: false,
		candidates,
	}
}

/** A tally in `unit` the party could take value in on to give it in `outgoing`'s unit: its amount set as the party adds itself. */
function reverseOffer(party: SearchParty, unit: Unit, outgoing: Unit): Terms | undefined {
	if (unit.denom !== outgoing.denom && !party.quote?.(unit.denom, outgoing.denom)) return undefined
	return { units: 0, ...unit }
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

/** The key `side` is paid under on `tally` for `target`, as its latest answerable target there says, still standing today. */
async function memberKeyOn(tally: LiftTally, side: 'S' | 'F', target: string, today: string): Promise<string | undefined> {
	const [row] = await tally.read<{ MemberKey: string }>(
		'select MemberKey from App.AnswerableTarget where Target = ? and Holder = ? and (Until is null or Until >= ?) order by At desc limit 1',
		[target, side, today],
	)
	return row?.MemberKey
}

/** The key the partner on `tally` is paid under for `target`: this party may answer for it there. */
const partnerMemberKeyFor = (tally: LiftTally, target: string, today: string) => memberKeyOn(tally, other(tally.side), target, today)

/**
 * The party as the payee for `target`, if it is one: the tallies it recorded the ID on (where it chose to
 * be paid; none recorded, any), and the key it is paid under, from those records.
 */
async function asPayee(party: SearchParty, target: string): Promise<{ tallies: ReadonlySet<string>; memberKey?: string } | undefined> {
	if (!party.targets.includes(target)) return undefined
	const keys = await Promise.all(party.tallies.map(async tally => ({ id: tally.id, key: await memberKeyOn(tally, tally.side, target, party.today()) })))
	const recorded = keys.filter(entry => entry.key !== undefined)
	return { tallies: new Set(recorded.map(entry => entry.id)), ...(recorded[0]?.key ? { memberKey: recorded[0].key } : {}) }
}

/** Record each onward query on a tally that carries none of this search from the party yet: one per search per tally. */
async function recordOnward(party: SearchParty, onward: readonly OnwardQuery<Terms, null>[], reverse: boolean): Promise<Recorded[]> {
	const recorded: Recorded[] = []
	for (const { linkId, record } of onward) {
		const tally = party.tallies.find(t => t.id === linkId)
		const sessionCode = record.query.sessionCode
		if (!tally || (await queryOn(tally, sessionCode, tally.side, reverse))) continue
		const row = await routeQuery({ tallyCid: tally.id, sessionCode, asker: tally.side, reverse, query: encodeValue(record), at: isoAt(party), agent: party.agentOn(tally) })
		await tally.write([row])
		recorded.push({ tally, kind: reverse ? 'reverse' : 'query', sessionCode })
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

async function queryOn(tally: LiftTally, sessionCode: string, asker: 'S' | 'F', reverse: boolean): Promise<Query | undefined> {
	const [row] = await tally.read<{ Query: string }>('select Query from App.LiftQuery where SessionCode = ? and Asker = ? and Reverse = ?', [
		sessionCode,
		asker,
		reverse ? 1 : 0,
	])
	return row ? (decodeValue(row.Query) as Query) : undefined
}

async function answersOn(tally: LiftTally, sessionCode: string, answerer: 'S' | 'F'): Promise<Route[]> {
	const rows = await tally.read<{ Answer: string }>('select Answer from App.LiftAnswer where SessionCode = ? and Answerer = ? order by Number', [
		sessionCode,
		answerer,
	])
	return rows.flatMap(row => decodeValue(row.Answer) as Route[])
}

const isoAt = (party: SearchParty) => new Date(party.now()).toISOString()
