/**
 * The live legend-row set — the **pure**, headless logic behind the graph's bottom-left legend panel, which
 * ux.md says "lists only the encodings currently on screen and updates as the payment moves from search to
 * settlement". {@link deriveLegend} returns the ordered rows that are live *right now* as plain data; it
 * resolves **no colours** — the DOM tier looks each row's colour up from the palette by its `channel` +
 * `variant`, so a theme switch re-colours without this module running.
 *
 * ── A function of DERIVED state, never of raw events ────────────────────────────────────────────────
 * Inputs are the current step (from `core/steps.ts`'s {@link PaymentStepModel.current}), the "Colour by"
 * setting, and a small struct of channel flags the caller distils from the active set / consensus state at the
 * current head (has a promise happened yet, has a tally been rejected, do voters exist, …). Keeping this a
 * function of already-derived booleans — not of the event stream — is what keeps it trivially testable and
 * avoids any new core→replay import (the layering note in the ticket): the caller reads
 * `active.pruned`/`active.consensus` and hands the booleans in.
 *
 * ── What drives which rows ──────────────────────────────────────────────────────────────────────────
 *   - The **entity-fill** section follows the `colourBy` setting: for `hops`, only the hop-ramp steps actually
 *     painted right now (from {@link LegendInput.hopPresence}) plus "not reached" when some reachable entity is
 *     still neutral — so the legend never advertises a hop colour the spread has not put on screen (with no
 *     presence given, the full 1..6+ ramp is kept as a defensive fallback); the promised/committed/voided rows —
 *     each appearing only once its event has landed
 *     — for `payment-state` (and only on the settle steps); the profile/balance rows only when that channel
 *     actually carries data (phase-1 traces carry neither, so those are normally omitted, never shown broken).
 *   - The **rejected** tally-colour row appears the moment a tally has been rejected (a pruned candidate) and
 *     then persists for the rest of the payment — never before the first such event.
 *   - The always-on **structural** rows (entity size = tally count, tally thickness = capacity, tally arrow =
 *     stock→foil) and the **payer** and **recipient** role rings are always present; the **voter** ring appears
 *     once voters exist; the vote **badges** (`C`/`V`/`!`/`↓`) each appear as their first event lands.
 *
 * Row order is fixed (fill section, then the rejected row, then structural, roles, badges), so the panel never
 * reshuffles as rows come and go.
 */

import type { StepId } from './steps.js'

/** The "Colour by" setting that drives the entity-fill rows. `profile`/`balance` exist but need data (phase-2+). */
export type ColourBy = 'hops' | 'payment-state' | 'profile' | 'balance'

/** Which visual channel a legend row describes; the DOM tier resolves its colour from the palette by this + `variant`. */
export type LegendChannel =
	| 'entity-fill'
	| 'entity-size'
	| 'entity-ring'
	| 'entity-badge'
	| 'tally-thickness'
	| 'tally-arrow'
	| 'tally-colour'

/** One legend row as plain data — enough for the DOM tier to render and to look a colour up; no colour resolved here. */
export interface LegendRow {
	/** A stable id for the DOM tier (keyed render; never reused across rows). */
	key: string
	/** The human label (ux.md's plain vocabulary — "payer", "promised", "credit capacity", …). */
	label: string
	/** The visual channel this row explains. */
	channel: LegendChannel
	/** A sub-identifier within the channel, for the palette colour lookup (hop step, state name, role, badge). */
	variant?: string
}

/**
 * The channel flags the caller distils from the derived state at the current head. All default to the
 * phase-1 reality (no profile/balance data; a flag flips true the moment its first event lands and then stays).
 */
