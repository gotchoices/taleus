/**
 * One party's engine session: its identity, its device-local state, the taleus-core engine, and
 * the agent that carries out the protocol steps nobody has a screen for.
 */
import {
	createPartyIdentity,
	localSigner,
	openTaleus,
	type LocalSigner,
	type Result as CoreResult,
	type StoreProvider,
	type Taleus,
	type Tally,
	type TallyView,
} from 'taleus-core'

import type { CadrePort } from '../devices.js'
import type { NotificationSettings } from '../notifications.js'
import type { Rate } from '../rates.js'
import type { Settings } from '../settings.js'
import type { InvitationAnswer } from '../invitations.js'
import type { Amount, TallySummary, Unit, Unreadable } from '../types.js'
import { notifyWorldChanged } from '../world.js'
import { BUILT_IN_PUBLISHER } from '../agreement.js'
import type { AgreementContext } from '../contracts/agreements.js'
import { ContractLibrary, platformFetch, type DocumentCache, type Fetch } from '../contracts/library.js'
import { StandingChecker, type Trusted } from '../contracts/standing.js'
import type { Envelope } from './envelope.js'
import { finishPendingAccepts } from './formation.js'
import { storeUnavailable, TallyUnreadableError } from './unavailable.js'
import { describeThrown } from '../thrown.js'

export interface PartyIdentity {
	sid: string
	signer: LocalSigner
}

/** An invitation this party made, kept on this device until it is taken up or lapses. */
export interface MadeInvitation {
	token: string
	tallyId: string
	envelope: Envelope
	created: string
	note?: string
	withdrawn?: boolean
}

/** Terms this party means to publish on a tally once it exists to publish them on. */
export interface IntendedTerms {
	creditLimit: Amount
	noticeDays: number
	/** The inviter proposes the contract; the invitee reviews it. */
	propose?: { agreementId: string }
}

/**
 * Everything this device keeps that is not on any tally. Saved through the host's
 * `SessionStorage.state` after every change, when the host supplies one; the identity's secret
 * goes to `SessionStorage.identity` instead, which the host keeps in its platform's key store.
 */
export interface LocalState {
	displayName: string
	disclosed: Record<string, string>
	madeInvitations: MadeInvitation[]
	answeredInvitations: Record<string, InvitationAnswer>
	intended: Record<string, IntendedTerms>
	/**
	 * Acceptances whose join the inviter's side had not answered yet, by invitation token, with the
	 * terms chosen: the agent finishes each once its tally is readable here.
	 */
	pendingAccepts: Record<string, IntendedTerms>
	/**
	 * The unit each forming tally is meant to be in. The core learns a tally's denomination from
	 * its contract, so until one is proposed it reports the default (`CHIP`); the invitation said
	 * what was intended, and screens should show that.
	 */
	units: Record<string, Unit>
	setAside: Record<string, string>
	settings: Omit<Settings, 'unitsHeld' | 'travels'>
	notifications: NotificationSettings
	rates: Rate[]
	deviceName: string
	/**
	 * The publishers this party trusts besides sereus.org, which is built in (story 08). Their tally
	 * contracts are offered, and their documents looked for, without the party having to ask.
	 */
	trustedPublishers: { domain: string; since: string }[]
	/** Agreements the party trusts on their own, by CID: offered, and not warned about. */
	trustedAgreements: string[]
	/**
	 * Each tally's summary as last read, by id. A tally's strand is not readable while the node
	 * starts or a strand is rebuilt; the list shows what was last known rather than going empty.
	 */
	lastSummaries: Record<string, TallySummary>
}

/** One durable text value the host keeps: the same shape as cadre-core's `DurableSlot`. */
export interface DurableText {
	/** The saved text, or `undefined` when none is saved. A read fault throws. */
	load(): Promise<string | undefined>
	save(text: string): Promise<void>
}

/**
 * Where a session keeps what must outlive the app: its device-local state, and its identity.
 * The identity slot holds a secret key -- on a phone, a secure-store entry, never plain storage.
 */
export interface SessionStorage {
	state: DurableText
	identity: DurableText
}

/** A fresh device: nothing chosen, nothing held. Never the mock's fixtures, which hold sample people. */
export function initialLocalState(): LocalState {
	return {
		displayName: '',
		disclosed: {},
		madeInvitations: [],
		answeredInvitations: {},
		intended: {},
		pendingAccepts: {},
		units: {},
		setAside: {},
		settings: {
			locale: 'en',
			displayUnit: 'CHIP',
			unitStyle: 'mark',
			appearance: 'system',
			explanations: 'fold',
			explained: [],
			availableLocales: [{ tag: 'en', name: 'English' }],
		},
		notifications: {
			permission: 'unasked',
			classes: [
				{ id: 'signature', delivery: 'interrupt' },
				{ id: 'asked', delivery: 'interrupt' },
				{ id: 'arrived', delivery: 'inform' },
				{ id: 'automatic', delivery: 'silent', fixed: true },
			],
			lockScreenDetail: 'minimal',
			backgroundParticipation: false,
			hasAlwaysOnDevice: false,
		},
		rates: [],
		deviceName: 'This device',
		trustedPublishers: [],
		trustedAgreements: [],
		lastSummaries: {},
	}
}

