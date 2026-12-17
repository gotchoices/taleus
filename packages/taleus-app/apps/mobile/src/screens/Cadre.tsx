import Ionicons from '@react-native-vector-icons/ionicons'
import { nodeCodeFromUrl } from '@serfab/cadre-client'
import { useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Action, Card, Chip, CodeCamera, Explain, Failed, FormScroll, Input, Loading, Row, type IconName } from '../components'
import {
	claimNode,
	inspectNode,
	isQuiet,
	listDevices,
	planRetire,
	quietFor,
	renameDevice,
	retireDevice,
	type Device,
	type NodePreview,
	type RetirePlan,
} from '../data/devices'
import type { DataError } from '../data/types'
import { nodeCodes } from '../data/node-codes'
import { readSettings } from '../data/settings'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import type { ScreenProps } from '../navigation/routes'
import { useStyles, useTokens, spacing, type as typography, type Tokens } from '../theme'
import { formatInstant } from '../util/date'

type Props = ScreenProps<'Cadre'>

/**
 * Cadre (stories 13, 14, 51) — the party's cadrons, devices and nodes in one list, as Sereus has
 * them. Lean by default: each cadron is a row with its presence; what a cadre is, what lives where,
 * and what having only a phone costs sit behind ⓘs that open the first time.
 */
export function Cadre({ navigation }: Props): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	const { state, value, error, reload } = useLoad(useCallback(() => listDevices(), []))
	// Whether private records reach the other cadrons yet: only once the engine keeps a portfolio.
	const travels = useLoad(useCallback(() => readSettings(), [])).value?.travels ?? false
	// Adding a node: from the header's add (no code yet), or with a code that came from outside.
	const [adding, setAdding] = useState<{ code?: string } | undefined>()

	// A node code opened from outside the app (the phone's camera, a tapped link) is shown here for
	// approval, never claimed on its own.
	useEffect(
		() =>
			nodeCodes.pending.subscribe(waiting => {
				const code = waiting ? nodeCodes.take() : null
				if (code) setAdding({ code })
			}),
		[],
	)

	// A list that can be added to has its large add in the upper right (`global/ui.md`).
	useLayoutEffect(() => {
		navigation.setOptions({
			headerRight: () => (
				<Pressable onPress={() => setAdding({})} accessibilityRole="button" accessibilityLabel={t('screens.cadre.add-node')} hitSlop={8}>
					<Ionicons name="add" size={32} color={tokens.accent} />
				</Pressable>
			),
		})
	}, [navigation, tokens.accent])
	const [renaming, setRenaming] = useState<{ id: string; name: string } | undefined>()
	const [removing, setRemoving] = useState<{ device: Device; plan: RetirePlan } | undefined>()
	const [failure, setFailure] = useState<{ id: string; text: string } | undefined>()

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.cadre.unreadable-title')} error={error} onRetry={reload} />
	}

	const devices = value
	const alwaysOn = devices.find(device => device.alwaysOn && !device.thisDevice)
	const last = devices.length <= 1

	// Story 13 step 6: say what else removing changes, then let the party confirm.
	const askRemove = async (device: Device) => {
		setFailure(undefined)
		const plan = await planRetire(device.id)
		if (!plan.ok || plan.value.refusal === 'not-an-owner') {
			setFailure({ id: device.id, text: t(plan.ok ? 'screens.cadre.remove-not-an-owner' : 'screens.cadre.remove-failed') })
			return
		}
		if (plan.value.refusal === null) setRemoving({ device, plan: plan.value })
	}

	const remove = async (id: string) => {
		setRemoving(undefined)
		const result = await retireDevice(id)
		if (!result.ok) {
			setFailure({ id, text: removalFailure(result.error) })
			return
		}
		reload()
	}

	const rename = async (id: string, name: string) => {
		await renameDevice(id, name)
		setRenaming(undefined)
		reload()
	}

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			{/* Opened from the header's add or by a code from outside: first, where it is seen. */}
			{adding ? (
				<AddNode
					key={adding.code ?? 'new'}
					initialCode={adding.code}
					onClose={() => setAdding(undefined)}
					onAdded={id => {
						setAdding(undefined)
						// A node joins unnamed (it has no name of its own to give): ask for one now.
						setRenaming({ id, name: '' })
						reload()
					}}
				/>
			) : null}
			<Explain concept="cadre" label={t('screens.cadre.about')} />

			<Card title={t('screens.cadre.cadrons')} icon="git-network-outline" help={{ concept: 'cadron' }}>
				{devices.map(device =>
					renaming?.id === device.id ? (
						<RenameRow
							key={device.id}
							name={renaming.name}
							onChange={name => setRenaming({ id: device.id, name })}
							onCancel={() => setRenaming(undefined)}
							onSave={() => void rename(device.id, renaming.name.trim())}
						/>
					) : (
						<CadronRow
							key={device.id}
							device={device}
							last={last}
							failure={failure?.id === device.id ? failure.text : undefined}
							onRename={() => setRenaming({ id: device.id, name: device.name })}
							onRemove={() => void askRemove(device)}
						/>
					),
				)}
			</Card>

			{removing ? (
				<RemoveConfirm
					device={removing.device}
					plan={removing.plan}
					leavesOne={devices.length === 2}
					onCancel={() => setRemoving(undefined)}
					onRemove={() => void remove(removing.device.id)}
				/>
			) : null}

			{/* Stories 13 and 14, path A: the consequence of having only a phone, stated once. */}
			{last ? (
				<Explain concept="cadre-one-phone" label={t('screens.cadre.one-phone')} />
			) : alwaysOn ? (
				<Text style={styles.meta}>{t('screens.cadre.node-working', { name: nameOf(alwaysOn) })}</Text>
			) : (
				<Explain concept="cadre-no-node" label={t('screens.cadre.no-node')} />
			)}

			<Card title={t('screens.cadre.records')} icon="layers-outline" help={{ concept: 'cadre-records' }}>
				<Row label={t('screens.cadre.records-tallies')} note={t('screens.cadre.records-tallies-where')} />
				<Row
					label={t('screens.cadre.records-private')}
					note={
						travels
							? t('screens.cadre.records-private-where', { count: devices.length })
							: t('screens.cadre.records-private-here')
					}
				/>
			</Card>


			<Explain concept="node-elsewhere" label={t('screens.cadre.node-elsewhere')} />
			<Explain concept="cadre-nothing-to-arrange" label={t('screens.cadre.nothing-to-arrange')} />
		</FormScroll>
	)
}

