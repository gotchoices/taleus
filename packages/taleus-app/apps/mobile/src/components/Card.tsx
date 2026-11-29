import Ionicons from '@react-native-vector-icons/ionicons'
import type { ComponentProps } from 'react'
import { I18nManager, Pressable, Text, View } from 'react-native'

import { useExplanation } from '../help'
import { t } from '../i18n'
import { useStyles, useTokens, spacing, touchTarget, type as typography, type Tokens } from '../theme'
import { HelpToggle } from './Explain'

/** An Ionicons glyph name. */
export type IconName = ComponentProps<typeof Ionicons>['name']

/** What a card explains behind its ⓘ: a concept, and its text when not `help.<concept>`. */
export interface CardHelp {
	concept: string
	text?: string
}

/**
 * A titled block. `help` puts an ⓘ in the title row that opens the card's explanation beneath it
 * (`global/ui.md` § Words and help); `footnote` is a statement that always shows, for what a party
 * must not miss.
 */
export function Card({
	title,
	icon,
	help,
	children,
	footnote,
}: {
	title?: string
	icon?: IconName
	help?: CardHelp
	children: React.ReactNode
	footnote?: string
}): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<View style={styles.card}>
			{title || help ? <CardHeading title={title} icon={icon} help={help} /> : null}
			{children}
			{footnote ? <Text style={styles.caption}>{footnote}</Text> : null}
		</View>
	)
}

function CardHeading({ title, icon, help }: { title?: string; icon?: IconName; help?: CardHelp }): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	return (
		<View style={styles.heading}>
			<View style={styles.headingRow}>
				{icon ? <Ionicons name={icon} size={16} color={tokens.textSecondary} /> : null}
				<Text style={styles.cardTitle}>{title}</Text>
				{help ? <HeadingHelp help={help} about={title ?? ''} /> : null}
			</View>
		</View>
	)
}

/** The ⓘ and, when open, the explanation; kept apart so a card without help mounts no state. */
function HeadingHelp({ help, about }: { help: CardHelp; about: string }): React.JSX.Element {
	const styles = useStyles(make)
	const { open, toggle } = useExplanation(help.concept)
	return (
		<>
			<HelpToggle open={open} onPress={toggle} about={about} />
			{open ? <Text style={styles.explanation}>{help.text ?? t(`help.${help.concept}`)}</Text> : null}
		</>
	)
}

/** Label on the left, value on the right, an optional note beneath the label. */
export function Row({
	label,
	note,
	value,
}: {
	label: string
	note?: string
	value?: React.ReactNode
}): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<View style={styles.row}>
			<View style={styles.rowLabel}>
				<Text style={styles.body}>{label}</Text>
				{note ? <Text style={styles.meta}>{note}</Text> : null}
			</View>
			{typeof value === 'string' ? <Text style={styles.body}>{value}</Text> : value}
		</View>
	)
}

/**
 * A row that opens something. The chevron is the affordance `global/ui.md`
 * requires; nothing that is not tappable wears one.
 */
export function OpenableRow({
	onPress,
	accessibilityLabel,
	icon,
	children,
}: {
	onPress: () => void
	accessibilityLabel?: string
	/** A leading icon, so a practiced party can find the row by shape. */
	icon?: IconName
	children: React.ReactNode
}): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	return (
		<Pressable
			accessibilityRole="button"
			accessibilityLabel={accessibilityLabel}
			android_ripple={{ borderless: false }}
			onPress={onPress}
			style={({ pressed }) => [styles.openable, pressed ? styles.pressed : null]}
		>
			{icon ? <Ionicons name={icon} size={22} color={tokens.accent} /> : null}
			<View style={styles.openableBody}>{children}</View>
			{/* An arrow is direction, not decoration: it points the way the language
			    runs, so a right-to-left bundle gets the mirrored glyph. */}
			<Text style={styles.chevron}>{I18nManager.isRTL ? '‹' : '›'}</Text>
		</Pressable>
	)
}

/** A primary action. Meets the platform touch minimum whatever the text size. */
export function Action({
	label,
	icon,
	onPress,
	secondary,
}: {
	label: string
	icon?: IconName
	onPress?: () => void
	secondary?: boolean
}): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	return (
		<Pressable
			accessibilityRole="button"
			// Named by its words alone: an icon's glyph is not part of what it says.
			accessibilityLabel={label}
			onPress={onPress}
			android_ripple={{ borderless: false }}
			style={({ pressed }) => [
				secondary ? styles.secondaryAction : styles.action,
				pressed ? styles.pressed : null,
			]}
		>
			{icon ? <Ionicons name={icon} size={18} color={secondary ? tokens.accent : tokens.accentText} /> : null}
			<Text style={secondary ? styles.secondaryActionText : styles.actionText}>{label}</Text>
		</Pressable>
	)
}

const make = (tokens: Tokens) => ({
	card: {
		backgroundColor: tokens.surfaceAlt,
		borderRadius: spacing[1],
		padding: spacing[3],
		gap: spacing[1],
	},
	cardTitle: { ...typography.small, color: tokens.textSecondary, flexShrink: 1 },
	heading: { gap: spacing[0] },
	headingRow: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing[1], flexWrap: 'wrap' as const },
	explanation: { ...typography.caption, color: tokens.textSecondary, flexBasis: '100%' as const },
	row: {
		flexDirection: 'row' as const,
		justifyContent: 'space-between' as const,
		alignItems: 'flex-start' as const,
		gap: spacing[2],
		minHeight: 28,
	},
	rowLabel: { flexShrink: 1 },
	openable: {
		flexDirection: 'row' as const,
		alignItems: 'center' as const,
		gap: spacing[2],
		minHeight: touchTarget,
		paddingVertical: spacing[2],
		paddingHorizontal: spacing[3],
		borderBottomWidth: 0.5,
		borderBottomColor: tokens.border,
	},
	openableBody: { flex: 1, gap: spacing[0] },
	pressed: { opacity: 0.6 },
	chevron: { fontSize: 22, color: tokens.textSecondary },
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	meta: { ...typography.small, color: tokens.textSecondary },
	action: {
		backgroundColor: tokens.accent,
		borderRadius: spacing[1],
		minHeight: touchTarget,
		flexDirection: 'row' as const,
		gap: spacing[1],
		justifyContent: 'center' as const,
		alignItems: 'center' as const,
		paddingHorizontal: spacing[4],
	},
	actionText: { ...typography.body, color: tokens.accentText },
	secondaryAction: {
		minHeight: touchTarget,
		flexDirection: 'row' as const,
		gap: spacing[1],
		justifyContent: 'center' as const,
		alignItems: 'center' as const,
		paddingHorizontal: spacing[4],
	},
	secondaryActionText: { ...typography.body, color: tokens.accent },
})
