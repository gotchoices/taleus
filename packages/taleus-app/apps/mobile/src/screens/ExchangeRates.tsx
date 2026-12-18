import { useCallback, useState } from 'react'
import { I18nManager, Text, View } from 'react-native'

import { Action, Amount, AmountInput, Card, Chip, Explain, Failed, FormScroll, Loading, Options, SavingLine } from '../components'
import {
	clearPrice,
	priceState,
	readRates,
	setPrice,
	type Conversion,
	type Price,
	type PriceState,
	type RatesPage,
} from '../data/rates'
import type { DataError, Unit } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { errorText, t } from '../i18n'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { unitLabel } from '../util/amount'
import { formatInstant } from '../util/date'

/** How long a price stands, the party's choice (step 6); `expired` values a unit for figures only (path D). */
const EXPIRIES = ['day', 'week', 'month', 'year', 'expired'] as const
type Expiry = (typeof EXPIRIES)[number]
const DAY_MS = 86_400_000
const EXPIRY_MS: Record<Exclude<Expiry, 'expired'>, number> = { day: DAY_MS, week: 7 * DAY_MS, month: 30 * DAY_MS, year: 365 * DAY_MS }

/** A price being set, before it is signed: the two units, the two amounts, and how long it stands. */
interface Draft {
	give: Unit
	receive: Unit
	/** Smallest parts of `give`; undefined while what is typed is not an amount. */
	giveUnits: number | undefined
	/** Smallest parts of `receive`; undefined while what is typed is not an amount. */
	receiveUnits: number | undefined
	expiry: Expiry
}

/**
 * My prices (story 41): what the party wants in one unit to give up one of another, set one direction
 * at a time, each with an expiry, signed. Lean: each price as "give up this for that", whether it
 * converts now, and what to change. What a price makes of the party (an exchange, at a widely traded
 * unit) stays in plain sight on the form; Taleus never presents a figure as a market value.
 */
export function ExchangeRates(): React.JSX.Element {
	const styles = useStyles(make)
	const { state, value, error, reload } = useLoad(useCallback(() => readRates(), []))
	const [draft, setDraft] = useState<Draft | undefined>()
	const [failure, setFailure] = useState<DataError | undefined>()

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.rates.unreadable-title')} error={error} onRetry={reload} />
	}

	const units = unitsOf(value)
	const begin = (give: Unit, existing?: Price) => {
		setFailure(undefined)
		const receive = existing?.receive ?? units.find(unit => unit.denom !== give.denom) ?? give
		setDraft({
			give,
			receive,
			giveUnits: existing?.giveUnits ?? give.divisor,
			receiveUnits: existing?.receiveUnits ?? 0,
			expiry: 'week',
		})
	}

	const sign = async (current: Draft) => {
		setFailure(undefined)
		const expires = current.expiry === 'expired' ? new Date(0) : new Date(Date.now() + EXPIRY_MS[current.expiry])
		const result = await setPrice({
			give: current.give,
			receive: current.receive,
			giveUnits: current.giveUnits ?? 0,
			receiveUnits: current.receiveUnits ?? 0,
			expires: expires.toISOString(),
		})
		if (!result.ok) {
			setFailure(result.error)
			return
		}
		setDraft(undefined)
		reload()
	}

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			<SavingLine />
			{/* Path C: a price is the party's own, never a market figure. */}
			<Explain concept="price" label={t('screens.rates.about')} />

			{units.length < 2 && value.prices.length === 0 ? (
				<Card>
					<Text style={styles.body}>{t('screens.rates.nothing-to-price')}</Text>
				</Card>
			) : null}

			{/* Step 1: what sits outside everything else, and why. */}
			{value.unpriced.length > 0 && !draft ? (
				<Card title={t('screens.rates.unpriced')} icon="help-circle-outline" help={{ concept: 'rates-unpriced' }}>
					{value.unpriced.map(unit => (
						<View key={unit.denom} style={styles.row}>
							<Text style={[styles.body, styles.grow]}>{unitLabel(unit.denom, unit.label)}</Text>
							<Action label={t('screens.rates.price-it')} onPress={() => begin(unit)} secondary />
						</View>
					))}
				</Card>
			) : null}

			{draft ? (
				<Editor
					draft={draft}
					units={units}
					failure={failure}
					onChange={setDraft}
					onSign={() => void sign(draft)}
					onCancel={() => setDraft(undefined)}
				/>
			) : (
				<Prices
					prices={value.prices}
					onNew={units.length >= 2 ? () => begin(units[0]) : undefined}
					onChange={price => begin(price.give, price)}
					onStop={price => void clearPrice(price.give.denom, price.receive.denom).then(() => reload())}
				/>
			)}

			<Converted conversions={value.conversions} />
		</FormScroll>
	)
}

