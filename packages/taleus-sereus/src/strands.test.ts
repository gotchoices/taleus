/**
 * Tallies on real Sereus strands: two parties, each its own `CadreNode` over memory storage,
 * talking over loopback WebSockets -- the recipe of sereus's own cross-party integration tests
 * (`strand-chat-participants-converge`). Slow by nature: each party starts libp2p, founds or
 * joins a strand, and waits for Optimystic to replicate.
 *
 * The backstop poll is off on both sides (`pollMs: 0`). Formation needs each party's agent to
 * act on the other's commits -- the inviter names the tally only once the invitee has taken its
 * seat -- so a tally that opens here proves a replicated commit wakes `subscribe`.
 */
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2'
import { webSockets } from '@libp2p/websockets'
import { memoryNodeStorage, type NodeStorage } from '@optimystic/db-p2p'
import {
	CadreNode,
	InMemoryKeyStore,
	MemoryBootstrapPeerStore,
	MemoryEnrolledMachineStore,
	MemoryStrandNetworkStateStore,
	MemoryTrustedOwnerStore,
} from '@serfab/cadre-core'

import type { Result } from 'taleus-model'
import { createEngineModel, type EngineModel, type PartyIdentity } from 'taleus-model/engine'
import { offline, testContract } from 'taleus-model/testing'
import { enrollOwner } from './node/host.js'
import { taleusSApp } from './sapp.js'
import { wakeTallies } from './wake.js'
import { cadreStoreProvider } from './store.js'

const LIFECYCLE_MS = 120_000
const CONVERGE_MS = 60_000

/** The tally sApp, unsigned: the nodes below relax schema signing, as a development build would. */
const TALEUS_SAPP = taleusSApp()

const CONTRACT = await testContract()

const USD = { denom: 'iso4217:USD', divisor: 100 }
const usd = (units: number) => ({ units, ...USD })

