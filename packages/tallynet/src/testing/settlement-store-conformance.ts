/**
 * The conformance suite every {@link SettlementStore} must pass — the store contract the settlement node
 * relies on, as runnable checks. The engine implements the store over its own persistence; this suite is
 * how it proves that implementation honours every behaviour the store's TSDoc states
 * (`../settlement/store.ts`): DAG-CBOR-equal round trips, facts read back in saved order, a fact row key
 * at least as fine as `factId|key`, last-writer-wins peer deliveries, first-writer-wins release
 * decisions, `listLifts` that never filters finished lifts, and all of it surviving a restart. It makes
 * one call at a time, so the TSDoc's rules for overlapping calls are the implementation's to honour unchecked.
 *
 * Runner-neutral by construction: it returns `{ name, run }` pairs (`for (const c of checks) it(c.name,
 * c.run)` in jest/vitest/mocha, a plain loop anywhere else) and a failing check throws an `Error` naming
 * itself. Equality is canonical DAG-CBOR byte equality — map key order inside a returned object is
 * free, array order is not, and an `undefined`-valued field fails with its path.
 *
 * Fixtures are literal values with fake base64url keys and signatures: the store never verifies, and
 * this shipped module must not depend on a signature library. Every fixture is built fresh per use, so
 * a store that aliases or mutates what it is handed cannot leak into another check's expectations.
 */

import { canonicalEncode, type DigestValue } from '../digest.js'
import { factId, type SignedFact } from '../ruleset/facts.js'
import { confirmationOf } from '../ruleset/confirmation.js'
import type { LiftRef, ProofFact } from '../ruleset/chit-proof.js'
import type { FactDelivery } from '../settlement/node.js'
import { mergeProofFacts, type ReleaseEffect, type SettlementStore } from '../settlement/store.js'

/** One named conformance check. `run` resolves on pass and throws an `Error` naming the check on failure. */
export interface StoreConformanceCheck {
	readonly name: string
	readonly run: () => Promise<void>
}

/** `S` is the engine's own store type, so `reopen` can reach its backing handle without a cast. */
export interface SettlementStoreConformanceOptions<S extends SettlementStore = SettlementStore> {
	/** A NEW store instance over the same backing data as `store` (a restart). Omit → restart checks are not returned. */
	reopen?: (store: S) => SettlementStore | Promise<SettlementStore>
}

/**
 * The conformance checks for a {@link SettlementStore} implementation. `makeStore` must return a fresh,
 * **empty** store; each check calls it once (cleanup between checks is the caller's). Check names are
 * stable and grouped by prefix: `lift core:`, `facts:`, `peer delivery:`, `release:`, `listLifts:`,
 * and — only when `options.reopen` is given — `restart:`.
 */
export function settlementStoreConformance<S extends SettlementStore>(
	makeStore: () => S | Promise<S>,
	options: SettlementStoreConformanceOptions<S> = {},
): readonly StoreConformanceCheck[] {
	const { reopen } = options
	const specs: readonly CheckSpec<S>[] = [...liftCoreChecks, ...factChecks, ...peerDeliveryChecks, ...releaseChecks, ...listLiftsChecks, ...(reopen ? restartChecks(reopen) : [])]
	return specs.map((spec) => bindCheck(spec, makeStore))
}

/* ── check plumbing ─────────────────────────────────────────────────────────────────────── */

type Reopen<S extends SettlementStore> = NonNullable<SettlementStoreConformanceOptions<S>['reopen']>

interface CheckSpec<S extends SettlementStore = SettlementStore> {
	readonly name: string
	readonly body: (store: S) => Promise<void>
}