/** Every unit a price can name: those held, and those the party's prices already name. */
function unitsOf(page: RatesPage): Unit[] {
	const seen = new Map<string, Unit>()
	for (const unit of page.held) seen.set(unit.denom, unit)
	for (const price of page.prices) {
		seen.set(price.give.denom, seen.get(price.give.denom) ?? price.give)
		seen.set(price.receive.denom, seen.get(price.receive.denom) ?? price.receive)
	}
	return [...seen.values()]
}

/** Steps 2-8: each price as what is given up for what, whether it converts now, and what to change. */
function Prices({
	prices,
	onNew,
	onChange,
	onStop,
}: {
	prices: readonly Price[]
	onNew?: () => void
	onChange(price: Price): void
	onStop(price: Price): void
}): React.JSX.Element | null {
	const styles = useStyles(make)
	if (prices.length === 0 && !onNew) return null
	return (
		<Card title={t('screens.rates.prices')} icon="pricetags-outline" help={{ concept: 'rates-directions' }}>
			{prices.map(price => {
				const state = priceState(price)
				return (
					<View key={`${price.give.denom}>${price.receive.denom}`} style={styles.block}>
						<View style={styles.conversion}>
							<Text style={styles.body}>{t('screens.rates.give-up')}</Text>
							<Amount value={{ units: price.giveUnits }} unit={price.give} size="small" />
							<Text style={styles.body}>{t('screens.rates.for')}</Text>
							<Amount value={{ units: price.receiveUnits }} unit={price.receive} size="small" />
						</View>
						<View style={styles.conversion}>
							<Chip label={t(`screens.rates.state-${state}`)} urgent={state !== 'converts'} />
							<Text style={styles.meta}>{stateNote(price, state)}</Text>
						</View>
						<View style={styles.actions}>
							<Action label={t('screens.rates.stop')} onPress={() => onStop(price)} secondary />
							<Action label={t('screens.rates.change')} onPress={() => onChange(price)} secondary />
						</View>
					</View>
				)
			})}
			{onNew ? <Action label={t('screens.rates.new')} icon="add-circle-outline" onPress={onNew} secondary /> : null}
		</Card>
	)
}

function stateNote(price: Price, state: PriceState): string {
	if (state === 'converts') return t('screens.rates.converts-until', { date: formatInstant(price.expires) })
	if (state === 'expired') return t('screens.rates.expired-note')
	return t('screens.rates.unsigned-note')
}

