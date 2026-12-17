import { useCallback, useState } from 'react'
import { I18nManager, Text, View } from 'react-native'

import { Action, Amount, AmountInput, Card, Chip, Explain, Failed, FormScroll, Input, Loading, Options, Row, SavingLine } from '../components'
import {
	clearRate,
	isStale,
	readRates,
	setRate,
	type Conversion,
	type Rate,
	type RatesPage,
} from '../data/rates'
import type { HeldUnit } from '../data/settings'
import type { DataError, Unit } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { errorText, t } from '../i18n'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { unitLabel } from '../util/amount'
import { formatInstant } from '../util/date'

/** What the party is filling in, before any of it is signed. */
/** The divisor of the unit rates are stated in; the page names that unit, and it is a currency's. */
const AGAINST_DIVISOR = 100

interface Draft {
	unit: Unit
	basis: 'fixed' | 'source'
	/** In the `against` unit's smallest parts; 0 when nothing is typed, undefined while not an amount. */
	accept: number | undefined
	/** The same; 0 means the same as `accept`. */
	part: number | undefined
	margin: string
	permitsMovement: boolean
	existing?: Rate
}

/**
 * ExchangeRates (story 41) — what each unit is worth to this party.
 *
 * Lean: each unit's two rates, how they are set, whether value may route across it. What a rate
 * enables, and why the two directions differ, sit behind ⓘs. What a rate exposes the party to stays
 * in plain sight: a widely traded unit makes them an exchange, and a stale rate or an unreachable
 * source is still what value converts at. Taleus never presents a figure as a market value.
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

	const against: Unit = { denom: value.against, divisor: AGAINST_DIVISOR }

	const begin = (unit: Unit, existing?: Rate) =>
		setDraft({
			unit,
			basis: existing?.basis ?? (unit.denom === 'CHIP' ? 'source' : 'fixed'),
			accept: existing?.accept ?? 0,
			part: existing?.part ?? 0,
			margin: existing?.marginPercent === undefined ? '' : String(existing.marginPercent),
			permitsMovement: existing?.permitsMovement ?? false,
			existing,
		})

	const sign = async (current: Draft) => {
		setFailure(undefined)
		const accept = current.accept ?? 0
		const part = current.part || accept
		const result = await setRate({
			...current.unit,
			basis: current.basis,
			accept,
			part,
			source: current.existing?.source,
			marginPercent: current.basis === 'source' ? Number(current.margin || '0') : undefined,
			signed: new Date().toISOString(),
			updated: new Date().toISOString(),
			permitsMovement: current.permitsMovement,
			widelyTraded: current.existing?.widelyTraded,
			circleOnly: current.existing?.circleOnly,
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
			{/* Path C: a rate is the party's own valuation, never a market figure. */}
			<Explain concept="exchange-rate" label={t('screens.rates.about')} />

			{value.unpriced.length === 0 && value.rates.length === 0 ? (
				<Card>
					<Text style={styles.body}>
						{t('screens.rates.nothing-to-price', { unit: unitLabel(value.against) })}
					</Text>
				</Card>
			) : null}

			{/* Step 1: shown that they sit outside everything else, and why. */}
			{value.unpriced.map(unit =>
				draft?.unit.denom === unit.denom ? (
					<Editor
						key={unit.denom}
						draft={draft}
						against={against}
						failure={failure}
						onChange={setDraft}
						onSign={() => void sign(draft)}
						onCancel={() => setDraft(undefined)}
					/>
				) : (
					<Unpriced key={unit.denom} unit={unit} onPrice={() => begin(unit)} />
				),
			)}

			{value.rates.map(rate =>
				draft?.unit.denom === rate.denom ? (
					<Editor
						key={rate.denom}
						draft={draft}
						against={against}
						failure={failure}
						onChange={setDraft}
						onSign={() => void sign(draft)}
						onCancel={() => setDraft(undefined)}
					/>
				) : (
					<Priced
						key={rate.denom}
						rate={rate}
						against={against}
						onChange={() => begin(rate, rate)}
						onStop={() => void clearRate(rate.denom).then(() => reload())}
					/>
				),
			)}

			<Converted page={value} />
		</FormScroll>
	)
}

