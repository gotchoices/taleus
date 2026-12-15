import { ed25519 } from '@noble/curves/ed25519.js'
import { bytesToBase64url } from '../../base64url.js'
import type { Signer, Verifier } from '../../crypto.js'
import { VirtualClock } from '../../testing/clock.js'
import { generate } from '../../session-code.js'
import { DEFAULT_CONSENSUS_METHOD, type MemberType } from '../../discovery/types.js'
import type { TrxLink } from '../../consensus/types.js'
import type { TrxParticipantResource } from '../../consensus/resource.js'
import { proofFactPreimage, type LiftRef, type ProofFact } from '../../ruleset/chit-proof.js'
import type { KeyClass, SignedFact } from '../../ruleset/facts.js'
import { payeeDecidesRuleSet } from '../../ruleset/catalog.js'
import { cidOf } from '../../ruleset/encode.js'
import { catalogResolver } from '../../ruleset/resolver.js'
import { alarms, tallyValue } from '../../ruleset/evaluator.js'
import type { Driver } from '../driver.js'
import { MapDriverRegistry } from '../registry.js'
import { MemorySettlementStore } from '../store.js'
import { SettlementNode } from '../node.js'
import { payeeDecidesDriver } from './payee-decides.js'

/**
 * The CONCRETE `payeeDecidesDriver` over the real {@link SettlementNode} machinery — the acceptance
 * proof the ticket (13.8611) demanded for the first production settlement driver. The reference driver
 * in `settlement.e2e.test.ts` proves the node; these prove the driver's own policy: the commit/void
 * decision, the documented silent-payee stall (no autonomous cancel in base A), and — the path nothing
 * else exercises — the recovery `reverse(e)` a giver signs when the payee provably double-signed the
 * vote pair.
 *
 * Everything is real: real ed25519 keys and signatures, real session codes, the real evaluator
 * read-outs, the production ingest/merge/advance/release machinery, one shared {@link VirtualClock}.
 * The crypto/keyring/liftRef/signFact fixtures are LIFTED from `settlement.e2e.test.ts` (not exported
 * there); the duplication is test-fixture only, the path the ticket sanctions.
 */

/* ── fixtures (lifted from settlement.e2e.test.ts) ──────────────────────────────────────── */

const verifier: Verifier = {
	verify: (publicKey, digest, signature) => {
		try {
			return ed25519.verify(signature, digest, publicKey)
		} catch {
			return false
		}
	},
}

function makeSigner(): Signer {
	const { secretKey, publicKey } = ed25519.keygen()
	return { publicKey, sign: (digest) => ed25519.sign(digest, secretKey) }
}

interface Ring {
	key: (label: string) => string
	high: (label: string) => string
	signerFor: (label: string, keyClass: KeyClass) => Signer
}

function keyring(members: { id: string; high?: boolean }[]): Ring {
	const reg = new Map<string, { routine: Signer; high?: Signer }>()
	for (const m of members) {
		reg.set(m.id, { routine: makeSigner(), high: m.high ? makeSigner() : undefined })
	}
	const signerFor = (label: string, keyClass: KeyClass): Signer => {
		const entry = reg.get(label)
		const signer = entry ? (keyClass === 'high' ? entry.high : entry.routine) : undefined
		if (!signer) {
			throw new Error(`fixture: no ${keyClass} key for ${label}`)
		}
		return signer
	}
	return {
		key: (label) => bytesToBase64url(signerFor(label, 'routine').publicKey),
		high: (label) => bytesToBase64url(signerFor(label, 'high').publicKey),
		signerFor,
	}
}

interface MemberSpec {
	id: string
	types?: MemberType[]
}
interface LinkSpec {
	nonce: string
	from: string
	to: string
}

const pdCid = cidOf(payeeDecidesRuleSet)

