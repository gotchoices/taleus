/**
 * The amounts a lift carries on a party's tallies: each tally's unit, what the party can take in on
 * it and at what reward, its clutch there, and what a party in the middle of a route must take in to
 * give what it gives (`fees.ts`, `convert.ts`). Route search sets amounts with these on the way back
 * (`search.ts`); a party checks them again before it promises (`hold.ts`).
 */
import { convertBoundary, type RateQuote } from './convert.js'
import { grossUp, takeIn, type Intake } from './fees.js'
import type { LiftLinkTerms } from './hold.js'
import type { LiftTally } from './tally.js'

export type Side = 'S' | 'F'

export const other = (side: Side): Side => (side === 'S' ? 'F' : 'S')

/** The party's rate to take value in `fromDenom` and give it in `toDenom`, from its signed prices; none, no conversion. */
export type Quote = (fromDenom: string, toDenom: string) => RateQuote | null

export type Unit = Pick<LiftLinkTerms, 'denom' | 'divisor'>

export const sameUnit = (a: Unit, b: Unit): boolean => a.denom === b.denom && a.divisor === b.divisor

/** The tally's unit of account, as its latest contract states it. */
export async function unitOn(tally: LiftTally): Promise<Unit> {
	const [contract] = await tally.read<{ Denomination: string; DenominationDivisor: number }>(
		'select Denomination, DenominationDivisor from App.TallyContract order by Number desc limit 1',
	)
	if (!contract) throw new Error(`tally ${tally.id} has no contract`)
	return { denom: contract.Denomination, divisor: contract.DenominationDivisor }
}

/** One side's trading variables on a tally and its reserved balance there (positive: its partner owes it). */
export interface Standing {
	readonly target: number
	readonly bound: number
	readonly reward: number
	readonly clutch: number
	readonly balance: number
}

/**
 * `side`'s standing on `tally`. With `excludingLift`, as if that lift's conditional chit were not
 * there: what the side could take in for that lift, which its own chit has already reserved.
 */
export async function standingOn(tally: LiftTally, side: Side, excludingLift?: string): Promise<Standing> {
	const [row] = await tally.read<{ Target: number; Bound: number; Reward: number; Clutch: number; Balance: number }>(
		`select T.Target, T.Bound, T.Reward, T.Clutch, B.Balance
			from App.CurrentTradingVariable T join App.ReservedPerspectiveBalance B on B.Sid = T.Sid
			where T.Sid = (select case when ? = 'S' then StockSid else FoilSid end from App.TallyCore)`,
		[side],
	)
	if (!row) return { target: 0, bound: 0, reward: 0, clutch: 0, balance: 0 }
	const held = excludingLift === undefined ? 0 : await heldFor(tally, side, excludingLift)
	return { target: row.Target, bound: row.Bound, reward: row.Reward, clutch: row.Clutch, balance: row.Balance - held }
}

/** What a lift's open conditional chit on `tally` adds to `side`'s reserved balance. */
async function heldFor(tally: LiftTally, side: Side, liftId: string): Promise<number> {
	const [chit] = await tally.read<{ Issuer: Side; Units: number }>('select Issuer, Units from App.OpenPendingLift where LiftId = ?', [liftId])
	if (!chit) return 0
	// A chit moves the tally balance toward the side that did not issue it (foil +, stock −, as SettledBalance).
	return chit.Issuer === side ? -chit.Units : chit.Units
}

/**
 * What a side takes in through lifts at a standing, as the schema's `LiftLading` reads it: free up to
 * its target, then up to its bound at its reward.
 */
export function intakeOf(standing: Standing): Intake {
	const { target, bound, balance } = standing
	return {
		free: Math.max(0, Math.min(target, bound) - balance),
		rewarded: Math.max(0, bound - Math.max(balance, target)),
		rewardPpm: standing.reward,
	}
}

/** How much `receiver` can take in on `tally` through lifts. */
export async function roomOn(tally: LiftTally, receiver: Side): Promise<number> {
	const intake = intakeOf(await standingOn(tally, receiver))
	return intake.free + intake.rewarded
}

/**
 * What a party in the middle of a route takes in on `incoming` to give `outgoing`: its clutch on what
 * it gives, its price where the units differ, then its reward past its target on what it takes in.
 * None where it cannot convert or its bound will not take it.
 */
export function carried(quote: Quote | undefined, incoming: Unit, outgoing: LiftLinkTerms, clutchPpm: number, intake: Intake): bigint | undefined {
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

/** `units` given in `outgoing`'s unit, as an amount in `incoming`'s: the same, or converted at the party's price. */
function convertedIn(quote: Quote | undefined, incoming: Unit, outgoing: Unit, units: bigint): bigint | undefined {
	if (sameUnit(incoming, outgoing)) return units
	// One denomination at two divisors converts by the divisors alone; two denominations need a price.
	const rate = incoming.denom === outgoing.denom ? { rateNum: 1n, rateDen: 1n } : quote?.(incoming.denom, outgoing.denom)
	if (!rate) return undefined
	return convertBoundary({ reqOut: units, rateNum: rate.rateNum, rateDen: rate.rateDen, divisorIn: incoming.divisor, divisorOut: outgoing.divisor })
}
