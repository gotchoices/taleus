import { useCallback } from 'react'
import { ScrollView, Text, View } from 'react-native'

import { Action, Amount, Card, Empty, Failed, Loading, PriceLine, Row } from '../components'
import { readPosition, type Conversion, type Estimate, type PerUnitPosition } from '../data/position'
import { priceState } from '../data/rates'
import { unitOf, type Perspective, type Unit } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { unitLabel } from '../util/amount'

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

			{value.spendingPower ? (
				<Card
					title={t('screens.position.spending-title')}
					icon="wallet-outline"
					footnote={t('screens.position.spending-note')}
				>
					<Row
						label={t('screens.position.spending-held')}
						value={<Amount value={value.spendingPower.heldByOthers} unit={unitOf(value.spendingPower.heldByOthers)} />}
					/>
					<Row
						label={t('screens.position.spending-credit')}
						value={
							<Amount
								value={value.spendingPower.creditExtendedToMe}
								unit={unitOf(value.spendingPower.creditExtendedToMe)}
							/>
						}
					/>
				</Card>
			) : null}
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
		</Card>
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
