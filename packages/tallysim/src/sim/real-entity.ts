/**
 * The **real entity**: the `taleus-core`-backed participant behind the {@link SimEntity} interface. Where the
 * fast stand-in fakes the tally store (a direct balance decrement) and carries no pledges, the real entity swaps
 * exactly those two for the real Taleus machinery:
 *
 *   - its tally store books a committed lift by running `taleus-core`'s exported `applyResolution` per hop,
 *     finalizing onto ONE shared {@link RealStrand} per tally (the schema-emulating record the prereq built) from
 *     the lift's settled voter record — so a payment is recorded exactly as the live system would record it; and
 *   - its consensus `resourceFor` carries each node's issued-edge pledges on its phase-1 promise (composed over
 *     the cooperative / fault-injected base), the seam a cooperating partner finalizes a silent partner's edge
 *     through (docs/design.md § Record availability, principle 3). The cooperative path booked here pre-pledges
 *     locally, so it does not yet depend on the carried pledge; the deadbeat / partial-commit path that does is
 *     the next ticket (`feat-tallysim-taleus-tier` 9.43).
 *
 * ── Node-only; kept out of the neutral + browser build ──────────────────────────────────────────────────────
 * This module imports `taleus-core` (the schema stack), which must never enter the browser bundle. It is
 * therefore excluded from `tsconfig.build.json` + the no-node-globals guard, and it is registered through
 * `registerRealEntity()` (`register-real.ts`) rather than a static barrel import, so the neutral `sim/index.ts`
 * never pulls it in. The consensus CLI wires `registerRealEntity()`; the browser viewer never does.
 *
 * ── Observer/setup (the node-isolation classification) ──────────────────────────────────────────────────────
 * `instantiate` reads the whole-graph `Network` at setup to build one shared strand per tally (exactly as
 * `fast-entity.ts` reads it for `buildTallyStore`), and it imports `taleus-core` (which the node-runtime import
 * allow-list forbids). Both make observer/setup the correct classification.
 *
 * ── Entity selection is deferred ────────────────────────────────────────────────────────────────────────────
 * The sweep runner, the World, and `SimScenario` all resolve the DEFAULT (fast) entity today — nothing selects
 * `'real'` yet. Driving the real entity through the full sweep, and the sweep-level fast↔real cross-check, is a
 * later ticket. `real-entity.test.ts` drives both entities directly (its own small loop) to prove parity now.
 */

import { ed25519 } from '@noble/curves/ed25519.js'
import {
	applyResolution,
	buildPledgeRow,
	defaultLiftContractPolicy,
	encodeWirePledge,
	publicKeyText,
	type EdgeSigner,
	type LiftContractPolicy,
	type OwnedEdge,
	type RecordEdge,
	type VoterEvidence,
	type WirePledge,
} from 'taleus-core'
import { makeNonce, nobleHasher, type DiscoveryHooks, type TrxParticipantResource } from 'tallynet'
import { capFoilToStock, capStockToFoil, type BalanceState } from '../capacity.js'
import type { Network, Tally } from '../model.js'
import type {
	BookSettlement,
	BuildPayloadContext,
	ConsensusPorts,
	EntityCapability,
	EntityPopulation,
	EntitySetup,
	SimEntity,
	TallyStore,
} from './entity.js'
import type { ConsensusConfig } from './harness.js'
import { signerForSeed, simVerifier } from './identity.js'
import { entityId, entityName, linkIdForTally } from './naming.js'
import { RealStrand } from './real-strand.js'
import { finiteCap, makeCapacityHooks, type LiftTerms } from './terms.js'

/** The single lift intent code this tier books on (single-denomination; matches `harness.ts` / `ledger.ts`). */
const LIFT_CODE = 'L'

/**
 * Fixed pledge date/expiry carried on every edge. `edgeInRecord` matches a pledge against its record edge on
 * these (and issuer/units), NOT against the clock — only the session/transaction codes carry real, enforced
 * expiry — so constants are correct and keep the pledge↔record-edge terms identical on both the build and book sides.
 */
const EDGE_DATE = '2026-01-01'
const EDGE_EXPIRY = '2099-01-01'