/** Steps 2-7: the two units, the two amounts, how long it stands, then signed. */
function Editor({
	draft,
	units,
	failure,
	onChange,
	onSign,
	onCancel,
}: {
	draft: Draft
	units: readonly Unit[]
	failure?: DataError
	onChange(next: Draft): void
	onSign(): void
	onCancel(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })
	const unitOptions = units.map(unit => ({ value: unit.denom, label: unitLabel(unit.denom, unit.label) }))
	const pick = (denom: string) => units.find(unit => unit.denom === denom) ?? draft.give
	// Giving up the unit that was wanted moves what is wanted to another: a price names two units.
	const chooseGive = (denom: string) => {
		const give = pick(denom)
		const receive = denom === draft.receive.denom ? (units.find(unit => unit.denom !== denom) ?? draft.receive) : draft.receive
		set({ give, giveUnits: give.divisor, receive, ...(receive === draft.receive ? {} : { receiveUnits: 0 }) })
	}
	const ready = draft.give.denom !== draft.receive.denom && !!draft.giveUnits && !!draft.receiveUnits

	return (
		<Card title={t('screens.rates.editing')} icon="pricetag-outline" help={{ concept: 'rates-directions' }}>
			<Text style={styles.heading}>{t('screens.rates.give-question')}</Text>
			<Options options={unitOptions} chosen={[draft.give.denom]} onChoose={chooseGive} />
			<Text style={styles.heading}>{t('screens.rates.receive-question')}</Text>
			<Options options={unitOptions.filter(option => option.value !== draft.give.denom)} chosen={[draft.receive.denom]} onChoose={denom => set({ receive: pick(denom), receiveUnits: 0 })} />

			<AmountInput
				key={`give-${draft.give.denom}`}
				unit={draft.give}
				label={t('screens.rates.give-amount')}
				initialUnits={draft.giveUnits}
				onChangeUnits={giveUnits => set({ giveUnits })}
			/>
			<AmountInput
				key={`receive-${draft.receive.denom}`}
				unit={draft.receive}
				label={t('screens.rates.receive-amount')}
				initialUnits={draft.receiveUnits}
				onChangeUnits={receiveUnits => set({ receiveUnits })}
			/>
			<Text style={styles.caption}>{t('screens.rates.one-way')}</Text>

			<Text style={styles.heading}>{t('screens.rates.expiry-question')}</Text>
			<Options
				options={EXPIRIES.map(expiry => ({ value: expiry, label: t(`screens.rates.expiry-${expiry}`) }))}
				chosen={[draft.expiry]}
				onChoose={expiry => set({ expiry })}
			/>

			{/* Path G: what a price makes of the party, before they sign, never after. */}
			{draft.expiry === 'expired' ? null : (
				<View style={styles.warningBlock}>
					<Text style={styles.warningHeading}>{t('screens.rates.market-position')}</Text>
					<Text style={styles.caption}>{t('screens.rates.market-position-body')}</Text>
				</View>
			)}

			{failure ? <Text style={styles.warning}>{errorText(failure)}</Text> : null}
			<View style={styles.actions}>
				<Action label={t('screens.rates.cancel')} onPress={onCancel} secondary />
				<Action label={t('screens.rates.sign')} icon="create-outline" onPress={ready ? onSign : undefined} />
			</View>
		</Card>
	)
}

/** Step 8: what has converted, which way, and when. */
function Converted({ conversions }: { conversions: readonly Conversion[] }): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<Card title={t('screens.rates.converted')} icon="repeat-outline">
			{conversions.length === 0 ? (
				<Text style={styles.meta}>{t('screens.rates.converted-none')}</Text>
			) : (
				conversions.map(conversion => (
					<View key={conversion.id} style={styles.block}>
						<View style={styles.conversion}>
							<Amount value={conversion.fromAmount} unit={conversion.fromAmount} size="small" />
							<Text style={styles.meta}>{I18nManager.isRTL ? '←' : '→'}</Text>
							<Amount value={conversion.toAmount} unit={conversion.toAmount} size="small" />
						</View>
						<Text style={styles.meta}>{formatInstant(conversion.at)}</Text>
					</View>
				))
			)}
		</Card>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	block: { gap: spacing[1], paddingVertical: spacing[1] },
	row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing[2] },
	grow: { flex: 1 },
	warningBlock: { gap: spacing[0], paddingVertical: spacing[1] },
	conversion: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: spacing[1] },
	actions: {
		flexDirection: 'row' as const,
		justifyContent: 'flex-end' as const,
		gap: spacing[2],
		marginTop: spacing[1],
	},
	heading: { ...typography.small, color: tokens.textSecondary, marginTop: spacing[1] },
	warningHeading: { ...typography.caption, color: tokens.negative, fontWeight: '600' as const },
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	warning: { ...typography.caption, color: tokens.negative },
	meta: { ...typography.small, color: tokens.textSecondary },
})