export interface LegendChannels {
	/** Entities carry a profile the fill can colour by (phase-1: false). */
	hasProfile: boolean
	/** Entities carry a balance the fill can colour by (phase-1: false). */
	hasBalance: boolean
	/** At least one voter exists (so the voter ring is live). */
	hasVoters: boolean
	/** A tally has been rejected (a pruned candidate) by now — the rejected row then persists. */
	rejected: boolean
	/** A promise is in flight / has happened by now. */
	promised: boolean
	/** The lift has committed by now. */
	committed: boolean
	/** The lift has voided by now. */
	voided: boolean
	/** A voter cast a commit (`C`) vote by now. */
	votedCommit: boolean
	/** A voter cast a no-commit (`NC` ⇒ `V` "voted void") vote by now. */
	votedNoCommit: boolean
	/** A signer was caught equivocating (`!`) by now. */
	equivocated: boolean
	/** A member recovered the outcome by asking a peer (`↓`) by now. */
	pulled: boolean
	/** Profile category labels, supplied only when `hasProfile` (a later-phase channel); one fill row each. */
	profiles?: readonly string[]
}

/** What {@link deriveLegend} needs: the current step, the colour-by setting, and the channel flags. */
export interface LegendInput {
	/** The step the head has reached (`core/steps.ts`) — gates the settle-only payment-state rows. */
	step: StepId
	/** The entity-fill "Colour by" setting (follows the task, can be overridden). */
	colourBy: ColourBy
	/** The derived channel flags at the current head. */
	channels: LegendChannels
	/**
	 * Which hop-ramp steps the paint tier is lighting right now (from `core/hops.ts`'s `presentHopSteps`), so the
	 * `hops` fill lists only the steps on screen. Omitted (old/defensive callers) ⇒ the full 1..6+ ramp is kept.
	 */
	hopPresence?: { steps: ReadonlySet<number>; hasUnreached: boolean }
}

/** The settle steps (4 Settle, 5 Outcome) — where the payment-state fill rows belong. */
function isSettleStep(step: StepId): boolean {
	return step === 4 || step === 5
}

/** The six hop-ramp steps in fixed order; the array index is the ramp step `presentHopSteps` keys by (`hop-1` → step 0). */
const HOP_FILL_STEPS: readonly { variant: string; label: string }[] = [
	{ variant: 'hop-1', label: '1 hop from payer' },
	{ variant: 'hop-2', label: '2 hops from payer' },
	{ variant: 'hop-3', label: '3 hops from payer' },
	{ variant: 'hop-4', label: '4 hops from payer' },
	{ variant: 'hop-5', label: '5 hops from payer' },
	{ variant: 'hop-6plus', label: '6+ hops from payer' },
]

/**
 * The hop-ramp rows live right now: only the steps the paint tier is painting (`hopPresence.steps`), in the fixed
 * order, plus the neutral "not reached" row when some reachable entity is still neutral (`hopPresence.hasUnreached`).
 * With no presence given, the full 1..6+ ramp plus "not reached" is kept — the defensive fallback for old callers
 * (ux.md § Colour by: Hops from payer).
 */
function hopFillRows(hopPresence: LegendInput['hopPresence']): LegendRow[] {
	const rows: LegendRow[] = []
	HOP_FILL_STEPS.forEach((s, step) => {
		if (hopPresence === undefined || hopPresence.steps.has(step)) {
			rows.push({ key: s.variant, label: s.label, channel: 'entity-fill', variant: s.variant })
		}
	})
	if (hopPresence === undefined || hopPresence.hasUnreached) {
		rows.push({ key: 'unreached', label: 'not reached', channel: 'entity-fill', variant: 'unreached' })
	}
	return rows
}

/** The payment-state fill rows, each present only once its event has landed (never fabricated ahead of it). */
function paymentStateFillRows(channels: LegendChannels): LegendRow[] {
	const rows: LegendRow[] = []
	if (channels.promised) {
		rows.push({ key: 'state-promised', label: 'promised', channel: 'entity-fill', variant: 'promised' })
	}
	if (channels.committed) {
		rows.push({ key: 'state-committed', label: 'committed', channel: 'entity-fill', variant: 'committed' })
	}
	if (channels.voided) {
		rows.push({ key: 'state-voided', label: 'voided', channel: 'entity-fill', variant: 'voided' })
	}
	return rows
}