/** The host lift-contract policy the finalize path checks (check (c)); the default accepts the default contract CID. */
const POLICY: LiftContractPolicy = defaultLiftContractPolicy()

/** `applyResolution`'s structured logger — silent in the sim; a rejected strand write still surfaces as skipped-error. */
const silentLog = (): void => {}

// ── Deliberate duplication of fast-entity's port helpers ────────────────────────────────────────────────────
// `consensusHooks` below mirrors `fast-entity.ts`'s private helper, and the consensus-port adapter mirrors its
// `consensusPorts`. They are NOT shared from there on purpose: the fast entity's discovery sweep is pinned
// byte-for-byte, so refactoring its internals to share a helper is a needless risk for a few lines. The real
// entity also differs where it matters — it ALWAYS installs a `resourceFor` (to carry pledges), where the fast
// entity installs one only when a fault spec supplies it. (Mirrors `consensus-runner.ts`'s note on its own
// deliberate duplication of the sweep plumbing.)

/**
 * The discovery hooks for the harness: the single shared {@link makeCapacityHooks} object without a
 * `negotiatePlanFor` gate (byte-identical to the fast entity's discovery hooks), or a per-node factory when a
 * gate is set. Keeps the pinned discovery behaviour identical when no voter-model gate is wired.
 */
function consensusHooks(
	consensus: ConsensusConfig | undefined,
): DiscoveryHooks<LiftTerms, unknown> | ((nodeId: string) => DiscoveryHooks<LiftTerms, unknown>) {
	const base = makeCapacityHooks()
	const negotiatePlanFor = consensus?.negotiatePlanFor
	if (!negotiatePlanFor) {
		return base
	}
	return (name: string) => {
		const negotiatePlan = negotiatePlanFor(entityId(name))
		return negotiatePlan ? { ...base, negotiatePlan } : base
	}
}

/**
 * A deterministic PLEDGE signer per node, independent of its consensus VOTING key (`identity.ts`). A pledge's own
 * issuer signature is never re-verified by the voter-majority check, so this need only round-trip its fields
 * deterministically; the distinct `:pledge:` domain keeps it separate from the voting key the same seed derives.
 * Cached so a node's `signerKey` is stable within a run.
 */
function makePledgeSigners(identitySeed: number): (entity: number) => EdgeSigner {
	const cache = new Map<number, EdgeSigner>()
	return (entity) => {
		let signer = cache.get(entity)
		if (!signer) {
			const secret = nobleHasher.sha256(new TextEncoder().encode(`${identitySeed}:pledge:${entityName(entity)}`))
			const publicKey = ed25519.getPublicKey(secret)
			signer = { signerKey: publicKeyText(publicKey), sign: (digest) => ed25519.sign(digest, secret) }
			cache.set(entity, signer)
		}
		return signer
	}
}

/**
 * The issuer for a hop. The payer takes on the obligation (issues the pledge): payer = stock ⇒ `'S'` (strand
 * delta `−units`, matching the fast store's `b −= amount`); payer = foil ⇒ `'F'` (delta `+units`, matching
 * `b += amount`). This is THE arithmetic that makes the shared strand's settled balance equal the fast store's
 * balance byte-for-byte after the same hop.
 */
function issuerFor(tally: Tally, payer: number): 'S' | 'F' {
	return tally.stock === payer ? 'S' : 'F'
}

/**
 * The per-(lift, tally) lift id. Derived from the SESSION code (not the transaction code) because `buildPayload`
 * runs before `proceed` mints the transaction code, so the session code is the one value available to the record
 * edge, the carried pledge, and the owned edge alike — keeping all three consistent (the 9.43 carried-pledge
 * lookup matches on it). The session code is unique per lift, so `sessionCode:tally` is unique per (lift, tally).
 */
function liftIdFor(sessionCode: string, tally: number): string {
	return `${sessionCode}:${tally}`
}

/**
 * Build the mint payload the originator signs: one {@link RecordEdge} per hop, its nonce
 * `makeNonce(sessionCode, linkIdForTally(tally))` (so it matches the plan's topology link nonce AND the owned
 * edge's `edgeInRecord` recomputation), its issuer per {@link issuerFor}, its units the payment amount. A circular
 * route repeats the origin entity but visits each tally once, so the edges stay unique per tally.
 */
