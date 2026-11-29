import Ionicons from '@react-native-vector-icons/ionicons'
import { useCallback, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Action, Card, Explain, Failed, FormScroll, Input, Loading, OpenableRow, Row } from '../components'
import {
	createRecoveryKey,
	exportOwnerKey,
	readRecovery,
	withdrawRecoveryKey,
	type Recovery,
	type RecoveryKey,
} from '../data/recovery'
import type { DataError } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, useTokens, spacing, type as typography, type Tokens } from '../theme'

type Props = ScreenProps<'RecoverySetup'>

/**
 * Keys and recovery (story 12) — what protects the party today, and the two things Sereus gives
 * them against losing it: an exported owner key, locked with a passphrase, and recovery keys
 * (backup grants), which need no passphrase and so are kept like cash.
 */
export function RecoverySetup({ navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const { state, value, error, reload } = useLoad(useCallback(() => readRecovery(), []))

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.recovery.unreadable-title')} error={error} onRetry={reload} />
	}

	const live = value.keys.filter(key => key.live)
	// Path A: not blocked, but told plainly what one cadron and nothing put away means.
	const exposed = value.cadrons <= 1 && live.length === 0

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			<Card title={t('screens.recovery.today')} icon="shield-checkmark-outline" help={{ concept: 'recovery-today' }}>
				<Row
					label={t('screens.recovery.owner-key')}
					value={t(value.ownerHere ? 'screens.recovery.owner-here' : 'screens.recovery.owner-elsewhere')}
				/>
				<Row label={t('screens.recovery.recovery-keys')} value={String(live.length)} />
				<OpenableRow onPress={() => navigation.navigate('Cadre')} icon="git-network-outline">
					<Text style={styles.body}>{t('screens.recovery.cadrons', { count: value.cadrons })}</Text>
				</OpenableRow>
				{exposed ? <Text style={styles.warning}>{t('screens.recovery.exposed')}</Text> : null}
			</Card>

			{value.ownerHere ? null : <Text style={styles.caption}>{t('screens.recovery.no-owner-key')}</Text>}

			<ExportOwnerKey enabled={value.ownerHere} />
			<RecoveryKeys recovery={value} enabled={value.ownerHere} onChanged={reload} />

			<Explain concept="recovery-total-loss" label={t('screens.recovery.total-loss')} />
		</FormScroll>
	)
}

/** Story 12 step 3: the owner key, exported only locked, shown once to be written down or saved. */
function ExportOwnerKey({ enabled }: { enabled: boolean }): React.JSX.Element {
	const styles = useStyles(make)
	const [open, setOpen] = useState(false)
	const [passphrase, setPassphrase] = useState('')
	const [again, setAgain] = useState('')
	const [text, setText] = useState<string | undefined>()
	const [failure, setFailure] = useState<string | undefined>()

	const run = async () => {
		setFailure(undefined)
		const exported = await exportOwnerKey(passphrase)
		if (!exported.ok) {
			setFailure(failureText(exported.error))
			return
		}
		setText(exported.value)
		setPassphrase('')
		setAgain('')
	}

	const ready = passphrase.length >= 8 && passphrase === again
	return (
		<Card title={t('screens.recovery.export')} icon="key-outline" help={{ concept: 'owner-key' }}>
			{text ? (
				<SecretText text={text} note={t('screens.recovery.export-done')} onDone={() => setText(undefined)} />
			) : open ? (
				<>
					<Input
						label={t('screens.recovery.passphrase')}
						value={passphrase}
						onChangeText={setPassphrase}
						secureTextEntry
						autoFocus
						note={t('screens.recovery.passphrase-note')}
					/>
					<Input label={t('screens.recovery.passphrase-again')} value={again} onChangeText={setAgain} secureTextEntry />
					{again && passphrase !== again ? <Text style={styles.warning}>{t('screens.recovery.passphrase-differs')}</Text> : null}
					{failure ? <Text style={styles.warning}>{failure}</Text> : null}
					<View style={styles.actions}>
						<Action label={t('screens.recovery.cancel')} onPress={() => setOpen(false)} secondary />
						<Action label={t('screens.recovery.export-do')} icon="lock-closed-outline" onPress={ready ? () => void run() : undefined} />
					</View>
				</>
			) : (
				<Action
					label={t('screens.recovery.export-start')}
					icon="key-outline"
					onPress={enabled ? () => setOpen(true) : undefined}
					secondary
				/>
			)}
		</Card>
	)
}