export interface SessionOptions {
	store: StoreProvider
	/** An identity this party already has. Absent means first run: none until `createIdentity`. */
	identity?: PartyIdentity
	/** Called when a new identity is made. */
	onIdentityCreated?: (identity: PartyIdentity) => void
	/** Where to keep device-local state and the identity across restarts. Absent: memory only. */
	storage?: SessionStorage
	/** The party's cadre, which the platform manages. Absent: the engine knows only this device. */
	cadre?: CadrePort
	/** The clock. Injectable so a test can say what day it is. */
	now?: () => Date
	/** This device's copies of contract documents. Absent: memory only. */
	documents?: DocumentCache
	/** The HTTP client documents are fetched with; the platform's `fetch` by default. */
	fetch?: Fetch
	/**
	 * Accept any contract offer waiting on this party without asking. Never for a person: it is
	 * the simulated counterparty's policy, so one device has someone who says yes.
	 */
	acceptOffers?: boolean
}

export class Session {
	readonly local: LocalState = initialLocalState()
	identity: PartyIdentity | undefined
	engine: Taleus | undefined
	private readonly tallies = new Map<string, Tally>()
	private agentRun: Promise<void> = Promise.resolve()
	/** How many agent runs have been asked for -- lets a test tell "quiet" from "between steps". */
	runs = 0
	private unwatch: (() => void) | undefined
	/** Saves in order, so a later state never lands under an earlier one. */
	private saving: Promise<void> = Promise.resolve()

	/** The contracts this party's tallies are made under, and where their documents come from. */
	readonly library: ContractLibrary
	/** What an agreement is, from this party's point of view: its text, and who stands behind it. */
	readonly agreements: AgreementContext

	constructor(readonly options: SessionOptions) {
		this.library = new ContractLibrary({
			sources: () => this.trusted().publishers,
			cache: options.documents,
			fetch: options.fetch,
		})
		this.agreements = {
			library: this.library,
			standing: new StandingChecker(options.fetch ?? platformFetch()),
			trusted: () => this.trusted(),
		}
	}

	/** What this party trusts: sereus.org, the publishers it added, and agreements it trusts alone. */
	trusted(): Trusted {
		return {
			publishers: [BUILT_IN_PUBLISHER, ...this.local.trustedPublishers.map(p => p.domain)],
			agreements: this.local.trustedAgreements,
		}
	}

	now(): Date {
		return this.options.now?.() ?? new Date()
	}

	today(): string {
		return this.now().toISOString().slice(0, 10)
	}

	/** Bring up the engine for an identity. Called at start (if one exists) and on creation. */
	async start(identity: PartyIdentity): Promise<void> {
		this.identity = identity
		this.engine = await openTaleus({
			store: this.options.store,
			signer: identity.signer,
			sid: identity.sid,
			now: () => this.today(),
		})
		// Anything any tally does -- this party's acts or, on a replicated store, the other
		// party's -- may leave a protocol step for the agent, and leaves every screen stale.
		this.unwatch = this.engine.watch(() => {
			void this.advance()
			notifyWorldChanged()
		})
		// And once now: a step may have become due while this party was not running (an invitee
		// seated while the inviter was away), and nothing will announce it again.
		void this.advance()
	}

	async createIdentity(): Promise<PartyIdentity> {
		const identity = createPartyIdentity()
		// Kept before it is used: an identity that signed something and was then lost would
		// leave this party unable to act on its own tallies.
		await this.options.storage?.identity.save(serializeIdentity(identity))
		this.options.onIdentityCreated?.(identity)
		await this.start(identity)
		return identity
	}

	/** The identity the host kept, if any. A read fault throws, rather than minting a second identity. */
	async restoredIdentity(): Promise<PartyIdentity | undefined> {
		const text = await this.options.storage?.identity.load()
		return text === undefined ? undefined : parseIdentity(text)
	}

	/**
	 * Load the device-local state the host kept, over the initial one, so a field added since it
	 * was saved starts at its default. A read fault throws; an unreadable record is logged and
	 * ignored, which costs this device its local choices but no tally.
	 */
	async restoreState(): Promise<void> {
		const text = await this.options.storage?.state.load()
		if (text === undefined) return
		try {
			const saved = JSON.parse(text) as Partial<LocalState>
			// Settings are one record: a field added since it was saved keeps its default too.
			Object.assign(this.local, saved, { settings: { ...this.local.settings, ...saved.settings } })
		} catch (error) {
			console.warn('taleus-model: ignoring unreadable saved device state:', error)
		}
	}

