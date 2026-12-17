import Ionicons from '@react-native-vector-icons/ionicons'
import { useEffect, useState } from 'react'
import { Text, View } from 'react-native'

import { onRecordsSaving, recordsSaving } from '../data/records'
import { t } from '../i18n'
import { spacing, type as typography, useStyles, useTokens, type Tokens } from '../theme'

/**
 * While a change to the party's own records has yet to reach their other cadrons, says so; nothing
 * once it has (`global/ui.md` § The party's own records). Never an alarm: a party with one cadron
 * never sees it.
 */
export function SavingLine(): React.JSX.Element | null {
	const styles = useStyles(make)
	const tokens = useTokens()
	const [saving, setSaving] = useState(recordsSaving)
	useEffect(() => {
		setSaving(recordsSaving())
		return onRecordsSaving(() => setSaving(recordsSaving()))
	}, [])
	if (!saving) return null
	return (
		<View style={styles.row} accessibilityLiveRegion="polite">
			<Ionicons name="cloud-upload-outline" size={14} color={tokens.textSecondary} />
			<Text style={styles.text}>{t('records.saving')}</Text>
		</View>
	)
}

const make = (tokens: Tokens) => ({
	row: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing[1] },
	text: { ...typography.caption, color: tokens.textSecondary },
})