function must<T>(result: Result<T>): T {
	if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`)
	return result.value
}

/** Poll `check` until it holds, failing with `description` after `timeoutMs`. */
async function waitUntil(description: string, check: () => Promise<boolean>, timeoutMs = CONVERGE_MS): Promise<void> {
	const deadline = Date.now() + timeoutMs
	while (Date.now() < deadline) {
		if (await check()) return
		await new Promise(resolve => setTimeout(resolve, 500))
	}
	throw new Error(`timed out waiting until ${description}`)
}

/**
 * Everything a party's machine keeps across a restart: its identity key, its blocks per storage
 * scope, and its node-local records. A node rebuilt over the same device is the same machine.
 */
/** An offline-queue journal held in memory: what a phone keeps on disk. */
class MemoryJournal {
	private readonly entries = new Map<string, string>()
	async get(key: string): Promise<string | undefined> {
		return this.entries.get(key)
	}
	async set(key: string, value: string): Promise<void> {
		this.entries.set(key, value)
	}
	async delete(key: string): Promise<void> {
		this.entries.delete(key)
	}
	async list(prefix: string): Promise<string[]> {
		return [...this.entries.keys()].filter(key => key.startsWith(prefix))
	}
}

class Device {
	readonly keyStore = new InMemoryKeyStore()
	private readonly storage = new Map<string, NodeStorage>()
	readonly trustedOwners: MemoryTrustedOwnerStore
	readonly bootstrapPeers: MemoryBootstrapPeerStore
	readonly enrolledMachines: MemoryEnrolledMachineStore
	readonly strandNetworkState: MemoryStrandNetworkStateStore

	constructor(readonly partyId: string) {
		this.trustedOwners = new MemoryTrustedOwnerStore(partyId)
		this.bootstrapPeers = new MemoryBootstrapPeerStore(partyId)
		this.enrolledMachines = new MemoryEnrolledMachineStore(partyId)
		this.strandNetworkState = new MemoryStrandNetworkStateStore(partyId)
	}

	/** Lose every block this device holds for scopes naming `id`, as a reinstall that kept its records would. */
	forget(id: string): void {
		for (const scope of [...this.storage.keys()]) if (scope.includes(id)) this.storage.delete(scope)
	}

	private readonly journals = new Map<string, MemoryJournal>()

	/** The scope's offline-queue journal, the same store for every build, as cadre-core asks. */
	journalFor(scope: string): MemoryJournal {
		let journal = this.journals.get(scope)
		if (!journal) {
			journal = new MemoryJournal()
			this.journals.set(scope, journal)
		}
		return journal
	}

	/** The scope's storage, the same across restarts so a restarted node reads what it wrote. */
	storageFor(scope: string): NodeStorage {
		let storage = this.storage.get(scope)
		if (!storage) {
			storage = memoryNodeStorage()
			this.storage.set(scope, storage)
		}
		return storage
	}

	/**
	 * Start a node on this device, enrolled as its own party's owner (as a phone is). `offline`
	 * runs its strands in offline mode, as the phone app does: a commit returns once saved here.
	 */
	async start(bootstrapNodes: string[] = [], offline = false): Promise<CadreNode> {
		const node = new CadreNode({
			...(offline ? { strandOffline: { journal: (scope: string) => this.journalFor(scope), initialMode: 'offline' as const } } : {}),
			controlNetwork: { partyId: this.partyId, bootstrapNodes },
			nodeClass: 'device',
			strandFilter: { mode: 'all' },
			hostUnclaimedStrands: false,
			storage: { open: scope => Promise.resolve(this.storageFor(scope)) },
			keyStore: this.keyStore,
			network: { transports: [webSockets(), circuitRelayTransport()], listenAddrs: ['/ip4/127.0.0.1/tcp/0/ws'] },
			trustedOwners: { store: this.trustedOwners },
			bootstrapPeers: { store: this.bootstrapPeers },
			enrolledMachines: { store: this.enrolledMachines },
			strandNetworkState: { store: this.strandNetworkState },
			hibernation: { enabled: false },
			requireSignedSchemas: false,
			// Push wakes for the tagged tally tables (Optimystic 1.10.1 fixed the registration burst).
			strandReactivity: { enabled: true },
		})
		await node.start()
		await enrollOwner(node, this.keyStore)
		return node
	}
}

function controlAddrs(node: CadreNode): string[] {
	return node.getControlNode()!.getMultiaddrs().map(a => a.toString())
}

/** A party's engine model over the cadre store, keeping the identity it creates. */
async function engineOn(
	node: CadreNode,
	options: { acceptOffers?: boolean; identity?: PartyIdentity; holdsContract?: boolean; joinPatienceMs?: number; slowJoins?: boolean } = {},
) {
	let identity = options.identity
	const engine = await createEngineModel({
		store: cadreStoreProvider({
			node: options.slowJoins ? slowJoins(node) : node,
			sApp: TALEUS_SAPP,
			pollMs: 0,
			disclosure: { purpose: 'tally' },
			...(options.joinPatienceMs === undefined ? {} : { joinPatienceMs: options.joinPatienceMs }),
		}),
		// Only the inviter holds the contract. The invitee reads it from its publisher before
		// accepting (the invitation's hint), and from the tally itself once seated.
		documents: options.holdsContract ? CONTRACT.cache() : undefined,
		fetch: options.holdsContract ? offline : CONTRACT.publisher,
		acceptOffers: options.acceptOffers,
		identity: options.identity,
		onIdentityCreated: created => {
			identity = created
		},
	})
	return { engine, identity: () => identity }
}

/**
 * `node`, whose join requests come back still pending even when the inviter answered at once: on
 * loopback the answer beats any patience, and a phone's link is not loopback. The join itself goes
 * ahead as it would.
 */
function slowJoins(node: CadreNode): CadreNode {
	return new Proxy(node, {
		get(target, key, receiver) {
			if (key !== 'requestJoin') {
				const value: unknown = Reflect.get(target, key, receiver)
				return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value
			}
			return async (...args: Parameters<CadreNode['requestJoin']>) => ({ ...(await target.requestJoin(...args)), state: 'pending' })
		},
	})
}

/** Invite, accept, and wait until the tally is open on both sides; returns its id. */
async function openTally(me: EngineModel, them: EngineModel): Promise<string> {
	must(await me.model.party.createIdentity())
	must(await me.model.party.setDisplayName('Jan'))
	must(await them.model.party.createIdentity())
	must(await them.model.party.setDisplayName('Sam'))
	const invitation = must(
		await me.model.invitations.createInvitation({
			unit: USD,
			creditLimit: usd(50000),
			noticeDays: 21,
			agreementId: CONTRACT.cid,
			goodForDays: 7,
		}),
	)
	must(await them.model.invitations.respondToInvitation(invitation.token, 'accept', {
		disclose: {},
		creditLimit: usd(20000),
		noticeDays: 21,
	}))
	await waitUntil('the tally opens on both sides', async () => {
		const mine = await me.model.tallies.listTallies()
		const theirs = await them.model.tallies.listTallies()
		return mine.ok && theirs.ok && mine.value[0]?.state === 'Open' && theirs.value[0]?.state === 'Open'
	})
	return must(await me.model.tallies.listTallies())[0].id
}

/** The tally's ledger total as the node's own database holds it, under every Taleus layer. */
async function ledgerTotal(node: CadreNode, tallyId: string): Promise<number | undefined> {
	const database = node.getStrands().get(tallyId)?.database
	if (!database) return undefined
	for await (const row of database.getDatabase().eval('select sum(Units) as total from App.Ledger')) return Number(row.total)
	return undefined
}

async function balanceOf(engine: EngineModel): Promise<number | undefined> {
	const tallies = await engine.model.tallies.listTallies()
	return tallies.ok ? tallies.value[0]?.balance.units : undefined
}

describe('a tally formed through the engine, on real strands', () => {
	const nodes: CadreNode[] = []
	const engines: EngineModel[] = []

	afterAll(async () => {
		for (const engine of engines) await engine.stop()
		for (const node of nodes) if (node.isRunning) await node.stop()
	}, LIFECYCLE_MS)

	it('forms, opens, carries entries both ways, and survives the invitee restarting', async () => {
		const tag = Date.now()
		const inviterDevice = new Device(`taleus-me-${tag}`)
		const inviteeDevice = new Device(`taleus-them-${tag}`)
		const inviter = await inviterDevice.start()
		let invitee = await inviteeDevice.start(controlAddrs(inviter))
		nodes.push(inviter, invitee)

		const me = (await engineOn(inviter, { holdsContract: true })).engine
		const first = await engineOn(invitee, { acceptOffers: true })
		engines.push(me, first.engine)
		const tallyId = await openTally(me, first.engine)

		must(await first.engine.model.entries.recordEntry(tallyId, { actId: 'act:1', amount: usd(1800), memo: 'March hours' }))
		await waitUntil('the entry reaches the inviter', async () => (await balanceOf(me)) === 1800)
		expect(must(await me.model.tallies.listTallies())[0].balance).toEqual({ ...usd(1800), perspective: 'owed-to-me' })

		// The invitee's machine restarts: a new node over the same device, a new store and engine
		// with the same Taleus identity. The tally comes back because the node re-offers the strand.
		await first.engine.stop()
		await invitee.stop()
		invitee = await inviteeDevice.start(controlAddrs(inviter))
		nodes.push(invitee)
		const again = (await engineOn(invitee, { identity: first.identity() })).engine
		engines.push(again)
		await waitUntil('the restarted invitee holds the tally again', async () => (await balanceOf(again)) === 1800)

		must(await me.model.entries.recordEntry(tallyId, { actId: 'act:2', amount: usd(500), memo: 'Refund' }))
		await waitUntil('a new entry reaches the restarted invitee', async () => (await balanceOf(again)) === 1300)
	}, LIFECYCLE_MS * 3)

	it('finishes an acceptance the inviter answers late, and hears the inviter after', async () => {
		const tag = Date.now()
		const inviter = await new Device(`taleus-slow-${tag}`).start()
		const invitee = await new Device(`taleus-eager-${tag}`).start(controlAddrs(inviter))
		nodes.push(inviter, invitee)

		const me = (await engineOn(inviter, { holdsContract: true })).engine
		// The inviter has not answered by the time the store stops waiting; the join lands moments later.
		const them = (await engineOn(invitee, { acceptOffers: true, joinPatienceMs: 1, slowJoins: true })).engine
		engines.push(me, them)
		must(await me.model.party.createIdentity())
		must(await me.model.party.setDisplayName('Jan'))
		must(await them.model.party.createIdentity())
		must(await them.model.party.setDisplayName('Sam'))
		const invitation = must(
			await me.model.invitations.createInvitation({
				unit: USD,
				creditLimit: usd(50000),
				noticeDays: 21,
				agreementId: CONTRACT.cid,
				goodForDays: 7,
			}),
		)
		const answer = must(
			await them.model.invitations.respondToInvitation(invitation.token, 'accept', { disclose: {}, creditLimit: usd(20000), noticeDays: 21 }),
		)
		expect(answer).toBe('waiting')

		// With no backstop poll, the tally opens only if each side hears the other's commits.
		await waitUntil('the tally opens on both sides', async () => {
			const mine = await me.model.tallies.listTallies()
			const theirs = await them.model.tallies.listTallies()
			return mine.ok && theirs.ok && mine.value[0]?.state === 'Open' && theirs.value[0]?.state === 'Open'
		})
		expect(them.model.invitations.answerTo(invitation.token)).toBe('accepted')
		const tallyId = must(await me.model.tallies.listTallies())[0].id
		must(await me.model.entries.recordEntry(tallyId, { actId: 'act:late-1', amount: usd(700), memo: 'after a late join' }))
		await waitUntil('the inviter\'s entry reaches the late joiner', async () => (await balanceOf(them)) === 700)
	}, LIFECYCLE_MS * 3)

	it('answers at once for a tally whose only partner is gone before this machine holds it', async () => {
		const tag = Date.now()
		const inviterDevice = new Device(`taleus-gone-${tag}`)
		const inviteeDevice = new Device(`taleus-left-${tag}`)
		const inviter = await inviterDevice.start()
		let invitee = await inviteeDevice.start(controlAddrs(inviter))
		nodes.push(inviter, invitee)

		const me = (await engineOn(inviter, { holdsContract: true })).engine
		const first = await engineOn(invitee, { acceptOffers: true })
		engines.push(me, first.engine)
		const tallyId = await openTally(me, first.engine)

		// The inviter is wiped for good; the invitee comes back over records that name the strand
		// but without its blocks. The strand can never finish a first sync now.
		const goneAddrs = controlAddrs(inviter)
		await me.stop()
		await inviter.stop()
		await first.engine.stop()
		await invitee.stop()
		inviteeDevice.forget(tallyId)
		invitee = await inviteeDevice.start(goneAddrs)
		nodes.push(invitee)
		const again = (await engineOn(invitee, { identity: first.identity() })).engine
		engines.push(again)

		const relaunched = invitee
		await waitUntil('the node relaunches the strand, gated', () => Promise.resolve(relaunched.getStrands().get(tallyId)?.status === 'syncing'))
		const started = Date.now()
		expect(must(await again.model.tallies.listTallies())).toEqual([])
		expect(must(await again.model.invitations.listInvitations())).toEqual([])
		expect(Date.now() - started).toBeLessThan(CONVERGE_MS)
	}, LIFECYCLE_MS * 3)

	it('reads a tally whose strand hibernated while the app was in the background', async () => {
		const tag = Date.now()
		const inviter = await new Device(`taleus-day-${tag}`).start()
		const invitee = await new Device(`taleus-night-${tag}`).start(controlAddrs(inviter))
		nodes.push(inviter, invitee)
		const me = (await engineOn(inviter, { holdsContract: true })).engine
		const them = (await engineOn(invitee, { acceptOffers: true })).engine
		engines.push(me, them)
		const tallyId = await openTally(me, them)

		// What the phone kit does when the app goes to the background.
		expect(await inviter.hibernateAll()).toContain(tallyId)

		const started = Date.now()
		const listed = must(await me.model.tallies.listTallies())
		expect(listed.map(tally => tally.id)).toEqual([tallyId])
		expect(listed[0].state).toBe('Open')
		expect(Date.now() - started).toBeLessThan(CONVERGE_MS)
	}, LIFECYCLE_MS * 3)

	it('hears a partner entry made while its strand hibernated, once the strand wakes', async () => {
		// Two phones, both in offline mode. The inviter's app goes to the background (its strands
		// hibernate), the partner pays meanwhile, then the inviter's app reads the tally again --
		// which wakes the strand. The partner's entry must reach the inviter's balance without the
		// backstop poll (`pollMs: 0` here, ten minutes on the phone).
		const tag = Date.now()
		const inviter = await new Device(`taleus-away-${tag}`).start([], true)
		const invitee = await new Device(`taleus-payer-${tag}`).start(controlAddrs(inviter), true)
		nodes.push(inviter, invitee)
		const me = (await engineOn(inviter, { holdsContract: true })).engine
		const them = (await engineOn(invitee, { acceptOffers: true })).engine
		engines.push(me, them)
		const tallyId = await openTally(me, them)
		must(await them.model.entries.recordEntry(tallyId, { actId: 'act:before', amount: usd(1000), memo: 'Before' }))
		await waitUntil('the first entry reaches the inviter', async () => (await balanceOf(me)) === 1000)

		expect(await inviter.hibernateAll()).toContain(tallyId)
		must(await them.model.entries.recordEntry(tallyId, { actId: 'act:away', amount: usd(100), memo: 'While away' }))

		// Back in the foreground: reading the tally wakes its strand.
		must(await me.model.tally.readTally(tallyId))
		// The entry reaches the inviter's database...
		await waitUntil('the entry made while away is in the inviter database', async () => (await ledgerTotal(inviter, tallyId)) === 1100)
		// ...and the inviter's engine must hear it there, without the backstop poll.
		await waitUntil('the inviter engine sees the entry made while away', async () => (await balanceOf(me)) === 1100)
	}, LIFECYCLE_MS * 3)

	it('receives a partner entry while open, once its tallies are woken on the return to the foreground', async () => {
		// The app went to the background and came back, but nothing reads this tally: only the
		// wake on return makes its strand reachable, and the partner's entry arrives on its own.
		const tag = Date.now()
		const inviter = await new Device(`taleus-back-${tag}`).start([], true)
		const invitee = await new Device(`taleus-sender-${tag}`).start(controlAddrs(inviter), true)
		nodes.push(inviter, invitee)
		const me = (await engineOn(inviter, { holdsContract: true })).engine
		const them = (await engineOn(invitee, { acceptOffers: true })).engine
		engines.push(me, them)
		const tallyId = await openTally(me, them)

		expect(await inviter.hibernateAll()).toContain(tallyId)
		expect(await wakeTallies(inviter)).toEqual([tallyId])
		must(await them.model.entries.recordEntry(tallyId, { actId: 'act:open', amount: usd(250), memo: 'While open' }))
		await waitUntil('the entry reaches the inviter database unread', async () => (await ledgerTotal(inviter, tallyId)) === 250)
		await waitUntil('the inviter engine sees it', async () => (await balanceOf(me)) === 250)
	}, LIFECYCLE_MS * 3)
})