	/** Record that device-local state changed: saved in the background, in order. */
	changed(): void {
		const storage = this.options.storage
		if (!storage) return
		const text = JSON.stringify(this.local)
		this.saving = this.saving
			.then(() => storage.state.save(text))
			.catch(error => console.warn('taleus-model: saving device state failed:', error))
	}

	/** Resolves once every save asked for so far has finished. */
	saved(): Promise<void> {
		return this.saving
	}

	async stop(): Promise<void> {
		this.unwatch?.()
		// No step starts after this, and one under way finishes before the engine closes under it.
		this.stopped = true
		await this.agentRun
		await this.engine?.close()
	}

	/** The certificate this party shows a counterparty: its name and what it chose to disclose. */
	certificate(): Record<string, string> {
		return { ...(this.local.displayName ? { name: this.local.displayName } : {}), ...this.local.disclosed }
	}

	async tally(id: string): Promise<Tally | undefined> {
		if (!this.engine) return undefined
		const cached = this.tallies.get(id)
		if (cached) return cached
		// A tally this session has read before is known even while its strand is not readable yet
		// (the node starting, a strand rebuilt); opening it waits for the strand.
		const known = id in this.local.lastSummaries || (await this.options.store.list()).some(ref => ref.id === id)
		if (!known) return undefined
		await this.mustBeReadable(id)
		// Opened afresh each time, not kept: a tally opened before its seats are written (a strand
		// announced readable while it is being founded) takes its role on a guess, and a kept one
		// would act on that guess for good. The store and its reads are shared, so this is cheap.
		return await this.engine.open({ id })
	}

	/**
	 * Throw `TallyUnreadableError` for a tally waiting would never bring: one this device no longer
	 * holds, one it could not start, or one whose schema is newer than this app. One starting or on its first sync is waited for, as the
	 * store does (bounded by its patience): an act right after a restart should go through.
	 */
	private async mustBeReadable(id: string): Promise<void> {
		const condition = await this.engine?.condition({ id })
		if (condition?.kind === 'missing') throw new TallyUnreadableError(id, 'missing')
		if (condition?.kind === 'failed') throw new TallyUnreadableError(id, 'failed', condition.reason)
		if (condition?.kind === 'outdated') throw new TallyUnreadableError(id, 'outdated')
	}

	/** Why a tally cannot be read now, or nothing when it can (as far as can be said without reading it). */
	async unreadable(id: string): Promise<Unreadable | undefined> {
		const condition = await this.engine?.condition({ id })
		return condition && condition.kind !== 'readable' ? condition.kind : undefined
	}

	/**
	 * Every tally that can be read, read. One that cannot -- its data out of reach just now, or not
	 * readable at all -- is left out rather than failing the rest; the list shows it as last read.
	 */
	async views(): Promise<{ tally: Tally; view: TallyView }[]> {
		if (!this.engine) return []
		const out: { tally: Tally; view: TallyView }[] = []
		for (const ref of await this.options.store.list()) {
			const read = await this.readable(ref.id)
			if (read) out.push(read)
		}
		return out
	}

	/** One tally and its view, or nothing when it cannot be read now (logged). */
	private async readable(id: string): Promise<{ tally: Tally; view: TallyView } | undefined> {
		try {
			const tally = await this.tally(id)
			return tally ? { tally, view: await tally.read() } : undefined
		} catch (error) {
			if (!(error instanceof TallyUnreadableError) && !storeUnavailable(error)) throw error
			console.warn(`taleus-model: tally ${id} is not readable just now:`, describeThrown(error))
			return undefined
		}
	}

	remember(id: string, tally: Tally): void {
		this.tallies.set(id, tally)
	}

	/** The unit a tally is in: agreed in its contract, or intended while it is still forming. */
	unitOf(view: TallyView): Unit {
		if (view.contract || view.offer) return { denom: view.denomination, divisor: view.denominationDivisor }
		return this.local.units[view.ref.id] ?? { denom: view.denomination, divisor: view.denominationDivisor }
	}

	/** True while a run is queued and has not started: a further request joins it. */
	private queued = false
	/** Set by `stop`: the agent takes no further step. */
	private stopped = false

	/**
	 * Run the agent once more, after whatever is already running. Serialized, so two changes
	 * arriving together cannot both decide to publish the same terms; and coalesced, so a burst
	 * of changes -- a commit touches several tables, each a watch -- queues one run, not one per
	 * change. A run reads every tally, which on a phone takes seconds, so an uncoalesced queue
	 * would grow faster than the agent could drain it.
	 */
	advance(): Promise<void> {
		if (this.stopped) return this.agentRun
		this.runs++
		if (this.queued) return this.agentRun
		this.queued = true
		this.agentRun = this.agentRun
			.then(async () => {
				this.queued = false
				if (!this.stopped) await this.step()
			})
			.catch(error => {
				console.warn('taleus-model agent:', error)
			})
		return this.agentRun
	}

