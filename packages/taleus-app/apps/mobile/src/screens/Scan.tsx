import { useIsFocused } from '@react-navigation/native'
import { useState } from 'react'
import { Text } from 'react-native'

import { Action, Card, CodeCamera, FormScroll, Input } from '../components'
import { nodeCodeFromUrl } from '@serfab/cadre-client'
import { inviteToken } from '../data/inviteLink'
import { nodeCodes } from '../data/node-codes'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'

type Props = ScreenProps<'Scan'>

/**
 * Scan (story 02, `specs/mobile/screens/scan.md`) — open what someone handed over in person: an
 * invitation, or a cadre node's code (story 14 step 5), which goes to Cadre for approval.
 *
 * The camera reads a code; the field takes a pasted link. Either way an invitation opens
 * `ReviewInvitation`, where the party reads the terms: nothing is accepted here. A code that is not
 * an invitation is said to be so, and the camera keeps looking.
 */
export function Scan({ navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const focused = useIsFocused()
	const [pasted, setPasted] = useState('')
	const [unknown, setUnknown] = useState(false)

	const review = (token: string) => navigation.navigate('ReviewInvitation', { token })

	// A node code (a cadre node waiting to be claimed) goes to Cadre, which shows it for approval.
	const nodeCode = (value: string): boolean => {
		if (!nodeCodeFromUrl(value)) return false
		nodeCodes.offer(value)
		navigation.navigate('SettingsTab', { screen: 'Cadre', initial: false })
		return true
	}

	const scanned = (value: string) => {
		if (nodeCode(value)) return
		const token = inviteToken(value)
		setUnknown(!token)
		if (token) review(token)
	}

	// Pasted text may be the link or the bare invitation; `ReviewInvitation` says when it is neither.
	const open = () => {
		if (!nodeCode(pasted)) review(inviteToken(pasted) ?? pasted.trim())
	}

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			<Card title={t('screens.scan.camera')} icon="camera-outline">
				<CodeCamera active={focused} onCode={scanned} />
				{unknown ? <Text style={styles.warn}>{t('screens.scan.not-invitation')}</Text> : null}
			</Card>
			<Card title={t('screens.scan.paste')} icon="clipboard-outline">
				<Input
					label={t('screens.scan.paste-label')}
					note={t('screens.scan.paste-note')}
					value={pasted}
					onChangeText={setPasted}
					autoCapitalize="none"
					autoCorrect={false}
				/>
				<Action label={t('screens.scan.open')} icon="open-outline" onPress={pasted.trim() ? open : undefined} />
			</Card>
		</FormScroll>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	warn: { ...typography.caption, color: tokens.textPrimary, fontWeight: '600' as const },
})
