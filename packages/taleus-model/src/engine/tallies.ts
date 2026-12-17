/**
 * Tallies, one tally in detail, and the contract offer that opens one.
 */
import type { CreditTerms, PaymentRequest as CorePaymentRequest, Tally, TallyView } from 'taleus-core'

import { agreementDocumentOf, agreementOf, agreementToDecide } from '../contracts/index.js'
import type { Offer, OffersModel } from '../offers.js'
import type { TalliesModel } from '../tallies.js'
import type { PendingWork, Terms, TallyDetail, TallyModel, TermsRecord, UnrecordedAct } from '../tally.js'
import type { Amount, Delivery, TallySummary, Unit, WaitingOn } from '../types.js'
import type { MadeInvitation, Session } from './session.js'
import {
	amount,
	balanceOf,
	failed,
	fromCore,
	instantOf,
	nameOf,
	ok,
	refused,
	stateOf,
	unsupported,
} from './translate.js'

/** Whose move it is on a tally, and why -- the one rule the list, the detail and attention share. */
export interface Situation {
	waitingOn: WaitingOn
	waitingReason?: 'offer' | 'request' | 'closing'
}

export function situationOf(view: TallyView, requests: CorePaymentRequest[]): Situation {
	switch (view.state) {
		case 'forming':
			// The invitee has not joined, or the agents are still publishing terms. Either way
			// nothing here needs this party.
			return { waitingOn: 'them' }
		case 'offered':
			return { waitingOn: view.offer?.by === 'me' ? 'them' : 'me', waitingReason: 'offer' }
		case 'open': {
			const open = requests.filter(r => r.state === 'open' || r.state === 'expired')
			if (open.some(r => r.from === 'counterparty')) return { waitingOn: 'me', waitingReason: 'request' }
			if (open.some(r => r.from === 'me')) return { waitingOn: 'them', waitingReason: 'request' }
			return { waitingOn: 'nobody' }
		}
		case 'closing': {
			// Closing ends at a settled zero, so it waits on whoever owes.
			const settled = view.balances.settled.units
			if (settled < 0) return { waitingOn: 'me', waitingReason: 'closing' }
			if (settled > 0) return { waitingOn: 'them', waitingReason: 'closing' }
			return { waitingOn: 'nobody' }
		}
		default:
			return { waitingOn: 'nobody' }
	}
}

function termsOf(terms: CreditTerms | undefined, unit: Unit, today: string): Terms {
	if (!terms) return { creditLimit: amount(0, unit), noticeDays: 0, effective: today }
	return {
		creditLimit: fromCore(terms.limit, unit),
		noticeDays: terms.callDays,
		effective: terms.effectiveFrom,
		...(terms.pending
			? {
					pending: {
						creditLimit: fromCore(terms.pending.limit, unit),
						noticeDays: terms.pending.callDays,
						effective: terms.pending.effectiveFrom,
					},
				}
			: {}),
	}
}

/** When the tally last moved: its latest entry, else its creation, else when this party invited. */
async function lastActivity(tally: Tally, view: TallyView, invited?: MadeInvitation): Promise<string> {
	const latest = (await tally.history({ limit: 1 }))[0]
	// The instant its issuer made it, when signed with one: a day alone reads as its UTC midnight,
	// which west of Greenwich is the evening before.
	if (latest?.madeAt) return latest.madeAt
	const at = latest?.at ?? view.createdAt
	return at || !invited ? instantOf(at) : invited.created
}

/** Of the balance, what this party gave that the counterparty does not hold yet; nothing when none. */
function undeliveredOf(view: TallyView, unit: Unit): { undelivered?: Amount } {
	// The core signs it as the balance is signed; the model states it as a size.
	const units = Math.abs(view.balances.undelivered.units)
	return units ? { undelivered: amount(units, unit) } : {}
}

export async function summaryOf(session: Session, tally: Tally, view: TallyView): Promise<TallySummary> {
	const unit = session.unitOf(view)
	const invited = session.local.madeInvitations.find(made => made.tallyId === view.ref.id)
	const untaken = invited && !view.counterparty.sid ? invited : undefined
	return {
		id: view.ref.id,
		counterparty: { sid: view.counterparty.sid, name: nameOf(view.counterparty.sid, view.counterparty.certificate) },
		unit,
		balance: balanceOf(view.balances.settled.units, unit),
		...undeliveredOf(view, unit),
		...leastAlong(view),
		state: stateOf(view.state),
		...situationOf(view, await tally.requests()),
		lastActivity: await lastActivity(tally, view, invited),
		...(untaken ? { invitation: untaken.note ? { note: untaken.note } : {} } : {}),
	}
}