/** Bind a spec to a fresh store, prefixing any failure (the store's own throws included) with the check's name. */
function bindCheck<S extends SettlementStore>(spec: CheckSpec<S>, makeStore: () => S | Promise<S>): StoreConformanceCheck {
	return {
		name: spec.name,
		run: async () => {
			try {
				await spec.body(await makeStore())
			} catch (error) {
				throw new Error(`${spec.name}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
			}
		},
	}
}

/* ── assertions ─────────────────────────────────────────────────────────────────────────── */

function fail(message: string): never {
	throw new Error(message)
}

/** Assert `actual` canonically encodes to the same DAG-CBOR bytes as `expected`. */
function expectSame(what: string, actual: unknown, expected: unknown): void {
	if (actual === undefined) {
		fail(`${what} read undefined; expected ${preview(expected)}`)
	}
	const actualBytes = encodeReturned(what, actual)
	if (!bytesEqual(actualBytes, canonicalEncode(expected as DigestValue))) {
		fail(`${what} differs from what was saved${lengthNote(actual, expected)}: got ${preview(actual)}, expected ${preview(expected)}`)
	}
}

/** For two arrays of different lengths, the counts — the usual sign of rows collapsed or duplicated by a row key. */
function lengthNote(actual: unknown, expected: unknown): string {
	return Array.isArray(actual) && Array.isArray(expected) && actual.length !== expected.length
		? ` (${actual.length} entries, expected ${expected.length})`
		: ''
}

function expectAbsent(what: string, actual: unknown): void {
	if (actual !== undefined) {
		fail(`${what} should read undefined, got ${preview(actual)}`)
	}
}

function expectEffect(what: string, actual: ReleaseEffect | undefined, expected: ReleaseEffect | undefined): void {
	if (actual !== expected) {
		fail(`${what} read ${String(actual)}, expected ${String(expected)}`)
	}
}

/** Encode a value the store returned; an unencodable one (an `undefined` field, a class instance) fails with its path. */
function encodeReturned(what: string, actual: unknown): Uint8Array {
	try {
		return canonicalEncode(actual as DigestValue)
	} catch (error) {
		const detail = error instanceof Error ? error.message : String(error)
		throw new Error(`${what} is not DAG-CBOR-encodable (${detail}) — a stored value must come back as plain data, with optional fields omitted, never set to undefined`, { cause: error })
	}
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
	if (a.length !== b.length) {
		return false
	}
	for (let index = 0; index < a.length; index++) {
		if (a[index] !== b[index]) {
			return false
		}
	}
	return true
}

function preview(value: unknown): string {
	const text = JSON.stringify(value) ?? String(value)
	return text.length > 240 ? `${text.slice(0, 240)}…` : text
}

/* ── fixtures ───────────────────────────────────────────────────────────────────────────── */

const ALICE = 'alice-routine-key_A1'
const BOB = 'bob-routine-key_B2'
const CAROL = 'carol-routine-key_C3'
const BOB_HIGH = 'bob-high-key_hk1'
const TX_A = 'tx-alpha_0001'
const TX_B = 'tx-beta_0002'
const TALLY_0 = 'tally-nonce_n0'
const TALLY_1 = 'tally-nonce_n1'
const TALLY_2 = 'tally-nonce_n2'
const PEER_1 = BOB
const PEER_2 = CAROL

/**
 * A lift core rich enough to catch a lossy column mapping: members with and without a `physical`
 * address, nested link-intent terms, and every `ParamValue` shape in `ruleSetValues`.
 */
function liftA(): LiftRef {
	return {
		transactionCode: TX_A,
		sessionCode: 'session-alpha_01',
		topology: {
			members: [
				{ types: ['P'], address: { key: ALICE }, physical: '/dns4/alice.example/tcp/4001' },
				{ types: ['P', 'V'], address: { key: BOB }, dependsOn: [{ key: CAROL }] },
				{ types: ['V'], address: { key: CAROL }, physical: '/ip4/10.0.0.3/tcp/4001', noCache: true },
			],
			links: {
				[TALLY_0]: { source: ALICE, target: BOB, intents: { pay: { amount: '125.50', margin: [1, 100], bounds: { min: '0', max: '1000' } } } },
				[TALLY_1]: { source: BOB, target: CAROL, intents: { pay: { amount: '125.50' }, fx: { rate: [27, 25], via: ['USD', 'CHIP'] } } },
			},
		},
		method: { weighting: 'distinct-voter', thresholdNum: 2, thresholdDen: 3, equivocation: 'first-vote' },
		ruleSet: 'bafyrei-fake-rule-set-cid-alpha',
		ruleSetValues: {
			deadlineMs: 60000,
			quorum: [2, 3],
			allowRepair: true,
			region: 'us-west',
			voters: [BOB, CAROL],
			hopFees: [[1, 100], [3, 200]],
		},
		linksRoot: 'links-root_alpha',
	}
}

/** A sparse lift core: empty values map and empty `linksRoot` (a store must not turn `''` into a null). */
function liftB(): LiftRef {
	return {
		transactionCode: TX_B,
		sessionCode: 'session-beta_02',
		topology: {
			members: [
				{ types: ['P'], address: { key: CAROL } },
				{ types: ['P', 'V'], address: { key: ALICE } },
			],
			links: { [TALLY_0]: { source: CAROL, target: ALICE, intents: { pay: { amount: '7' } } } },
		},
		method: { weighting: 'distinct-voter', thresholdNum: 1, thresholdDen: 2 },
		ruleSet: 'bafyrei-fake-rule-set-cid-beta',
		ruleSetValues: {},
		linksRoot: '',
	}
}

/** A `ProofFact`, omitting `signerKey` when not given (the routine case), as the node writes them. */
function proofFact(fact: SignedFact, sig: string, signerKey?: string): ProofFact {
	return signerKey === undefined ? { fact, sig } : { fact, sig, signerKey }
}

/** Bob's person-signed release on `tally` — the statement a partner's `confirm` names. */
function bobReleaseHigh(tally: string): SignedFact {
	return { kind: 'release', signer: BOB, key: 'high', tally }
}

function linkZero(): SignedFact {
	return { kind: 'link', signer: ALICE, key: 'routine', tally: TALLY_0, slot: 0 }
}

/** Distinct facts using every optional field — with and without `signerKey`, `names`, tally/slot, arc, extends, confirms. */
function richFacts(): readonly ProofFact[] {
	return mergeProofFacts([
		proofFact({ kind: 'promise', signer: ALICE, key: 'routine', names: 'Alice "A" Ltd.' }, 'sig-alice-promise'),
		proofFact(linkZero(), 'sig-alice-link0'),
		proofFact({ kind: 'link', signer: BOB, key: 'routine', tally: TALLY_1, slot: 1, extends: factId(linkZero()) }, 'sig-bob-link1'),
		proofFact(confirmationOf(ALICE, TALLY_0, bobReleaseHigh(TALLY_0)), 'sig-alice-confirm'),
		proofFact(bobReleaseHigh(TALLY_0), 'sig-bob-release-high', BOB_HIGH),
		proofFact({ kind: 'secede', signer: CAROL, key: 'routine', arc: [ALICE, BOB, CAROL] }, 'sig-carol-secede'),
		proofFact({ kind: 'vote.commit', signer: CAROL, key: 'routine' }, 'sig-carol-commit'),
	], [])
}

/**
 * Facts that differ only in what a too-coarse row key drops: both faces of an equivocating signer,
 * two partners' confirmations of one statement, and one statement signed under both key classes.
 * Eight distinct `factId|key` values — all must survive.
 */
function equivocationFacts(): readonly ProofFact[] {
	return mergeProofFacts([
		proofFact({ kind: 'promise', signer: ALICE, key: 'routine' }, 'sig-alice-promise'),
		proofFact({ kind: 'refuse', signer: ALICE, key: 'routine' }, 'sig-alice-refuse'),
		proofFact({ kind: 'vote.commit', signer: CAROL, key: 'routine' }, 'sig-carol-commit'),
		proofFact({ kind: 'vote.void', signer: CAROL, key: 'routine' }, 'sig-carol-void'),
		proofFact(confirmationOf(ALICE, TALLY_0, bobReleaseHigh(TALLY_1)), 'sig-alice-confirm'),
		proofFact(confirmationOf(CAROL, TALLY_1, bobReleaseHigh(TALLY_1)), 'sig-carol-confirm'),
		proofFact({ kind: 'release', signer: BOB, key: 'routine', tally: TALLY_1 }, 'sig-bob-release-routine'),
		proofFact({ kind: 'release', signer: BOB, key: 'high', tally: TALLY_1 }, 'sig-bob-release-high', BOB_HIGH),
	], [])
}

/**
 * Three facts whose merged order puts `middle` between `first` and `last` (canonical order sorts on
 * `kind` first: `link` < `promise` < `vote.commit`), so a grown save inserts mid-array.
 */
function orderedTriple(): { first: ProofFact; middle: ProofFact; last: ProofFact } {
	return {
		first: proofFact(linkZero(), 'sig-alice-link0'),
		middle: proofFact({ kind: 'promise', signer: BOB, key: 'routine' }, 'sig-bob-promise'),
		last: proofFact({ kind: 'vote.commit', signer: CAROL, key: 'routine' }, 'sig-carol-commit'),
	}
}

function largeDelivery(): FactDelivery {
	return { liftRef: liftA(), facts: richFacts() }
}

function smallDelivery(): FactDelivery {
	return { liftRef: liftA(), facts: mergeProofFacts([proofFact({ kind: 'promise', signer: BOB, key: 'routine' }, 'sig-bob-promise')], []) }
}

function deliveryB(): FactDelivery {
	return { liftRef: liftB(), facts: equivocationFacts() }
}

const EFFECTS: readonly ReleaseEffect[] = ['moves', 'none', 'void']

/* ── checks ─────────────────────────────────────────────────────────────────────────────── */

const liftCoreChecks: readonly CheckSpec[] = [
	{
		name: 'lift core: an unsaved code reads undefined',
		body: async (store) => {
			expectAbsent(`getLiftRef(${TX_A})`, await store.getLiftRef(TX_A))
		},
	},
	{
		name: 'lift core: each saved core reads back DAG-CBOR-equal under its own transaction code',
		body: async (store) => {
			await store.saveLiftRef(liftA())
			await store.saveLiftRef(liftB())
			expectSame(`getLiftRef(${TX_A})`, await store.getLiftRef(TX_A), liftA())
			expectSame(`getLiftRef(${TX_B})`, await store.getLiftRef(TX_B), liftB())
		},
	},
]

const factChecks: readonly CheckSpec[] = [
	{
		name: 'facts: an unsaved code reads []',
		body: async (store) => {
			expectSame(`getFacts(${TX_A})`, await store.getFacts(TX_A), [])
		},
	},
	{
		name: 'facts: a saved array reads back DAG-CBOR-equal, in saved order',
		body: async (store) => {
			await store.saveFacts(TX_A, richFacts())
			expectSame(`getFacts(${TX_A})`, await store.getFacts(TX_A), richFacts())
		},
	},
	{
		name: 'facts: both faces of an equivocation, two named high keys and both key-class signings all survive',
		body: async (store) => {
			await store.saveFacts(TX_A, equivocationFacts())
			expectSame(`getFacts(${TX_A})`, await store.getFacts(TX_A), equivocationFacts())
		},
	},
	{
		name: 'facts: a grown save reads back in merged order, not insertion order',
		body: async (store) => {
			const { first, middle, last } = orderedTriple()
			const before = mergeProofFacts([first, last], [])
			const grown = mergeProofFacts(before, [middle])
			await store.saveFacts(TX_A, before)
			await store.saveFacts(TX_A, grown)
			expectSame(`getFacts(${TX_A})`, await store.getFacts(TX_A), grown)
		},
	},
	{
		name: 'facts: a repeated identical save holds each fact once',
		body: async (store) => {
			await store.saveFacts(TX_A, richFacts())
			await store.saveFacts(TX_A, richFacts())
			expectSame(`getFacts(${TX_A})`, await store.getFacts(TX_A), richFacts())
		},
	},
	{
		name: 'facts: transactions are isolated',
		body: async (store) => {
			await store.saveFacts(TX_A, richFacts())
			await store.saveFacts(TX_B, equivocationFacts())
			expectSame(`getFacts(${TX_A})`, await store.getFacts(TX_A), richFacts())
			expectSame(`getFacts(${TX_B})`, await store.getFacts(TX_B), equivocationFacts())
			expectSame('getFacts of a third, unsaved code', await store.getFacts('tx-gamma_0003'), [])
		},
	},
]

const peerDeliveryChecks: readonly CheckSpec[] = [
	{
		name: 'peer delivery: an unsaved pair reads undefined',
		body: async (store) => {
			expectAbsent(`getPeerDelivery(${TX_A}, ${PEER_1})`, await store.getPeerDelivery(TX_A, PEER_1))
		},
	},
	{
		name: 'peer delivery: a saved delivery reads back DAG-CBOR-equal, facts in saved order',
		body: async (store) => {
			await store.savePeerDelivery(TX_A, PEER_1, largeDelivery())
			expectSame(`getPeerDelivery(${TX_A}, ${PEER_1})`, await store.getPeerDelivery(TX_A, PEER_1), largeDelivery())
		},
	},
	{
		name: 'peer delivery: last writer wins, even when the later delivery is smaller',
		body: async (store) => {
			await store.savePeerDelivery(TX_A, PEER_1, largeDelivery())
			await store.savePeerDelivery(TX_A, PEER_1, smallDelivery())
			expectSame(`getPeerDelivery(${TX_A}, ${PEER_1})`, await store.getPeerDelivery(TX_A, PEER_1), smallDelivery())
		},
	},
	{
		name: 'peer delivery: keyed per (transaction, address)',
		body: async (store) => {
			await store.savePeerDelivery(TX_A, PEER_1, largeDelivery())
			await store.savePeerDelivery(TX_A, PEER_2, smallDelivery())
			await store.savePeerDelivery(TX_B, PEER_1, deliveryB())
			expectSame(`getPeerDelivery(${TX_A}, ${PEER_1})`, await store.getPeerDelivery(TX_A, PEER_1), largeDelivery())
			expectSame(`getPeerDelivery(${TX_A}, ${PEER_2})`, await store.getPeerDelivery(TX_A, PEER_2), smallDelivery())
			expectSame(`getPeerDelivery(${TX_B}, ${PEER_1})`, await store.getPeerDelivery(TX_B, PEER_1), deliveryB())
			expectAbsent(`getPeerDelivery(${TX_B}, ${PEER_2})`, await store.getPeerDelivery(TX_B, PEER_2))
		},
	},
]

const releaseChecks: readonly CheckSpec[] = [
	{
		name: 'release: an unset pair reads undefined',
		body: async (store) => {
			expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_0})`, await store.getReleaseDecision(TX_A, TALLY_0), undefined)
		},
	},
	{
		name: 'release: each effect round-trips',
		body: async (store) => {
			const tallies = [TALLY_0, TALLY_1, TALLY_2]
			for (const [index, effect] of EFFECTS.entries()) {
				await store.setReleased(TX_A, tallies[index], effect)
			}
			for (const [index, effect] of EFFECTS.entries()) {
				expectEffect(`getReleaseDecision(${TX_A}, ${tallies[index]})`, await store.getReleaseDecision(TX_A, tallies[index]), effect)
			}
		},
	},
	{
		name: 'release: first writer wins — a later, different effect never replaces the recorded one',
		body: async (store) => {
			for (const [index, effect] of EFFECTS.entries()) {
				const tally = `tally-nonce_first${index}`
				await store.setReleased(TX_A, tally, effect)
				await store.setReleased(TX_A, tally, EFFECTS[(index + 1) % EFFECTS.length])
				expectEffect(`getReleaseDecision(${TX_A}, ${tally})`, await store.getReleaseDecision(TX_A, tally), effect)
			}
		},
	},
	{
		name: 'release: keyed per (transaction, tally) — independent across tallies and across lifts sharing a tally nonce',
		body: async (store) => {
			await store.setReleased(TX_A, TALLY_0, 'moves')
			await store.setReleased(TX_A, TALLY_1, 'void')
			expectEffect(`getReleaseDecision(${TX_B}, ${TALLY_0})`, await store.getReleaseDecision(TX_B, TALLY_0), undefined)
			await store.setReleased(TX_B, TALLY_0, 'none')
			expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_0})`, await store.getReleaseDecision(TX_A, TALLY_0), 'moves')
			expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_1})`, await store.getReleaseDecision(TX_A, TALLY_1), 'void')
			expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_2})`, await store.getReleaseDecision(TX_A, TALLY_2), undefined)
			expectEffect(`getReleaseDecision(${TX_B}, ${TALLY_0})`, await store.getReleaseDecision(TX_B, TALLY_0), 'none')
		},
	},
]

const listLiftsChecks: readonly CheckSpec[] = [
	{
		name: 'listLifts: an empty store lists nothing',
		body: async (store) => {
			expectSame('listLifts()', await store.listLifts(), [])
		},
	},
	{
		name: 'listLifts: every saved lift core is listed exactly once',
		body: async (store) => {
			await store.saveLiftRef(liftA())
			await store.saveLiftRef(liftB())
			// Several fact rows and deliveries per lift: a listing joined over them must still list each code once.
			await store.saveFacts(TX_A, richFacts())
			await store.saveFacts(TX_B, equivocationFacts())
			await store.savePeerDelivery(TX_A, PEER_1, largeDelivery())
			await store.savePeerDelivery(TX_A, PEER_2, smallDelivery())
			expectSame('listLifts() (sorted)', [...(await store.listLifts())].sort(), [TX_A, TX_B].sort())
		},
	},
	{
		name: 'listLifts: a fully released lift is still listed — finished is the node\'s call, not the store\'s',
		body: async (store) => {
			await store.saveLiftRef(liftA())
			await store.saveFacts(TX_A, richFacts())
			await store.setReleased(TX_A, TALLY_0, 'moves')
			await store.setReleased(TX_A, TALLY_1, 'moves')
			expectSame('listLifts()', await store.listLifts(), [TX_A])
		},
	},
]

function restartChecks<S extends SettlementStore>(reopen: Reopen<S>): readonly CheckSpec<S>[] {
	return [
		{
			name: 'restart: everything written reads back unchanged through a reopened store',
			body: async (store) => {
				await writeOneOfEverything(store)
				await expectOneOfEverything(await reopen(store))
			},
		},
		{
			name: 'restart: first writer still wins against a write through the reopened store',
			body: async (store) => {
				await store.setReleased(TX_A, TALLY_0, 'moves')
				const reopened = await reopen(store)
				await reopened.setReleased(TX_A, TALLY_0, 'void')
				expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_0}) after reopen`, await reopened.getReleaseDecision(TX_A, TALLY_0), 'moves')
			},
		},
	]
}

async function writeOneOfEverything(store: SettlementStore): Promise<void> {
	await store.saveLiftRef(liftA())
	await store.saveFacts(TX_A, equivocationFacts())
	await store.savePeerDelivery(TX_A, PEER_1, largeDelivery())
	await store.setReleased(TX_A, TALLY_0, 'moves')
	await store.setReleased(TX_A, TALLY_1, 'none')
}

async function expectOneOfEverything(store: SettlementStore): Promise<void> {
	expectSame(`getLiftRef(${TX_A}) after reopen`, await store.getLiftRef(TX_A), liftA())
	expectSame(`getFacts(${TX_A}) after reopen`, await store.getFacts(TX_A), equivocationFacts())
	expectSame(`getPeerDelivery(${TX_A}, ${PEER_1}) after reopen`, await store.getPeerDelivery(TX_A, PEER_1), largeDelivery())
	expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_0}) after reopen`, await store.getReleaseDecision(TX_A, TALLY_0), 'moves')
	expectEffect(`getReleaseDecision(${TX_A}, ${TALLY_1}) after reopen`, await store.getReleaseDecision(TX_A, TALLY_1), 'none')
	expectSame('listLifts() after reopen', await store.listLifts(), [TX_A])
}
