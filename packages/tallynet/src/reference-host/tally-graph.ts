/**
 * The scenario's tally graph: which member hosts share a tally, how much a lift may carry across it, and
 * which person keys each partner registered on it. In Taleus each tally is a two-party strand both partners
 * hold under one id; here it is a plain record every host reads, and each host reads only its own tallies.
 * A tally carries lifts one way, `from` → `to` (the direction the credit runs), so only `from` offers it to
 * a route search.
 */
import { makeNonce, nobleHasher, type LiftRef, type PrivateLink } from 'tallynet'
import type { ReferenceTerms } from './member-host.js'

/** The one intent code the reference host searches under: a lift of value. */
export const LIFT_INTENT = 'L'

/** A tally as a scenario declares it, before its partners' person keys are registered on it. */
export interface TallyTerms {
	/** The tally's real id — both partners hold it; it never travels in clear during a lift. */
	readonly id: string
	readonly from: string
	readonly to: string
	/** How much a lift may carry across this tally, as an integer decimal string (guide § 9). */
	readonly units: string
}

/** A tally as its two partners hold it: its terms and each partner's registered person keys. */
export interface TallySpec extends TallyTerms {
	/**
	 * Each partner's person public keys as recorded on this tally — the tally's authorized key set — by
	 * host id. Only the two partners read it: a partner checks the other's person-signed fact against it
	 * (guide § 3 `personKeys`). The engine keeps these in the tally's `PartyKey` set.
	 */
	readonly personKeys: Readonly<Record<string, readonly string[]>>
}

/**
 * Open every tally with both partners' person keys registered on it, as `personKeys` (by host id) lists
 * them — every key a person holds, on every tally they hold. Throws for a partner with no keys listed.
 */
export function registerPersonKeys(tallies: readonly TallyTerms[], personKeys: ReadonlyMap<string, readonly string[]>): TallySpec[] {
	const keysOf = (hostId: string): readonly string[] => {
		const keys = personKeys.get(hostId)
		if (!keys) throw new Error(`tally partner ${hostId} has no person keys to register`)
		return keys
	}
	return tallies.map((tally) => ({ ...tally, personKeys: { [tally.from]: keysOf(tally.from), [tally.to]: keysOf(tally.to) } }))
}

export class TallyGraph {
	private readonly byId = new Map<string, TallySpec>()

	constructor(readonly tallies: readonly TallySpec[]) {
		for (const tally of tallies) {
			if (this.byId.has(tally.id)) throw new Error(`duplicate tally id ${tally.id}`)
			this.byId.set(tally.id, tally)
		}
	}

	tally(id: string): TallySpec {
		const tally = this.byId.get(id)
		if (!tally) throw new Error(`no tally ${id}`)
		return tally
	}

	/** Every tally `nodeId` holds, either side. */
	heldBy(nodeId: string): TallySpec[] {
		return this.tallies.filter((tally) => tally.from === nodeId || tally.to === nodeId)
	}

	/** The tallies a route search may leave `nodeId` by, as the discovery `PrivateLink`s `findAddress` returns. */
	outLinks(nodeId: string): PrivateLink<ReferenceTerms>[] {
		return this.tallies
			.filter((tally) => tally.from === nodeId)
			.map((tally) => ({ id: tally.id, intents: { [LIFT_INTENT]: { units: tally.units } } }))
	}

	/** The host at the other end of tally `id` from `nodeId`. */
	partnerOf(id: string, nodeId: string): string {
		const tally = this.tally(id)
		if (tally.from === nodeId) return tally.to
		if (tally.to === nodeId) return tally.from
		throw new Error(`host ${nodeId} is not a partner on tally ${id}`)
	}

	/**
	 * Which of `nodeId`'s own tallies a lift link nonce names — the host-side map the settlement path
	 * needs, because a hold or release names its links by nonce only (question log item 6). Only a partner
	 * can make it: the nonce is a hash of the session code and the private tally id.
	 */
	tallyForNonce(nodeId: string, liftRef: LiftRef, nonce: string): TallySpec | undefined {
		return this.heldBy(nodeId).find((tally) => makeNonce(liftRef.sessionCode, tally.id, nobleHasher) === nonce)
	}

	/**
	 * The person keys `nodeId`'s partner registered on the tally a lift link nonce names — none when no tally
	 * of `nodeId`'s has that nonce. What the person-key port answers from (guide § 3 `personKeys`).
	 */
	partnerPersonKeys(nodeId: string, liftRef: LiftRef, nonce: string): readonly string[] {
		const tally = this.tallyForNonce(nodeId, liftRef, nonce)
		return tally ? (tally.personKeys[this.partnerOf(tally.id, nodeId)] ?? []) : []
	}
}
