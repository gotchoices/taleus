import Ionicons from '@react-native-vector-icons/ionicons'
import { Pressable, Text, View } from 'react-native'

import { useStyles, useTokens, spacing, touchTarget, type as typography, type Tokens } from '../theme'
import type { IconName } from './Card'

export interface BarAction {
	label: string
	icon: IconName
	onPress(): void
	/** The one action the screen is for, drawn filled. */
	primary?: boolean
}

/**
 * A screen's actions as one row of icons, each with its short label beneath (`global/ui.md`
 * § Interaction: icons lead). Lean where a column of full-width buttons would fill the screen.
 */
export function ActionBar({ actions }: { actions: readonly BarAction[] }): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	return (
		<View style={styles.bar}>
			{actions.map(action => (
				<Pressable
					key={action.label}
					accessibilityRole="button"
					accessibilityLabel={action.label}
					android_ripple={{ borderless: true }}
					onPress={action.onPress}
					style={({ pressed }) => [styles.item, pressed ? styles.pressed : null]}
				>
					<View style={action.primary ? styles.primaryIcon : styles.icon}>
						<Ionicons name={action.icon} size={24} color={action.primary ? tokens.accentText : tokens.accent} />
					</View>
					<Text style={styles.label} numberOfLines={1}>
						{action.label}
					</Text>
				</Pressable>
			))}
		</View>
	)
}

const make = (tokens: Tokens) => ({
	bar: { flexDirection: 'row' as const, justifyContent: 'space-around' as const, gap: spacing[1] },
	item: { flex: 1, alignItems: 'center' as const, gap: spacing[0], minHeight: touchTarget },
	pressed: { opacity: 0.6 },
	icon: {
		width: 48,
		height: 48,
		borderRadius: 24,
		alignItems: 'center' as const,
		justifyContent: 'center' as const,
		backgroundColor: tokens.surfaceAlt,
	},
	primaryIcon: {
		width: 48,
		height: 48,
		borderRadius: 24,
		alignItems: 'center' as const,
		justifyContent: 'center' as const,
		backgroundColor: tokens.accent,
	},
	label: { ...typography.small, color: tokens.textPrimary },
})