function buildEdges(ctx: BuildPayloadContext): { edges: RecordEdge[] } {
	const edges: RecordEdge[] = []
	for (let i = 0; i < ctx.tallyPath.length; i++) {
		const tally = ctx.tallyPath[i]
		const payer = ctx.route[i]
		const linkId = linkIdForTally(tally)
		edges.push({
			liftId: liftIdFor(ctx.sessionCode, tally),
			nonce: makeNonce(ctx.sessionCode, linkId),
			issuer: issuerFor(ctx.network.tallies[tally], payer),
			units: String(ctx.amount),
			date: EDGE_DATE,
			expiry: EDGE_EXPIRY,
			// Canonical base64url (ignored by edgeInRecord, but keeps the RecordEdge well-formed for any later reader).
			salt: makeNonce(ctx.sessionCode, `salt:${linkId}`),
		})
	}
	return { edges }
}

/**
 * The node's issued-edge pledges for a record, for the phase-1 promise carrier (principle 3). A node issued the
 * edge for tally `t` iff it is the endpoint named by the edge's `issuer` (`'S'` ⇒ stock, `'F'` ⇒ foil). The
 * cooperative `book()` pre-pledges locally and does NOT consume these, but wiring the carrier now is what the 9.43
 * deadbeat / partial-commit path (a cooperating partner finalizing a silent partner's edge) builds on. The
 * carried pledge rides the promise unhashed (tallynet drops each attachment before signing), so it never perturbs
 * the cooperative outcome or the record bytes.
 *
 * NOTE: scans every tally the node is incident to per promise; fine for the small sim networks this tier runs. If
 * a node ever holds very many tallies, index the record edges by nonce once per lift instead of re-scanning here.
 */
function issuedWirePledges(
	network: Network,
	strands: RealStrand[],
	signerFor: (entity: number) => EdgeSigner,
	entity: number,
	record: VoterEvidence,
): WirePledge[] {
	const edges = record.payload.edges
	const sessionCode = record.sessionCode
	const pledges: WirePledge[] = []
	for (let tally = 0; tally < network.tallies.length; tally++) {
		const t = network.tallies[tally]
		if (t.stock !== entity && t.foil !== entity) {
			continue
		}
		const nonce = makeNonce(sessionCode, linkIdForTally(tally))
		const edge = edges.find((e) => e.nonce === nonce)
		if (!edge) {
			continue
		}
		const issuerEntity = edge.issuer === 'S' ? t.stock : t.foil
		if (issuerEntity !== entity) {
			continue
		}
		const owned: OwnedEdge = {
			liftId: edge.liftId,
			linkId: linkIdForTally(tally),
			strand: strands[tally],
			issuer: edge.issuer,
			units: BigInt(edge.units),
			date: edge.date,
			expiry: edge.expiry,
		}
		pledges.push(encodeWirePledge(buildPledgeRow(owned, signerFor(entity))))
	}
	return pledges
}

/** The cooperative base resource: promise/release no-ops, `shouldPromise`/`shouldCommit` default true. */
function cooperativeResource(): TrxParticipantResource<LiftTerms, unknown> {
	return { promise: () => {}, release: () => {} }
}

/**
 * Compose the node's pledge-carrying `resolveAttachment('P')` OVER a base resource (the cooperative default, or a
 * fault-injected refuser from `consensus.resourceFor`). The carried pledge is dropped before the signature is
 * hashed, so it can never change the cooperative commit/void outcome or the record bytes — it is the seam the 9.43
 * deadbeat path reads. Every other base hook passes through untouched (a refuser's `shouldPromise:false` still
 * voids the lift exactly as before).
 */
function composeResourceFor(
	network: Network,
	strands: RealStrand[],
	signerFor: (entity: number) => EdgeSigner,
	base: ((entity: number) => TrxParticipantResource<LiftTerms, unknown>) | undefined,
): (entity: number) => TrxParticipantResource<LiftTerms, unknown> {
	return (entity) => {
		const baseResource = base?.(entity) ?? cooperativeResource()
		return {
			...baseResource,
			resolveAttachment: (decision, ctx) => {
				if (decision === 'P') {
					const pledges = issuedWirePledges(network, strands, signerFor, entity, ctx.record as unknown as VoterEvidence)
					if (pledges.length > 0) {
						return { kind: 'taleus-pledge', pledges }
					}
				}
				return baseResource.resolveAttachment?.(decision, ctx)
			},
		}
	}
}

