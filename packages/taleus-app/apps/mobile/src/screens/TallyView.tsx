import { useCallback } from 'react'
import { ScrollView, Text, View } from 'react-native'

import { Action, ActionBar, Amount, Card, Chip, DurabilityMark, Failed, Loading, Marks, Row, type BarAction } from '../components'
import { listRequests, type PaymentRequest } from '../data/requests'
import { forgetTally } from '../data/tallies'
import { acknowledgeUnrecorded, listUnrecorded, readTally, type TallyDetail, type UnrecordedAct } from '../data/tally'
import type { Result } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { formatCivilDate, formatInstant } from '../util/date'

type Props = ScreenProps<'TallyView'>

interface TallyPage {
	tally: TallyDetail
	requests: PaymentRequest[]
	unrecorded: UnrecordedAct[]
}

/**
 * TallyView (stories 04, 07) — what a tally is, from this party's side.
 *
 * Terms are shown in both directions and labelled by who extended them, each
 * with its own effective date, because the two sides took effect on different
 * days. Room to spend is kept visibly separate from value held. And an
 * unreachable counterparty does not make the tally unreadable: it is this
 * party's record too (story 04 path C).
 */
export function TallyView({ route, navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { tallyId } = route.params

	const load = useCallback(async (): Promise<Result<TallyPage>> => {
		const detail = await readTally(tallyId)
		if (!detail.ok) {
			return detail
		}
		const [asked, refused] = await Promise.all([listRequests(tallyId), listUnrecorded(tallyId)])
		return {
			ok: true,
			value: {
				tally: detail.value,
				requests: asked.ok ? asked.value : [],
				unrecorded: refused.ok ? refused.value : [],
			},
		}
	}, [tallyId])

	const { state, value, error, reload } = useLoad(load)

	const forget = useCallback(async () => {
		const forgotten = await forgetTally(tallyId)
		if (forgotten.ok) navigation.goBack()
	}, [tallyId, navigation])

	const seen = useCallback(
		async (actId: string) => {
			await acknowledgeUnrecorded(tallyId, actId)
			reload()
		},
		[tallyId, reload],
	)

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return (
			<Failed title={t('screens.tally-view.unreadable-title')} error={error} onRetry={reload}>
				{/* A tally this phone no longer holds can leave the list; nothing else can. */}
				{error?.kind === 'tally-missing' ? <Action label={t('screens.tally-view.forget')} onPress={forget} secondary /> : null}
			</Failed>
		)
	}

	const { tally, requests, unrecorded } = value
	const open = requests.filter(request => request.state !== 'answered' && request.state !== 'withdrawn')

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			<View style={styles.balanceBlock}>
				<Amount
					value={tally.balance}
					unit={tally.unit}
					perspective={tally.balance.perspective}
					size="display"
				/>
				<Text style={styles.balanceLabel}>
					{t(`screens.tally-view.${tally.balance.perspective}`, { name: tally.counterparty.name })}
				</Text>
				{tally.balance.perspective === 'level' ? (
					<Text style={styles.centredCaption}>{t('screens.tally-view.settled-note')}</Text>
				) : null}
				{/* Story 20 path D: what this party gave that the counterparty does not hold yet --
				    movement, not a part of what is owed. Rendered rather than interpolated, so the
				    figure keeps its notation. */}
				{tally.undelivered ? (
					<View style={styles.undelivered}>
						<Amount value={tally.undelivered} unit={tally.unit} size="small" />
						<Text style={styles.centredCaption}>
							{t('screens.tally-view.undelivered-suffix', { name: tally.counterparty.name })}
						</Text>
					</View>
				) : null}
			</View>

			{/* Story 04 step 7: what to do next. A closed tally accepts nothing more (story 05 step 6),
			    so it offers only what can still be read. */}
			<ActionBar actions={actionsFor(tally, navigation)} />

			{unrecorded.length ? (
				<Card title={t('screens.tally-view.unrecorded-title')} icon="close-circle-outline" footnote={t('screens.tally-view.unrecorded-note')}>
					{unrecorded.map(act => (
						<View key={act.id} style={styles.unrecorded}>
							<Row
								label={act.memo ?? t(`screens.tally-view.unrecorded-${act.kind}`)}
								note={act.reason}
								value={act.amount ? <Amount value={act.amount} unit={tally.unit} /> : undefined}
							/>
							<Action label={t('screens.tally-view.unrecorded-seen')} onPress={() => void seen(act.id)} secondary />
						</View>
					))}
				</Card>
			) : null}

			{tally.state !== 'Open' ? (
				<View style={styles.chipRow}>
					<Chip label={t(`screens.tally-view.state-${tally.state.toLowerCase()}`)} urgent={tally.waitingOn === 'me'} />
					{tally.closing ? <Marks act={tally.closing} name={tally.counterparty.name} /> : null}
				</View>
			) : null}

			{travellingCard(tally) ? (
				<Card title={t(`screens.tally-view.${travellingCard(tally)}-title`)} icon="cloud-upload-outline">
					<Text style={styles.caption}>{t(`screens.tally-view.${travellingCard(tally)}-body`)}</Text>
					{(tally.pending ?? []).map((item, i) => (
						<Row
							key={`${item.kind}-${item.since ?? i}`}
							label={t(`screens.tally-view.pending-${item.kind}`)}
							{...(item.since ? { note: t('screens.tally-view.pending-since', { date: formatInstant(item.since) }) } : {})}
							{...(item.stalled
								? { value: <Chip label={t('marks.stalled')} urgent {...(item.delivery ? { lead: <DurabilityMark delivery={item.delivery} name={tally.counterparty.name} /> } : {})} /> }
								: item.delivery
									? { value: <DurabilityMark delivery={item.delivery} name={tally.counterparty.name} size={14} /> }
									: {})}
						/>
					))}
				</Card>
			) : null}

			<Card title={t('screens.tally-view.terms-title')} icon="document-text-outline" help={{ concept: 'terms' }}>
				<Row
					label={t('screens.tally-view.i-extend')}
					note={`${t('screens.tally-view.notice-days', { count: tally.terms.mine.noticeDays, days: tally.terms.mine.noticeDays })} · ${t('screens.tally-view.effective-since', { date: formatCivilDate(tally.terms.mine.effective) })}`}
					value={<Amount value={tally.terms.mine.creditLimit} unit={tally.unit} />}
				/>
				<Row
					label={t('screens.tally-view.they-extend', { name: tally.counterparty.name })}
					note={`${t('screens.tally-view.notice-days', { count: tally.terms.theirs.noticeDays, days: tally.terms.theirs.noticeDays })} · ${t('screens.tally-view.effective-since', { date: formatCivilDate(tally.terms.theirs.effective) })}`}
					value={<Amount value={tally.terms.theirs.creditLimit} unit={tally.unit} />}
				/>
				{/* A closed tally has nothing left to spend against. */}
				{tally.state === 'Closed' ? null : (
					<Row
						label={t('screens.tally-view.room-to-spend')}
						note={t('screens.tally-view.room-note')}
						value={<Amount value={tally.roomToSpend} unit={tally.unit} />}
					/>
				)}
			</Card>

			<Card title={t('screens.tally-view.agreement-title')} icon="reader-outline" help={{ concept: 'agreement' }}>
				<Text style={styles.body}>{tally.agreement.title}</Text>
				<Text style={styles.meta}>
					{t('screens.tally-view.agreement-meta', {
						publisher: tally.agreement.publisher,
						language: tally.agreement.language,
					})}
				</Text>
			</Card>

			<Card title={t('screens.tally-view.who-title')} icon="person-outline" help={{ concept: 'tally-who' }}>
				{Object.entries(tally.counterparty.disclosed ?? {}).map(([field, disclosed]) => (
					<Row key={field} label={t(`disclosure.${field}`)} value={disclosed} />
				))}
			</Card>

			{open.length > 0 ? (
				<Card title={t('screens.tally-view.requests-title')} icon="arrow-down-circle-outline" help={{ concept: 'request' }}>
					{open.map(request => (
						<Row
							key={request.id}
							label={request.memo ?? t('screens.tally-view.request-generic')}
							note={`${t(`screens.tally-view.request-${request.direction}`)} · ${t('screens.tally-view.request-outstanding', { count: request.outstandingDays, days: request.outstandingDays })}`}
							value={<Amount value={request.stillAsked} unit={tally.unit} />}
						/>
					))}
				</Card>
			) : null}

		</ScrollView>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	balanceBlock: { alignItems: 'center' as const, paddingVertical: spacing[3], gap: spacing[0] },
	balanceLabel: { ...typography.body, color: tokens.textSecondary },
	undelivered: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 3, flexWrap: 'wrap' as const, justifyContent: 'center' as const },
	unrecorded: { gap: spacing[1] },
	chipRow: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing[1] },
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	centredCaption: {
		...typography.caption,
		color: tokens.textSecondary,
		textAlign: 'center' as const,
	},
	meta: { ...typography.small, color: tokens.textSecondary },
})