/** A cadron's own name, or a short form of its id until the party names it. */
function nameOf(device: Device): string {
	return device.name || t('screens.cadre.unnamed', { id: device.id.slice(-6) })
}

const KIND_ICON: Record<Device['kind'], IconName> = {
	phone: 'phone-portrait-outline',
	tablet: 'tablet-portrait-outline',
	node: 'server-outline',
	unknown: 'hardware-chip-outline',
}

/** How long since it was heard from, never why (story 13 path B). */
function presenceOf(device: Device): { text: string; quiet: boolean } {
	if (device.thisDevice) return { text: t('screens.cadre.this-device-running'), quiet: false }
	if (isQuiet(device)) return { text: t('screens.cadre.quiet-for', { count: quietFor(device), days: quietFor(device) }), quiet: true }
	if (device.reachable !== false) return { text: t('screens.cadre.connected'), quiet: false }
	return { text: t('screens.cadre.last-seen', { date: formatInstant(device.lastActive) }), quiet: false }
}

function removalFailure(error: DataError): string {
	if (error.kind === 'removal-refused') return t('screens.cadre.remove-not-an-owner')
	if (error.kind === 'last-device') return t('screens.cadre.remove-last')
	return t('screens.cadre.remove-failed')
}

function CadronRow({
	device,
	last,
	failure,
	onRename,
	onRemove,
}: {
	device: Device
	last: boolean
	failure?: string
	onRename(): void
	onRemove(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	const name = nameOf(device)
	const presence = presenceOf(device)
	// Path E: the one in hand is removed from another cadron.
	const removable = !device.thisDevice && !last
	const connected = device.thisDevice || device.reachable !== false

	return (
		<View style={styles.cadron}>
			<View style={styles.top}>
				<Ionicons name={KIND_ICON[device.kind]} size={22} color={tokens.accent} />
				<Text style={[styles.body, styles.grow]}>{name}</Text>
				{device.thisDevice ? <Chip label={t('screens.cadre.this-device')} /> : null}
				<IconAction icon="pencil-outline" label={t('screens.cadre.a11y-rename', { name })} onPress={onRename} />
				{removable ? (
					<IconAction icon="trash-outline" label={t('screens.cadre.a11y-remove', { name })} onPress={onRemove} danger />
				) : null}
			</View>
			<View style={styles.top}>
				<View
					style={[styles.dot, { backgroundColor: connected ? tokens.positive : tokens.textSecondary }]}
					accessible
					accessibilityLabel={t(connected ? 'screens.cadre.a11y-connected' : 'screens.cadre.a11y-not-connected')}
				/>
				<Text style={presence.quiet ? styles.warning : styles.meta}>
					{device.alwaysOn ? `${t('screens.cadre.stays-on')} · ${presence.text}` : presence.text}
				</Text>
			</View>
			{failure ? <Text style={styles.warning}>{failure}</Text> : null}
			{last ? (
				<Text style={styles.meta}>{t('screens.cadre.remove-last')}</Text>
			) : device.thisDevice ? (
				<Text style={styles.meta}>{t('screens.cadre.remove-from-another')}</Text>
			) : null}
		</View>
	)
}

function RenameRow({
	name,
	onChange,
	onCancel,
	onSave,
}: {
	name: string
	onChange(name: string): void
	onCancel(): void
	onSave(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	return (
		<View style={styles.cadron}>
			<Input label={t('screens.cadre.rename')} value={name} onChangeText={onChange} autoFocus />
			<View style={styles.actions}>
				<Action label={t('screens.cadre.cancel')} onPress={onCancel} secondary />
				<Action label={t('screens.cadre.save')} icon="checkmark" onPress={name.trim() ? onSave : undefined} />
			</View>
		</View>
	)
}

/** Story 13 step 6, and path C 1.4: what else removing changes, said before it happens. */
function RemoveConfirm({
	device,
	plan,
	leavesOne,
	onCancel,
	onRemove,
}: {
	device: Device
	plan: RetirePlan
	leavesOne: boolean
	onCancel(): void
	onRemove(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const { invitations, tallies } = plan
	return (
		<Card title={t('screens.cadre.remove-confirm', { name: nameOf(device) })} icon="trash-outline">
			<Text style={styles.body}>{t('screens.cadre.remove-what')}</Text>
			{invitations > 0 ? <Text style={styles.caption}>{t('screens.cadre.remove-invitations', { count: invitations })}</Text> : null}
			{tallies.now > 0 ? <Text style={styles.caption}>{t('screens.cadre.remove-tallies-now', { count: tallies.now })}</Text> : null}
			{tallies.later > 0 ? (
				<Text style={styles.caption}>{t('screens.cadre.remove-tallies-later', { count: tallies.later })}</Text>
			) : null}
			{tallies.partner > 0 ? (
				<Text style={styles.warning}>{t('screens.cadre.remove-tallies-partner', { count: tallies.partner })}</Text>
			) : null}
			{/* Story 14 step 7: told what they would give up, when this leaves one. */}
			{leavesOne ? <Text style={styles.warning}>{t('screens.cadre.remove-leaves-one')}</Text> : null}
			<View style={styles.actions}>
				<Action label={t('screens.cadre.cancel')} onPress={onCancel} secondary />
				<Action label={t('screens.cadre.remove')} icon="trash-outline" onPress={onRemove} />
			</View>
		</Card>
	)
}

type Adding =
	| { step: 'code'; code: string; error?: string }
	| { step: 'preview'; code: string; preview: NodePreview }
	| { step: 'claiming' }

/**
 * Story 14 step 5: a node is added by the code it shows, and joins only after the party approves
 * what that code says. A claim can take two minutes when no address answers.
 */
function AddNode({
	initialCode,
	onAdded,
	onClose,
}: {
	initialCode?: string
	/** Told the id of the node that joined. */
	onAdded(id: string): void
	onClose(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const [adding, setAdding] = useState<Adding>({ step: 'code', code: initialCode ?? '' })
	const [scanning, setScanning] = useState(false)

	const inspect = async (code: string) => {
		const preview = await inspectNode(code.trim())
		setAdding(
			preview.ok ? { step: 'preview', code: code.trim(), preview: preview.value } : { step: 'code', code, error: claimFailure(preview.error) },
		)
	}

	// A code that arrived from outside goes straight to what it says.
	useEffect(() => {
		if (initialCode) void inspect(initialCode)
		// Once, for the code this card was opened with; a new code opens a new card.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [])

	// The camera reads the code itself, or a link that carries one.
	const scanned = (value: string) => {
		const code = nodeCodeFromUrl(value)
		if (!code) {
			setAdding({ step: 'code', code: '', error: t('screens.cadre.node-invalid') })
			return
		}
		setScanning(false)
		setAdding({ step: 'code', code })
		void inspect(code)
	}

	const claim = async (code: string, id: string) => {
		setAdding({ step: 'claiming' })
		const claimed = await claimNode(code)
		if (!claimed.ok) {
			setAdding({ step: 'code', code, error: claimFailure(claimed.error) })
			return
		}
		onAdded(id)
	}

	return (
		<Card title={t('screens.cadre.add-node')} icon="add-circle-outline" help={{ concept: 'node-code' }}>
			{adding.step === 'code' ? (
				<>
					<Input
						label={t('screens.cadre.node-code')}
						value={adding.code}
						onChangeText={code => setAdding({ step: 'code', code })}
						autoCapitalize="none"
						autoCorrect={false}
					/>
					{scanning ? <CodeCamera active onCode={scanned} /> : null}
					{adding.error ? <Text style={styles.warning}>{adding.error}</Text> : null}
					<View style={styles.actions}>
						<Action label={t('screens.cadre.cancel')} onPress={onClose} secondary />
						<Action
							label={t(scanning ? 'screens.cadre.node-scan-stop' : 'screens.cadre.node-scan')}
							icon="qr-code-outline"
							onPress={() => setScanning(!scanning)}
							secondary
						/>
						<Action
							label={t('screens.cadre.node-read')}
							icon="search-outline"
							onPress={adding.code.trim() ? () => void inspect(adding.code) : undefined}
						/>
					</View>
				</>
			) : adding.step === 'preview' ? (
				<>
					<Row label={t('screens.cadre.node-id')} value={`…${adding.preview.id.slice(-8)}`} />
					<Row label={t('screens.cadre.node-reach')} value={t(`screens.cadre.reach-${adding.preview.reach}`)} />
					{adding.preview.ownerFingerprint ? (
						<Text style={styles.caption}>
							{t('screens.cadre.node-owner', { fingerprint: adding.preview.ownerFingerprint })}
						</Text>
					) : null}
					<View style={styles.actions}>
						<Action label={t('screens.cadre.cancel')} onPress={onClose} secondary />
						<Action label={t('screens.cadre.node-approve')} icon="checkmark" onPress={() => void claim(adding.code, adding.preview.id)} />
					</View>
				</>
			) : (
				<Text style={styles.caption}>{t('screens.cadre.node-claiming')}</Text>
			)}
		</Card>
	)
}

function claimFailure(error: DataError): string {
	switch (error.kind) {
		case 'invalid-node-code':
			return t('screens.cadre.node-invalid')
		case 'node-unreachable':
			return t('screens.cadre.node-unreachable')
		case 'claim-refused':
			return t('screens.cadre.node-refused')
		case 'unsupported':
			return t('screens.cadre.node-unsupported')
		default:
			return t('screens.cadre.node-failed')
	}
}

/** An icon in a row, with a touch target larger than the glyph. */
function IconAction({
	icon,
	label,
	onPress,
	danger,
}: {
	icon: IconName
	label: string
	onPress(): void
	danger?: boolean
}): React.JSX.Element {
	const tokens = useTokens()
	return (
		<Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={12}>
			<Ionicons name={icon} size={20} color={danger ? tokens.negative : tokens.textSecondary} />
		</Pressable>
	)
}

const make = (tokens: Tokens) => ({
	screen: { flex: 1, backgroundColor: tokens.background },
	content: { padding: spacing[3], gap: spacing[3] },
	cadron: {
		gap: spacing[1],
		paddingVertical: spacing[2],
		borderBottomWidth: 0.5,
		borderBottomColor: tokens.border,
	},
	top: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: spacing[2] },
	grow: { flex: 1 },
	dot: { width: 8, height: 8, borderRadius: 4, marginLeft: 7 },
	actions: {
		flexDirection: 'row' as const,
		justifyContent: 'flex-end' as const,
		gap: spacing[2],
		marginTop: spacing[1],
	},
	body: { ...typography.body, color: tokens.textPrimary, flexShrink: 1 },
	caption: { ...typography.caption, color: tokens.textSecondary },
	warning: { ...typography.caption, color: tokens.negative },
	meta: { ...typography.small, color: tokens.textSecondary },
})
