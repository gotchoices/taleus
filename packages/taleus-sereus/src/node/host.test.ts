/**
 * Two parties on one machine, each a node kept in its own folder -- what two CLI profiles are --
 * listening on loopback so no relay is needed. A tally forms between them, and a party stopped
 * and started again from its folder alone comes back as the same party holding the same tally.
 */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CadreNode, StrandInstance } from '@serfab/cadre-core'
import type { Result } from 'taleus-model'
import { slotDocumentCache } from 'taleus-model/contracts'
import { createEngineModel, type EngineModel } from 'taleus-model/engine'
import { offline, testContract } from 'taleus-model/testing'

import { taleusSApp } from '../sapp.js'
import { cadreStoreProvider } from '../store.js'
import { fileSlot, loopbackListenAddress, openParty, partyDirs, startPartyNode, stopPartyNode, type PartyDirs } from './index.js'

const LIFECYCLE_MS = 180_000
const CONVERGE_MS = 90_000
const SAPP = taleusSApp()
const CONTRACT = await testContract()
const USD = { denom: 'iso4217:USD', divisor: 100 }
const usd = (units: number) => ({ units, ...USD })

function must<T>(result: Result<T>): T {
	if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`)
	return result.value
}

async function waitUntil(description: string, check: () => Promise<boolean>, timeoutMs = CONVERGE_MS): Promise<void> {
	const deadline = Date.now() + timeoutMs
	while (Date.now() < deadline) {
		if (await check()) return
		await new Promise(resolve => setTimeout(resolve, 500))
	}
	throw new Error(`timed out waiting until ${description}`)
}

interface Party {
	dirs: PartyDirs
	node: CadreNode
	engine: EngineModel
}

/**
 * A party's node from its folder, and the engine over it, as a CLI starts one. `storeNode` lets a
 * test hand the store a wrapper around the node while `party.node` stays the real one, so teardown
 * still runs through `stopPartyNode` on the node whose stores it must close.
 */
async function startParty(dirs: PartyDirs, options: { holdsContract?: boolean; storeNode?: (node: CadreNode) => CadreNode } = {}): Promise<Party> {
	const { config } = await openParty(dirs)
	const node = await startPartyNode({ dirs, config, sAppId: SAPP.id, listen: [await loopbackListenAddress(dirs, config)] })
	const engine = await createEngineModel({
		store: cadreStoreProvider({ node: options.storeNode ? options.storeNode(node) : node, sApp: SAPP, disclosure: { purpose: 'tally' } }),
		storage: { state: fileSlot(dirs, 'session'), identity: fileSlot(dirs, 'identity') },
		documents: options.holdsContract ? CONTRACT.cache() : slotDocumentCache(cid => fileSlot(dirs, 'document', cid)),
		fetch: options.holdsContract ? offline : CONTRACT.publisher,
		acceptOffers: !options.holdsContract,
	})
	return { dirs, node, engine }
}

/**
 * Stop a party as production does (`apps/cli/src/party.ts`): the engine first -- which quiesces the
 * store provider, draining any in-flight attach -- then the node through `stopPartyNode`, which
 * closes the block stores and gives the node its settle window before its folder may be reused or
 * removed. No retry or delay around the eventual `rm`; the draining is what makes it safe.
 */
async function stopParty(party: Party): Promise<void> {
	await party.engine.stop()
	await stopPartyNode(party.node)
}

/** Jan invites, Sam accepts, and the tally opens on both sides. */
async function formTally(jan: Party, sam: Party): Promise<void> {
	must(await jan.engine.model.party.createIdentity())
	must(await jan.engine.model.party.setDisplayName('Jan'))
	must(await sam.engine.model.party.createIdentity())
	must(await sam.engine.model.party.setDisplayName('Sam'))
	const invitation = must(await jan.engine.model.invitations.createInvitation({
		unit: USD,
		creditLimit: usd(50000),
		noticeDays: 30,
		agreementId: CONTRACT.cid,
		goodForDays: 7,
	}))
	must(await sam.engine.model.invitations.respondToInvitation(invitation.token, 'accept', { disclose: {}, creditLimit: usd(0), noticeDays: 30 }))
	await waitUntil('the tally opens on both sides', async () => {
		const mine = await jan.engine.model.tallies.listTallies()
		const theirs = await sam.engine.model.tallies.listTallies()
		return mine.ok && theirs.ok && mine.value[0]?.state === 'Open' && theirs.value[0]?.state === 'Open'
	})
}

/**
 * `node` with its `addStrand` held until `gate` resolves, counting calls in (`entered`) and settled
 * (`settled`). Lets a test make a restart's re-attach provably in flight at teardown with no
 * production seam: the provider's attach blocks inside `addStrand`. Once the gate opens the attach
 * runs for real and is driven to writable here, so the provider's own first-sync wait never starts
 * and the whole disk phase is the one `stop` must drain.
 */
function withGatedAddStrand(node: CadreNode, gate: Promise<void>, counters: { entered: number; settled: number }): CadreNode {
	return new Proxy(node, {
		get(target, key, receiver) {
			if (key !== 'addStrand') {
				const value: unknown = Reflect.get(target, key, receiver)
				return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
			}
			return async (config: Parameters<CadreNode['addStrand']>[0]): Promise<StrandInstance> => {
				counters.entered++
				await gate
				try {
					const instance = await target.addStrand(config)
					return instance.database ? instance : await target.whenStrandWritable(config.strandRow.Id, { timeoutMs: CONVERGE_MS })
				} finally {
					counters.settled++
				}
			}
		},
	})
}

describe('two parties, each a node kept in its own folder', () => {
	let home: string
	const running: Party[] = []

	beforeAll(async () => {
		home = await mkdtemp(join(tmpdir(), 'taleus-host-'))
	})

	afterAll(async () => {
		for (const party of running) await stopParty(party).catch((error: unknown) => console.warn('stopping a party failed:', error))
		// A stopped node can still be finishing a write; retry rather than fail on a directory filling up.
		await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
	}, LIFECYCLE_MS)

	it('form a tally, and a party restarted from its folder comes back holding it', async () => {
		const jan = await startParty(partyDirs('jan', home), { holdsContract: true })
		const samDirs = partyDirs('sam', home)
		const sam = await startParty(samDirs)
		running.push(jan, sam)

		await formTally(jan, sam)
		const [{ id }] = must(await sam.engine.model.tallies.listTallies())
		const sid = must(await sam.engine.model.party.readParty())?.sid

		// Sam's machine stops; a new node and engine start over the same folder, as the next run does.
		await stopParty(sam)
		running.splice(running.indexOf(sam), 1)
		const again = await startParty(samDirs)
		running.push(again)
		expect(must(await again.engine.model.party.readParty())?.sid).toBe(sid)
		await waitUntil('the restarted party holds the tally again', async () => {
			const tallies = await again.engine.model.tallies.listTallies()
			return tallies.ok && tallies.value[0]?.id === id && tallies.value[0].state === 'Open'
		})
	}, LIFECYCLE_MS * 2)

	it('stops a restarted party only after its in-flight attach has settled', async () => {
		const jan = await startParty(partyDirs('drain-jan', home), { holdsContract: true })
		const samDirs = partyDirs('drain-sam', home)
		const sam = await startParty(samDirs)
		running.push(jan, sam)
		await formTally(jan, sam)

		// Sam's machine stops, then starts again over a node whose addStrand is held open, so the fresh
		// provider's re-attach of Sam's tally is provably in flight. party.node stays the real node.
		await stopParty(sam)
		running.splice(running.indexOf(sam), 1)

		let release!: () => void
		const gate = new Promise<void>(resolve => {
			release = resolve
		})
		const counters = { entered: 0, settled: 0 }
		const again = await startParty(samDirs, { storeNode: node => withGatedAddStrand(node, gate, counters) })
		running.push(again)
		// NOTE: assumes a restart re-attaches its held strand through `addStrand` (the provider's attach
		// path). If cadre-core ever hands a restarted strand to the provider already writable, attach
		// takes its fast path, `entered` stays 0, and this wait times out -- drive the attach another way.
		await waitUntil('the restart begins re-attaching the tally', () => Promise.resolve(counters.entered >= 1), CONVERGE_MS)

		// Stopping the party quiesces the provider, which waits for the held attach: stopParty does not
		// resolve, and the attach has not settled, while addStrand is held.
		let stopped = false
		const stopping = stopParty(again).then(() => {
			stopped = true
		})
		await new Promise(resolve => setTimeout(resolve, 250))
		expect(stopped).toBe(false)
		expect(counters.settled).toBe(0)

		// Releasing it lets the attach settle and the stop complete -- nothing is writing the folder
		// afterAll then removes.
		release()
		await stopping
		expect(stopped).toBe(true)
		expect(counters.settled).toBe(counters.entered)
		running.splice(running.indexOf(again), 1)
	}, LIFECYCLE_MS * 2)
})
