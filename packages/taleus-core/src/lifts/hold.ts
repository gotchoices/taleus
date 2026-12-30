/**
 * Value set aside and released on the party's tallies: TallyNet's `resource` port.
 *
 * When the party promises in a lift, it sets value aside on each tally where it gives: a conditional
 * chit, signed by its agent and naming its per-lift key, recorded with the lift's core. When a tally's part of the lift is decided,
 * the party records the outcome there: a lift chit if the lift committed, a release if it did not,
 * each with its agent's validity claim and the facts on that tally that prove it. Both partners of a
 * tally release it, so an outcome already recorded is left as it is: recording twice records once.
 */
import type { TrxParticipantResource } from 'tallynet'
import { conditionalChit, liftChit, liftRelease, type AgentSigner } from '../tally/lifts.js'
import { factKeysOn, liftRefOf, liftRowsFor, tallyFor, type LiftTally } from './tally.js'

/** What a lift's route says of one tally (its `L` terms): how much moves on it, in its own unit. */
export interface LiftLinkTerms {
	units: number
	/** The tally's unit of account, and how many of `units` make one of it. */
	denom: string
	divisor: number
}

export interface HoldOptions {
	/** The party's tallies. */
	readonly tallies: readonly LiftTally[]
	/** The party's agent key on `tally`: one its trading variables there name. */
	readonly agentOn: (tally: LiftTally) => AgentSigner
	/** Today, as a tally dates its rows (`YYYY-MM-DD`). */
	readonly today: () => string
	/** How long a conditional chit stands before it is stale (advisory): the date it expires. */
	readonly expiryAfter: (today: string) => string
}

type Hold = Required<Pick<TrxParticipantResource<unknown, unknown>, 'promise' | 'release'>>

export function tallyHold(options: HoldOptions): Hold {
	return {
		async promise(ctx) {
			for (const link of ctx.outLinks) {
				const tally = tallyFor(options.tallies, ctx.record, link.nonce)
				if (!tally) continue
				const liftId = ctx.record.transactionCode
				if (await holds(tally, 'PendingLift', liftId)) continue
				const today = options.today()
				// The conditional chit names the lift, so the lift's core goes on the tally with it.
				await tally.write([
					...(await liftRowsFor(tally, liftRefOf(ctx.record as never))),
					await conditionalChit({
						tallyCid: tally.id,
						liftId,
						liftKey: ctx.member.address.key,
						issuer: tally.side,
						units: unitsOf(link.intents),
						date: today,
						expiry: options.expiryAfter(today),
						agent: options.agentOn(tally),
					}),
				])
			}
		},

		async release(ctx) {
			const link = ctx.outLinks[0] ?? ctx.inLinks[0]
			const tally = link && tallyFor(options.tallies, ctx.record, link.nonce)
			if (!tally) return
			const liftId = ctx.record.transactionCode
			const [chit] = await tally.read<{ Issuer: 'S' | 'F'; Units: number; Date: string }>(
				'select Issuer, Units, Date from App.PendingLift where LiftId = ?',
				[liftId],
			)
			// Nothing set aside on this tally (its giver never promised): nothing to settle or release.
			if (!chit) return
			if ((await holds(tally, 'Ledger', liftId)) || (await holds(tally, 'LiftVoid', liftId))) return
			const proof = await factKeysOn(tally, liftId)
			const agent = options.agentOn(tally)
			if (ctx.success) {
				const [contract] = await tally.read<{ Number: number }>('select max(Number) as Number from App.TallyContract')
				await tally.write([
					await liftChit({
						tallyCid: tally.id,
						liftId,
						id: `lift:${liftId}`,
						contractNumber: contract?.Number ?? 1,
						issuer: chit.Issuer,
						units: chit.Units,
						date: chit.Date,
						proof,
						agent,
					}),
				])
			} else {
				await tally.write([await liftRelease({ tallyCid: tally.id, liftId, proof, agent })])
			}
		},
	}
}

/** Whether the tally holds a row of `table` for this lift. */
async function holds(tally: LiftTally, table: 'PendingLift' | 'Ledger' | 'LiftVoid', liftId: string): Promise<boolean> {
	return (await tally.read(`select 1 from App.${table} where LiftId = ?`, [liftId])).length > 0
}

/** The units a route moves on a tally, from its `L` terms; a route without them is malformed. */
function unitsOf(intents: Record<string, unknown>): number {
	const units = (intents.L as Partial<LiftLinkTerms> | undefined)?.units
	if (typeof units !== 'number' || !Number.isInteger(units) || units <= 0) {
		throw new Error(`a lift's route names no units for this tally: ${JSON.stringify(intents)}`)
	}
	return units
}
