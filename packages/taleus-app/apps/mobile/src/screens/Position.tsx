import { useCallback } from 'react'
import { ScrollView, Text, View } from 'react-native'

import { Action, Amount, amountText, Card, Empty, Failed, Loading, PriceLine, Row } from '../components'
import {
	readHistory,
	readPosition,
	type Conversion,
	type Estimate,
	type MonthFigures,
	type PerUnitPosition,
	type SpendingPower,
} from '../data/position'
import { priceState } from '../data/rates'
import { unitOf, type Perspective, type Unit } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { unitLabel } from '../util/amount'
import { formatMonth } from '../util/date'

type Props = ScreenProps<'Position'>

/**
 * Position (story 40) — how a party is doing overall.
 *
 * Three rules the story is emphatic about, and this screen enforces: owed and
 * owing are shown separately rather than only netted — in the estimate too;
 * per-unit figures are the real ones and the cross-unit figure is an estimate
 * that both looks like one, names what it leaves out and shows how it was worked
 * out; and credit available
 * is never mixed into what the party holds.
 */
export function Position({ navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { state, value, error, reload } = useLoad(useCallback(() => readPosition(), []))

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.position.unreadable-title')} error={error} onRetry={reload} />
	}
	if (value.perUnit.length === 0) {
		return (
			<Empty title={t('screens.position.empty-title')} body={t('screens.position.empty-body')} />
		)
	}

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			{value.perUnit.map(unit => (
				<UnitCard key={unit.denom} position={unit} />
			))}
			{value.estimate ? <EstimateCard estimate={value.estimate} /> : null}
			{value.estimate && value.estimate.converted.length > 0 ? <WorkedOut estimate={value.estimate} /> : null}
			<Action
				label={t('screens.position.see-rates')}
				icon="swap-horizontal-outline"
				onPress={() => navigation.navigate('ExchangeRates')}
				secondary
			/>

			<OverTime />
			{value.spendingPower.length > 0 ? <SpendingCard spending={value.spendingPower} /> : null}
		</ScrollView>
	)
}

function UnitCard({ position }: { position: PerUnitPosition }): React.JSX.Element {
	const unit: Unit = {
		denom: position.denom,
		divisor: position.divisor,
		code: position.code,
		mark: position.mark,
		label: position.label,
	}
	return (
		<Card title={unitLabel(position.denom, position.label)} icon="cash-outline">
			<Row
				label={t('screens.position.owed-to-me')}
				value={<Amount value={position.owedToMe} unit={unit} perspective={sideOf(position.owedToMe.units, 'owed-to-me')} />}
			/>
			<Row
				label={t('screens.position.owed-by-me')}
				value={<Amount value={position.owedByMe} unit={unit} perspective={sideOf(position.owedByMe.units, 'owed-by-me')} />}
			/>
			<OwedBy position={position} unit={unit} />
			<InFlight position={position} unit={unit} />
		</Card>
	)
}

/** How many of those who owe the party a unit are named; the rest are counted. */
const NAMED_HOLDERS = 3

/** Path D: who owes it, so one partner holding most of it is plain to see. */
function OwedBy({ position, unit }: { position: PerUnitPosition; unit: Unit }): React.JSX.Element | null {
	const styles = useStyles(make)
	const { owedToMeBy, owedToMe } = position
	if (owedToMeBy.length < 2 || owedToMe.units === 0) return null
	const rest = owedToMeBy.length - NAMED_HOLDERS
	return (
		<View style={styles.block}>
			<Text style={styles.heading}>{t('screens.position.owed-by-title')}</Text>
			{owedToMeBy.slice(0, NAMED_HOLDERS).map(holding => (
				<Row
					key={holding.counterparty}
					label={holding.counterparty}
					note={t('screens.position.owed-by-share', { percent: Math.round((holding.owed.units / owedToMe.units) * 100) })}
					value={<Amount value={holding.owed} unit={unit} size="small" />}
				/>
			))}
			{rest > 0 ? <Text style={styles.caption}>{t('screens.position.owed-by-rest', { count: rest })}</Text> : null}
		</View>
	)
}