function liftRefFor(ring: Ring, members: MemberSpec[], links: LinkSpec[], overrides: Partial<LiftRef> = {}): LiftRef {
	const linkMap: Record<string, TrxLink<unknown>> = {}
	for (const link of links) {
		linkMap[link.nonce] = { source: ring.key(link.from), target: ring.key(link.to), intents: {} }
	}
	return {
		transactionCode: 'tx-1',
		sessionCode: 'sc-1',
		topology: {
			members: members.map((m) => ({ types: m.types ?? ['P'], address: { key: ring.key(m.id) } })),
			links: linkMap,
		},
		method: DEFAULT_CONSENSUS_METHOD,
		ruleSet: pdCid,
		ruleSetValues: {},
		linksRoot: '',
		...overrides,
	}
}

async function signFact(ring: Ring, liftRef: LiftRef, label: string, fact: Omit<SignedFact, 'signer'>): Promise<ProofFact> {
	const full: SignedFact = { ...fact, signer: ring.key(label) }
	const sig = bytesToBase64url(await ring.signerFor(label, full.key).sign(proofFactPreimage(liftRef, full)))
	return { fact: full, sig }
}

const TTL_MS = 600_000
function liveCodes(clock: VirtualClock, ttlMs: number = TTL_MS): { transactionCode: string; sessionCode: string } {
	return {
		transactionCode: generate(ttlMs, { now: clock.now() }),
		sessionCode: generate(ttlMs, { now: clock.now() }),
	}
}

const LATENCY_MS = 100

interface NodeSpec {
	driver?: Driver<unknown, unknown>
	/** The host's commit vote gate — `false` → the node signs NC (void); default omitted → true. */
	shouldCommit?: boolean
}

interface NetNode {
	label: string
	key: string
	node: SettlementNode<unknown, unknown>
	store: MemorySettlementStore
	releases: { tally: string; success: boolean }[]
	signed: string[]
}

interface Net {
	clock: VirtualClock
	nodes: Map<string, NetNode>
}

/** A clocked peers-map network (the e2e harness, trimmed): fire-and-forget pushes on one shared clock. */
function buildNet(ring: Ring, liftRef: LiftRef, labels: string[], specs: Record<string, NodeSpec> = {}): Net {
	const clock = new VirtualClock()
	const peers = new Map<string, SettlementNode<unknown, unknown>>()
	const nodes = new Map<string, NetNode>()
	for (const label of labels) {
		const spec = specs[label] ?? {}
		const key = ring.key(label)
		const self = { key }
		const store = new MemorySettlementStore()
		const releases: { tally: string; success: boolean }[] = []
		const signed: string[] = []
		const registry = new MapDriverRegistry<unknown, unknown>()
		if (spec.driver) {
			registry.register(liftRef.ruleSet, spec.driver)
		}
		const resource: TrxParticipantResource<unknown, unknown> = {
			promise: () => {},
			release: (ctx) => {
				const tally = ctx.outLinks[0]?.nonce ?? ctx.inLinks[0]?.nonce ?? '?'
				releases.push({ tally, success: ctx.success })
			},
			...(spec.shouldCommit !== undefined ? { shouldCommit: () => spec.shouldCommit! } : {}),
		}
		const node = new SettlementNode<unknown, unknown>({
			self,
			signer: {
				sign: async (ref, fact, keyClass) => {
					let signer: Signer
					try {
						signer = ring.signerFor(label, keyClass)
					} catch {
						return undefined
					}
					return { fact, sig: bytesToBase64url(await signer.sign(proofFactPreimage(ref, fact))) }
				},
			},
			verifier,
			store,
			updateFacts: (delivery, to) => {
				const peer = peers.get(to.key)
				if (peer) {
					clock.setTimer(() => {
						void peer.ingest(delivery, self).then(
							() => {},
							() => {},
						)
					}, LATENCY_MS)
				}
				return Promise.resolve()
			},
			clock,
			registry,
			resolver: catalogResolver(),
			resource,
			trace: (event) => {
				if (event.type === 'fact-signed') {
					signed.push(event.kind)
				}
			},
		})
		peers.set(key, node)
		nodes.set(label, { label, key, node, store, releases, signed })
	}
	return { clock, nodes }
}

