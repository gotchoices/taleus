import { useCallback } from 'react'
import { ScrollView, Text } from 'react-native'

import { Action, Amount, Card, Explain, Failed, Loading, Options, OpenableRow, Segmented, type IconName, SavingLine } from '../components'
import { readSettings, writeSettings, type HeldUnit, type Settings as Prefs } from '../data/settings'
import { useHelp, type ExplanationMode } from '../help'
import { useLoad } from '../hooks/useLoad'
import { setLocale, t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, useTheme, spacing, type as typography, type Tokens } from '../theme'
import { setUnitStyle, unitLabel, type UnitStyle } from '../util/amount'
import type { ThemeChoice } from '../theme'

type Props = ScreenProps<'Settings'>

/**
 * Settings (story 42) — the places the party's other settings live, then the preferences: language,
 * the unit overall figures are read in, how units are written, how the app looks, and whether
 * explanations stay open. Grouped by whether a choice follows the party (step 6), which today none
 * do: the engine keeps no portfolio yet.
 */
export function Settings({ navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { choice, setChoice } = useTheme()
	const help = useHelp()
	const { state, value, error, reload } = useLoad(useCallback(() => readSettings(), []))

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.settings.unreadable-title')} error={error} onRetry={reload} />
	}

	// A preference is applied where it is read — the i18n bundle, the amount
	// formatter, the theme provider — and stored so the next launch starts there.
	const save = (change: Partial<Prefs>) => void writeSettings(change).then(() => reload())

	const chooseLocale = (tag: string) => {
		setLocale(tag)
		save({ locale: tag })
	}
	const chooseUnitStyle = (style: UnitStyle) => {
		setUnitStyle(style)
		save({ unitStyle: style })
	}
	const chooseAppearance = (appearance: ThemeChoice) => {
		setChoice(appearance)
		save({ appearance })
	}

	const displayUnit = value.unitsHeld.find(unit => unit.denom === value.displayUnit)
	// The samples need a unit held; a display unit the party holds nothing in borrows the first.
	const sampleUnit = displayUnit ?? value.unitsHeld[0]

	// Built here rather than in a render prop: the choice is between two forms of
	// the same figure, so both are composed once and the row picks one.
	const samples: Record<UnitStyle, React.ReactNode> = {
		mark: <Sample unit={sampleUnit} unitStyle="mark" />,
		code: <Sample unit={sampleUnit} unitStyle="code" />,
	}

	return (
		<ScrollView style={styles.screen} contentContainerStyle={styles.content}>
			<SavingLine />
			<Card>
				{PLACES.map(place => (
					<OpenableRow
						key={place.route}
						icon={place.icon}
						onPress={() => navigation.navigate(place.route)}
						accessibilityLabel={t(`screens.settings.${place.key}`)}
					>
						<Text style={styles.body}>{t(`screens.settings.${place.key}`)}</Text>
						<Text style={styles.meta}>{t(`screens.settings.${place.key}-note`)}</Text>
					</OpenableRow>
				))}
			</Card>

			{/* Steps 6-7: which choices follow the party, through its portfolio. Where there is
			    none (an engine with no cadre) the screen says so rather than implying they travel. */}
			<Text style={styles.group}>{t(value.travels ? 'screens.settings.follows-you' : 'screens.settings.this-device')}</Text>
			<Explain
				concept={value.travels ? 'settings-follows' : 'settings-device-only'}
				label={t(value.travels ? 'screens.settings.follows-you-about' : 'screens.settings.device-only-about')}
			/>

			<Card title={t('screens.settings.language')} icon="language-outline" help={{ concept: 'settings-language' }}>
				<Options
					options={value.availableLocales.map(locale => ({ value: locale.tag, label: locale.name }))}
					chosen={[value.locale]}
					onChoose={chooseLocale}
				/>
				{/* Path A: told what there is, rather than left in a half-translated app. */}
				{value.availableLocales.length === 1 ? <Text style={styles.meta}>{t('screens.settings.only-language')}</Text> : null}
			</Card>

			<Card title={t('screens.settings.display-unit')} icon="calculator-outline" help={{ concept: 'display-unit' }}>
				<Options
					options={value.unitsHeld.map(unit => ({ value: unit.denom, label: unitLabel(unit.denom, unit.label) }))}
					chosen={[value.displayUnit]}
					onChoose={denom => save({ displayUnit: denom })}
				/>
				{/* Path B: a unit with no rate behind it, said plainly, with the way on. */}
				{displayUnit && !displayUnit.priced ? (
					<>
						<Text style={styles.warning}>
							{t('screens.settings.no-rate', { unit: unitLabel(displayUnit.denom, displayUnit.label) })}
						</Text>
						<Action
							label={t('screens.settings.rates-open')}
							icon="swap-horizontal-outline"
							onPress={() => navigation.navigate('PositionTab', { screen: 'ExchangeRates' })}
							secondary
						/>
					</>
				) : null}
			</Card>

			<Card title={t('screens.settings.unit-style')} icon="pricetag-outline" help={{ concept: 'settings-unit-style' }}>
				<Options<UnitStyle>
					options={[
						{ value: 'mark', label: t('screens.settings.unit-style-mark') },
						{ value: 'code', label: t('screens.settings.unit-style-code') },
					]}
					chosen={[value.unitStyle]}
					onChoose={chooseUnitStyle}
					// Both forms at once: the choice is about what a figure looks like,
					// so the row shows the figure rather than describing it.
					trailing={style => samples[style]}
				/>
			</Card>

			{value.travels ? <Text style={styles.group}>{t('screens.settings.this-device')}</Text> : null}

			<Card title={t('screens.settings.appearance')} icon="contrast-outline">
				<Segmented<ThemeChoice>
					label={t('screens.settings.appearance')}
					segments={[
						{ value: 'system', label: t('screens.settings.appearance-system') },
						{ value: 'light', label: t('screens.settings.appearance-light') },
						{ value: 'dark', label: t('screens.settings.appearance-dark') },
					]}
					chosen={choice}
					onChoose={chooseAppearance}
				/>
			</Card>

			<Card title={t('screens.settings.explanations')} icon="information-circle-outline" help={{ concept: 'settings-explanations' }}>
				<Segmented<ExplanationMode>
					label={t('screens.settings.explanations')}
					segments={[
						{ value: 'fold', label: t('screens.settings.explanations-fold') },
						{ value: 'open', label: t('screens.settings.explanations-open') },
					]}
					chosen={help.mode}
					onChoose={help.setMode}
				/>
			</Card>

			{/* Path C: a party who looks here for credit limits finds where they live. */}
			<Explain concept="settings-not-here" label={t('screens.settings.not-here')} />
		</ScrollView>
	)
}

