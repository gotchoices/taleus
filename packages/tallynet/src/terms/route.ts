/**
 * The standard terms on a route, out and back (docs/design.md § Multiple denominations, § The outward
 * pass). On the way out only the landing amount is known, in the landing unit: a party offers a tally in
 * that unit for that amount where its partner has room for it, and a tally in another unit, its amount
 * left to be set, where its partner has any room and the party can convert into it. On the way back each
 * party sets what it takes in on its incoming tally from what it gives on the next, with its fees and at
 * its own rate ({@link amountsOnReturn}, an `annotateReturn` hook), so the exact amounts and the checks
 * that need them are made backward from the payee, each party with only its own prices and rates.
 */
import type { Plan } from '../discovery/types.js'
import { convertBoundary } from './convert.js'
import { grossUp, takeIn, type Intake } from './fees.js'
import { LIFT_INTENT, sameUnit, type LiftTerms, type Quote, type Unit } from './terms.js'

/** What a party takes in and charges on each of its tallies, by the tally's nonce in the search. */
export interface Charges {
	/** What it can take in on the tally, and its reward there. */
	readonly intake: ReadonlyMap<string, Intake>
	/** Its clutch on giving on the tally, ppm. */
	readonly clutch: ReadonlyMap<string, number>
}

const NO_INTAKE: Intake = { free: 0, rewarded: 0, rewardPpm: 0 }

/** Where a party can convert value taken in `from` into value given in `to`: the same denomination needs no rate. */
export function canConvert(quote: Quote | undefined, from: Unit, to: Unit): boolean {
	return from.denom === to.denom || Boolean(quote?.(from.denom, to.denom))
}

/**
 * What a party offers on a tally in `unit` on the way out, reached over a tally in `inbound` (none at the
 * searcher), its partner there able to take in `room`: the landing amount on a tally in the landing unit,
 * an amount to be set on the way back on any other it can convert into; none where it cannot.
 */
export function offerOut(unit: Unit, landing: LiftTerms, inbound: Unit | undefined, room: number, quote?: Quote): LiftTerms | undefined {
	if (inbound && !canConvert(quote, inbound, unit)) return undefined
	const exact = sameUnit(unit, landing)
	if (room < (exact ? landing.units : 1)) return undefined
	return { units: exact ? landing.units : 0, denom: unit.denom, divisor: unit.divisor }
}

/**
 * What a party offers on a tally in `unit` it could take value in on, on a search from the payee's end,
 * to give it on a tally in `outgoing`: an amount to be set as the party adds itself; none where it cannot
 * convert. The payee itself offers the landing amount, on a tally in the landing unit ({@link offerToPayee}).
 */
export function offerIn(unit: Unit, outgoing: Unit, room: number, quote?: Quote): LiftTerms | undefined {
	if (!canConvert(quote, unit, outgoing) || room < 1) return undefined
	return { units: 0, denom: unit.denom, divisor: unit.divisor }
}

/** What the payee takes in on a tally in `unit`: the landing amount, where the unit is the landing one and it has room. */
export function offerToPayee(unit: Unit, landing: LiftTerms, room: number): LiftTerms | undefined {
	return sameUnit(unit, landing) && room >= landing.units ? { ...landing } : undefined
}

/**
 * What a party in the middle of a route takes in on `incoming` to give `outgoing`: its clutch on what it
 * gives, its rate where the units differ, then its reward past its target on what it takes in. None
 * where it cannot convert or its bound will not take it.
 */
export function carried(quote: Quote | undefined, incoming: Unit, outgoing: LiftTerms, clutchPpm: number, intake: Intake): bigint | undefined {
	if (outgoing.units <= 0) return undefined
	const given = grossUp(BigInt(outgoing.units), clutchPpm)
	if (given === undefined) return undefined
	const converted = convertedIn(quote, incoming, outgoing, given)
	return converted === undefined ? undefined : takeIn(converted, intake)
}

/** The payee takes in what reaches it, within its bound; it charges no one for being paid. */
export function payeeIntake(units: number, intake: Intake): bigint | undefined {
	return units <= intake.free + intake.rewarded ? BigInt(units) : undefined
}

/**
 * The return-path hook for standard terms: the party sets what it takes in on its incoming tally from
 * what it gives on the next one ({@link carried}), or, where the route ends at it, takes in the amount as
 * it stands ({@link payeeIntake}). A route it cannot carry is dropped. The searcher, with no incoming
 * tally, leaves the route as it is.
 */
export function amountsOnReturn<TPayload>(charges: Charges, quote?: Quote): (ctx: { plan: Plan<LiftTerms, TPayload>; inboundNonce?: string }) => Plan<LiftTerms, TPayload> | undefined {
	return ({ plan, inboundNonce }) => {
		if (inboundNonce === undefined) return plan
		const at = plan.path.findIndex(link => link.nonce === inboundNonce)
		const incoming = plan.path[at]?.intents[LIFT_INTENT]
		if (!incoming) return undefined
		const next = plan.path[at + 1]
		const intake = charges.intake.get(inboundNonce) ?? NO_INTAKE
		const outgoing = next?.intents[LIFT_INTENT]
		const units = outgoing ? carried(quote, incoming, outgoing, charges.clutch.get(next.nonce) ?? 0, intake) : payeeIntake(incoming.units, intake)
		if (units === undefined || units <= 0n) return undefined
		const set = { ...incoming, units: Number(units) }
		return { ...plan, path: plan.path.map((link, index) => (index === at ? { ...link, intents: { ...link.intents, [LIFT_INTENT]: set } } : link)) }
	}
}

/** Whether every party on a route has set its amount: a route the searcher can start a lift on. */
export function amountsSet<TPayload>(plan: Plan<LiftTerms, TPayload>): boolean {
	return plan.path.every(link => (link.intents[LIFT_INTENT]?.units ?? 0) > 0)
}

/** `units` given in `outgoing`'s unit, as an amount in `incoming`'s: the same, or converted at the party's rate. */
function convertedIn(quote: Quote | undefined, incoming: Unit, outgoing: Unit, units: bigint): bigint | undefined {
	if (sameUnit(incoming, outgoing)) return units
	// One denomination at two divisors converts by the divisors alone; two denominations need a rate.
	const rate = incoming.denom === outgoing.denom ? { rateNum: 1n, rateDen: 1n } : quote?.(incoming.denom, outgoing.denom)
	if (!rate) return undefined
	return convertBoundary({ reqOut: units, rateNum: rate.rateNum, rateDen: rate.rateDen, divisorIn: incoming.divisor, divisorOut: outgoing.divisor })
}
