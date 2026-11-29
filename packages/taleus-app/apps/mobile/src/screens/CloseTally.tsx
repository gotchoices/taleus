import { useCallback, useState } from 'react'
import { ScrollView, Text } from 'react-native'

import { Action, Amount, Card, Failed, Loading, Marks, Row, amountText } from '../components'
import { readTally, requestClose, type TallyDetail } from '../data/tally'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { formatCivilDate, formatInstant } from '../util/date'

type Props = ScreenProps<'CloseTally'>

/**
 * CloseTally (story 05) — winding a tally down.
 *
 * **Warned before the act** (step 2). Closing is the one thing a party can
 * always do and the other cannot refuse, and the request cannot be taken back,
 * so the screen says that before asking for it.
 *
 * **A closing tally is waiting, not broken** (path C). It can stay this way for
 * a year. The screen says so rather than presenting it as stuck or finished.
 *
 * **Nothing is written off automatically.** A remainder is forgiven by a
 * deliberate act with an author — and only by the party it belongs to. Whether a
 * remainder is trivial enough to offer that for is the engine's judgement
 * (`closing.offerWriteOff`), not a threshold this app invents: what counts as
 * not worth chasing depends on the unit and on what the parties trade in.
 */
export function CloseTally({ route, navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { tallyId } = route.params
	const { state, value, error, reload } = useLoad(useCallback(() => readTally(tallyId), [tallyId]))
	const [writeOffDeclined, setWriteOffDeclined] = useState(false)

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.close-tally.unreadable-title')} error={error} onRetry={reload} />
	}

	const tally = value
	const name = tally.counterparty.name
	const owed = tally.balance.units > 0
	const owedToMe = tally.balance.perspective === 'owed-to-me'
	const closing = tally.closing
	const overdue = closing?.settleBy ? new Date(closing.settleBy).getTime() < Date.now() : false

	if (!closing) {
		return (
			<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
				<Card title={t('screens.close-tally.before-title')} icon="warning-outline">
					<Text style={styles.body}>{t('screens.close-tally.before-1')}</Text>
					<Text style={styles.caption}>{t('screens.close-tally.no-permission')}</Text>
				</Card>
				<Action
					label={t('screens.close-tally.request')}
					icon="close-circle-outline"
					onPress={() => void requestClose(tallyId).then(reload)}
				/>
			</ScrollView>
		)
	}

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			<Text style={styles.lead}>{t('screens.close-tally.closing-title')}</Text>
			<Text style={styles.caption}>
				{closing.requestedBy === 'both'
					? t('screens.close-tally.asked-by-both')
					: t(`screens.close-tally.asked-by-${closing.requestedBy === 'me' ? 'me' : 'them'}`, {
							name,
							date: formatInstant(closing.requested),
						})}
			</Text>
			{/* Story 15: this party's close request, until they hold it. */}
			<Marks act={closing} name={name} />

			<Card title={t('screens.close-tally.status')} icon="hourglass-outline" help={{ concept: 'closing' }}>
				{owed ? (
					<>
						<Row
							label={t('screens.close-tally.outstanding')}
							value={
								<Amount
									value={tally.balance}
									unit={tally.unit}
									perspective={tally.balance.perspective}
								/>
							}
						/>
					</>
				) : (
					<Text style={styles.body}>{t('screens.close-tally.nothing-owed')}</Text>
				)}
				{closing.settleBy ? (
					<Text style={styles.caption}>
						{t('screens.close-tally.settle-by', { date: formatCivilDate(closing.settleBy) })}
					</Text>
				) : null}
				{overdue ? <Text style={styles.caption}>{t('screens.close-tally.overdue')}</Text> : null}
			</Card>

			{!tally.counterpartyReachable ? (
				<Card title={t('screens.close-tally.unworkable-title')} icon="cloud-offline-outline">
					<Text style={styles.caption}>{t('screens.close-tally.unworkable-body')}</Text>
				</Card>
			) : null}

			{/* The party owing settles; the party owed may hand the balance back, a chit
			    from the party owed that brings it to zero (step 5). */}
			{owed && !owedToMe ? (
				<Action
					label={t('screens.close-tally.settle')}
					icon="arrow-up-circle-outline"
					onPress={() =>
						navigation.navigate('PayPartner', {
							tallyId,
							amount: tally.balance.units / tally.unit.divisor,
						})
					}
				/>
			) : null}

			{owed && owedToMe && !closing.offerWriteOff ? (
				<Card help={{ concept: 'close-return' }} title={t('screens.close-tally.return-title')} icon="arrow-undo-outline">
					<Action
						label={t('screens.close-tally.return-balance')}
						icon="arrow-undo-outline"
						onPress={() =>
							navigation.navigate('PayPartner', {
								tallyId,
								amount: tally.balance.units / tally.unit.divisor,
							})
						}
						secondary
					/>
				</Card>
			) : null}

			{/* Path A: offered only to the party owed it, once, without nagging. */}
			{owed && owedToMe && closing.offerWriteOff && !writeOffDeclined ? (
				<Card title={t('screens.close-tally.writeoff-title')} icon="cut-outline">
					<Text style={styles.caption}>
						{t('screens.close-tally.writeoff-body', { amount: figure(tally) })}
					</Text>
					<Action
						label={t('screens.close-tally.writeoff-do', { amount: figure(tally) })}
						onPress={() =>
							navigation.navigate('PayPartner', {
								tallyId,
								amount: tally.balance.units / tally.unit.divisor,
							})
						}
					/>
					<Action
						label={t('screens.close-tally.writeoff-decline')}
						onPress={() => setWriteOffDeclined(true)}
						secondary
					/>
				</Card>
			) : null}
			{writeOffDeclined ? (
				<Text style={styles.caption}>{t('screens.close-tally.writeoff-declined')}</Text>
			) : null}

		</ScrollView>
	)
}

/**
 * The remainder as a person reads it. Not `units / divisor`: a unit that divides
 * by sixty makes that a fraction of an hour, which is not what anybody says.
 */
function figure(tally: TallyDetail): string {
	return amountText(tally.balance, tally.unit)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	lead: { ...typography.title, color: tokens.textPrimary },
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
})