/** Where the party's other settings live, each a row with its icon (`global/ui.md` § Interaction). */
const PLACES: { route: 'Profile' | 'Cadre' | 'RecoverySetup' | 'StandingInvitation' | 'Notifications' | 'TrustedPublishers'; key: string; icon: IconName }[] = [
	{ route: 'Profile', key: 'profile', icon: 'person-circle-outline' },
	{ route: 'Cadre', key: 'cadre', icon: 'git-network-outline' },
	{ route: 'RecoverySetup', key: 'recovery', icon: 'key-outline' },
	{ route: 'StandingInvitation', key: 'standing', icon: 'qr-code-outline' },
	{ route: 'Notifications', key: 'notifications', icon: 'notifications-outline' },
	{ route: 'TrustedPublishers', key: 'publishers', icon: 'ribbon-outline' },
]

/**
 * One hundred and eighty of the display unit, written the row's way. A round
 * whole number with a fraction, so both halves of the notation show.
 */
function Sample({
	unit,
	unitStyle,
}: {
	unit?: HeldUnit
	unitStyle: UnitStyle
}): React.JSX.Element | null {
	if (!unit) {
		return null
	}
	const divisor = unit.divisor
	return (
		<Amount
			value={{ units: 180 * divisor + Math.floor(divisor / 2) }}
			unit={unit}
			unitStyle={unitStyle}
			size="small"
		/>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[2] },
	group: { ...typography.title, color: tokens.textPrimary, marginTop: spacing[2] },
	body: { ...typography.body, color: tokens.textPrimary },
	meta: { ...typography.small, color: tokens.textSecondary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	warning: { ...typography.caption, color: tokens.negative },
})