/** Path E: what is moving but not settled, kept out of the figures above and said apart. */
function InFlight({ position, unit }: { position: PerUnitPosition; unit: Unit }): React.JSX.Element | null {
	const styles = useStyles(make)
	const { pledged, undelivered } = position
	if (pledged.units === 0 && undelivered.units === 0) return null
	return (
		<View style={styles.block}>
			{pledged.units !== 0 ? (
				<Row
					label={t('screens.position.pledged')}
					note={t('screens.position.pledged-note')}
					value={<Amount value={{ units: Math.abs(pledged.units) }} unit={unit} perspective={pledged.units > 0 ? 'owed-to-me' : 'owed-by-me'} size="small" />}
				/>
			) : null}
			{undelivered.units > 0 ? (
				<Text style={styles.caption}>{t('screens.position.undelivered', { amount: amountText(undelivered, unit) })}</Text>
			) : null}
		</View>
	)
}

function EstimateCard({ estimate }: { estimate: Estimate }): React.JSX.Element {
	const styles = useStyles(make)
	const unit: Unit = { denom: estimate.unit, divisor: estimate.divisor }
	return (
		<Card title={t('screens.position.estimate-title')} icon="calculator-outline" help={{ concept: 'display-unit' }}>
			{/* Story 40 step 2: owed and owing are shown separately here too, not
			    collapsed into one figure under a word the rest of the app avoids. */}
			<Row
				label={t('screens.position.estimate-owed-to-me')}
				value={<Amount value={estimate.owedToMe} unit={unit} estimate />}
			/>
			<Row
				label={t('screens.position.estimate-owed-by-me')}
				value={<Amount value={estimate.owedByMe} unit={unit} estimate />}
			/>
			<Row
				label={t('screens.position.estimate-overall')}
				value={<Amount value={estimate.net} unit={unit} estimate />}
			/>
			<Text style={styles.caption}>{t('screens.position.estimate-note')}</Text>
			{estimate.excluded.length > 0 ? (
				<Text style={styles.caption}>
					{t('screens.position.estimate-excludes', {
						units: estimate.excluded.map(item => item.label ?? item.denom).join(', '),
					})}
				</Text>
			) : null}
		</Card>
	)
}

/**
 * Story 40 step 6: how the estimate was arrived at -- each unit valued, what it came to, and the
 * prices that did it -- so it is not a figure taken on faith.
 */
function WorkedOut({ estimate }: { estimate: Estimate }): React.JSX.Element {
	const unit: Unit = { denom: estimate.unit, divisor: estimate.divisor }
	return (
		<Card title={t('screens.position.worked-title')} icon="git-merge-outline">
			{estimate.converted.map(conversion => (
				<ConversionBlock key={conversion.unit.denom} conversion={conversion} display={unit} />
			))}
		</Card>
	)
}

function ConversionBlock({ conversion, display }: { conversion: Conversion; display: Unit }): React.JSX.Element {
	const styles = useStyles(make)
	const expired = conversion.prices.some(price => priceState(price) === 'expired')
	return (
		<View style={styles.block}>
			<Text style={styles.heading}>{unitLabel(conversion.unit.denom, conversion.unit.label)}</Text>
			<Row label={t('screens.position.estimate-owed-to-me')} value={<Amount value={conversion.owedToMe} unit={display} estimate />} />
			<Row label={t('screens.position.estimate-owed-by-me')} value={<Amount value={conversion.owedByMe} unit={display} estimate />} />
			<Text style={styles.caption}>
				{t(conversion.prices.length > 1 ? 'screens.position.worked-average' : 'screens.position.worked-one')}
			</Text>
			{conversion.prices.map(price => (
				<PriceLine key={`${price.give.denom}>${price.receive.denom}`} price={price} />
			))}
			{expired ? <Text style={styles.caption}>{t('screens.position.worked-expired')}</Text> : null}
		</View>
	)
}