	/** Resolves once the agent has nothing left in hand. */
	settled(): Promise<void> {
		return this.agentRun
	}

	/**
	 * An offer waiting on this party: keep a copy of its contract, and (for the simulated
	 * counterparty) accept it -- but only a contract that can be read in full. One that cannot is
	 * a reason to decline: nobody should be bound by text they cannot read.
	 */
	private async consider(tally: Tally, contractCid: string): Promise<void> {
		const contract = await this.library.gather(contractCid, tally)
		if (contract.missing.length > 0) {
			console.warn(`taleus-model: the offer on ${tally.ref.id} names a contract missing ${contract.missing.join(', ')}`)
			return
		}
		if (this.options.acceptOffers) noted('accepting the offer', tally.ref.id, await tally.acceptContract())
	}

	/**
	 * The protocol steps that follow from the state of each tally, and that no person needs to
	 * decide: the inviter names a tally once the invitee is seated; each party publishes the terms
	 * it already chose; the inviter then proposes the contract. Accepting it is a decision, so the
	 * agent stops there -- the offer waits for a person.
	 */
	private async step(): Promise<void> {
		await finishPendingAccepts(this)
		for (const { tally, view } of await this.views()) {
			if (view.counterparty.sid === '') {
				// Nobody has taken the other seat yet -- or they have, and only the stock party
				// can name the tally. `establish` says which, harmlessly, either way.
				// "Not seated yet" is the expected answer until the other party takes its seat.
				if (view.role === 'stock') noted('naming the tally', view.ref.id, await tally.establish(), ['not-found'])
				continue
			}
			if (view.state === 'offered') {
				if (view.offer?.by === 'them') await this.consider(tally, view.offer.contractCid)
				continue
			}
			if (view.state !== 'forming') continue
			const intended = this.local.intended[view.ref.id]
			if (!intended) continue
			if (!view.terms.mine) {
				const offered = await tally.offerCredit({
					limit: { units: intended.creditLimit.units, denomination: view.denomination },
					callDays: intended.noticeDays,
				})
				noted('offering its terms', view.ref.id, offered)
				continue
			}
			if (intended.propose && view.terms.theirs) {
				const contract = await this.library.gather(intended.propose.agreementId)
				if (contract.missing.length > 0) {
					console.warn(`taleus-model: not offering ${view.ref.id}: its contract is missing ${contract.missing.join(', ')}`)
					continue
				}
				const proposed = await tally.offerContract({
					contractCid: intended.propose.agreementId,
					documents: contract.documents,
					denomination: this.local.units[view.ref.id]?.denom ?? view.denomination,
					denominationDivisor: this.local.units[view.ref.id]?.divisor ?? view.denominationDivisor,
				})
				noted('proposing the contract', view.ref.id, proposed)
			}
		}
	}
}

/**
 * What became of one of the agent's acts. A refusal is logged unless it is one the step expects
 * (`expected`): the agent acts again on the next change, but a refusal nobody sees is how a tally
 * sits unformed with no sign of why.
 */
function noted(what: string, tallyId: string, result: CoreResult<unknown>, expected: readonly string[] = []): void {
	if (result.ok || expected.includes(result.refusal.code)) return
	console.warn(`taleus-model agent: ${what} on ${tallyId} was refused (${result.refusal.code}): ${result.refusal.message}`)
}

/** The identity as kept: its sid (the genesis key's address, which survives a rotation) and current key. */
interface IdentityRecord {
	v: 1
	sid: string
	publicKey: string
	secretKey: string
}

function serializeIdentity(identity: PartyIdentity): string {
	const record: IdentityRecord = {
		v: 1,
		sid: identity.sid,
		publicKey: identity.signer.publicKey,
		secretKey: toHex(identity.signer.secretKey),
	}
	return JSON.stringify(record)
}

function parseIdentity(text: string): PartyIdentity {
	const record = JSON.parse(text) as Partial<IdentityRecord>
	if (record.v !== 1 || typeof record.sid !== 'string' || typeof record.publicKey !== 'string' || typeof record.secretKey !== 'string') {
		throw new Error('the kept identity is not one this version can read')
	}
	return { sid: record.sid, signer: localSigner({ publicKey: record.publicKey, secretKey: fromHex(record.secretKey) }) }
}

function toHex(bytes: Uint8Array): string {
	return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('')
}

function fromHex(hex: string): Uint8Array {
	const bytes = new Uint8Array(hex.length / 2)
	for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
	return bytes
}
