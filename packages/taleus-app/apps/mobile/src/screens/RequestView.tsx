import { useCallback, useState } from 'react'
import { Text, TextInput } from 'react-native'

import { Action, Amount, amountText, Card, Chip, Failed, FormScroll, Loading, Marks, Row } from '../components'
import { declineRequest, readRequest, withdrawRequest, type PaymentRequest } from '../data/requests'
import { readTally } from '../data/tally'
import type { Result, Unit } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, useTokens, spacing, touchTarget, type as typography, type Tokens } from '../theme'

type Props = ScreenProps<'RequestView'>

interface Page {
	request: PaymentRequest
	unit: Unit
	counterparty: string
}

/**
 * RequestView (stories 21, 22) — one request, from whichever side of it.
 *
 * **The amount is theirs.** Story 22 step 3: the payer answers a request rather
 * than deciding a figure, so paying hands the requester's amount to
 * `PayPartner` rather than opening an empty field. Paying part is offered as its
 * own act, because a request may be answered in full, in part, or not at all —
 * and the payer says which.
 *
 * **It does not lapse.** There is no expiry anywhere on this screen; what it
 * shows instead is how long it has been waiting. Time alone decides nothing.
 */
export function RequestView({ route, navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	const { requestId } = route.params

	const load = useCallback(async (): Promise<Result<Page>> => {
		const request = await readRequest(requestId)
		if (!request.ok) {
			return request
		}
		const tally = await readTally(request.value.tallyId)
		return {
			ok: true,
			value: {
				request: request.value,
				unit: tally.ok ? tally.value.unit : { denom: 'iso4217:USD', divisor: 100 },
				counterparty: tally.ok
					? tally.value.counterparty.name
					: (request.value.requester?.name ?? ''),
			},
		}
	}, [requestId])

	const { state, value, error, reload } = useLoad(load)
	const [why, setWhy] = useState('')

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.request-view.unreadable-title')} error={error} onRetry={reload} />
	}

	const { request, unit, counterparty } = value
	const mine = request.direction === 'asked-by-me'
	const settled = ['refused', 'withdrawn', 'answered'].includes(request.state)
	const part = request.state === 'part-answered'

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			<Text style={styles.lead}>
				{t(`screens.request-view.${request.direction}`, { name: counterparty })}
			</Text>
			<Amount value={request.stillAsked} unit={unit} size="display" />
			{/* Story 15: this party's own act on it -- its request, or its refusal -- until they hold it. */}
			<Marks act={request} name={counterparty} />

			<Card title={t('screens.request-view.details')} icon="document-text-outline" help={{ concept: 'request-standing' }}>
				<Row label={t('screens.request-view.for')} value={request.memo ?? '—'} />
				<Row
					label={t('screens.request-view.waiting', {
						count: request.outstandingDays,
						days: request.outstandingDays,
					})}
					value={<Chip label={t(`screens.tally-history.request-${request.direction}`)} />}
				/>
				{part || request.applied.units > 0 ? (
					<>
						<Row
							label={t('screens.request-view.applied')}
							value={<Amount value={request.applied} unit={unit} />}
						/>
						<Row
							label={t('screens.request-view.still-asked')}
							value={<Amount value={request.stillAsked} unit={unit} />}
						/>
						<Text style={styles.caption}>{t('screens.request-view.part-note')}</Text>
					</>
				) : null}
			</Card>

			{settled ? (
				<Card>
					<Text style={styles.body}>
						{t(`screens.request-view.state-${request.state}`, {
							still: amountText(request.stillAsked, unit),
						})}
					</Text>
				</Card>
			) : mine ? (
				<Card title={t('screens.request-view.withdraw-title')} icon="arrow-undo-outline" help={{ concept: 'request-withdraw' }}>
					<Action
						label={t('screens.request-view.withdraw')}
						icon="arrow-undo-outline"
						onPress={() => void withdrawRequest(requestId).then(reload)}
						secondary
					/>
				</Card>
			) : (
				<>
					<Card title={t('screens.request-view.answer')} icon="arrow-up-circle-outline" help={{ concept: 'request-answer' }}>
						<Action
							label={t('screens.request-view.pay-full')}
							icon="arrow-up-circle-outline"
							onPress={() =>
								navigation.navigate('PayPartner', {
									tallyId: request.tallyId,
									amount: request.stillAsked.units / unit.divisor,
									answers: request.id,
								})
							}
						/>
						<Action
							label={t('screens.request-view.pay-part')}
							icon="pie-chart-outline"
							onPress={() =>
								navigation.navigate('PayPartner', {
									tallyId: request.tallyId,
									answers: request.id,
								})
							}
							secondary
						/>
					</Card>

					<Card title={t('screens.request-view.decline-title')} icon="close-circle-outline" help={{ concept: 'request-decline' }}>
						<TextInput
							accessibilityLabel={t('screens.request-view.decline-why')}
							value={why}
							onChangeText={setWhy}
							placeholder={t('screens.request-view.decline-why')}
							placeholderTextColor={tokens.textSecondary}
							style={styles.input}
						/>
						<Action
							label={t('screens.request-view.decline')}
							icon="close-circle-outline"
							onPress={() => void declineRequest(requestId, why.trim() || undefined).then(reload)}
							secondary
						/>
					</Card>
				</>
			)}

			{/* Path E: enough to tell a forgotten obligation from a mistake. */}
			<Card title={t('screens.request-view.who-title')} icon="person-outline">
				<Text style={styles.body}>{t('screens.request-view.on-tally', { name: counterparty })}</Text>
				<Action
					label={t('screens.request-view.see-history')}
					icon="time-outline"
					onPress={() => navigation.navigate('TallyHistory', { tallyId: request.tallyId })}
					secondary
				/>
			</Card>
		</FormScroll>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	lead: { ...typography.body, color: tokens.textSecondary },
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	input: {
		...typography.body,
		color: tokens.textPrimary,
		backgroundColor: tokens.surface,
		borderRadius: spacing[1],
		borderWidth: 1,
		borderColor: tokens.border,
		minHeight: touchTarget,
		paddingHorizontal: spacing[2],
	},
})