/** What can be done on this tally: paying, asking and closing while it is open; reading always. */
function actionsFor(tally: TallyDetail, navigation: Props['navigation']): BarAction[] {
	const id = { tallyId: tally.id }
	const reading: BarAction[] = [
		{ label: t('screens.tally-view.see-terms'), icon: 'document-text-outline', onPress: () => navigation.navigate('TallyTerms', id) },
		{ label: t('screens.tally-view.see-history'), icon: 'time-outline', onPress: () => navigation.navigate('TallyHistory', id) },
	]
	if (tally.state === 'Closed') return reading
	return [
		{ label: t('screens.tally-view.pay'), icon: 'arrow-up-circle-outline', onPress: () => navigation.navigate('PayPartner', id), primary: true },
		{ label: t('screens.tally-view.ask'), icon: 'arrow-down-circle-outline', onPress: () => navigation.navigate('CreateRequest', id) },
		...reading,
		{ label: t('screens.tally-view.close'), icon: 'close-circle-outline', onPress: () => navigation.navigate('CloseTally', id) },
	]
}

/**
 * Why what this party did is not with them yet, when it matters (story 15): this phone is offline,
 * their side is not answering, or -- the one fault -- their side answers and something is stuck.
 */
function travellingCard(tally: TallyDetail): 'offline' | 'unreachable' | 'stalled' | undefined {
	if (tally.deviceOffline) return 'offline'
	if (!tally.counterpartyReachable) return 'unreachable'
	if (tally.pending?.some(item => item.stalled)) return 'stalled'
	return undefined
}
