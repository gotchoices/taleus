import { useCallback } from 'react'
import { FlatList, Pressable, Text, View } from 'react-native'

import { Amount, amountText, Chip, directionOf, DurabilityMark, Empty, Explain, Failed, Loading, Marks } from '../components'
import { listEntries, type Entry } from '../data/entries'
import { listRequests, type PaymentRequest } from '../data/requests'
import { readTally, type TallyDetail } from '../data/tally'
import type { Result, Unit } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { formatInstant } from '../util/date'
import { warningMarks } from '../util/marks'

type Props = ScreenProps<'TallyHistory'>

interface HistoryPage {
	tally: TallyDetail
	entries: Entry[]
	requests: PaymentRequest[]
}

/**
 * TallyHistory (story 24) — what has actually happened, and what is still being
 * asked.
 *
 * Every entry carries the balance that resulted *stated from this party's
 * side*, so today's figure can be followed back rather than trusted; a bare
 * "Balance $180.00" would put the sign back on the reader, which is the one
 * thing this app does not do. Outstanding requests sit *alongside* the entries,
 * never in them, and each says which way it runs.
 */
export function TallyHistory({ route, navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { tallyId } = route.params

	const load = useCallback(async (): Promise<Result<HistoryPage>> => {
		const detail = await readTally(tallyId)
		if (!detail.ok) {
			return detail
		}
		const [history, asked] = await Promise.all([listEntries(tallyId), listRequests(tallyId)])
		return {
			ok: true,
			value: {
				tally: detail.value,
				entries: history.ok ? history.value : [],
				requests: asked.ok ? asked.value.filter(r => r.state !== 'answered' && r.state !== 'withdrawn') : [],
			},
		}
	}, [tallyId])

	const { state, value, error, reload } = useLoad(load)

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.tally-history.unreadable-title')} error={error} onRetry={reload} />
	}

	const { tally, entries, requests } = value
	if (entries.length === 0 && requests.length === 0) {
		return (
			<Empty
				title={t('screens.tally-history.empty-title')}
				body={t('screens.tally-history.empty-body')}
			/>
		)
	}

	return (
		<FlatList
			style={styles.screen}
			data={entries}
			keyExtractor={entry => entry.id}
			ListHeaderComponent={
				requests.length > 0 ? <Asked requests={requests} unit={tally.unit} name={tally.counterparty.name} /> : undefined
			}
			renderItem={({ item }) => (
				<EntryRow
					entry={item}
					unit={tally.unit}
					name={tally.counterparty.name}
					onOpen={() => navigation.navigate('EntryDetail', { tallyId, entryId: item.id })}
				/>
			)}
		/>
	)
}

function Asked({ requests, unit, name }: { requests: PaymentRequest[]; unit: Unit; name: string }): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<View style={styles.asked}>
			<Text style={styles.askedTitle}>{t('screens.tally-history.still-asked')}</Text>
			{requests.map(request => (
				<View key={request.id} style={styles.askedRow}>
					<View style={styles.grow}>
						<Text style={styles.body}>
							{request.memo ?? t('screens.tally-history.request-generic')}
						</Text>
						<View style={styles.askedMeta}>
							<Text style={styles.meta}>
								{t(`screens.tally-history.request-${request.direction}`)}
								{' · '}
								{request.applied.units > 0
									? t('screens.tally-history.applied', {
											count: request.outstandingDays,
											applied: amountText(request.applied, unit),
											days: request.outstandingDays,
										})
									: t('screens.tally-history.outstanding-days', {
											count: request.outstandingDays,
											days: request.outstandingDays,
										})}
							</Text>
							<Marks act={request} name={name} compact />
						</View>
					</View>
					<Amount value={request.stillAsked} unit={unit} />
				</View>
			))}
			<Explain concept="request" label={t('screens.tally-history.about-requests')} />
		</View>
	)
}

