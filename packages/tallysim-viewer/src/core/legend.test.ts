import { deriveLegend, type LegendChannels, type LegendInput } from './legend.js'

/** The phase-1 default channel flags: no profile/balance data, nothing settled, nothing rejected. */
function channels(over: Partial<LegendChannels> = {}): LegendChannels {
	return {
		hasProfile: false,
		hasBalance: false,
		hasVoters: false,
		rejected: false,
		promised: false,
		committed: false,
		voided: false,
		votedCommit: false,
		votedNoCommit: false,
		equivocated: false,
		pulled: false,
		...over,
	}
}

/** The row keys of a derived legend, in order (what the ordering/presence tests assert on). */
function keys(input: LegendInput): string[] {
	return deriveLegend(input).map((row) => row.key)
}

/** The entity-fill row variants of a derived legend, in order (what the hop-ramp presence tests assert on). */
function fillVariants(input: LegendInput): (string | undefined)[] {
	return deriveLegend(input).filter((r) => r.channel === 'entity-fill').map((r) => r.variant)
}

describe('deriveLegend — the hop ramp during search', () => {
	it('shows the full hop ramp (1..6+ and not-reached) when NO presence info is given (the defensive fallback)', () => {
		expect(fillVariants({ step: 2, colourBy: 'hops', channels: channels() })).toEqual([
			'hop-1',
			'hop-2',
			'hop-3',
			'hop-4',
			'hop-5',
			'hop-6plus',
			'unreached',
		])
	})

	it('lists ONLY the hop steps actually painted when presence is given (Defect 3 — no ghost colours)', () => {
		// Only steps 0 and 1 (hop-1 / hop-2) are on screen, and something reachable is still neutral.
		const fill = fillVariants({
			step: 2,
			colourBy: 'hops',
			channels: channels(),
			hopPresence: { steps: new Set([0, 1]), hasUnreached: true },
		})
		expect(fill).toEqual(['hop-1', 'hop-2', 'unreached'])
	})

	it('omits "not reached" when every reachable entity is lit, and keeps the fixed step order', () => {
		// Steps present out of order in the set, no unreached entity: the rows keep the fixed order, no "not reached".
		const fill = fillVariants({
			step: 2,
			colourBy: 'hops',
			channels: channels(),
			hopPresence: { steps: new Set([5, 0, 2]), hasUnreached: false },
		})
		expect(fill).toEqual(['hop-1', 'hop-3', 'hop-6plus'])
	})

	it('shows "not reached" alone when nothing is painted yet but reachable entities remain', () => {
		const fill = fillVariants({
			step: 2,
			colourBy: 'hops',
			channels: channels(),
			hopPresence: { steps: new Set<number>(), hasUnreached: true },
		})
		expect(fill).toEqual(['unreached'])
	})

	it('always shows the structural + payer/recipient rows alongside the fill', () => {
		const present = keys({ step: 2, colourBy: 'hops', channels: channels() })
		expect(present).toEqual(expect.arrayContaining(['entity-size', 'tally-thickness', 'tally-arrow', 'role-payer', 'role-recipient']))
		expect(present).not.toContain('role-voter') // no voters yet
	})
})

describe('deriveLegend — payment state during settlement', () => {
	it('shows the promised and committed rows once those events have landed (settle step)', () => {
		const present = keys({ step: 4, colourBy: 'payment-state', channels: channels({ promised: true, committed: true }) })
		expect(present).toContain('state-promised')
		expect(present).toContain('state-committed')
	})

	it('does NOT show a committed or voided row before its event (only promised so far)', () => {
		const present = keys({ step: 4, colourBy: 'payment-state', channels: channels({ promised: true }) })
		expect(present).toContain('state-promised')
		expect(present).not.toContain('state-committed')
		expect(present).not.toContain('state-voided')
	})

	it('shows the voided row on a void', () => {
		const present = keys({ step: 5, colourBy: 'payment-state', channels: channels({ promised: true, voided: true }) })
		expect(present).toContain('state-voided')
		expect(present).not.toContain('state-committed')
	})

	it('shows no payment-state fill rows while still in a search step (they belong to settle)', () => {
		const rows = deriveLegend({ step: 3, colourBy: 'payment-state', channels: channels({ promised: true }) })
		expect(rows.filter((r) => r.channel === 'entity-fill')).toEqual([])
	})
})

describe('deriveLegend — the rejected row appears only after a rejection and then persists', () => {
	it('is absent before any tally has been rejected', () => {
		expect(keys({ step: 2, colourBy: 'hops', channels: channels() })).not.toContain('tally-rejected')
	})

	it('is present once a tally has been rejected', () => {
		expect(keys({ step: 2, colourBy: 'hops', channels: channels({ rejected: true }) })).toContain('tally-rejected')
	})

	it('persists into the settle steps', () => {
		expect(keys({ step: 5, colourBy: 'payment-state', channels: channels({ rejected: true, voided: true }) })).toContain('tally-rejected')
	})
})

describe('deriveLegend — profile / balance are omitted when the channel has no data', () => {
	it('emits no fill rows for profile when the data lacks profiles (phase-1)', () => {
		const rows = deriveLegend({ step: 2, colourBy: 'profile', channels: channels() })
		expect(rows.filter((r) => r.channel === 'entity-fill')).toEqual([])
	})

	it('emits no fill rows for balance when the data lacks balances (phase-1)', () => {
		const rows = deriveLegend({ step: 2, colourBy: 'balance', channels: channels() })
		expect(rows.filter((r) => r.channel === 'entity-fill')).toEqual([])
	})

	it('emits a fill row per profile category once the channel carries them', () => {
		const rows = deriveLegend({ step: 2, colourBy: 'profile', channels: channels({ hasProfile: true, profiles: ['worker', 'retailer'] }) })
		expect(rows.filter((r) => r.channel === 'entity-fill').map((r) => r.label)).toEqual(['worker', 'retailer'])
	})
})

describe('deriveLegend — roles and vote badges appear as their events land', () => {
	it('adds the voter ring and vote badges only once their flags are set', () => {
		const before = keys({ step: 4, colourBy: 'payment-state', channels: channels({ promised: true }) })
		expect(before).not.toContain('role-voter')
		expect(before).not.toContain('badge-commit')

		const after = keys({
			step: 5,
			colourBy: 'payment-state',
			channels: channels({ promised: true, committed: true, hasVoters: true, votedCommit: true, pulled: true }),
		})
		expect(after).toEqual(expect.arrayContaining(['role-voter', 'badge-commit', 'badge-pulled']))
		expect(after).not.toContain('badge-void') // no NC vote happened
	})
})

describe('deriveLegend — row order is stable', () => {
	it('keeps the fill → rejected → structural → roles → badges order regardless of which flags are set', () => {
		const order = keys({
			step: 5,
			colourBy: 'payment-state',
			channels: channels({ rejected: true, promised: true, committed: true, hasVoters: true, votedCommit: true }),
		})
		expect(order).toEqual([
			'state-promised',
			'state-committed',
			'tally-rejected',
			'entity-size',
			'tally-thickness',
			'tally-arrow',
			'role-payer',
			'role-recipient',
			'role-voter',
			'badge-commit',
		])
	})
})