/**
 * Path C: what the party could spend, per unit, in two parts kept apart -- what others owe them,
 * and credit others extend them -- neither added to what they hold.
 */
function SpendingCard({ spending }: { spending: readonly SpendingPower[] }): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<Card title={t('screens.position.spending-title')} icon="wallet-outline" footnote={t('screens.position.spending-note')}>
			{spending.map(({ heldByOthers, creditExtendedToMe }) => (
				<View key={heldByOthers.denom} style={styles.block}>
					{spending.length > 1 ? <Text style={styles.heading}>{unitLabel(heldByOthers.denom, heldByOthers.label)}</Text> : null}
					<Row label={t('screens.position.spending-held')} value={<Amount value={heldByOthers} unit={unitOf(heldByOthers)} />} />
					<Row label={t('screens.position.spending-credit')} value={<Amount value={creditExtendedToMe} unit={unitOf(creditExtendedToMe)} />} />
				</View>
			))}
		</Card>
	)
}

/** How many months "Over time" shows, the current one included. */
const MONTHS_SHOWN = 6

/**
 * Step 7: whether the party has been building up or drawing down, over months. Read apart from
 * the rest, since it reads every entry of every tally: the figures above do not wait for it.
 */
function OverTime(): React.JSX.Element | null {
	const styles = useStyles(make)
	const { state, value } = useLoad(useCallback(() => readHistory(), []))
	if (state !== 'ready' || !value || value.perUnit.length === 0) return null
	return (
		<Card title={t('screens.position.history-title')} icon="trending-up-outline">
			{value.perUnit.map(history => (
				<View key={history.unit.denom} style={styles.block}>
					{value.perUnit.length > 1 ? <Text style={styles.heading}>{unitLabel(history.unit.denom, history.unit.label)}</Text> : null}
					{monthRows(history.months).map(({ month, net, change }) => (
						<Row
							key={month}
							label={formatMonth(month)}
							note={change ? t('screens.position.history-change', { amount: signedText(change, history.unit) }) : undefined}
							value={<Amount value={{ units: Math.abs(net) }} unit={history.unit} perspective={sideOf(net, net > 0 ? 'owed-to-me' : 'owed-by-me')} size="small" />}
						/>
					))}
				</View>
			))}
			{value.unread > 0 ? <Text style={styles.caption}>{t('screens.position.history-unread', { count: value.unread })}</Text> : null}
		</Card>
	)
}

/** The last months shown, newest first: each month's net, and how it moved from the month before. */
function monthRows(months: readonly MonthFigures[]): { month: string; net: number; change?: number }[] {
	const nets = months.map(m => ({ month: m.month, net: m.owedToMe.units - m.owedByMe.units }))
	return nets
		.map((m, i) => ({ ...m, ...(i > 0 ? { change: m.net - (nets[i - 1]?.net ?? 0) } : {}) }))
		.slice(-MONTHS_SHOWN)
		.reverse()
}

function signedText(units: number, unit: Unit): string {
	return `${units < 0 ? '−' : '+'}${amountText({ units: Math.abs(units) }, unit)}`
}

/**
 * Zero has no side. Colouring `0.000 CHIP` red reads as a warning about
 * nothing — `ui.md` gives colour to direction, and zero has none.
 */
function sideOf(units: number, side: Perspective): Perspective {
	return units === 0 ? 'level' : side
}

/**
 * Spending-power figures carry their own unit (`UnitAmount`), so the screen has
 * one to read rather than a dollar to fall back on — `rules.md` privileges no
 * unit, and an amount arriving without one is an adapter bug.
 */
const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	caption: { ...typography.caption, color: tokens.textSecondary },
	heading: { ...typography.body, color: tokens.textPrimary, fontWeight: '600' as const },
	block: { gap: spacing[1] },
})