function EntryRow({
	entry,
	unit,
	name,
	onOpen,
}: {
	entry: Entry
	unit: Unit
	name: string
	onOpen: () => void
}): React.JSX.Element {
	const styles = useStyles(make)
	const direction = directionOf(entry.amount)
	const after = entry.balanceAfter
	const warnings = warningMarks(entry)

	// The row keeps its own layout rather than becoming an `OpenableRow`: what a
	// reader scans here is the figure and the balance after it, and a chevron
	// column would push both.
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={t('screens.tally-history.open-entry', {
				memo: entry.memo ?? t('screens.tally-history.entry-generic'),
				date: formatInstant(entry.date),
			})}
			android_ripple={{ borderless: false }}
			onPress={onOpen}
			style={({ pressed }) => [styles.entry, pressed ? styles.pressed : null]}
		>
			<View style={styles.entryTop}>
				<Text style={styles.body}>{entry.memo ?? t('screens.tally-history.entry-generic')}</Text>
				<Amount value={entry.amount} unit={unit} perspective={direction} />
			</View>
			<View style={styles.entryMeta}>
				<Text style={styles.meta}>{formatInstant(entry.date)}</Text>
				<Text style={styles.meta}>
					{entry.kind === 'routed'
						? t('screens.tally-history.routed')
						: t(`screens.tally-history.by-${entry.issuer}`)}
				</Text>
				{entry.delivery ? <DurabilityMark delivery={entry.delivery} mayFail={entry.mayFail} name={name} /> : null}
				{/* The balance after states its side; a bare "Balance $180.00" would
				    put the sign back on the reader, which is the one thing this app
				    does not do. Rendered rather than interpolated, so the fraction
				    keeps its notation inside the sentence. */}
				<View style={styles.balanceAfter}>
					<Text style={styles.meta}>
						{after.perspective === 'level'
							? t('screens.tally-history.balance-level')
							: t(`screens.tally-history.balance-${after.perspective}-prefix`)}
					</Text>
					{after.perspective === 'level' ? null : (
						<Amount value={after} unit={unit} size="small" />
					)}
					{after.perspective === 'level' ? null : (
						<Text style={styles.meta}>
							{t(`screens.tally-history.balance-${after.perspective}-suffix`)}
						</Text>
					)}
				</View>
			</View>
			{entry.answers?.length || entry.unsettled || warnings.length ? (
				<View style={styles.entryChips}>
					{entry.answers?.length ? <Chip icon="checkmark-done-outline" label={t('screens.tally-history.answered')} /> : null}
					{entry.unsettled ? <Chip icon="hourglass-outline" label={t('screens.tally-history.unsettled')} urgent /> : null}
					{warnings.map(mark => (
						<Chip key={mark.key} label={t(`marks.${mark.key}`, { name })} urgent={mark.urgent} />
					))}
				</View>
			) : null}
		</Pressable>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	asked: {
		backgroundColor: tokens.surfaceAlt,
		padding: spacing[3],
		gap: spacing[1],
		borderBottomWidth: 0.5,
		borderBottomColor: tokens.border,
	},
	askedTitle: { ...typography.small, color: tokens.textSecondary },
	askedRow: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, gap: spacing[2] },
	grow: { flexShrink: 1 },
	entry: {
		padding: spacing[3],
		borderBottomWidth: 0.5,
		borderBottomColor: tokens.border,
		gap: spacing[0],
	},
	entryTop: { flexDirection: 'row' as const, justifyContent: 'space-between' as const, gap: spacing[2] },
	askedMeta: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: spacing[1] },
	entryMeta: { flexDirection: 'row' as const, gap: spacing[2], flexWrap: 'wrap' as const, alignItems: 'center' as const },
	balanceAfter: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 3 },
	entryChips: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: spacing[1], marginTop: spacing[0] },
	pressed: { opacity: 0.6 },
	body: { ...typography.body, color: tokens.textPrimary, flexShrink: 1 },
	caption: { ...typography.caption, color: tokens.textSecondary },
	meta: { ...typography.small, color: tokens.textSecondary },
})
