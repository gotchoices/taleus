import Ionicons from '@react-native-vector-icons/ionicons'
import { useCallback, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { Action, Card, Chip, Failed, FormScroll, Input, Loading, Options } from '../components'
import {
	addDevice,
	hasAlwaysOn,
	isQuiet,
	listDevices,
	planRetire,
	quietFor,
	renameDevice,
	retireDevice,
	type Device,
	type RetirePlan,
} from '../data/devices'
import type { DataError } from '../data/types'
import { useLoad } from '../hooks/useLoad'
import { t } from '../i18n'
import { useStyles, useTokens, spacing, type as typography, type Tokens } from '../theme'
import { formatInstant } from '../util/date'

/**
 * Devices (story 13) — what can act as this party.
 *
 * The screen exists to teach one thing the party has no way to discover on
 * their own: settling with people they are not directly connected to happens by
 * itself, but only while something of theirs is awake. A phone asleep in a
 * pocket is not that. So the consequence is stated in the party's own terms —
 * trades that could have settled overnight waited for them — rather than as an
 * error, because having only a phone is not a defect.
 *
 * Retiring is the other thing here, and it is described accurately: it stops
 * future acts and undoes nothing already done. It is confirmed with what else it
 * changes, and offered only for devices other than the one in hand (path F).
 */
export function Devices(): React.JSX.Element {
	const styles = useStyles(make)
	const { state, value, error, reload } = useLoad(useCallback(() => listDevices(), []))
	const [renaming, setRenaming] = useState<{ id: string; name: string } | undefined>()
	const [adding, setAdding] = useState<{ name: string; kind: Device['kind'] } | undefined>()
	const [retiring, setRetiring] = useState<{ device: Device; plan: RetirePlan } | undefined>()
	const [failure, setFailure] = useState<{ id: string; text: string } | undefined>()

	if (state === 'loading') {
		return <Loading />
	}
	if (state === 'failed' || !value) {
		return <Failed title={t('screens.devices.unreadable-title')} error={error} onRetry={reload} />
	}

	const devices = value
	const alwaysOn = devices.find(device => device.alwaysOn)
	const last = devices.length <= 1

	// Step 8: say what else retiring changes, then let the party confirm.
	const askRetire = async (device: Device) => {
		setFailure(undefined)
		const plan = await planRetire(device.id)
		if (!plan.ok) {
			setFailure({ id: device.id, text: t('screens.devices.retire-failed') })
			return
		}
		if (plan.value.refusal === 'not-an-owner') {
			setFailure({ id: device.id, text: t('screens.devices.retire-not-an-owner') })
			return
		}
		if (plan.value.refusal === null) {
			setRetiring({ device, plan: plan.value })
		}
	}

	const retire = async (id: string) => {
		setRetiring(undefined)
		const result = await retireDevice(id)
		if (!result.ok) {
			setFailure({ id, text: failureText(result.error) })
			return
		}
		reload()
	}

	return (
		<FormScroll style={styles.screen} contentContainerStyle={styles.content}>
			<Card>
				<Text style={styles.body}>{t('screens.devices.intro')}</Text>
			</Card>

			{devices.map(device =>
				retiring?.device.id === device.id ? (
					<RetireConfirm
						key={device.id}
						device={device}
						plan={retiring.plan}
						onCancel={() => setRetiring(undefined)}
						onRetire={() => void retire(device.id)}
					/>
				) : renaming?.id === device.id ? (
					<Card key={device.id}>
						<Input
							label={t('screens.devices.rename')}
							value={renaming.name}
							onChangeText={name => setRenaming({ id: device.id, name })}
							autoFocus
							note={t('screens.devices.rename-note')}
						/>
						<View style={styles.actions}>
							<Action
								label={t('screens.devices.cancel')}
								onPress={() => setRenaming(undefined)}
								secondary
							/>
							<Action
								label={t('screens.devices.save')}
								onPress={
									renaming.name.trim()
										? () =>
												void renameDevice(device.id, renaming.name.trim()).then(() => {
													setRenaming(undefined)
													reload()
												})
										: undefined
								}
							/>
						</View>
					</Card>
				) : (
					<DeviceCard
						key={device.id}
						device={device}
						last={last}
						failure={failure?.id === device.id ? failure.text : undefined}
						onRename={() => setRenaming({ id: device.id, name: device.name })}
						onRetire={() => void askRetire(device)}
					/>
				),
			)}

			{/* Path C, once. Told before it is needed, because the moment it is
			    needed is a phone somebody else is holding. */}
			<Card title={t('screens.devices.retire')}>
				<Text style={styles.caption}>{t('screens.devices.retire-what')}</Text>
				<Text style={styles.caption}>{t('screens.devices.retire-anywhere')}</Text>
			</Card>

			{/* Steps 3-5, and path A. The consequence, not a complaint. */}
			<Card title={t('screens.devices.settling-title')}>
				<Text style={styles.body}>{t('screens.devices.settling-body')}</Text>
				{alwaysOn ? (
					<Text style={styles.caption}>
						{t('screens.devices.settling-fixed', { name: alwaysOn.name })}
					</Text>
				) : (
					<>
						<Text style={styles.caption}>{t('screens.devices.settling-cost')}</Text>
						<Text style={styles.caption}>{t('screens.devices.settling-fix')}</Text>
					</>
				)}
			</Card>

			{adding ? (
				<Card title={t('screens.devices.add')}>
					<Input
						label={t('screens.devices.add-name')}
						value={adding.name}
						onChangeText={name => setAdding({ ...adding, name })}
						autoFocus
					/>
					<Text style={styles.heading}>{t('screens.devices.add-kind')}</Text>
					<Options<Device['kind']>
						options={[
							{ value: 'node', label: t('screens.devices.add-node') },
							{ value: 'phone', label: t('screens.devices.add-handheld') },
						]}
						chosen={[adding.kind]}
						onChoose={kind => setAdding({ ...adding, kind })}
					/>
					{/* Story 13 § Open: what an always-available device is, and how a
					    party stands one up, is still a platform question. The decision
					    is recorded; the provisioning is not invented. */}
					<Text style={styles.caption}>{t('screens.devices.add-how')}</Text>
					<View style={styles.actions}>
						<Action
							label={t('screens.devices.cancel')}
							onPress={() => setAdding(undefined)}
							secondary
						/>
						<Action
							label={t('screens.devices.add-do')}
							onPress={
								adding.name.trim()
									? () =>
											void addDevice({ name: adding.name.trim(), kind: adding.kind }).then(() => {
												setAdding(undefined)
												reload()
											})
									: undefined
							}
						/>
					</View>
				</Card>
			) : (
				<Action
					label={t('screens.devices.add')}
					onPress={() => setAdding({ name: '', kind: hasAlwaysOn(devices) ? 'phone' : 'node' })}
					secondary
				/>
			)}
		</FormScroll>
	)
}

/** A device's own name, or a short form of its id until the party names it (path E). */
function nameOf(device: Device): string {
	return device.name || t('screens.devices.unnamed', { id: device.id.slice(-8) })
}

/** A refusal in the party's words: a retry, or the reason it cannot be done here. */
function failureText(error: DataError): string {
	if (error.kind === 'removal-refused') return t('screens.devices.retire-not-an-owner')
	if (error.kind === 'last-device') return t('screens.devices.retire-last')
	return t('screens.devices.retire-failed')
}

function DeviceCard({
	device,
	last,
	failure,
	onRename,
	onRetire,
}: {
	device: Device
	last: boolean
	failure?: string
	onRename(): void
	onRetire(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const tokens = useTokens()
	const quiet = isQuiet(device)
	const name = nameOf(device)
	// Path F: the one in hand is retired from another device, so it has no retire action.
	const retirable = !device.thisDevice && !last

	return (
		<Card>
			<View style={styles.top}>
				{device.thisDevice ? null : (
					<View
						style={[styles.dot, { backgroundColor: device.reachable === false ? tokens.textSecondary : tokens.positive }]}
						accessible
						accessibilityLabel={t(device.reachable === false ? 'screens.devices.not-answering' : 'screens.devices.reachable')}
					/>
				)}
				<Text style={[styles.body, styles.grow]}>{name}</Text>
				{device.thisDevice ? <Chip label={t('screens.devices.this-device')} /> : null}
				<IconAction icon="pencil-outline" label={t('screens.devices.a11y-rename', { name })} onPress={onRename} />
				{retirable ? (
					<IconAction icon="trash-outline" label={t('screens.devices.a11y-retire', { name })} onPress={onRetire} danger />
				) : null}
			</View>
			<Text style={styles.meta}>{t(`screens.devices.kind-${device.kind}`)}</Text>

			{/* Step 2, and path B: how long, never why. */}
			<Text style={quiet ? styles.warning : styles.meta}>
				{quiet
					? t('screens.devices.quiet-for', {
							count: quietFor(device),
							days: quietFor(device),
						})
					: device.thisDevice || device.alwaysOn
						? t('screens.devices.active-now')
						: t('screens.devices.active-when', { date: formatInstant(device.lastActive) })}
			</Text>
			{quiet ? <Text style={styles.caption}>{t('screens.devices.quiet-note')}</Text> : null}

			{device.alwaysOn ? (
				<>
					<Text style={styles.meta}>
						{device.hostedBy
							? t('screens.devices.hosted-by', { who: device.hostedBy })
							: t('screens.devices.hosted-self')}
					</Text>
					{/* Step 7: the party can see it working. */}
					{device.lastParticipated ? (
						<Text style={styles.meta}>
							{t('screens.devices.took-part', { date: formatInstant(device.lastParticipated) })}
						</Text>
					) : null}
				</>
			) : null}

			{failure ? <Text style={styles.warning}>{failure}</Text> : null}

			{/* Paths D and F are about this device, so they belong on this card. What retiring
			    *does* is the same sentence for every device, and saying it three times
			    is noise — it sits once, under the list. */}
			{last ? (
				<Text style={styles.caption}>{t('screens.devices.retire-last')}</Text>
			) : device.thisDevice ? (
				<Text style={styles.caption}>{t('screens.devices.retire-from-another')}</Text>
			) : null}
		</Card>
	)
}

/** Step 8: what else retiring changes, said before it happens. A count of zero says nothing. */
function RetireConfirm({
	device,
	plan,
	onCancel,
	onRetire,
}: {
	device: Device
	plan: RetirePlan
	onCancel(): void
	onRetire(): void
}): React.JSX.Element {
	const styles = useStyles(make)
	const { invitations, tallies } = plan
	return (
		<Card title={t('screens.devices.retire-confirm-title', { name: nameOf(device) })}>
			<Text style={styles.caption}>{t('screens.devices.retire-what')}</Text>
			{invitations > 0 ? (
				<Text style={styles.caption}>{t('screens.devices.retire-invitations', { count: invitations })}</Text>
			) : null}
			{tallies.now > 0 ? (
				<Text style={styles.caption}>{t('screens.devices.retire-tallies-now', { count: tallies.now })}</Text>
			) : null}
			{tallies.later > 0 ? (
				<Text style={styles.caption}>{t('screens.devices.retire-tallies-later', { count: tallies.later })}</Text>
			) : null}
			{/* Path C 1.4: the one thing retiring cannot finish by itself. */}
			{tallies.partner > 0 ? (
				<Text style={styles.warning}>{t('screens.devices.retire-tallies-partner', { count: tallies.partner })}</Text>
			) : null}
			<View style={styles.actions}>
				<Action label={t('screens.devices.cancel')} onPress={onCancel} secondary />
				<Action label={t('screens.devices.retire')} onPress={onRetire} />
			</View>
		</Card>
	)
}

/** An icon in a card's top row, with a touch target larger than the glyph. */
function IconAction({
	icon,
	label,
	onPress,
	danger,
}: {
	icon: 'pencil-outline' | 'trash-outline'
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
	top: {
		flexDirection: 'row' as const,
		alignItems: 'center' as const,
		gap: spacing[3],
	},
	grow: { flex: 1 },
	dot: { width: 10, height: 10, borderRadius: 5 },
	actions: {
		flexDirection: 'row' as const,
		justifyContent: 'flex-end' as const,
		gap: spacing[2],
		marginTop: spacing[1],
	},
	heading: { ...typography.small, color: tokens.textSecondary, marginTop: spacing[1] },
	body: { ...typography.body, color: tokens.textPrimary, flexShrink: 1 },
	caption: { ...typography.caption, color: tokens.textSecondary },
	warning: { ...typography.caption, color: tokens.negative },
	meta: { ...typography.small, color: tokens.textSecondary },
})
