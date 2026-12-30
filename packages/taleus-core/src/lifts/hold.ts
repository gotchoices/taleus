/**
 * Value set aside and released on the party's tallies: TallyNet's `resource` port.
 *
 * Before the party promises, it checks the route's amounts on its own tallies against its trading
 * variables and prices as they stand now (`amounts.ts`): a party in the middle must be offered at least
 * what it would charge to carry the lift, and a payee must have room for what it is to receive. The
 * route was priced on the way back of its search, and either may have moved since. The originator of
 * a circular lift is checked as a party in the middle of its own loop.
 *
 * When the party promises in a lift, it sets value aside on each tally where it gives: a conditional
 * chit, signed by its agent and naming its per-lift key, recorded with the lift's core. When a tally's part of the lift is decided,
 * the party records the outcome there: a lift chit if the lift committed, a release if it did not,
 * each with its agent's validity claim and the facts on that tally that prove it. Both partners of a
 * tally release it, so an outcome already recorded is left as it is: recording twice records once.
 */
import type { TrxParticipantResource } from 'tallynet'
import { conditionalChit, liftChit, liftRelease, type AgentSigner } from '../tally/lifts.js'
import { isAgentOn, mustBeAgentOn } from './agents.js'
import { carried, intakeOf, payeeIntake, standingOn, type Quote } from './amounts.js'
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
	/** The party's rate to convert between units, from its signed prices; none, no conversion. */
	readonly quote?: Quote
}

type Hold = Required<Pick<TrxParticipantResource<unknown, unknown>, 'shouldPromise' | 'promise' | 'release'>>

export function tallyHold(options: HoldOptions): Hold {
	return {
		async shouldPromise(ctx) {
			// A payer chose its route and pays what it says. The originator of a circular lift is in the
			// middle of its own loop, and acting on its own it holds to its prices and trading variables
			// like any party there: what comes back must cover what it gives.
			const originator = ctx.record.topology.members[0]?.address.key === ctx.member.address.key
			if (originator && ctx.inLinks.length === 0) return agentOnEvery(options, ctx.outLinks.map(link => tallyFor(options.tallies, ctx.record, link.nonce)))
			const [inLink] = ctx.inLinks
			const inTally = inLink && tallyFor(options.tallies, ctx.record, inLink.nonce)
			if (!inTally || ctx.inLinks.length > 1 || ctx.outLinks.length > 1) return false
			const incoming = termsOf(inLink.intents)
			// What the party can take in for this lift: its upstream partner's chit has reserved it already.
			const intake = intakeOf(await standingOn(inTally, inTally.side, ctx.record.transactionCode))
			const [outLink] = ctx.outLinks
			if (!outLink) return !originator && payeeIntake(incoming.units, intake) !== undefined && (await paidHere(options, inTally, ctx.member.address.key))
			const outTally = tallyFor(options.tallies, ctx.record, outLink.nonce)
			// The conditional chit on the outgoing tally is this machine's to sign: it must be an agent there.
			if (!outTally || !(await isAgentOn(outTally, options.agentOn(outTally).publicKey))) return false
			const clutch = (await standingOn(outTally, outTally.side)).clutch
			const need = carried(options.quote, incoming, termsOf(outLink.intents), clutch, intake)
			return need !== undefined && BigInt(incoming.units) >= need
		},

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
			// The outcome is recorded by an agent of either party; if this machine is not one, another does it.
			await mustBeAgentOn(tally, agent.publicKey)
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

/**
 * Whether the payee takes payment on `tally` under `memberKey`: where it recorded that key with an
 * answerable target on any of its tallies, it chose where to be paid, and only those tallies will do.
 */
async function paidHere(options: HoldOptions, tally: LiftTally, memberKey: string): Promise<boolean> {
	const standing = (on: LiftTally) =>
		on.read('select 1 from App.AnswerableTarget where Holder = ? and MemberKey = ? and (Until is null or Until >= ?)', [on.side, memberKey, options.today()])
	if ((await standing(tally)).length > 0) return true
	for (const other of options.tallies) if ((await standing(other)).length > 0) return false
	return true
}

/** Whether this machine is an agent of its party on every one of these tallies (each one the lift names). */
async function agentOnEvery(options: HoldOptions, tallies: readonly (LiftTally | undefined)[]): Promise<boolean> {
	for (const tally of tallies) if (!tally || !(await isAgentOn(tally, options.agentOn(tally).publicKey))) return false
	return true
}

/** Whether the tally holds a row of `table` for this lift. */
async function holds(tally: LiftTally, table: 'PendingLift' | 'Ledger' | 'LiftVoid', liftId: string): Promise<boolean> {
	return (await tally.read(`select 1 from App.${table} where LiftId = ?`, [liftId])).length > 0
}

/** The units a route moves on a tally, from its `L` terms; a route without them is malformed. */
function unitsOf(intents: Record<string, unknown>): number {
	return termsOf(intents).units
}

/** A route's `L` terms on a tally: how much, in what unit; a route without them is malformed. */
function termsOf(intents: Record<string, unknown>): LiftLinkTerms {
	const terms = intents.L as Partial<LiftLinkTerms> | undefined
	const { units, denom, divisor } = terms ?? {}
	if (typeof units !== 'number' || !Number.isInteger(units) || units <= 0 || typeof denom !== 'string' || typeof divisor !== 'number') {
		throw new Error(`a lift's route names no amount for this tally: ${JSON.stringify(intents)}`)
	}
	return { units, denom, divisor }
}