/** How far along each travelling state is, for choosing the one least far. */
const ALONG: Partial<Record<Delivery, number>> = { waiting: 1, sending: 2, 'here-only': 3, unconfirmed: 3 }

/** Of this party's acts on their way, the state of the one least far along; nothing when none travel. */
function leastAlong(view: TallyView): { travelling?: Delivery } {
	let least: Delivery | undefined
	for (const act of view.travelling ?? []) {
		const along = ALONG[act.state]
		if (along !== undefined && (least === undefined || along < (ALONG[least] ?? 0))) least = act.state
	}
	return least ? { travelling: least } : {}
}

/**
 * Whether their side answers, and what of this party's is still on its way to them. A store that
 * cannot say (in memory, with the simulated counterparty) is always within reach.
 */
function reachOf(view: TallyView): Pick<TallyDetail, 'counterpartyReachable' | 'deviceOffline' | 'pending'> {
	const pending: PendingWork[] = (view.travelling ?? []).map(act => ({
		kind: act.kind,
		delivery: act.state,
		...(act.since ? { since: act.since } : {}),
		...(act.stalled ? { stalled: true as const } : {}),
	}))
	return {
		counterpartyReachable: view.reach === undefined || view.reach === 'connected',
		...(view.reach === 'no-network' ? { deviceOffline: true as const } : {}),
		...(pending.length > 0 ? { pending } : {}),
	}
}

/** Keep the summaries just read as the last known, saving only when one changed. */
function remember(session: Session, summaries: TallySummary[]): void {
	const kept = session.local.lastSummaries
	let changed = false
	for (const summary of summaries) {
		if (JSON.stringify(kept[summary.id]) === JSON.stringify(summary)) continue
		kept[summary.id] = summary
		changed = true
	}
	if (changed) session.changed()
}

export function talliesModel(session: Session): TalliesModel {
	return {
		async listTallies() {
			const out: TallySummary[] = []
			for (const { tally, view } of await session.views()) out.push(await summaryOf(session, tally, view))
			remember(session, out)
			const read = new Set(out.map(summary => summary.id))
			// A tally that could not be read just now is listed as it was last read, saying why: no
			// tally leaves the list unless the party removes one this device no longer holds.
			const unread = await Promise.all(
				Object.values(session.local.lastSummaries)
					.filter(summary => !read.has(summary.id))
					.map(async summary => ({ ...summary, unreadable: (await session.unreadable(summary.id)) ?? ('unreachable' as const) })),
			)
			return ok([...out, ...unread].sort((a, b) => b.lastActivity.localeCompare(a.lastActivity)))
		},

		async forgetTally(tallyId) {
			const why = await session.unreadable(tallyId)
			if (why !== 'missing') {
				return failed<void>('still-held', `tally ${tallyId} is still on this device (${why ?? 'readable'}); it stays listed`)
			}
			const { [tallyId]: _forgotten, ...kept } = session.local.lastSummaries
			session.local.lastSummaries = kept
			session.changed()
			return ok(undefined)
		},
	}
}