/**
 * The real entity's {@link TallyStore}: one shared {@link RealStrand} per tally (seeded from the network's setup
 * balances), a per-run contradiction map, and the real finalize path. `record()` reads the strand's settled
 * balance back (so discovery projection is unchanged), `book()` finalizes each committed hop from the served voter
 * record, and `project()` is byte-identical to `ledger.ts`'s private `projectRecord`.
 */
function buildRealStore(network: Network, strands: RealStrand[], signerFor: (entity: number) => EdgeSigner): TallyStore {
	// ONE contradiction-detection map per store (per run), keyed by the per-(lift, tally) liftId — unique per lift,
	// so a later lift over the same tally gets a fresh key (no false contradiction, no false idempotency).
	const seenDecisions = new Map<string, 'commit' | 'void'>()

	const record = (tally: number): BalanceState => {
		const strand = strands[tally]
		if (!strand) {
			throw new Error(`RealStore: no strand for tally ${tally}`)
		}
		const { stockCreditLimit, foilCreditLimit } = network.tallies[tally]
		return { balance: Number(strand.settledBalance()), stockCreditLimit, foilCreditLimit }
	}

	const book = async (
		_network: Network,
		route: number[],
		tallyPath: number[],
		amount: number,
		committed: (entity: number) => boolean,
		settlement?: BookSettlement,
	): Promise<number[]> => {
		if (!settlement) {
			throw new Error('RealStore.book: a committed real lift must carry its served settlement record')
		}
		const evidence = settlement.servedRecord as VoterEvidence
		const booked: number[] = []
		for (let i = 0; i < tallyPath.length; i++) {
			const tally = tallyPath[i]
			const payer = route[i]
			const payee = route[i + 1]
			// Per-hop both-committed gate: book a hop only when both its parties reached commit. In this cooperative
			// tier every member commits, so no hop is skipped; the gate is what lets 9.43 book a partial route without
			// moving a tally whose two parties disagree.
			if (!committed(payer) || !committed(payee)) {
				continue
			}
			const t = network.tallies[tally]
			if (t.stock !== payer && t.foil !== payer) {
				throw new Error(`RealStore.book: hop ${i} payer ${payer} is not an endpoint of tally ${tally}`)
			}
			const owned: OwnedEdge = {
				liftId: liftIdFor(settlement.sessionCode, tally),
				linkId: linkIdForTally(tally),
				strand: strands[tally],
				issuer: issuerFor(t, payer),
				units: BigInt(amount),
				date: EDGE_DATE,
				expiry: EDGE_EXPIRY,
			}
			// Pledge locally (the cooperative path pre-pledges, so applyResolution's deadbeat fold is a no-op), then
			// finalize onto the SHARED strand from the voter-signed record. finalize moves settledBalance by the signed
			// delta exactly as the fast store's applyLiftToBalance moves its balance.
			await strands[tally].pledge(buildPledgeRow(owned, signerFor(payer)))
			const resolved = await applyResolution(
				{
					sessionCode: settlement.sessionCode,
					transactionCode: settlement.transactionCode,
					edges: evidence.payload.edges,
					decision: 'commit',
					evidence,
				},
				[owned],
				seenDecisions,
				POLICY,
				silentLog,
			)
			const applied = resolved.edges[0]?.applied
			if (applied !== 'finalized') {
				throw new Error(
					`RealStore.book: tally ${tally} did not finalize (applied=${String(applied)}; ${resolved.edges[0]?.error ?? 'no detail'})`,
				)
			}
			// Defence-in-depth, mirroring the fast store (`ledger.ts`): the RealStrand itself carries no credit-limit
			// guard (kept pure for taleus-core parity), so correctness of the bound relies on discovery admitting only
			// feasible lifts. While both entities run in parity this is pinned by the fast store's own check; once the
			// real entity runs ALONE (the deferred sweep selection), this is the only thing that catches a sign/
			// direction regression moving a settled balance past a bound. Cheap (one settled read already taken).
			const after = record(tally)
			if (after.balance < -after.foilCreditLimit || after.balance > after.stockCreditLimit) {
				throw new Error(
					`RealStore.book: tally ${tally} balance ${after.balance} out of bounds [${-after.foilCreditLimit}, ${after.stockCreditLimit}] after hop ${i}`,
				)
			}
			booked.push(tally)
		}
		return booked
	}

	const project = (_network: Network, tally: number): Record<string, LiftTerms> => {
		const rec = record(tally)
		// Byte-identical to ledger.ts's private `projectRecord`: the finiteCap-mapped directed terms discovery reads.
		return { [LIFT_CODE]: { capFwd: finiteCap(capStockToFoil(rec)), capBack: finiteCap(capFoilToStock(rec)), amount: 0 } }
	}

	return { record, book, project }
}

