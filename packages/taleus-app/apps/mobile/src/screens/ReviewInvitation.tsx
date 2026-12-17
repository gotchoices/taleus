import { useCallback, useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import { Action, Amount, AmountInput, Card, Empty, Failed, FormScroll, Loading, OpenableRow, Options, PublisherNote, Row, unitNamesFor } from '../components'
import { DEFAULT_NOTICE_DAYS, readInvitation, respondToInvitation, type InvitationAnswer, type OpenInvitation } from '../data/invitations'
import { trustAgreement, trustPublisher } from '../data/publishers'
import { useLoad } from '../hooks/useLoad'
import { errorText, t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, useTokens, spacing, touchTarget, type as typography, type Tokens } from '../theme'
import { formatInstant } from '../util/date'

type Props = ScreenProps<'ReviewInvitation'>

/**
 * ReviewInvitation (story 02) — the invitee's side, and the universal-link
 * landing.
 *
 * The order on screen is the order of story 02's steps, and it is the point of
 * the screen: what is being offered and under which agreement comes *first*,
 * read while the party has disclosed nothing (step 4). Only then is anything
 * asked of them (steps 5 and 6). Reversing it would have them paying before
 * they know the price.
 */
export function ReviewInvitation({ route, navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { token } = route.params
	const { state, value, error, reload } = useLoad(
		useCallback(() => readInvitation(token), [token]),
	)

	const [disclosed, setDisclosed] = useState<Record<string, string>>({})
	// The credit this party extends, in the invitation's unit's smallest parts; undefined while not an amount.
	const [limit, setLimit] = useState<number | undefined>(0)
	const [notice, setNotice] = useState(String(DEFAULT_NOTICE_DAYS))
	const [outcome, setOutcome] = useState<InvitationAnswer | undefined>()
	// Accepting asks the inviter's side, which can take minutes on a phone's link.
	const [busy, setBusy] = useState(false)
	const [trust, setTrust] = useState<TrustChoice>('neither')
	const [problem, setProblem] = useState<string | undefined>()

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.review-invitation.unreadable-title')} error={error} onRetry={reload} />
	}

	// Story 02 path C: expiry is a distinct screen with a way forward, not an error.
	if (value.state === 'expired') {
		return (
			// Asking for another happens between the two of them, outside the app: no button here.
			<Empty title={t('screens.review-invitation.expired-title')} body={t('screens.review-invitation.expired-body')} />
		)
	}

	if (outcome) {
		return (
			<Empty
				title={t(`screens.review-invitation.${outcome}`)}
				body={outcomeBody(outcome, inviterName(value))}
			/>
		)
	}

	const name = (disclosed.name ?? '').trim()
	const { agreement } = value
	// Story 02 path E: nobody should be bound by text they cannot read.
	const readable = agreement.readable !== false
	// Story 08 step 3: asked as they accept, only about an agreement nobody vouched for to them,
	// and never about one whose claimed publisher does not stand behind it (path B).
	const askTrust = readable && agreement.standing?.trust === 'none' && agreement.standing.publisherConfirms !== 'no'
	const respond = async (answer: 'accept' | 'refuse') => {
		setProblem(undefined)
		setBusy(true)
		const result = await respondToInvitation(token, answer, {
			disclose: disclosed,
			creditLimit: { units: limit ?? 0 },
			noticeDays: Number(notice || '0'),
		}).finally(() => setBusy(false))
		if (!result.ok) {
			setProblem(errorText(result.error))
			return
		}
		if (result.value === 'accepted' && askTrust) {
			if (trust === 'agreement') await trustAgreement(agreement.id)
			if (trust === 'publisher') await trustPublisher(agreement.publisher)
		}
		setOutcome(result.value)
	}

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			<Text style={styles.lead}>
				{t('screens.review-invitation.who', { name: inviterName(value) })}
			</Text>

			<Card
				title={t('screens.review-invitation.their-terms')}
				icon="document-text-outline"
				help={{ concept: 'terms' }}
				footnote={t('screens.review-invitation.nothing-disclosed')}
			>
				<Row
					label={t('screens.review-invitation.their-limit')}
					value={<Amount value={value.theirCreditLimit} unit={value.unit} />}
				/>
				<Row
					label={t('screens.review-invitation.their-notice', {
						count: value.theirNoticeDays,
						days: value.theirNoticeDays,
					})}
				/>
				{/* Never the raw identifier: `iso4217:USD` is a machine's name for a
				    thing everyone else calls dollars (`domain/amounts.md`). */}
				<Row
					label={t('screens.review-invitation.counts-in')}
					value={unitNamesFor(value.unit).code}
				/>
			</Card>

			<Card title={t('screens.review-invitation.agreement')} icon="reader-outline" help={{ concept: 'agreement' }} footnote={agreement.summary}>
				<Text style={styles.body}>{agreement.title}</Text>
				<PublisherNote agreement={agreement} />
				{readable ? (
					<OpenableRow
						icon="book-outline"
						onPress={() => navigation.navigate('Agreement', { agreementId: agreement.id })}
						accessibilityLabel={t('screens.review-invitation.agreement-read')}
					>
						<Text style={styles.body}>{t('screens.review-invitation.agreement-read')}</Text>
					</OpenableRow>
				) : (
					<Text style={styles.warn}>{t('screens.review-invitation.agreement-unreadable')}</Text>
				)}
			</Card>

			<Card title={t('screens.review-invitation.about-you')} icon="eye-outline" help={{ concept: 'disclosure' }}>
				{value.asks.map(ask => (
					<View key={ask.field} style={styles.field}>
						<Text style={styles.body}>
							{t(`disclosure.${ask.field}`)}
							{'  '}
							<Text style={styles.meta}>
								{ask.required
									? t('screens.review-invitation.required')
									: t('screens.review-invitation.optional')}
							</Text>
						</Text>
						<Input
							label={t(`disclosure.${ask.field}`)}
							value={disclosed[ask.field] ?? ''}
							onChangeText={text => setDisclosed(prev => ({ ...prev, [ask.field]: text }))}
						/>
					</View>
				))}
			</Card>

			<Card title={t('screens.review-invitation.your-terms-title')} icon="create-outline" help={{ concept: 'review-your-terms' }}>
				<View style={styles.field}>
					<AmountInput unit={value.unit} label={t('screens.review-invitation.your-terms')} initialUnits={0} onChangeUnits={setLimit} />
				</View>
				<View style={styles.field}>
					<Text style={styles.body}>{t('screens.review-invitation.your-notice')}</Text>
					<Input label={t('screens.review-invitation.your-notice')} value={notice} onChangeText={setNotice} keyboardType="numeric" />
				</View>
			</Card>

			<Text style={styles.caption}>
				{t('screens.create-invitation.expires', { date: formatInstant(value.expires) })}
			</Text>
			{askTrust ? (
				<Card title={t('screens.review-invitation.trust-title')} icon="ribbon-outline" help={{ concept: 'review-trust' }}>
					<Options<TrustChoice>
						options={[
							{ value: 'neither', label: t('screens.review-invitation.trust-neither') },
							{ value: 'agreement', label: t('screens.review-invitation.trust-agreement') },
							// A publisher is trusted only on its own word: not while it cannot be asked.
							...(agreement.standing?.publisherConfirms === 'yes'
								? [
										{
											value: 'publisher' as const,
											label: t('screens.review-invitation.trust-publisher', { publisher: agreement.publisher }),
										},
									]
								: []),
						]}
						chosen={[trust]}
						onChoose={setTrust}
					/>
				</Card>
			) : null}

			{problem ? <Text style={styles.warn}>{problem}</Text> : null}
			<Action
				label={t('screens.review-invitation.accept')}
				icon="checkmark"
				onPress={name && readable && !busy && limit !== undefined ? () => void respond('accept') : undefined}
			/>
			{busy ? (
				<Text style={styles.caption}>{t('screens.review-invitation.asking', { name: inviterName(value) })}</Text>
			) : !readable ? (
				<Text style={styles.caption}>{t('screens.review-invitation.cannot-accept')}</Text>
			) : name ? null : (
				<Text style={styles.caption}>{t('screens.review-invitation.name-needed')}</Text>
			)}
			<Action label={t('screens.review-invitation.refuse')} icon="close" onPress={busy ? undefined : () => void respond('refuse')} secondary />
		</FormScroll>
	)
}

