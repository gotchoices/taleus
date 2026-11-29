import Ionicons from '@react-native-vector-icons/ionicons'
import { Pressable, Text, View } from 'react-native'

import { useExplanation } from '../help'
import { t } from '../i18n'
import { useStyles, useTokens, spacing, touchTarget, type as typography, type Tokens } from '../theme'

/** The ⓘ that opens or folds an explanation. Labelled for assistive technology. */
export function HelpToggle({
	open,
	onPress,
	about,
}: {
	open: boolean
	onPress: () => void
	/** What it explains, for the accessibility label. */
	about: string
}): React.JSX.Element {
	const tokens = useTokens()
	const styles = useStyles(make)
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityState={{ expanded: open }}
			accessibilityLabel={t(open ? 'help.fold' : 'help.open', { about })}
			hitSlop={spacing[2]}
			onPress={onPress}
			style={({ pressed }) => [styles.toggle, pressed ? styles.pressed : null]}
		>
			<Ionicons
				name={open ? 'information-circle' : 'information-circle-outline'}
				size={20}
				color={tokens.accent}
			/>
		</Pressable>
	)
}

/**
 * One concept's explanation, standing on its own: open the first time it is met, then folded to
 * a single line with its ⓘ. The text is `help.<concept>` unless the screen gives it.
 */
export function Explain({
	concept,
	label,
	text,
}: {
	concept: string
	/** The short name shown beside the ⓘ while folded, such as "About cadrons". */
	label: string
	text?: string
}): React.JSX.Element {
	const styles = useStyles(make)
	const { open, toggle } = useExplanation(concept)
	return (
		<View style={styles.line}>
			<HelpToggle open={open} onPress={toggle} about={label} />
			{open ? (
				<Text style={styles.text}>{text ?? t(`help.${concept}`)}</Text>
			) : (
				<Text style={styles.label} onPress={toggle} accessible={false}>
					{label}
				</Text>
			)}
		</View>
	)
}

const make = (tokens: Tokens) => ({
	toggle: { minWidth: touchTarget / 2, minHeight: touchTarget / 2, justifyContent: 'center' as const },
	pressed: { opacity: 0.6 },
	line: { flexDirection: 'row' as const, alignItems: 'flex-start' as const, gap: spacing[1] },
	label: { ...typography.caption, color: tokens.accent, flex: 1, paddingTop: 1 },
	text: { ...typography.caption, color: tokens.textSecondary, flex: 1, paddingTop: 1 },
})