/**
 * The consensus ports for the real entity: the deterministic signer/verifier plus the composed, ALWAYS-installed
 * `resourceFor` (which carries each node's issued-edge pledges), and the optional voter-model / fault ports
 * adapted from entity-id to node-name keys (mirroring `fast-entity.ts`).
 */
function realConsensusPorts(consensus: ConsensusConfig, resourceForEntity: (entity: number) => TrxParticipantResource<LiftTerms, unknown>): ConsensusPorts {
	const { scorePlanFor, nomineesFor, selfVotesFor, refuseRelayFor, silentAfterPromiseFor } = consensus
	return {
		signerFor: signerForSeed(consensus.identitySeed),
		verifier: simVerifier,
		resourceFor: (name: string) => resourceForEntity(entityId(name)),
		...(scorePlanFor ? { scorePlanFor: (name: string) => scorePlanFor(entityId(name)) } : {}),
		...(nomineesFor ? { nomineesFor: (name: string) => nomineesFor(entityId(name)) } : {}),
		...(selfVotesFor ? { selfVotes: (name: string) => selfVotesFor(entityId(name)) } : {}),
		...(refuseRelayFor ? { refuseRelay: (name: string) => refuseRelayFor(entityId(name)) } : {}),
		...(silentAfterPromiseFor ? { silentAfterPromise: (name: string) => silentAfterPromiseFor(entityId(name)) } : {}),
	}
}

/**
 * The capability set the real entity can honestly answer: the fast entity's set PLUS `bad-actors` (hostile
 * resource ports), `deadbeat` (promise-then-silent recovery), and `voter-nomination` (nominated / non-default
 * voter policy). It does NOT (yet) declare `trading` (the long-run balance model, backlog).
 */
const CAPABILITIES = new Set<EntityCapability>([
	'route-existence',
	'capacity',
	'discovery-reach',
	'discovery-cost',
	'consensus-commit',
	'network-conditions',
	'bad-actors',
	'deadbeat',
	'voter-nomination',
])

/**
 * The real (`taleus-core`-backed) entity. `instantiate` builds one shared {@link RealStrand} per tally at setup
 * (reading the whole-graph balances), the deterministic pledge signers, the composed pledge-carrying resource,
 * the real tally store, and the edge-building mint payload.
 */
export const realEntity: SimEntity = {
	name: 'real',
	capabilities: CAPABILITIES,
	instantiate(setup: EntitySetup): EntityPopulation {
		const network: Network = setup.network
		const consensus = setup.consensus
		// ONE shared RealStrand per tally index — both the stock-side and foil-side owned edges reference this SAME
		// object (the one-shared-record property this tier rests on). Seeded from the tally's setup balance so the
		// strand's settledBalance tracks the fast store's balance byte-for-byte after the same hops.
		const strands = network.tallies.map((tally, t) => new RealStrand(`cid-${linkIdForTally(t)}`, linkIdForTally(t), BigInt(tally.balance)))
		const signerFor = makePledgeSigners(consensus?.identitySeed ?? 0)
		return {
			hooks: consensusHooks(consensus),
			consensusPorts: consensus
				? realConsensusPorts(consensus, composeResourceFor(network, strands, signerFor, consensus.resourceFor))
				: undefined,
			store: buildRealStore(network, strands, signerFor),
			buildPayload: buildEdges,
		}
	},
}
