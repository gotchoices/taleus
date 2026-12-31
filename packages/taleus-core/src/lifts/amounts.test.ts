import { trading } from '../tally/test-harness.js'
import { intakeAt } from 'tallynet'
import { standingOn } from './amounts.js'
import type { LiftTally } from './tally.js'

/*
 * What a party can take in through lifts is computed in code, so a check can leave out the lift's own
 * conditional chit; it must read exactly as the schema's `LiftLading` does.
 */

describe('a side’s intake on a tally', () => {
	it('reads as LiftLading does, with balances owed either way', async () => {
		const t = await trading({ samGrants: 50_000 })
		await t.tally.propose(t.authorizeAgents({ target: 1000, bound: 8000, reward: 20_000 }))
		const tally = (side: 'S' | 'F'): LiftTally => ({
			id: t.cid,
			side,
			read: (sql, params) => t.tally.sees(side === 'S' ? t.jan : t.sam, sql, params),
			write: rows => t.tally.propose(rows),
		})
		const lading = async (side: 'S' | 'F') =>
			t.tally.seesOne<{ FreeUnits: number; RewardedUnits: number; Reward: number }>(
				t.jan,
				`select FreeUnits, RewardedUnits, Reward from App.LiftLading
					where ReceiverSid = (select case when ? = 'S' then StockSid else FoilSid end from App.TallyCore)`,
				[side],
			)
		for (const [seq, units, issuer] of [
			[0, 0, 'F'],
			[1, 3000, 'F'],
			[2, 9000, 'S'],
		] as const) {
			if (units > 0) await t.tally.propose([t.chit({ seq, units, issuer })])
			for (const side of ['S', 'F'] as const) {
				const intake = intakeAt(await standingOn(tally(side), side))
				const view = await lading(side)
				expect({ free: intake.free, rewarded: intake.rewarded, reward: intake.rewardPpm }).toEqual({
					free: view!.FreeUnits,
					rewarded: view!.RewardedUnits,
					reward: view!.Reward,
				})
			}
		}
	})
})
