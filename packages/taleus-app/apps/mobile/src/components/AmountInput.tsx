import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import type { Unit } from '../data/types'
import { t } from '../i18n'
import { spacing, touchTarget, type as typography, useStyles, useTokens, type Tokens } from '../theme'
import { fractionDigits, isPowerOfTen, typedParts, unitsTyped } from '../util/amount'
import { UnitFace, unitNamesFor } from './Amount'

/** The whole part's size: a figure being typed reads as one shown at title size. */
const FULL = 24

/**
 * An amount, typed the way it is written (`domain/amounts.md` § Typing an amount): the unit, a whole
 * number, and the fraction's numerator stacked over its bar, with the denominator under it when the
 * divisor is not a power of ten. Digits only in both, so no separator can be misread, and the amount
 * is `whole × divisor + fraction`. Reports whole units, or nothing while the fraction reaches the
 * divisor (said under the field, never carried into the whole).
 */
export function AmountInput({
	unit,
	label,
	initialUnits,
	onChangeUnits,
	autoFocus,
	note,
}: {
	unit: Unit
	/** What the amount is, read out for each field. */
	label: string
	initialUnits?: number
	onChangeUnits(units: number | undefined): void
	autoFocus?: boolean
	note?: string
}): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	const initial = typedParts(initialUnits ?? 0, unit.divisor)
	const [whole, setWhole] = useState(initial.whole)
	const [fraction, setFraction] = useState(initial.fraction)
	const digits = fractionDigits(unit.divisor)
	const tooLarge = unitsTyped('', fraction, unit.divisor) === undefined

	const change = (nextWhole: string, nextFraction: string) => {
		setWhole(nextWhole)
		setFraction(nextFraction)
		onChangeUnits(unitsTyped(nextWhole, nextFraction, unit.divisor))
	}

	return (
		<View style={styles.field}>
			<Text style={styles.label}>{label}</Text>
			<View style={styles.figure}>
				<UnitFace names={unitNamesFor(unit)} full={FULL} ink={tokens.textPrimary} text={styles.unit} />
				<TextInput
					accessibilityLabel={label}
					value={whole}
					onChangeText={text => change(onlyDigits(text), fraction)}
					keyboardType="number-pad"
					autoFocus={autoFocus}
					placeholder="0"
					placeholderTextColor={tokens.textSecondary}
					style={styles.whole}
				/>
				{digits > 0 ? (
					<View style={styles.fraction}>
						<TextInput
							accessibilityLabel={t('amount-input.fraction', { label, divisor: unit.divisor })}
							value={fraction}
							onChangeText={text => change(whole, onlyDigits(text).slice(0, digits))}
							keyboardType="number-pad"
							maxLength={digits}
							placeholder={'0'.repeat(digits)}
							placeholderTextColor={tokens.textSecondary}
							style={[styles.numerator, { minWidth: digits * 14 + spacing[2] }]}
						/>
						<View style={styles.bar} />
						{isPowerOfTen(unit.divisor) ? null : <Text style={styles.denominator}>{unit.divisor}</Text>}
					</View>
				) : null}
			</View>
			{tooLarge ? (
				<Text style={styles.warning}>{t('amount-input.fraction-too-large', { max: unit.divisor - 1, divisor: unit.divisor })}</Text>
			) : note ? (
				<Text style={styles.caption}>{note}</Text>
			) : null}
		</View>
	)
}

function onlyDigits(text: string): string {
	return text.replace(/\D/g, '')
}

const make = (tokens: Tokens) => ({
	field: { gap: spacing[1] },
	figure: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing[1] },
	unit: { color: tokens.textPrimary },
	whole: {
		...typography.title,
		fontSize: FULL,
		fontVariant: ['tabular-nums' as const],
		color: tokens.textPrimary,
		backgroundColor: tokens.surfaceAlt,
		borderRadius: spacing[1],
		borderWidth: 1,
		borderColor: tokens.border,
		minHeight: touchTarget,
		minWidth: 96,
		paddingHorizontal: spacing[2],
		textAlign: 'right' as const,
	},
	fraction: { alignItems: 'center' as const },
	numerator: {
		...typography.body,
		fontVariant: ['tabular-nums' as const],
		color: tokens.textPrimary,
		backgroundColor: tokens.surfaceAlt,
		borderRadius: spacing[1],
		borderWidth: 1,
		borderColor: tokens.border,
		minHeight: touchTarget,
		paddingHorizontal: spacing[1],
		textAlign: 'center' as const,
	},
	bar: { alignSelf: 'stretch' as const, height: 1.5, backgroundColor: tokens.textPrimary, marginTop: 2 },
	denominator: { ...typography.small, color: tokens.textSecondary },
	label: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	warning: { ...typography.caption, color: tokens.negative },
})