/** Story 12 steps 3-4 and path C: recovery keys, made and withdrawn, each kept like cash. */
function RecoveryKeys({
	recovery,
	enabled,
	onChanged,
}: {
	recovery: Recovery
	enabled: boolean
	onChanged(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const [making, setMaking] = useState<string | undefined>()
	const [text, setText] = useState<string | undefined>()
	const [failure, setFailure] = useState<string | undefined>()
	const [confirming, setConfirming] = useState<string | undefined>()

	const make_ = async (label: string) => {
		setFailure(undefined)
		const made = await createRecoveryKey(label)
		if (!made.ok) {
			setFailure(failureText(made.error))
			return
		}
		setMaking(undefined)
		setText(made.value.text)
		onChanged()
	}

	const withdraw = async (key: RecoveryKey) => {
		setConfirming(undefined)
		setFailure(undefined)
		const done = await withdrawRecoveryKey(key.id)
		if (!done.ok) setFailure(failureText(done.error))
		onChanged()
	}

	return (
		<Card title={t('screens.recovery.recovery-keys')} icon="document-lock-outline" help={{ concept: 'recovery-key' }}>
			{recovery.keys.map(key =>
				confirming === key.id ? (
					<View key={key.id} style={styles.confirm}>
						<Text style={styles.body}>
							{t('screens.recovery.withdraw-confirm', { label: key.label ?? t('screens.recovery.unlabelled') })}
						</Text>
						<View style={styles.actions}>
							<Action label={t('screens.recovery.cancel')} onPress={() => setConfirming(undefined)} secondary />
							<Action label={t('screens.recovery.withdraw')} icon="close-circle-outline" onPress={() => void withdraw(key)} />
						</View>
					</View>
				) : (
					<KeyRow key={key.id} recoveryKey={key} onWithdraw={() => setConfirming(key.id)} />
				),
			)}
			{recovery.keys.length === 0 ? <Text style={styles.meta}>{t('screens.recovery.none')}</Text> : null}
			{/* Path C 1.3: told when making one, not when needing it. */}
			{recovery.alwaysOnElsewhere ? null : <Text style={styles.warning}>{t('screens.recovery.no-node')}</Text>}
			{failure ? <Text style={styles.warning}>{failure}</Text> : null}
			{text ? (
				<SecretText text={text} note={t('screens.recovery.made')} onDone={() => setText(undefined)} />
			) : making !== undefined ? (
				<>
					<Input
						label={t('screens.recovery.label')}
						value={making}
						onChangeText={setMaking}
						autoFocus
						note={t('screens.recovery.label-note')}
					/>
					<View style={styles.actions}>
						<Action label={t('screens.recovery.cancel')} onPress={() => setMaking(undefined)} secondary />
						<Action label={t('screens.recovery.make-do')} icon="add-circle-outline" onPress={() => void make_(making)} />
					</View>
				</>
			) : (
				<Action
					label={t('screens.recovery.make')}
					icon="add-circle-outline"
					onPress={enabled ? () => setMaking('') : undefined}
					secondary
				/>
			)}
		</Card>
	)
}

function KeyRow({ recoveryKey, onWithdraw }: { recoveryKey: RecoveryKey; onWithdraw(): void }): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	const label = recoveryKey.label ?? t('screens.recovery.unlabelled')
	return (
		<View style={styles.keyRow}>
			<Ionicons name="document-lock-outline" size={20} color={recoveryKey.live ? tokens.accent : tokens.textSecondary} />
			<View style={styles.grow}>
				<Text style={styles.body}>{label}</Text>
				<Text style={styles.meta}>{t(recoveryKey.live ? 'screens.recovery.live' : 'screens.recovery.withdrawn')}</Text>
			</View>
			{recoveryKey.live ? (
				<Pressable
					onPress={onWithdraw}
					accessibilityRole="button"
					accessibilityLabel={t('screens.recovery.a11y-withdraw', { label })}
					hitSlop={12}
				>
					<Ionicons name="close-circle-outline" size={20} color={tokens.negative} />
				</Pressable>
			) : null}
		</View>
	)
}

/** A secret shown once: selectable, with how to keep it, and dismissed by the party. */
function SecretText({ text, note, onDone }: { text: string; note: string; onDone(): void }): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<>
			<Text style={styles.warning}>{note}</Text>
			<Text style={styles.secret} selectable>
				{text}
			</Text>
			<Action label={t('screens.recovery.done')} icon="checkmark" onPress={onDone} />
		</>
	)
}

function failureText(error: DataError): string {
	if (error.kind === 'unsupported') return t('screens.recovery.unsupported')
	if (error.kind === 'passphrase-required') return t('screens.recovery.passphrase-required')
	return t('screens.recovery.failed')
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	actions: {
		flexDirection: 'row' as const,
		justifyContent: 'flex-end' as const,
		gap: spacing[2],
		marginTop: spacing[1],
	},
	keyRow: {
		flexDirection: 'row' as const,
		alignItems: 'center' as const,
		gap: spacing[2],
		paddingVertical: spacing[1],
	},
	grow: { flex: 1 },
	confirm: { gap: spacing[1], paddingVertical: spacing[1] },
	secret: {
		...typography.small,
		color: tokens.textPrimary,
		fontFamily: 'monospace',
		backgroundColor: tokens.background,
		padding: spacing[2],
		borderRadius: spacing[1],
	},
	body: { ...typography.body, color: tokens.textPrimary },
	caption: { ...typography.caption, color: tokens.textSecondary },
	warning: { ...typography.caption, color: tokens.negative },
	meta: { ...typography.small, color: tokens.textSecondary },
})