export function tallyModel(session: Session): TallyModel {
	async function detail(tallyId: string) {
		const tally = await session.tally(tallyId)
		if (!tally) return failed<TallyDetail>('not-found', `no tally ${tallyId}`)
		const view = await tally.read()
		const unit = session.unitOf(view)
		const summary = await summaryOf(session, tally, view)
		const today = session.today()
		const value: TallyDetail = {
			id: view.ref.id,
			counterparty: summary.counterparty,
			unit,
			balance: summary.balance,
			...(summary.undelivered ? { undelivered: summary.undelivered } : {}),
			state: summary.state,
			waitingOn: summary.waitingOn,
			opened: instantOf(view.createdAt),
			agreement: await agreementOf(session.agreements, view.contract?.cid ?? view.offer?.contractCid ?? '', tally),
			terms: { mine: termsOf(view.terms.mine, unit, today), theirs: termsOf(view.terms.theirs, unit, today) },
			roomToSpend: fromCore(view.balances.capacity.canSend, unit),
			...reachOf(view),
			...(view.closeRequestedBy
				? {
						closing: {
							requestedBy: view.closeRequestedBy,
							requested: instantOf(today),
							...(view.closeDelivery ? { delivery: view.closeDelivery } : {}),
							...(view.closeMayFail ? { mayFail: true as const } : {}),
							...(view.closeStalled ? { stalled: true as const } : {}),
						},
					}
				: {}),
		}
		return ok(value)
	}

	return {
		readTally: detail,

		async readTerms(tallyId) {
			const tally = await session.tally(tallyId)
			if (!tally) return failed<TermsRecord>('not-found', `no tally ${tallyId}`)
			const view = await tally.read()
			const unit = session.unitOf(view)
			// The core reports the terms in force (and any pending revision), not their whole
			// history -- each side's current revision is the record for now.
			const history = (['mine', 'theirs'] as const).flatMap(side => {
				const terms = view.terms[side]
				if (!terms) return []
				return [{
					id: `${tallyId}:${side}:${terms.revision}`,
					side,
					by: side === 'mine' ? ('me' as const) : ('them' as const),
					creditLimit: fromCore(terms.limit, unit),
					noticeDays: terms.callDays,
					agreed: terms.effectiveFrom,
					effective: terms.effectiveFrom,
					governs: 'everything' as const,
					...(terms.revision === 1 ? { opening: true } : {}),
				}]
			})
			return ok({ history })
		},

		async readAgreement(agreementId, tallyId) {
			const tally = tallyId ? await session.tally(tallyId) : undefined
			const document = await agreementDocumentOf(session.agreements, agreementId, tally)
			return document ? ok(document) : failed('not-found', `the agreement ${agreementId} cannot be read in full`)
		},

		async requestClose(tallyId) {
			const tally = await session.tally(tallyId)
			if (!tally) return failed<TallyDetail>('not-found', `no tally ${tallyId}`)
			const result = await tally.requestClose()
			if (!result.ok) return refused(result.refusal)
			return detail(tallyId)
		},

		async listUnrecorded(tallyId) {
			const tally = await session.tally(tallyId)
			if (!tally) return failed<UnrecordedAct[]>('not-found', `no tally ${tallyId}`)
			const unit = session.unitOf(await tally.read())
			return ok((await tally.unrecorded()).map(act => ({
				id: act.id,
				kind: act.kind,
				...(act.amount ? { amount: fromCore(act.amount, unit) } : {}),
				...(act.memo ? { memo: act.memo } : {}),
				reason: act.reason,
			})))
		},

		async acknowledgeUnrecorded(tallyId, actId) {
			const tally = await session.tally(tallyId)
			if (!tally) return failed<void>('not-found', `no tally ${tallyId}`)
			tally.acknowledge(actId)
			return ok(undefined)
		},
	}
}

export function offersModel(session: Session): OffersModel {
	return {
		async readOffer(tallyId) {
			const tally = await session.tally(tallyId)
			if (!tally) return failed<Offer | null>('not-found', `no tally ${tallyId}`)
			const view = await tally.read()
			if (!view.offer) return ok(null)
			const unit = session.unitOf(view)
			const offer: Offer = {
				id: `${tallyId}:offer`,
				tallyId,
				counterparty: { sid: view.counterparty.sid, name: nameOf(view.counterparty.sid, view.counterparty.certificate) },
				waitingOn: view.offer.by === 'me' ? 'them' : 'me',
				drafted: instantOf(session.today()),
				unit,
				agreement: await agreementToDecide(session.agreements, view.offer.contractCid, tally),
				proposed: {
					mine: { creditLimit: fromCore(view.terms.mine?.limit ?? { units: 0, denomination: unit.denom }, unit), noticeDays: view.terms.mine?.callDays ?? 0 },
					theirs: { creditLimit: fromCore(view.terms.theirs?.limit ?? { units: 0, denomination: unit.denom }, unit), noticeDays: view.terms.theirs?.callDays ?? 0 },
				},
				inForce: null,
				changes: [],
			}
			return ok(offer)
		},

		async respondToOffer(tallyId, answer) {
			if (answer === 'counter') return unsupported('Countering an offer', 'feat-offer-lifecycle')
			const tally = await session.tally(tallyId)
			if (!tally) return failed('not-found', `no tally ${tallyId}`)
			const offered = (await tally.read()).offer?.contractCid
			// Story 02 path E: nobody should be bound by text they cannot read.
			if (offered && (await session.library.gather(offered, tally)).missing.length > 0) {
				return failed('agreement-unreadable', 'the agreement this offer names cannot be read in full')
			}
			const accepted = await tally.acceptContract()
			if (!accepted.ok) return refused(accepted.refusal)
			return ok('accepted' as const)
		},
	}
}
