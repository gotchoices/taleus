/**
 * Engine mode on a real cadre (Mode C): this phone's own Sereus node, each tally a strand shared
 * with the counterparty. The only module that imports the node code; `config.ts` loads it on
 * demand, so mock mode and every test never evaluate it.
 *
 * The node is the cadre kit's (`@serfab/cadre-rn`): identity in the keychain, its records in
 * LevelDB, the saved start for the next launch. `@serfab/cadre-client` runs the lifecycle runner
 * that hibernates its strands in the background, and manages the cadre the devices screens show.
 */
import { AppState } from 'react-native'
import { LevelDB, LevelDBWriteBatch } from '@optimystic/rn-leveldb'
import { LevelDBKVStore, openOptimysticRNDb } from '@optimystic/db-p2p-storage-rn'
import { createBackgroundRunner } from '@serfab/cadre-client/lifecycle'
import { SecureStoreKeyStore } from '@serfab/cadre-rn/key-store'
import { phoneNodeLifecycle } from '@serfab/cadre-rn/lifecycle'
import { kvStoreSlot, secureStoreSlot } from '@serfab/cadre-rn/node-local'
import { buildNoiseCrypto } from '@serfab/cadre-rn/noise-crypto'
import { createPhoneNode, type PhoneNodeOptions } from '@serfab/cadre-rn/phone-node'
import type { TaleusModel } from 'taleus-model'
import { cadrePortfolio, cadreStoreProvider, taleusSApp, wakeTallies } from 'taleus-sereus'
import { slotDocumentCache } from 'taleus-model/contracts'
import { createEngineModel } from 'taleus-model/engine'

import { cadrePort, phoneCadreClient } from './cadre-client'
import { installDevBridge } from './dev-bridge'
import { recordStatement } from './statement-log'
import { keychainSecureStore } from './keychain'

const leveldb = {
	openFn: (name: string, create: boolean, errorIfExists: boolean) => new LevelDB(name, create, errorIfExists),
	WriteBatch: LevelDBWriteBatch,
	// The kit deletes a cadre's data with it, when the phone leaves or is removed from one.
	destroy: (name: string) => LevelDB.destroyDB(name),
}

/**
 * The names this app's data is filed under. Each is a persistence contract: renaming one
 * orphans every installed phone's records.
 */
const NAMES = {
	storagePrefix: 'taleus-',
	nodeLocalDb: 'taleus-node-local',
	nodeLocalKvPrefix: 'taleus:node-local:',
	savedStartKey: 'start-options',
}
const SESSION_DB = 'taleus-session'
const SESSION_STATE_KEY = 'state'
const DOCUMENT_KEY_PREFIX = 'document:'
const WRITE_LOG_KEY_PREFIX = 'writes:'
const CADRON_PREFERENCES_KEY = 'cadron-preferences'
/** The strand mode a fresh party starts in. */
const STRAND_OFFLINE_MODE = 'offline' as const
const IDENTITY_SLOT = 'taleus.identity'

/** The format of the data this build writes, reported back by the next start's saved record. */
const DATA_VERSION = '1'

/**
 * Noise in native code, the handshake's X25519 included (`full`): on an S7 the handshake's pure-JS
 * X25519 cost 1.2-1.3 s of a cold start. Usable from cadre-rn 1.22 (gotchoices/sereus#58).
 */
const NOISE_CRYPTO_MODE = 'full' as const

const phone = createPhoneNode({
	secureStore: keychainSecureStore,
	leveldb,
	names: NAMES,
	dataVersion: DATA_VERSION,
	// Noise's per-frame crypto in native code (react-native-quick-crypto) rather than pure JS.
	noiseCrypto: { build: buildNoiseCrypto, defaultMode: NOISE_CRYPTO_MODE },
	configure: config => ({
		...config,
		// The tally sApp is unsigned until Taleus signs it at release (`taleusSApp`).
		requireSignedSchemas: false,
		// The tally tables carry `optimystic.network_watch`, so a counterparty's commit reaches
		// this phone's `subscribe` without polling. Before Optimystic 1.12 each watched table paid
		// a registration proof of work in pure JS that starved Hermes for minutes
		// (gotchoices/Optimystic#31); a keyed node now signs a self-endorsement instead.
		strandReactivity: { enabled: true },
	}),
})

/**
 * Start this phone's node -- with the options it last ran with, or as a fresh party reserving on
 * `relayAddrs` -- and the engine over it. The relays are what make the phone reachable: an
 * invitation from a phone with none cannot be redeemed.
 */