/** A driver that signs nothing and arms nothing — a node that only relays, merges and releases. */
const silentDriver: Driver<unknown, unknown> = { advance: () => [], timers: () => [] }

const sortedReleases = (node: NetNode): { tally: string; success: boolean }[] =>
	[...node.releases].sort((a, b) => (a.tally < b.tally ? -1 : a.tally > b.tally ? 1 : 0))

const factsJson = async (node: NetNode, tx: string): Promise<string> => JSON.stringify(await node.store.getFacts(tx))

/* ── the 3-party linear lift: A ──n0──▶ B ──n1──▶ C (payee = C, the sole voter) ─────────── */

const ring3 = keyring([{ id: 'A' }, { id: 'B' }, { id: 'C', high: true }])
const linearMembers: MemberSpec[] = [{ id: 'A' }, { id: 'B' }, { id: 'C', types: ['P', 'V'] }]
const linearLinks: LinkSpec[] = [
	{ nonce: 'n0', from: 'A', to: 'B' },
	{ nonce: 'n1', from: 'B', to: 'C' },
]

describe('payeeDecidesDriver — commit happy path (default policy)', () => {
	it('every participant promises, the payee commits once all promised, every tally moves', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('commit')
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: true }])
		expect(sortedReleases(b)).toEqual([
			{ tally: 'n0', success: true },
			{ tally: 'n1', success: true },
		])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: true }])
		// 3 promises + the payee's single commit converge byte-identically; no stray vote.void.
		expect(await a.store.getFacts(tx)).toHaveLength(4)
		expect(await factsJson(b, tx)).toBe(await factsJson(a, tx))
		expect(c.signed).toContain('vote.commit')
		expect(c.signed).not.toContain('vote.void')
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('payeeDecidesDriver — void happy path (injected payeeVote: () => void)', () => {
	it('the payee votes void; every tally releases failure, no release conflict', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver({ payeeVote: () => 'void' }) },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBe('void')
		}
		expect(sortedReleases(a)).toEqual([{ tally: 'n0', success: false }])
		expect(sortedReleases(c)).toEqual([{ tally: 'n1', success: false }])
		expect(await a.store.getReleaseDecision(tx, 'n0')).toBe('none')
		expect(c.signed).toContain('vote.void')
		expect(c.signed).not.toContain('vote.commit')
		expect(net.clock.pendingTimers).toBe(0)
	})
})

describe('payeeDecidesDriver — the silent-payee stall (the documented base-A flaw)', () => {
	it('with the payee commit gate vetoing, all promise but nothing resolves and no void is ever signed', async () => {
		// shouldCommit:false vetoes the payee's vote.commit — indistinguishable on the record from a
		// withholding payee. The default policy NEVER escalates to void, so the lift stalls forever.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver(), shouldCommit: false },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })

		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()

		const [a, b, c] = ['A', 'B', 'C'].map((l) => net.nodes.get(l)!)
		// All three promises diffused, but the vote never lands: the lift is undecided forever.
		expect(await a.store.getFacts(tx)).toHaveLength(3)
		for (const n of [a, b, c]) {
			expect(await n.node.outcome(tx)).toBeNull()
			expect(n.releases).toEqual([])
			expect(n.signed).not.toContain('vote.void')
			expect(n.signed).not.toContain('vote.commit')
		}
	})
})