/** What the invitee decides to trust as they accept (story 08 step 3). Accepting never requires it. */
type TrustChoice = 'neither' | 'agreement' | 'publisher'

/** Only what the inviter chose to disclose — never anything the invitee typed. */
function inviterName(invitation: OpenInvitation): string {
	return invitation.inviter.disclosed?.name ?? invitation.inviter.sid
}

function Input({
	label,
	...props
}: { label: string } & React.ComponentProps<typeof TextInput>): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	return (
		<TextInput
			accessibilityLabel={label}
			placeholderTextColor={tokens.textSecondary}
			autoCorrect={false}
			{...props}
			style={styles.input}
		/>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	field: { gap: spacing[0] },
	lead: { ...typography.title, color: tokens.textPrimary },
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	meta: { ...typography.small, color: tokens.textSecondary },
	warn: { ...typography.caption, color: tokens.negative },
	input: {
		...typography.body,
		color: tokens.textPrimary,
		backgroundColor: tokens.surfaceAlt,
		borderRadius: spacing[1],
		borderWidth: 1,
		borderColor: tokens.border,
		minHeight: touchTarget,
		paddingHorizontal: spacing[2],
	},
})

/** What follows the outcome's own line: a refusal's way onward, or why a waiting acceptance needs nothing more. */
function outcomeBody(outcome: InvitationAnswer, name: string): string | undefined {
	if (outcome === 'refused') return t('screens.review-invitation.refused-onward')
	if (outcome === 'waiting') return t('screens.review-invitation.waiting-body', { name })
	return undefined
}