function Unpriced({ unit, onPrice }: { unit: HeldUnit; onPrice: () => void }): React.JSX.Element {
	const styles = useStyles(make)
	const label = unitLabel(unit.denom, unit.label)
	return (
		<Card title={t('screens.rates.unpriced')} icon="help-circle-outline" help={{ concept: 'rates-unpriced' }}>
			<Text style={styles.body}>{label}</Text>
			{/* Step 1: shown that it sits outside everything else. Path E, that this is a coherent
			    state, is in the explanation, so the card does not nag. */}
			<Text style={styles.meta}>{t('screens.rates.unpriced-why')}</Text>
			<Action label={t('screens.rates.price-it')} icon="pricetag-outline" onPress={onPrice} />
		</Card>
	)
}

function Priced({
	rate,
	against,
	onChange,
	onStop,
}: {
	rate: Rate
	against: Unit
	onChange: () => void
	onStop: () => void
}): React.JSX.Element {
	const styles = useStyles(make)
	const label = unitLabel(rate.denom, rate.label)
	const stale = isStale(rate)

	return (
		<Card title={label} icon="swap-horizontal-outline" help={{ concept: 'rates-directions' }}>
			{/* Both directions, because the story asks about both and they differ. */}
			<Row
				label={t('screens.rates.accept')}
				value={<Amount value={{ units: rate.accept }} unit={against} />}
			/>
			<Row
				label={t('screens.rates.part')}
				value={<Amount value={{ units: rate.part }} unit={against} />}
			/>

			<Text style={styles.meta}>
				{rate.basis === 'source' && rate.source
					? t('screens.rates.basis-source', { source: rate.source.name })
					: t('screens.rates.basis-fixed')}
			</Text>
			{rate.basis === 'source' && rate.marginPercent !== undefined ? (
				<Text style={styles.meta}>{t('screens.rates.margin', { margin: rate.marginPercent })}</Text>
			) : null}
			<Text style={styles.meta}>
				{rate.basis === 'source'
					? t('screens.rates.signed-instruction', { date: formatInstant(rate.signed) })
					: t('screens.rates.signed-fixed', { date: formatInstant(rate.signed) })}
			</Text>

			{/* The story's error cases, both of which leave value converting at
			    something the party may not have looked at lately. */}
			{rate.source && !rate.source.reachable ? (
				<Text style={styles.warning}>
					{t('screens.rates.source-unreachable', {
						source: rate.source.name,
						date: formatInstant(rate.source.lastFetched),
					})}
				</Text>
			) : null}
			{stale ? (
				<Chip label={t('screens.rates.stale', { date: formatInstant(rate.updated) })} urgent icon="time-outline" />
			) : null}

			{/* Path D: valuing a unit and permitting movement across it are separate decisions. */}
			<Row
				label={t('screens.rates.routing')}
				value={t(rate.permitsMovement ? 'screens.rates.routing-yes' : 'screens.rates.routing-no')}
			/>
			<Explain concept="rates-enables" label={t('screens.rates.enables')} />

			{/* Path G, and path F for the case where none of it applies. */}
			{rate.widelyTraded ? (
				<View style={styles.warningBlock}>
					<Text style={styles.warningHeading}>{t('screens.rates.market-position')}</Text>
					<Text style={styles.caption}>
						{t('screens.rates.market-position-body', { unit: label })}
					</Text>
					<Text style={styles.caption}>{t('screens.rates.limit-how')}</Text>
				</View>
			) : null}
			{rate.circleOnly ? (
				<Text style={styles.meta}>{t('screens.rates.circle', { unit: label })}</Text>
			) : null}

			<View style={styles.actions}>
				<Action label={t('screens.rates.stop')} icon="close-circle-outline" onPress={onStop} secondary />
				<Action label={t('screens.rates.change')} icon="create-outline" onPress={onChange} />
			</View>
		</Card>
	)
}