describe('payeeDecidesDriver — recovery reverse(e) on a payee that equivocated', () => {
	it('a giver holding the double-vote proof signs reverse; the reversed tally reads none, the other moves', async () => {
		// Seed a fact set where the payee C signed BOTH vote.commit and vote.void (equivocation) on top
		// of every promise, then ingest it into A (giver of n0). A's driver must sign reverse(n0).
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A'], {
			A: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!

		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.void', key: 'routine' }),
		]
		await a.node.ingest({ liftRef, facts: seeded })
		await net.clock.runUntilIdle()

		// A gives on n0, so it signs reverse(n0); it does NOT sign reverse(n1) (B is that tally's giver).
		expect(a.signed.filter((k) => k === 'reverse')).toHaveLength(1)
		const facts = (await a.store.getFacts(tx)).map((pf) => pf.fact)
		const reverses = facts.filter((f) => f.kind === 'reverse')
		expect(reverses).toHaveLength(1)
		expect(reverses[0]).toMatchObject({ kind: 'reverse', signer: ring3.key('A'), tally: 'n0' })

		const ctx = (await a.node.liftContext(tx))!
		// The reversed tally reads none; the un-reversed one still takes the (equivocated) commit value.
		expect(tallyValue(ctx, 'n0').effect).toBe('none')
		expect(tallyValue(ctx, 'n0').ruleIndex).toBe(0) // the present(reverse(e)) rule — reverse outranks
		expect(tallyValue(ctx, 'n1').effect).toBe('moves')
		expect(tallyValue(ctx, 'n1').ruleIndex).toBe(1) // the else → lift-outcome rule
		// The alarm names the payee as the double-signer.
		const doubleAlarm = alarms(ctx).find((al) => al.kind === 'double-signer')
		expect(doubleAlarm?.signers).toEqual([ring3.key('C')])
	})

	it('reverse(e) is idempotent — a second advance over the same set re-proposes nothing', async () => {
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A'], {
			A: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const a = net.nodes.get('A')!
		const seeded: ProofFact[] = [
			await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'B', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'promise', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.commit', key: 'routine' }),
			await signFact(ring3, liftRef, 'C', { kind: 'vote.void', key: 'routine' }),
		]
		await a.node.ingest({ liftRef, facts: seeded })
		await net.clock.runUntilIdle()
		const after = await factsJson(a, tx)
		// Re-run advance directly: a held reverse is never re-signed (already-held skip + authorisations gate).
		await a.node.advance(tx)
		await net.clock.runUntilIdle()
		expect(a.signed.filter((k) => k === 'reverse')).toHaveLength(1)
		expect(await factsJson(a, tx)).toBe(after)
	})
})

describe('payeeDecidesDriver — order-independence of the settled set', () => {
	it('feeding the settled commit fact set in every permutation yields a byte-identical store and the same releases', async () => {
		// Settle the happy path once to capture the real merged set.
		const net = buildNet(ring3, liftRefFor(ring3, linearMembers, linearLinks), ['A', 'B', 'C'], {
			A: { driver: payeeDecidesDriver() },
			B: { driver: payeeDecidesDriver() },
			C: { driver: payeeDecidesDriver() },
		})
		const liftRef = liftRefFor(ring3, linearMembers, linearLinks, liveCodes(net.clock))
		const tx = liftRef.transactionCode
		const promiseA = await signFact(ring3, liftRef, 'A', { kind: 'promise', key: 'routine' })
		await net.nodes.get('A')!.node.ingest({ liftRef, facts: [promiseA] })
		await net.clock.runUntilIdle()
		const finalFacts = [...(await net.nodes.get('B')!.store.getFacts(tx))]
		expect(finalFacts).toHaveLength(4)

		const permutations = <T>(items: readonly T[]): T[][] => {
			if (items.length <= 1) {
				return [items.slice()]
			}
			const out: T[][] = []
			items.forEach((item, i) => {
				for (const rest of permutations([...items.slice(0, i), ...items.slice(i + 1)])) {
					out.push([item, ...rest])
				}
			})
			return out
		}

		let reference: string | undefined
		for (const order of permutations(finalFacts)) {
			// A fresh, silent-driver B merges the settled set; its outcome and releases are pure fact-set reads.
			const fresh = buildNet(ring3, liftRef, ['B'], { B: { driver: silentDriver } })
			const b = fresh.nodes.get('B')!
			for (const pf of order) {
				await b.node.ingest({ liftRef, facts: [pf] })
			}
			expect(await b.node.outcome(tx)).toBe('commit')
			expect(sortedReleases(b)).toEqual([
				{ tally: 'n0', success: true },
				{ tally: 'n1', success: true },
			])
			const bytes = await factsJson(b, tx)
			reference ??= bytes
			expect(bytes).toBe(reference)
		}
	})
})
