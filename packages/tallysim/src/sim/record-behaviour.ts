/**
 * Bad actors on the record medium (docs/design.md § Record medium, Bad actors): the message medium's fault models
 * re-expressed as what a party does, or fails to do, with the records on its tallies. Each is the party's own
 * behaviour — the simulator chooses who misbehaves at setup and never steps in during a run.
 *
 * - **refuser**: declines to promise (its value port refuses every proposal), so it sets nothing aside.
 * - **non-relayer**: promises, then never carries the outcome onward: it records a lift's facts on its tallies only
 *   while they hold promises and nothing more.
 * - **silent after promise**: once it has promised in a lift, takes no further step in it — it neither takes up what
 *   arrives nor wakes for a deadline.
 * - **deadbeat**: silent after promise until the lift's code has expired, then comes back and takes up everything on
 *   its tallies.
 *
 * A party that takes no step at all (dark, asleep) is a link condition, not a behaviour: every tally it holds drops
 * (`conditions.sleepingFraction`, the World's `offline` fault).
 */
import { expiresAt, type FactDelivery, type SettlementNode, type SettlementStore, type TrxParticipantResource } from 'tallynet'
import type { CompiledConsensusConditions } from './conditions.js'
import type { LiftStep, RecordParty } from './record-entity.js'

export type RecordBehaviour = 'cooperative' | 'refuser' | 'non-relayer' | 'silent-after-promise' | 'deadbeat'

/** A lift this party promised in, and when its code expires. */
export interface PromisedLift {
	readonly transactionCode: string
	readonly expiresAt: number
}

/**
 * `hold` as `behaviour` uses it: a refuser's refuses every proposal it did not make itself, so it never promises in
 * another's lift (a lift it starts it promises in: refusing its own would be not paying, not refusing).
 */
export function holdBehaving(hold: TrxParticipantResource<unknown, unknown>, behaviour: RecordBehaviour): TrxParticipantResource<unknown, unknown> {
	if (behaviour !== 'refuser') return hold
	return { ...hold, acceptsProposal: (ctx) => ctx.record.topology.members[0]?.address.key === ctx.member.address.key }
}

/** Whether a party behaving so records `delivery` on a tally: a non-relayer records promises only, never an outcome. */
export function carriesOnward(delivery: FactDelivery, behaviour: RecordBehaviour): boolean {
	return behaviour !== 'non-relayer' || delivery.facts.every((fact) => fact.fact.kind === 'promise')
}

/** The lifts the party's settlement store shows it promised in, as the member `memberKey`. */
export async function promisedIn(store: SettlementStore, memberKey: string): Promise<PromisedLift[]> {
	const promised: PromisedLift[] = []
	for (const transactionCode of await store.listLifts()) {
		const facts = await store.getFacts(transactionCode)
		if (facts.some((fact) => fact.fact.kind === 'promise' && fact.fact.signer === memberKey)) {
			promised.push({ transactionCode, expiresAt: expiresAt(transactionCode) })
		}
	}
	return promised
}

/**
 * Wake every undecided lift a party holds, as a deadline it set comes due: run each one's recovery tick — advance it, push what
 * it holds, and give it up once it is long past its code's expiry. (`resume` advances but never gives a lift up, so a
 * lift that never decides would wake its parties for ever; a step's node keeps no timer to tick by itself.)
 */
export async function wakeLifts(node: SettlementNode<unknown, unknown>, store: SettlementStore): Promise<void> {
	for (const transactionCode of await store.listLifts()) {
		// A decided lift has nothing left to recover; ticking it would only pull and push again.
		if ((await node.outcome(transactionCode)) === null) await node.onRecoveryTick(transactionCode)
	}
}

/**
 * Each party's behaviour from the scenario's drawn bad-actor sets (`compileConsensusConditions`): one behaviour each,
 * a refuser before a non-relayer before a silent party before a deadbeat where the draws overlap.
 */
export function recordBehaviours(drawn: CompiledConsensusConditions): (entity: number) => RecordBehaviour {
	return (entity) => {
		if (drawn.refusers.has(entity)) return 'refuser'
		if (drawn.nonRelayers.has(entity)) return 'non-relayer'
		if (drawn.silent.has(entity)) return 'silent-after-promise'
		return drawn.deadbeats.has(entity) ? 'deadbeat' : 'cooperative'
	}
}

/** `party` as a silent-after-promise or deadbeat party behaves; any other behaviour is the party's own to apply. */
export function behaving(party: RecordParty, behaviour: RecordBehaviour, now: () => number): RecordParty {
	return behaviour === 'silent-after-promise' || behaviour === 'deadbeat' ? new AwayAfterPromise(party, behaviour === 'deadbeat', now) : party
}

const NOTHING: LiftStep = { recorded: [] }

/** A party that, once it has promised in a lift, takes no step in it — for good, or (a deadbeat) until its code expires. */
class AwayAfterPromise implements RecordParty {
	constructor(
		private readonly party: RecordParty,
		/** It comes back once the lift's code has expired. */
		private readonly returns: boolean,
		private readonly now: () => number,
	) {}

	get entity(): number {
		return this.party.entity
	}

	get memberKey(): string {
		return this.party.memberKey
	}

	startSearch(...args: Parameters<RecordParty['startSearch']>): ReturnType<RecordParty['startSearch']> {
		return this.party.startSearch(...args)
	}

	startReverse(...args: Parameters<RecordParty['startReverse']>): ReturnType<RecordParty['startReverse']> {
		return this.party.startReverse(...args)
	}

	startReverseFor(...args: Parameters<RecordParty['startReverseFor']>): ReturnType<RecordParty['startReverseFor']> {
		return this.party.startReverseFor(...args)
	}

	takeQuery(...args: Parameters<RecordParty['takeQuery']>): ReturnType<RecordParty['takeQuery']> {
		return this.party.takeQuery(...args)
	}

	takeReverse(...args: Parameters<RecordParty['takeReverse']>): ReturnType<RecordParty['takeReverse']> {
		return this.party.takeReverse(...args)
	}

	takeAnswers(...args: Parameters<RecordParty['takeAnswers']>): ReturnType<RecordParty['takeAnswers']> {
		return this.party.takeAnswers(...args)
	}

	startLift(...args: Parameters<RecordParty['startLift']>): ReturnType<RecordParty['startLift']> {
		return this.party.startLift(...args)
	}

	outcome(...args: Parameters<RecordParty['outcome']>): ReturnType<RecordParty['outcome']> {
		return this.party.outcome(...args)
	}

	liftsPromised(): ReturnType<RecordParty['liftsPromised']> {
		return this.party.liftsPromised()
	}

	catchUp(): ReturnType<RecordParty['catchUp']> {
		return this.party.catchUp()
	}

	async takeLift(tally: number, transactionCode: string): Promise<LiftStep> {
		const promised = (await this.party.liftsPromised()).find((lift) => lift.transactionCode === transactionCode)
		if (promised === undefined) return this.party.takeLift(tally, transactionCode)
		if (!this.returns) return NOTHING
		return this.now() < promised.expiresAt ? { recorded: [], wakeAt: promised.expiresAt } : this.party.takeLift(tally, transactionCode)
	}

	async resume(): Promise<LiftStep> {
		const promised = await this.party.liftsPromised()
		if (promised.length === 0) return this.party.resume()
		if (!this.returns) return NOTHING
		const away = promised.filter((lift) => this.now() < lift.expiresAt)
		if (away.length > 0) return { recorded: [], wakeAt: Math.min(...away.map((lift) => lift.expiresAt)) }
		return this.party.catchUp()
	}
}