function Editor({
	draft,
	against,
	failure,
	onChange,
	onSign,
	onCancel,
}: {
	draft: Draft
	/** The unit rates are stated in. */
	against: Unit
	failure?: DataError
	onChange(next: Draft): void
	onSign(): void
	onCancel(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const label = unitLabel(draft.unit.denom, draft.unit.label)
	const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch })

	return (
		<Card title={t('screens.rates.editing', { unit: label })} icon="create-outline" help={{ concept: 'rates-directions' }}>
			<Text style={styles.heading}>{t('screens.rates.basis-question')}</Text>
			<Options<'fixed' | 'source'>
				options={[
					{
						value: 'fixed',
						label: t('screens.rates.basis-fixed-option'),
						note: t('screens.rates.basis-fixed-note'),
					},
					{
						value: 'source',
						label: t('screens.rates.basis-source-option'),
						note: t('screens.rates.basis-source-note'),
					},
				]}
				chosen={[draft.basis]}
				onChoose={basis => set({ basis })}
			/>
			{draft.basis === 'source' ? (
				<>
					{/* Step 8 and path C: the party chooses the source and the margin. */}
					<Text style={styles.meta}>{t('screens.rates.source-yours')}</Text>
					<Input
						label={t('screens.rates.margin-field')}
						value={draft.margin}
						onChangeText={margin => set({ margin })}
						keyboardType="numeric"
					/>
				</>
			) : null}

			<AmountInput
				unit={against}
				label={t('screens.rates.accept-field', { unit: label })}
				initialUnits={draft.accept}
				onChangeUnits={accept => set({ accept })}
			/>
			<AmountInput
				unit={against}
				label={t('screens.rates.part-field', { unit: label })}
				initialUnits={draft.part}
				onChangeUnits={part => set({ part })}
			/>

			<Text style={styles.heading}>{t('screens.rates.movement-question')}</Text>
			<Options<'yes' | 'no'>
				options={[
					{ value: 'no', label: t('screens.rates.movement-no') },
					{ value: 'yes', label: t('screens.rates.movement-yes') },
				]}
				chosen={[draft.permitsMovement ? 'yes' : 'no']}
				onChoose={answer => set({ permitsMovement: answer === 'yes' })}
			/>

			<Explain concept="rates-enables" label={t('screens.rates.enables')} />

			{failure ? (
				<Text style={styles.warning}>
					{failure.kind === 'inverted' ? t('screens.rates.inverted') : errorText(failure)}
				</Text>
			) : null}

			<View style={styles.actions}>
				<Action label={t('screens.rates.cancel')} onPress={onCancel} secondary />
				{/* Step 9: signed, like anything governing movement that happens
				    without the party being asked again. */}
				<Action label={t('screens.rates.sign')} icon="create-outline" onPress={draft.accept && draft.part !== undefined ? onSign : undefined} />
			</View>
		</Card>
	)
}

/** Step 10: what converted, which way, at what rate, and where it came from. */
function Converted({ page }: { page: RatesPage }): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<Card title={t('screens.rates.converted')} icon="repeat-outline">
			{page.conversions.length === 0 ? (
				<Text style={styles.meta}>{t('screens.rates.converted-none')}</Text>
			) : (
				page.conversions.map(conversion => (
					<ConversionRow key={conversion.id} conversion={conversion} against={page.against} />
				))
			)}
		</Card>
	)
}

function ConversionRow({
	conversion,
	against,
}: {
	conversion: Conversion
	against: string
}): React.JSX.Element {
	const styles = useStyles(make)
	const from = conversion.fromAmount
	const to = conversion.toAmount
	return (
		<View style={styles.block}>
			<View style={styles.conversion}>
				<Amount value={from} unit={from} size="small" />
				<Text style={styles.meta}>{I18nManager.isRTL ? '←' : '→'}</Text>
				<Amount value={to} unit={to} size="small" />
			</View>
			<Text style={styles.meta}>{formatInstant(conversion.at)}</Text>
			{/* The rate is the `against` unit's parts per one whole of the other: an amount of the
			    `against` unit, so it is drawn as one (`domain/amounts.md`), never a decimal. */}
			<View style={styles.conversion}>
				<Text style={styles.meta}>{t('screens.rates.converted-at')}</Text>
				<Amount value={{ units: conversion.rate }} unit={{ denom: against, divisor: AGAINST_DIVISOR }} size="small" />
				<Text style={styles.meta}>
					{t('screens.rates.converted-per', {
						unit: unitLabel(conversion.from === against ? conversion.to : conversion.from),
						basis:
							conversion.basis === 'source'
								? t('screens.rates.converted-source', { source: conversion.sourceName ?? '' })
								: t('screens.rates.converted-fixed'),
					})}
				</Text>
			</View>
		</View>
	)
}


const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	block: { gap: spacing[0], paddingVertical: spacing[0] },
	warningBlock: { gap: spacing[0], paddingVertical: spacing[1] },
	conversion: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing[1] },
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
