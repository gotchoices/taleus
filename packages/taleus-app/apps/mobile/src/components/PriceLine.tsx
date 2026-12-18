import { Text, View } from 'react-native'

import type { Price } from '../data/rates'
import { t } from '../i18n'
import { useStyles, spacing, type as typography, type Tokens } from '../theme'
import { Amount } from './Amount'

/** A price as the party set it: "Give up 1 CHIP for $1.58" (story 41). */
export function PriceLine({ price }: { price: Pick<Price, 'give' | 'receive' | 'giveUnits' | 'receiveUnits'> }): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<View style={styles.line}>
			<Text style={styles.body}>{t('screens.rates.give-up')}</Text>
			<Amount value={{ units: price.giveUnits }} unit={price.give} size="small" />
			<Text style={styles.body}>{t('screens.rates.for')}</Text>
			<Amount value={{ units: price.receiveUnits }} unit={price.receive} size="small" />
		</View>
	)
}

const make = (tokens: Tokens) => ({
	line: { flexDirection: 'row' as const, alignItems: 'center' as const, flexWrap: 'wrap' as const, gap: spacing[1] },
	body: { ...typography.body, color: tokens.textPrimary },
})
