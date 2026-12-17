/**
 * The portfolio across one party's two machines: the party's own node, as a CLI profile runs it,
 * and a second machine it claims by its node code, as a phone claims an always-on node. A record
 * one machine sets reaches the other through the extension, and each machine's writes are its own.
 */
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { circuitRelayTransport } from '@libp2p/circuit-relay-v2'
import { generateKeyPair } from '@libp2p/crypto/keys'
import { webSockets } from '@libp2p/websockets'
import { fileNodeStorage } from '@optimystic/db-p2p-storage-fs'
import { CadreNode, EXTENSION_SCHEMA_VERSION_TAG, type CadreNodeConfig, type NodeClaimRecord } from '@serfab/cadre-core'
import type { OpenNodeStorage } from '@optimystic/db-p2p'
import { PORTFOLIO_SCHEMA_VERSION } from 'taleus-core'
import portfolioSchema from 'taleus-core/schema-text/portfolio'

import { taleusSApp } from './sapp.js'
import { cadrePortfolio, type CadrePortfolio } from './portfolio.js'
import { loopbackListenAddress, openParty, partyDirs, startPartyNode, stopPartyNode } from './node/index.js'

const CLAIM_MS = 300_000
const CONVERGE_MS = 120_000
/** Stopping two nodes, the claimed one's strands included, takes longer than Jest's default hook timeout. */
const STOP_MS = 60_000

let home: string
let owner: CadreNode | undefined
let member: CadreNode | undefined

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), 'taleus-portfolio-'))
})

afterAll(async () => {
	await member?.stop()
	if (owner) await stopPartyNode(owner)
	await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}, STOP_MS)

async function waitUntil(description: string, check: () => Promise<boolean>): Promise<void> {
	const deadline = Date.now() + CONVERGE_MS
	while (Date.now() < deadline) {
		if (await check()) return
		await new Promise(resolve => setTimeout(resolve, 1000))
	}
	throw new Error(`timed out waiting until ${description}`)
}

async function publishers(portfolio: CadrePortfolio): Promise<string[]> {
	return (await portfolio.records()).filter(record => record.kind === 'publisher').map(record => record.key).sort()
}

/** A machine that is not yet anyone's: claimed by `by`, then started again in its party, as cadre-cli does. */
async function claimMember(by: CadreNode): Promise<CadreNode> {
	const folder = join(home, 'member')
	const scopes = new Map<string, OpenNodeStorage>()
	const storage = (scope: string) => scopes.get(scope) ?? scopes.set(scope, fileNodeStorage(join(folder, scope))).get(scope)!
	const privateKey = await generateKeyPair('Ed25519')
	const secret = randomBytes(32).toString('base64url')
	let claimed: NodeClaimRecord | undefined
	const base = (): Omit<CadreNodeConfig, 'controlNetwork'> => ({
		privateKey,
		nodeClass: 'server',
		strandFilter: { mode: 'all' },
		storage: { open: async scope => storage(scope) },
		network: {
			transports: [webSockets(), circuitRelayTransport()] as never,
			listenAddrs: ['/ip4/127.0.0.1/tcp/0/ws'],
			relayAddrs: [],
			connectionGater: { denyDialMultiaddr: () => false },
		},
		hibernation: { enabled: false },
		requireSignedSchemas: false,
	})
	let node = new CadreNode({ ...base(), controlNetwork: { partyId: 'unclaimed', bootstrapNodes: [] }, claim: { secret, record: async record => { claimed = record } } } as CadreNodeConfig)
	await node.start()
	const multiaddrs = node.getMultiaddrs().map(address => address.toString()).filter(address => address.includes('/ws') && !address.includes('p2p-circuit'))
	await by.claimNode({ peerId: node.peerId!.toString(), multiaddrs, secret })
	const claim = claimed as NodeClaimRecord | undefined
	if (!claim) throw new Error('the claim was not recorded')
	await node.stop()
	node = new CadreNode({
		...base(),
		controlNetwork: { partyId: claim.partyId, bootstrapNodes: by.getMultiaddrs().map(address => address.toString()) },
		trustedOwners: { pinnedKeys: [claim.ownerKey], pinnedSource: 'claim' },
	} as CadreNodeConfig)
	await node.start()
	return node
}

test('the extension is declared at the version its schema carries', () => {
	expect(portfolioSchema).toContain(`"${EXTENSION_SCHEMA_VERSION_TAG}" = ${PORTFOLIO_SCHEMA_VERSION}`)
})

test("one machine's record reaches the party's other machine, and back", async () => {
	const dirs = partyDirs('owner', home)
	const { config } = await openParty(dirs)
	owner = await startPartyNode({ dirs, config, sAppId: taleusSApp().id, listen: [await loopbackListenAddress(dirs, config)] })

	// Alone in its party, the owner installs the portfolio at once and writes to it.
	const atOwner = cadrePortfolio(owner)
	await atOwner.set('publisher', 'example.org', '2026-12-16')
	expect(await publishers(atOwner)).toEqual(['example.org'])

	member = await claimMember(owner)
	const atMember = cadrePortfolio(member)
	await waitUntil("the owner's record is on the member", async () => (await publishers(atMember)).includes('example.org'))

	// Restarted from its folder, the owner opens the portfolio it installed, with its records.
	await stopPartyNode(owner)
	owner = await startPartyNode({ dirs, config, sAppId: taleusSApp().id, listen: [await loopbackListenAddress(dirs, config)] })
	const reopened = cadrePortfolio(owner)
	expect(await publishers(reopened)).toEqual(['example.org'])

	await atMember.set('publisher', 'other.example', '2026-12-17')
	await waitUntil("the member's record is on the owner", async () => (await publishers(reopened)).includes('other.example'))
	expect(await publishers(reopened)).toEqual(['example.org', 'other.example'])
}, CLAIM_MS + 2 * CONVERGE_MS)
