/**
 * The reference host's `resource` port: a pending-chit hold that only records. Every `promise` (the
 * money set aside for the lift's pending window) and every `release` (that money moving on commit, or
 * returning on void) is kept, so a scenario can check the guide § 3 promise: a `release` always
 * balances an earlier `promise` for the same tally, originator included.
 *
 * The node holds once per member with every one of its links and releases per tally, each `release`
 * narrowed to that tally's one link (`SettlementNode.evaluateReleases`; guide § 3 says "per-tally" but
 * not which links ride, and `TrxParticipantResource`'s TSDoc still says once per transaction — question
 * log items 7 and 17). So the balance check is per nonce: a violation is a released link nonce the same
 * member never held in that lift; per-nonce release counts let a scenario assert exactly-once.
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

export interface HoldViolation {
	readonly transactionCode: string
	readonly member: string
	readonly nonce: string
	readonly success: boolean
}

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

	/** Every release of a link nonce its member never held in that lift. */
	violations(): readonly HoldViolation[] {
		return this.found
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
