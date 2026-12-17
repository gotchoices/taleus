import Ionicons from '@react-native-vector-icons/ionicons'
import { Text, View } from 'react-native'

import { useStyles, useTokens, type as typography, type Tokens } from '../theme'
import type { IconName } from './Card'

/**
 * A state, findable at a glance.
 *
 * `Offered`, `Closing`, and *waiting on you* were 12pt grey text inline with
 * everything else, which is invisible on a list of forty — and *waiting on you*
 * is the thing story 06 path A says a party opens the app to find. `urgent`
 * fills; everything else merely sits.
 */
export function Chip({
	label,
	urgent,
	icon,
	lead,
}: {
	label: string
	urgent?: boolean
	icon?: IconName
	/** Drawn where the icon goes, for a mark that is not an icon (the durability dial). */
	lead?: React.ReactNode
}): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	return (
		<View style={urgent ? styles.urgent : styles.plain}>
			{lead}
			{icon ? <Ionicons name={icon} size={12} color={urgent ? tokens.chipUrgentText : tokens.textSecondary} /> : null}
			<Text style={urgent ? styles.urgentText : styles.plainText}>{label}</Text>
		</View>
	)
}

const make = (tokens: Tokens) => ({
	plain: {
		flexDirection: 'row' as const,
		alignItems: 'center' as const,
		gap: 4,
		backgroundColor: tokens.chip,
		borderRadius: 999,
		paddingHorizontal: 8,
		paddingVertical: 2,
	},
	urgent: {
		flexDirection: 'row' as const,
		alignItems: 'center' as const,
		gap: 4,
		backgroundColor: tokens.chipUrgent,
		borderRadius: 999,
		paddingHorizontal: 8,
		paddingVertical: 2,
	},
	plainText: { ...typography.small, color: tokens.textSecondary },
	urgentText: { ...typography.small, color: tokens.chipUrgentText, fontWeight: '600' as const },
})
