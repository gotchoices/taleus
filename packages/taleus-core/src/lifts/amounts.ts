/**
 * What a lift's amounts depend on, read from a party's tallies: each tally's unit (its contract), and
 * each side's trading variables and reserved balance there. TallyNet's standard terms (`tallynet/terms`)
 * do the arithmetic; route search (`search.ts`) and the check before a promise (`hold.ts`) hand it these.
 */
import { intakeAt, type Standing as TermsStanding, type Unit } from 'tallynet'
import type { LiftTally } from './tally.js'

export type Side = 'S' | 'F'

export const other = (side: Side): Side => (side === 'S' ? 'F' : 'S')

/** The tally's unit of account, as its latest contract states it. */
export async function unitOn(tally: LiftTally): Promise<Unit> {
	const [contract] = await tally.read<{ Denomination: string; DenominationDivisor: number }>(
		'select Denomination, DenominationDivisor from App.TallyContract order by Number desc limit 1',
	)
	if (!contract) throw new Error(`tally ${tally.id} has no contract`)
	return { denom: contract.Denomination, divisor: contract.DenominationDivisor }
}

/** One side's trading variables on a tally and its reserved balance there (positive: its partner owes it), with its clutch. */
export interface Standing extends TermsStanding {
	readonly clutch: number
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

/** How much `receiver` can take in on `tally` through lifts. */
export async function roomOn(tally: LiftTally, receiver: Side): Promise<number> {
	const intake = intakeAt(await standingOn(tally, receiver))
	return intake.free + intake.rewarded
}
