/**
 * What the model derives across tallies rather than reads from one: the attention list and the
 * party's position. Neither is stored anywhere -- both are recomputed from the tallies each time.
 */
import type { AttentionItem, AttentionModel, PastItem } from '../attention.js'
import { estimatePosition, type PositionModel, type PerUnitPosition } from '../position.js'
import type { Price } from '../rates.js'
import { daysSince, type Unit } from '../types.js'
import type { Session } from './session.js'
import { amount, instantOf, nameOf, ok, requestStateOf } from './translate.js'
import { situationOf } from './tallies.js'

type Waiting = Omit<AttentionItem, 'waitingDays' | 'daysLeft'>

async function waitingItems(session: Session): Promise<{ open: Waiting[]; past: PastItem[] }> {
	const open: Waiting[] = []
	const past: PastItem[] = []
	const today = instantOf(session.today())
	for (const { tally, view } of await session.views()) {
		const unit = session.unitOf(view)
		const counterparty = { name: nameOf(view.counterparty.sid, view.counterparty.certificate) }
		const requests = await tally.requests()
		const situation = situationOf(view, requests)
		const base = { tallyId: view.ref.id, counterparty }

		if (view.state === 'offered' && situation.waitingOn !== 'nobody') {
			open.push({ ...base, id: `offer:${view.ref.id}`, kind: 'offer', waitingOn: situation.waitingOn, waitingSince: today, route: 'ReviewOffer' })
		}
		if (view.state === 'closing' && situation.waitingOn !== 'nobody') {
			open.push({ ...base, id: `closing:${view.ref.id}`, kind: 'closing', waitingOn: situation.waitingOn, waitingSince: today, route: 'TallyView' })
		}
		// Story 15 path A: a refused act stays in view until the party has seen it, on the tally.
		for (const act of await tally.unrecorded()) {
			open.push({
				...base,
				id: `unrecorded:${view.ref.id}:${act.id}`,
				kind: 'unrecorded',
				...(act.amount ? { amount: { ...amount(act.amount.units, unit), denom: unit.denom, divisor: unit.divisor } } : {}),
				waitingOn: 'me',
				waitingSince: today,
				route: 'TallyView',
			})
		}
		// Story 15: acts still not with them after a while connected to them.
		const stalled = (view.travelling ?? []).filter(act => act.stalled)
		if (stalled.length > 0) {
			open.push({
				...base,
				id: `stalled:${view.ref.id}`,
				kind: 'stalled',
				waitingOn: 'me',
				waitingSince: stalled[0].since ?? today,
				route: 'TallyView',
			})
		}
		for (const request of requests) {
			const item = {
				...base,
				id: `request:${request.id}`,
				kind: 'request' as const,
				amount: { ...amount(request.amount.units, unit), denom: unit.denom, divisor: unit.divisor },
				route: 'RequestView',
				requestId: request.id,
			}
			const state = requestStateOf(request.state)
			if (state === 'waiting') {
				open.push({ ...item, waitingOn: request.from === 'me' ? 'them' : 'me', waitingSince: instantOf(request.requestedOn) })
			} else {
				past.push({ ...item, arrived: instantOf(request.requestedOn), resolved: today, outcome: state })
			}
		}
	}
	return { open, past }
}

export function attentionModel(session: Session): AttentionModel {
	// Read afresh each time: the party's records, read again, replace the object.
	const aside = () => session.local.setAside

	async function list() {
		const now = session.now().getTime()
		const { open } = await waitingItems(session)
		return ok(
			open
				.filter(item => !aside()[item.id])
				.map(item => ({ ...item, waitingDays: daysSince(item.waitingSince, now) })),
		)
	}

	return {
		listAttention: list,

		async listPast() {
			const { open, past } = await waitingItems(session)
			const setAside: PastItem[] = open
				.filter(item => aside()[item.id])
				.map(item => ({
					id: item.id,
					kind: item.kind,
					tallyId: item.tallyId,
					counterparty: item.counterparty,
					...(item.amount ? { amount: item.amount } : {}),
					route: item.route,
					...(item.requestId ? { requestId: item.requestId } : {}),
					arrived: item.waitingSince,
					resolved: aside()[item.id],
					outcome: 'set-aside' as const,
				}))
			return ok([...setAside, ...past].sort((a, b) => b.resolved.localeCompare(a.resolved)))
		},

		async setAside(id) {
			// Setting aside is the party's own: it follows them to their other machines, but nothing
			// reaches the other party, and nothing on the tally changes. It is not a refusal.
			aside()[id] = session.now().toISOString()
			session.keep({ kind: 'set-aside', key: id, value: aside()[id] ?? null })
			return list()
		},

		async bringBack(id) {
			delete aside()[id]
			session.keep({ kind: 'set-aside', key: id, value: null })
			return list()
		},

		wasSetAside(id) {
			return aside()[id] !== undefined
		},
	}
}

export function positionModel(session: Session, displayUnit: () => string, prices: () => Promise<Price[]>): PositionModel {
	return {
		async readPosition() {
			const byDenom = new Map<string, PerUnitPosition>()
			const add = (unit: Unit, settled: number) => {
				const row = byDenom.get(unit.denom) ?? { ...unit, owedToMe: amount(0, unit), owedByMe: amount(0, unit) }
				if (settled > 0) row.owedToMe = amount(row.owedToMe.units + settled, unit)
				if (settled < 0) row.owedByMe = amount(row.owedByMe.units - settled, unit)
				byDenom.set(unit.denom, row)
			}
			const read = new Set<string>()
			for (const { view } of await session.views()) {
				read.add(view.ref.id)
				if (view.state !== 'forming') add(session.unitOf(view), view.balances.settled.units)
			}
			// A tally not readable just now counts as last read, as the tally list shows it.
			for (const summary of Object.values(session.local.lastSummaries)) {
				if (read.has(summary.id) || summary.state === 'Forming') continue
				add(summary.unit, summary.balance.perspective === 'owed-by-me' ? -summary.balance.units : summary.balance.units)
			}
			const perUnit = [...byDenom.values()]
			const display = displayUnit()
			return ok({ displayUnit: display, perUnit, estimate: estimatePosition(perUnit, await prices(), display), spendingPower: null })
		},
	}
}
