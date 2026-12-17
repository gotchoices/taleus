import { useEffect, useState } from 'react'
import { View } from 'react-native'
import Svg, { Circle, Path } from 'react-native-svg'

import type { Delivery } from '../data/types'
import { t } from '../i18n'
import { useTokens } from '../theme'

/** How full the dial is for each state an act shows one in (`global/ui.md` § Where an act stands). */
const FILL: Partial<Record<Delivery, number>> = {
	waiting: 0.25,
	sending: 0.5,
	'here-only': 0.75,
	unconfirmed: 0.75,
	delivered: 1,
}

/** How long a dial seen to fill stays full before it goes: delivered says nothing. */
const ARRIVED_MS = 2500

/**
 * A small dial that fills clockwise from twelve o'clock as one of the party's own acts gets safer,
 * as Sereus Chat marks a message. The fill tells the story; `negative` is kept for an act that may
 * not go through. Delivered draws nothing, except briefly full when it is seen to arrive. `name` is
 * the counterparty's, for the words read out in its place.
 */
export function DurabilityMark({
	delivery,
	mayFail,
	name,
	size = 12,
	color,
}: {
	delivery: Delivery
	mayFail?: boolean
	name: string
	size?: number
	/** The surrounding metadata's color; the dial is drawn in it. */
	color?: string
}): React.JSX.Element | null {
	const tokens = useTokens()
	const arriving = useArrival(delivery)
	const fraction = FILL[delivery]
	if (fraction === undefined || (delivery === 'delivered' && !arriving)) return null

	const ink = color ?? tokens.textSecondary
	const r = size / 2
	const stroke = Math.max(1, size / 10)
	const inner = r - stroke
	const label = t(`marks.${delivery}`, { name })
	return (
		<View
			accessible
			accessibilityRole="image"
			accessibilityLabel={mayFail ? `${label}. ${t('marks.may-fail')}` : label}
			testID={`durability-${delivery}`}
		>
			<Svg width={size} height={size} opacity={delivery === 'unconfirmed' ? 0.5 : 1}>
				<Circle cx={r} cy={r} r={inner} stroke={mayFail ? tokens.negative : ink} strokeWidth={stroke} fill="none" />
				{fraction >= 1 ? <Circle cx={r} cy={r} r={inner} fill={ink} /> : <Path d={sector(r, inner, fraction)} fill={ink} />}
			</Svg>
		</View>
	)
}

/** True for a moment after an act this dial was showing as on its way reads delivered. */
function useArrival(delivery: Delivery): boolean {
	const [seen, setSeen] = useState(delivery)
	const [arriving, setArriving] = useState(false)
	if (seen !== delivery) {
		// Adjusted while rendering, as React advises for state that follows a prop.
		setSeen(delivery)
		setArriving(delivery === 'delivered' && FILL[seen] !== undefined)
	}
	useEffect(() => {
		if (!arriving) return undefined
		const timer = setTimeout(() => setArriving(false), ARRIVED_MS)
		return () => clearTimeout(timer)
	}, [arriving])
	return arriving
}

/** A slice from twelve o'clock, clockwise, covering `fraction` of the circle. */
function sector(c: number, radius: number, fraction: number): string {
	const angle = fraction * 2 * Math.PI
	const x = c + radius * Math.sin(angle)
	const y = c - radius * Math.cos(angle)
	const large = fraction > 0.5 ? 1 : 0
	return `M ${c} ${c} L ${c} ${c - radius} A ${radius} ${radius} 0 ${large} 1 ${x} ${y} Z`
}