export async function startCadreEngine(relayAddrs: readonly string[]): Promise<TaleusModel> {
	const saved = await phone.loadSavedStart()
	// Strand offline mode (sereus docs/strands.md, "Offline mode"): an act returns once it is saved on
	// this phone and is sent to the counterparty after, each act marked until they hold it. The phone
	// always runs in it (the CLI is where online writes are measured).
	const options: PhoneNodeOptions = saved?.options ?? {
		partyId: `taleus-${randomId()}`,
		bootstrapAddrs: [],
		relayAddrs: [...relayAddrs],
	}
	// A saved start keeps the modes it was first saved with, so both are passed every time.
	const node = await phone.start({ ...options, strandOfflineMode: STRAND_OFFLINE_MODE, noiseCryptoMode: NOISE_CRYPTO_MODE })
	const runner = createBackgroundRunner({ ...phoneNodeLifecycle(phone), appState: AppState })
	runner.start()
	// The runner hibernates every strand in the background and wakes none on the return; a partner's
	// acts cannot reach a hibernated strand, so the tallies wake once the app is back.
	runner.onStateChange(state => {
		const live = phone.node
		if (state === 'foreground' && live) void wakeTallies(live)
	})

	const session = new LevelDBKVStore(openOptimysticRNDb({ ...leveldb, name: SESSION_DB }), 'taleus:session:')
	const cadre = phoneCadreClient(phone, {
		// The kit's own key store over the keychain, as the node was built with: the owner key's slot.
		ownerKeyStore: new SecureStoreKeyStore(keychainSecureStore),
		preferences: kvStoreSlot(session, CADRON_PREFERENCES_KEY),
	})
	const engine = await createEngineModel({
		// Reactivity carries a counterparty's commits; the store's backstop poll (default 10 min)
		// only catches a missed watch.
		store: cadreStoreProvider({
			node,
			sApp: taleusSApp(),
			disclosure: { purpose: 'tally' },
			// Which of its own writes this phone still follows, per tally, beside the device state.
			writeLog: strandId => kvStoreSlot(session, `${WRITE_LOG_KEY_PREFIX}${strandId}`),
			...(__DEV__ ? { onStatement: recordStatement } : {}),
		}),
		storage: {
			state: kvStoreSlot(session, SESSION_STATE_KEY),
			identity: secureStoreSlot(keychainSecureStore, IDENTITY_SLOT),
		},
		// The party's own records: the portfolio extension, on every machine of the party.
		records: cadrePortfolio(node),
		// Every contract document this party has seen, kept beside the device state.
		documents: slotDocumentCache(cid => kvStoreSlot(session, `${DOCUMENT_KEY_PREFIX}${cid}`)),
		cadre: cadrePort(cadre, phone),
	})
	// Back in the foreground: what the party's other machines changed meanwhile shows at once.
	runner.onStateChange(state => {
		if (state === 'foreground') void engine.model.records.refresh()
	})
	installDevBridge(engine.model, () => {
		const running = phone.node
		return running
			? {
					peerId: running.peerId?.toString(),
					addrs: running.getMultiaddrs().map(a => a.toString()),
					relay: running.getRelayReservationState(),
					strands: [...running.getStrands().values()].map(strand => ({
						id: strand.strandId,
						status: strand.status,
						connectedPeers: strand.connectedPeers,
						error: strand.error,
						connections: strand.libp2pNode?.getConnections().map(connectionOf),
					})),
					control: running.getControlNode()?.getConnections().map(connectionOf) ?? [],
				}
			: { status: phone.status.state }
	}, async (strandId, text) => {
		const database = phone.node?.getStrand(strandId)?.database
		if (!database) throw new Error(`no database for ${strandId}`)
		const rows: unknown[] = []
		for await (const row of database.getDatabase().eval(text)) rows.push(row)
		return rows
	}, async strandId => {
		const running = phone.node
		if (!running) throw new Error('the node is not running')
		// A row this party signed is one it founded; anything else it joined.
		if (running.getDiscoveredStrands().get(strandId)?.FounderOwnerKey) {
			await running.unpublishStrand(strandId, { discardQueued: true })
			return 'unpublished'
		}
		await running.forgetJoinedStrand(strandId, { discardQueued: true })
		return 'forgot the join'
	})
	return engine.model
}

/** Installed by `@serfab/cadre-rn/polyfills` (react-native-get-random-values) before the app loads. */
declare const crypto: { getRandomValues<T extends Uint8Array>(array: T): T }

function randomId(): string {
	const bytes = new Uint8Array(8)
	crypto.getRandomValues(bytes)
	return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}

/** One libp2p connection as the dev bridge's `status` reports it, with its open streams' protocols. */
function connectionOf(connection: {
	remotePeer: { toString(): string }
	remoteAddr: { toString(): string }
	status: string
	streams: { protocol?: string; direction: string }[]
}) {
	return {
		peer: connection.remotePeer.toString(),
		addr: connection.remoteAddr.toString(),
		status: connection.status,
		streams: connection.streams.map(stream => `${stream.direction === 'inbound' ? 'in' : 'out'} ${stream.protocol ?? '?'}`),
	}
}
