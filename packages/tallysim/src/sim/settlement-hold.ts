/**
 * The settlement path's `resource` port: a pending-value hold that only records. Every `promise` (the value
 * set aside for the lift's pending window) and every `release` (that value moving on commit, or returning on
 * void) is kept, so the host can book each tally from what both of its ends released, and check the
 * integration guide § 3 promise that a `release` always balances an earlier `promise`.
 *
 * Copied from TallyNet's reference host (`reference-host/recording-hold.ts`), which is on no public entry.
 * The node holds once per member with every one of its links and releases per tally, each `release`
 * narrowed to that tally's one link, so the balance check is per link nonce: a violation is a released
 * nonce the same member never held in that lift.
 */
import type { ResourceContext, TrxParticipantResource } from 'tallynet'

export interface HoldEntry {
	readonly transactionCode: string
	/** The holding member's per-lift key. */
	readonly member: string
	/** The nonces of every link the hook was handed, in-links then out-links. */
	readonly nonces: readonly string[]
}

export interface ReleaseEntry extends HoldEntry {
	readonly success: boolean
}

interface HoldViolation {
	readonly transactionCode: string
	readonly member: string
	readonly nonce: string
	readonly success: boolean
}

// NOTE: every record (`holds`, `releases`, the held set, the counts) grows for the hold's whole life; a long
// trading run that keeps one hold per entity and scans `releases` per lift turns quadratic — if so, have the
// host take each lift's entries out once it is booked.
export class RecordingHold<TTerms, TPayload> implements TrxParticipantResource<TTerms, TPayload> {
	readonly holds: HoldEntry[] = []
	readonly releases: ReleaseEntry[] = []
	private readonly held = new Set<string>()
	private readonly releaseCounts = new Map<string, number>()
	private readonly found: HoldViolation[] = []

	promise(ctx: ResourceContext<TTerms, TPayload>): void {
		const entry = holdEntryOf(ctx)
		this.holds.push(entry)
		for (const nonce of entry.nonces) this.held.add(holdKey(entry.transactionCode, entry.member, nonce))
	}

	/** Never throws: a throwing `release` is retried on the next advance and would muddle the record. */
	release(ctx: ResourceContext<TTerms, TPayload> & { success: boolean }): void {
		const entry: ReleaseEntry = { ...holdEntryOf(ctx), success: ctx.success }
		this.releases.push(entry)
		for (const nonce of entry.nonces) this.countRelease(entry, nonce)
	}

	/** Throws, listing each violation, unless every release so far balanced an earlier hold. */
	assertBalanced(): void {
		if (this.found.length === 0) return
		const lines = this.found.map((v) => `${v.transactionCode} member ${v.member} nonce ${v.nonce} (success ${v.success})`)
		throw new Error(`release without an earlier hold:\n${lines.join('\n')}`)
	}

	/** How many times `member` released link `nonce` in lift `transactionCode`. */
	releaseCount(transactionCode: string, member: string, nonce: string): number {
		return this.releaseCounts.get(holdKey(transactionCode, member, nonce)) ?? 0
	}

	private countRelease(entry: ReleaseEntry, nonce: string): void {
		const key = holdKey(entry.transactionCode, entry.member, nonce)
		this.releaseCounts.set(key, (this.releaseCounts.get(key) ?? 0) + 1)
		if (!this.held.has(key)) {
			this.found.push({ transactionCode: entry.transactionCode, member: entry.member, nonce, success: entry.success })
		}
	}
}

function holdEntryOf<TTerms, TPayload>(ctx: ResourceContext<TTerms, TPayload>): HoldEntry {
	return {
		transactionCode: ctx.record.transactionCode,
		member: ctx.member.address.key,
		nonces: [...ctx.inLinks, ...ctx.outLinks].map((link) => link.nonce),
	}
}

function holdKey(transactionCode: string, member: string, nonce: string): string {
	return `${transactionCode}\u0000${member}\u0000${nonce}`
}