/** The profile fill rows (one per category) — only when the channel carries data; omitted otherwise (not broken). */
function profileFillRows(channels: LegendChannels): LegendRow[] {
	if (!channels.hasProfile || channels.profiles === undefined) {
		return []
	}
	return channels.profiles.map((profile) => ({
		key: `profile-${profile}`,
		label: profile,
		channel: 'entity-fill',
		variant: `profile-${profile}`,
	}))
}

/** The diverging balance fill rows — only when the channel carries balance data; omitted otherwise. */
function balanceFillRows(channels: LegendChannels): LegendRow[] {
	if (!channels.hasBalance) {
		return []
	}
	const steps: { variant: string; label: string }[] = [
		{ variant: 'balance-owes', label: 'owes (negative)' },
		{ variant: 'balance-even', label: 'even' },
		{ variant: 'balance-owed', label: 'is owed (positive)' },
	]
	return steps.map((s) => ({ key: s.variant, label: s.label, channel: 'entity-fill', variant: s.variant }))
}

/** The entity-fill section for the current "Colour by" setting (the only step-sensitive part is payment-state). */
function fillRows(input: LegendInput): LegendRow[] {
	switch (input.colourBy) {
		case 'hops': {
			return hopFillRows(input.hopPresence)
		}
		case 'payment-state': {
			return isSettleStep(input.step) ? paymentStateFillRows(input.channels) : []
		}
		case 'profile': {
			return profileFillRows(input.channels)
		}
		case 'balance': {
			return balanceFillRows(input.channels)
		}
	}
}

/**
 * The ordered set of legend rows live at the current head. Pure — call it fresh whenever the step, the colour-by
 * setting, or any channel flag changes. Row order is stable (see the module header), so the panel never
 * reshuffles.
 */
export function deriveLegend(input: LegendInput): LegendRow[] {
	const { channels } = input
	const rows: LegendRow[] = [...fillRows(input)]

	if (channels.rejected) {
		rows.push({ key: 'tally-rejected', label: 'rejected', channel: 'tally-colour', variant: 'rejected' })
	}

	// Always-on structural encodings (every entity has a size; every tally a thickness + arrow).
	rows.push({ key: 'entity-size', label: 'number of tallies', channel: 'entity-size' })
	rows.push({ key: 'tally-thickness', label: 'credit capacity', channel: 'tally-thickness' })
	rows.push({ key: 'tally-arrow', label: 'stock → foil', channel: 'tally-arrow' })

	// Role rings: payer and recipient are always known; the voter ring appears once voters exist.
	rows.push({ key: 'role-payer', label: 'payer', channel: 'entity-ring', variant: 'payer' })
	rows.push({ key: 'role-recipient', label: 'recipient', channel: 'entity-ring', variant: 'recipient' })
	if (channels.hasVoters) {
		rows.push({ key: 'role-voter', label: 'voter', channel: 'entity-ring', variant: 'voter' })
	}

	// Vote badges, each appearing as its first corresponding event lands.
	if (channels.votedCommit) {
		rows.push({ key: 'badge-commit', label: 'voted commit', channel: 'entity-badge', variant: 'C' })
	}
	if (channels.votedNoCommit) {
		rows.push({ key: 'badge-void', label: 'voted void', channel: 'entity-badge', variant: 'V' })
	}
	if (channels.equivocated) {
		rows.push({ key: 'badge-equivocated', label: 'signed both ways', channel: 'entity-badge', variant: '!' })
	}
	if (channels.pulled) {
		rows.push({ key: 'badge-pulled', label: 'recovered by pull', channel: 'entity-badge', variant: '↓' })
	}

	return rows
}
