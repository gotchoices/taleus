/**
 * Whether this machine may act for its party on a tally: it is one of the party's current agents there
 * (`CurrentAgent`, from the trading variables), so its rows there stand (docs/architecture.md § Keys).
 * Which machine takes up a piece of lift work is cadre-task's to decide; a machine that is not an agent
 * on a tally its step needs declines, and the task goes to the next.
 */
import type { Side } from './amounts.js'
import type { LiftTally } from './tally.js'

/** A step reached a machine that may not act for its party on the tally it needs. The task should go to another machine. */
export class NotAnAgent extends Error {
	constructor(readonly tallyId: string) {
		super(`this machine is not an agent of its party on tally ${tallyId}`)
		this.name = 'NotAnAgent'
	}
}

/** Whether `publicKey` is a current agent of the party holding `side` on `tally`. */
export async function isAgentOn(tally: LiftTally, publicKey: string, side: Side = tally.side): Promise<boolean> {
	const rows = await tally.read(
		'select 1 from App.CurrentAgent where PublicKey = ? and Sid = (select case when ? = \'S\' then StockSid else FoilSid end from App.TallyCore)',
		[publicKey, side],
	)
	return rows.length > 0
}

/** Refuse a step on a tally where this machine is not an agent of its party. */
export async function mustBeAgentOn(tally: LiftTally, publicKey: string): Promise<void> {
	if (!(await isAgentOn(tally, publicKey))) throw new NotAnAgent(tally.id)
}
