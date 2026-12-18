/**
 * The party's position (story 40), from its tallies: per unit, settled; what is in flight kept
 * apart; who owes it; what could be spent; and how it moved, month by month.
 */
import type { Entry } from 'taleus-core'

import {
	estimatePosition,
	HISTORY_MONTHS,
	type Holding,
	type MonthFigures,
	type PerUnitPosition,
	type PositionModel,
	type SpendingPower,
} from '../position.js'
import type { Price } from '../rates.js'
import type { Balance, Unit } from '../types.js'
import type { Session } from './session.js'
import { amount, nameOf, ok } from './translate.js'

/** One tally as the position reads it; signed figures are from this party's side. */
interface PositionTally {
	unit: Unit
	counterparty: { sid: string; name: string }
	settled: number
	/** Open lift pledges, in less out: projected less settled. */
	pledged: number
	/** A size: this party's own entries the other side does not hold yet. */
	undelivered: number
	/** What could be sent on it now; only for an open tally read just now. */
	canSend?: number
}

export function positionModel(session: Session, displayUnit: () => string, prices: () => Promise<Price[]>): PositionModel {
	return {
		async readPosition() {
			const tallies = await positionTallies(session)
			const perUnit = perUnitOf(tallies)
			const display = displayUnit()
			return ok({
				displayUnit: display,
				perUnit,
				estimate: estimatePosition(perUnit, await prices(), display),
				spendingPower: spendingOf(tallies),
			})
		},

		async readHistory() {
			const months = monthsTo(session.now(), HISTORY_MONTHS)
			const byDenom = new Map<string, { unit: Unit; toMe: number[]; byMe: number[] }>()
			const read = new Set<string>()
			for (const { tally, view } of await session.views()) {
				read.add(view.ref.id)
				if (view.state === 'forming') continue
				const unit = session.unitOf(view)
				const row = byDenom.get(unit.denom) ?? { unit, toMe: months.map(() => 0), byMe: months.map(() => 0) }
				monthEnds(await tally.history(), months).forEach((balance, i) => {
					if (balance > 0) row.toMe[i] = (row.toMe[i] ?? 0) + balance
					if (balance < 0) row.byMe[i] = (row.byMe[i] ?? 0) - balance
				})
				byDenom.set(unit.denom, row)
			}
			const unread = Object.values(session.local.lastSummaries).filter(s => !read.has(s.id) && s.state !== 'Forming').length
			return ok({
				perUnit: [...byDenom.values()].map(({ unit, toMe, byMe }) => ({
					unit,
					months: months.map((month, i): MonthFigures => ({ month, owedToMe: amount(toMe[i] ?? 0, unit), owedByMe: amount(byMe[i] ?? 0, unit) })),
				})),
				unread,
			})
		},
	}
}

/** Every tally past forming: read now, or as last read where it cannot be read just now. */
async function positionTallies(session: Session): Promise<PositionTally[]> {
	const out: PositionTally[] = []
	const read = new Set<string>()
	for (const { view } of await session.views()) {
		read.add(view.ref.id)
		if (view.state === 'forming') continue
		const { settled, projected, undelivered, capacity } = view.balances
		out.push({
			unit: session.unitOf(view),
			counterparty: { sid: view.counterparty.sid, name: nameOf(view.counterparty.sid, view.counterparty.certificate) },
			settled: settled.units,
			pledged: projected.units - settled.units,
			undelivered: Math.abs(undelivered.units),
			...(view.state === 'open' ? { canSend: capacity.canSend.units } : {}),
		})
	}
	// A tally not readable just now counts as last read, as the tally list shows it; nothing is
	// known of its pledges or what it could send.
	for (const summary of Object.values(session.local.lastSummaries)) {
		if (read.has(summary.id) || summary.state === 'Forming') continue
		out.push({
			unit: summary.unit,
			counterparty: { sid: summary.counterparty.sid, name: summary.counterparty.name },
			settled: signed(summary.balance),
			pledged: 0,
			undelivered: summary.undelivered?.units ?? 0,
		})
	}
	return out
}

function signed(balance: Balance): number {
	return balance.perspective === 'owed-by-me' ? -balance.units : balance.units
}

function perUnitOf(tallies: readonly PositionTally[]): PerUnitPosition[] {
	const byDenom = new Map<string, { unit: Unit; group: PositionTally[] }>()
	for (const tally of tallies) {
		const row = byDenom.get(tally.unit.denom) ?? { unit: tally.unit, group: [] }
		byDenom.set(tally.unit.denom, { ...row, group: [...row.group, tally] })
	}
	return [...byDenom.values()].map(({ unit, group }) => unitPosition(unit, group))
}

function unitPosition(unit: Unit, tallies: readonly PositionTally[]): PerUnitPosition {
	const total = (pick: (tally: PositionTally) => number) => amount(tallies.reduce((sum, tally) => sum + pick(tally), 0), unit)
	return {
		...unit,
		owedToMe: total(tally => Math.max(0, tally.settled)),
		owedByMe: total(tally => Math.max(0, -tally.settled)),
		owedToMeBy: holdingsOf(unit, tallies),
		pledged: total(tally => tally.pledged),
		undelivered: total(tally => tally.undelivered),
	}
}

/** Path D: who owes the party in this unit, by counterparty, largest first. */
function holdingsOf(unit: Unit, tallies: readonly PositionTally[]): Holding[] {
	const bySid = new Map<string, { name: string; owed: number }>()
	for (const { counterparty, settled } of tallies) {
		if (settled <= 0) continue
		const held = bySid.get(counterparty.sid) ?? { name: counterparty.name, owed: 0 }
		bySid.set(counterparty.sid, { ...held, owed: held.owed + settled })
	}
	return [...bySid.values()].sort((a, b) => b.owed - a.owed).map(({ name, owed }) => ({ counterparty: name, owed: amount(owed, unit) }))
}

/**
 * Path C, per unit, over the open tallies read just now: value already owed to the party, and
 * credit extended to it not yet drawn. What could be sent on a tally is the two together (the
 * other side's limit plus what they owe), so the credit is what remains past what is owed.
 */
function spendingOf(tallies: readonly PositionTally[]): SpendingPower[] {
	const byDenom = new Map<string, { unit: Unit; held: number; credit: number }>()
	for (const { unit, settled, canSend } of tallies) {
		if (canSend === undefined) continue
		const row = byDenom.get(unit.denom) ?? { unit, held: 0, credit: 0 }
		const held = Math.max(0, settled)
		byDenom.set(unit.denom, { ...row, held: row.held + held, credit: row.credit + Math.max(0, canSend - held) })
	}
	return [...byDenom.values()].map(({ unit, held, credit }) => ({
		heldByOthers: { ...amount(held, unit), ...unit },
		creditExtendedToMe: { ...amount(credit, unit), ...unit },
	}))
}

/** The last `count` months to `now`'s, oldest first, as `YYYY-MM`. */
function monthsTo(now: Date, count: number): string[] {
	return Array.from({ length: count }, (_, i) => {
		const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1 - i), 1))
		return at.toISOString().slice(0, 7)
	})
}

/**
 * A tally's settled balance at each month's end: after its newest entry dated in or before it.
 * `entries` are newest first, as `Tally.history` gives them; a day's entries keep that order.
 */
function monthEnds(entries: readonly Entry[], months: readonly string[]): number[] {
	return months.map(month => entries.find(entry => entry.at.slice(0, 7) <= month)?.balanceAfter.units ?? 0)
}
