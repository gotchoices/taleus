import { useCallback } from 'react'
import { ScrollView, Text } from 'react-native'

import { Card, Explain, Failed, Loading, OpenableRow } from '../components'
import { readNotifications } from '../data/notifications'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'

type Props = ScreenProps<'Notifications'>

/**
 * Notifications (story 43) — what the app can tell the party about, and what it cannot.
 *
 * Sereus offers apps no way to wake a sleeping phone yet, so the app promises no alert for
 * something that arrives while the phone sleeps. What it can do without that — a check-in reminder,
 * a notice while it runs — needs a local-notification library this build does not have, so the
 * screen offers no control that would do nothing, and says what is coming instead. The list of what
 * needs the party is the Attention tab, which works today.
 */
export function Notifications({ navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { state, value, error, reload } = useLoad(useCallback(() => readNotifications(), []))

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.notifications.unreadable-title')} error={error} onRetry={reload} />
	}

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			<Card title={t('screens.notifications.today')} icon="notifications-outline" help={{ concept: 'notifications-today' }}>
				<Text style={styles.body}>
					{t(value.canNotify ? 'screens.notifications.can-notify' : 'screens.notifications.cannot-notify')}
				</Text>
				<OpenableRow icon="alert-circle-outline" onPress={() => navigation.navigate('AttentionTab', { screen: 'Attention' })}>
					<Text style={styles.body}>{t('screens.notifications.attention')}</Text>
					<Text style={styles.meta}>{t('screens.notifications.attention-note')}</Text>
				</OpenableRow>
			</Card>

			<Explain concept="notifications-coming" label={t('screens.notifications.coming')} />
			<Explain concept="notifications-sleeping" label={t('screens.notifications.sleeping')} />
			{value.hasAlwaysOnDevice ? null : (
				<OpenableRow icon="server-outline" onPress={() => navigation.navigate('Cadre')}>
					<Text style={styles.body}>{t('screens.notifications.add-node')}</Text>
					<Text style={styles.meta}>{t('screens.notifications.add-node-note')}</Text>
				</OpenableRow>
			)}
		</ScrollView>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	body: { ...typography.body, color: tokens.textPrimary },
	meta: { ...typography.small, color: tokens.textSecondary },
})
