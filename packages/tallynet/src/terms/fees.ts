/**
 * What a party charges to carry a lift (MyCHIPs `doc/learn-lift.md` § Lift Costing, with
 * `learn-tally.md` § Trading variables). A rate `r` (ppm in the trading variables) means the party
 * passes along `1 − r` of what reaches it, so along a route the rates compose as
 * `NewRate = PriorRate + MyRate × (1 − PriorRate)`, and more must go in at the payer than reaches the
 * payee. A negative rate pays to carry; a rate of one whole refuses.
 *
 * On each tally a lift crosses, two rates apply:
 * - **Reward**, the receiver's. Taking in is free up to the receiver's target: a debt being repaid, then
 *   credit the receiver holds by choice. Beyond the target, up to its bound, it charges its reward.
 * - **Clutch**, the giver's, on the whole amount: its price for parting with credit it holds.
 *
 * A party in the middle of a route therefore charges its clutch on the tally it gives on, and its
 * reward on the tally it takes in on. Everything is whole units, rounded up so nobody is short.
 */

const PPM = 1_000_000n

/** What a party can take in on a tally through lifts, and its reward there (its `LiftLading` as receiver). */
export interface Intake {
	/** Units it takes in free: up to its target. */
	readonly free: number
	/** Units beyond those, up to its bound, at its reward. */
	readonly rewarded: number
	readonly rewardPpm: number
}

/** One side's trading variables on a tally and its balance there, reserved lifts included (positive: its partner owes it). */
export interface Standing {
	readonly target: number
	readonly bound: number
	/** Its reward, ppm. */
	readonly reward: number
	readonly balance: number
}

/**
 * What a side takes in through lifts at a standing (MyCHIPs lading): free up to its target, a debt being
 * repaid and then credit up to the amount it chose to hold; then up to its bound at its reward.
 */
export function intakeAt(standing: Standing): Intake {
	const { target, bound, balance } = standing
	return {
		free: Math.max(0, Math.min(target, bound) - balance),
		rewarded: Math.max(0, bound - Math.max(balance, target)),
		rewardPpm: standing.reward,
	}
}

/** What must reach a party for it to pass `units` along at `ratePpm`; none at a rate that passes nothing on. */
export function grossUp(units: bigint, ratePpm: number): bigint | undefined {
	const kept = PPM - BigInt(ratePpm)
	if (kept <= 0n) return undefined
	return (units * PPM + kept - 1n) / kept
}

/**
 * What a party must take in on a tally to pass `need` along after its reward there: the free part one
 * for one, the rest grossed up by its reward. None where that is beyond its bound.
 */
export function takeIn(need: bigint, intake: Intake): bigint | undefined {
	const free = BigInt(intake.free)
	if (need <= free) return need
	const charged = grossUp(need - free, intake.rewardPpm)
	if (charged === undefined || charged > BigInt(intake.rewarded)) return undefined
	return free + charged
}
