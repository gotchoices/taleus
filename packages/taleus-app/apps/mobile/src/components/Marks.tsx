import { View } from 'react-native'

import { t } from '../i18n'
import { spacing, useStyles } from '../theme'
import { actMarks, isDelivery, warningMarks, type Marked } from '../util/marks'
import { Chip } from './Chip'
import { DurabilityMark } from './DurabilityMark'

/**
 * What an act wears for where it stands (story 15; `global/ui.md` § Where an act stands), or
 * nothing for a delivered one. On a screen about the act, the dial leads the words; `compact`, for
 * a row in a list, draws the dial alone and keeps only the warnings as words. `name` is the
 * counterparty's, for "Not yet with {name}".
 */
export function Marks({ act, name, compact }: { act: Marked; name: string; compact?: boolean }): React.JSX.Element | null {
	const styles = useStyles(make)
	const marks = actMarks(act)
	const dial = act.delivery ? <DurabilityMark delivery={act.delivery} mayFail={act.mayFail} name={name} /> : null
	if (compact) {
		// The dial stays the first child whatever else shows, so it is the same dial when its act
		// arrives, and fills before it goes. The ring carries "may not go through".
		return (
			<>
				{dial}
				{warningMarks(act).map(mark => (
					<Chip key={mark.key} label={t(`marks.${mark.key}`, { name })} urgent={mark.urgent} />
				))}
			</>
		)
	}
	if (marks.length === 0) return null
	return (
		<View style={styles.row}>
			{marks.map(mark => (
				<Chip
					key={mark.key}
					label={t(`marks.${mark.key}`, { name })}
					urgent={mark.urgent}
					{...(isDelivery(mark) ? { lead: dial } : {})}
				/>
			))}
		</View>
	)
}

const make = () => ({
	row: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, gap: spacing[1] },
})
