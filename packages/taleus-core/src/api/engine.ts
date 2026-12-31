import { sign as signBytes } from '../crypto/index.js'
import { bytesToHex, fromText, toText } from '../crypto/digest.js'
import { newInvitation, newKey, sidFor, signText, type KeyPairText } from '../store/index.js'
import { actKey, closeKey, declineKey, type RowWrite } from '../store/strand.js'
import { publishCertificate } from '../tally/certificates.js'
import { chitDelta, issueChit } from '../tally/chits.js'
import { requestClose as closeRow } from '../tally/close.js'
import { storeDocument } from '../tally/documents.js'
import { createTally, seatFoil, seatStock } from '../tally/formation.js'
import { declineInvoice, requestPayment } from '../tally/invoices.js'
import {
	addKey as addKeyRow,
	adoptKey,
	adoptionClaim,
	revokeKey as revokeKeyRow,
} from '../tally/keys.js'
import { agentsText, publishTradingVariables } from '../tally/trading.js'
import {
	proposeContract,
	publishCreditTerms,
	signContract,
	type Side,
} from '../tally/negotiation.js'
import { attempt, locally, no, ok, uniqueViolation } from './refusal.js'
import { DeliveryWatch, TRAVELLING } from './delivery-watch.js'
import { SharedReadStore } from './shared-reads.js'
import type {
	AcceptRequest,
	ActOptions,
	Amount,
	Balances,
	Change,
	ChangeKind,
	Delivery,
	ContractOffer,
	CreditOffer,
	CreditTerms,
	Entry,
	Environment,
	HistoryQuery,
	IsoDate,
	InvitationTicket,
	InviteRequest,
	KeyAddition,
	KeyClaim,
	KeyRecord,
	KeyRevocation,
	LiftCapacity,
	PartyIdentity,
	LiftDirection,
	LiftSurface,
	LocalSigner,
	PaymentRequest,
	PaymentRequestDraft,
	PendingInvitation,
	PendingLiftView,
	Payment,
	Result,
	Role,
	StoredDocument,
	Taleus,
	Tally,
	TallyRef,
	TallyState,
	TallyCondition,
	TallyStore,
	TallySummary,
	TallyView,
	TravellingAct,
	TradingPolicy,
	TradingPolicyChange,
	Unsubscribe,
	UnrecordedAct,
} from './types.js'

/**
 * The engine: the domain over the schema.
 *
 * Everything here is translation. The row builders in `src/tally/` already know how to sign a
 * chit or a close request; what they do not know is which side the caller is, what the running
 * balance is, what the next ledger number is, or how to say no in a way a consumer can act on.
 * That is this file, and it is deliberately the only place that knows both languages.
 */

const PROTOCOL = 'taleus/1'

/**
 * A new party identity: a fresh genesis key, and the Sid derived from it.
 *
 * A Sid is the content address of the party's genesis key (`docs/identity.md`), so a host
 * cannot sensibly invent one -- it has to come from here. The core keeps neither half: the host
 * persists the signer's secret wherever its platform keeps keys (a phone's secure store, a
 * server's key file) and hands both back to `openTaleus` on the next start.
 */
export function createPartyIdentity(): { sid: string; signer: LocalSigner } {
	const key = newKey()
	return { sid: sidFor(key.publicKey), signer: localSigner(key) }
}

/**
 * Adapt a key pair to a signer. The bridge until the row builders sign asynchronously.
 *
 * `sign` signs exactly the bytes it is handed -- for a Taleus record, a digest's raw bytes,
 * which is what the schema's `verify` checks -- and answers in the schema's text form. That is
 * the whole contract a secure enclave or hardware token has to meet.
 */
export function localSigner(pair: KeyPairText): LocalSigner {
	return {
		publicKey: pair.publicKey,
		secretKey: pair.secretKey,
		sign: async message => toText(signBytes(pair.secretKey, message)),
	}
}

const asPair = (signer: LocalSigner): KeyPairText => ({
	publicKey: signer.publicKey,
	secretKey: signer.secretKey,
})

const amount = (units: number, denomination: string): Amount => ({
	// `Balance * -1` on a zero is `-0`, which `Object.is` and deep-equality both notice.
	units: (units ?? 0) + 0,
	denomination,
})

const sideOf = (role: Role): Side => (role === 'stock' ? 'S' : 'F')
const other = (role: Role): Role => (role === 'stock' ? 'foil' : 'stock')

interface Core {
	Cid: string
	StockSid: string
	FoilSid: string
	CreatedAt: string
}

class TallyEngine implements Tally {
	constructor(
		readonly ref: TallyRef,
		readonly role: Role,
		private readonly store: SharedReadStore,
		private readonly env: Required<Pick<Environment, 'signer' | 'sid'>> & Environment,
	) {}

	private get side(): Side {
		return sideOf(this.role)
	}

	private now(): string {
		return this.env.now ? this.env.now() : new Date().toISOString().slice(0, 10)
	}

	private newId(): string {
		return this.env.newId ? this.env.newId() : `id:${bytesToHex(randomBytes(12))}`
	}

	/** The current instant, UTC, in the one shape `Ledger.At` takes. */
	private instant(): string {
		return this.env.clock ? this.env.clock() : new Date().toISOString()
	}

	private act(options?: ActOptions) {
		return {
			signer: asPair(options?.signer ?? this.env.signer),
			on: options?.on ?? this.now(),
			at: this.instant(),
			id: options?.id ?? this.newId(),
		}
	}

	private async one<T>(sql: string, params?: unknown[]): Promise<T | undefined> {
		return (await this.store.query<T>(sql, params))[0]
	}

	private async core(): Promise<Core | undefined> {
		return this.one<Core>('select Cid, StockSid, FoilSid, CreatedAt from App.TallyCore')
	}

	/** Every act after formation binds the tally's id, so most of them need this first. */
	private async requireCore(): Promise<Core> {
		const core = await this.core()
		if (!core) {
			throw new NotEstablished()
		}
		return core
	}

	private async denomination(): Promise<{ code: string; divisor: number }> {
		const row = await this.one<{ Denomination: string; DenominationDivisor: number }>(
			'select Denomination, DenominationDivisor from App.TallyContract order by Number desc limit 1',
		)
		const proposal = row
			? undefined
			: await this.one<{ Denomination: string; DenominationDivisor: number }>(
					'select Denomination, DenominationDivisor from App.TallyContractProposal',
				)
		const chosen = row ?? proposal
		return { code: chosen?.Denomination ?? 'CHIP', divisor: chosen?.DenominationDivisor ?? 1 }
	}

	private async state(): Promise<TallyState> {
		if (!(await this.core())) return 'forming'
		const contract = await this.one<{ Number: number }>('select Number from App.TallyContract limit 1')
		if (!contract) {
			const proposal = await this.one('select SequenceNumber from App.TallyContractProposal')
			return proposal ? 'offered' : 'forming'
		}
		const close = await this.one<{ State: TallyState }>('select State from App.CloseState')
		return close?.State ?? 'open'
	}

	/* ── reading ─────────────────────────────────────────────────────────── */

	/**
	 * The whole view, its parts read concurrently: on a replicated store a read can wait on the other
	 * member, and a dozen waits taken in turn are a dozen times one.
	 */
	async read(): Promise<TallyView> {
		const [core, { code, divisor }] = await Promise.all([this.core(), this.denomination()])
		const mySid = this.env.sid
		const theirSid = core ? (core.StockSid === mySid ? core.FoilSid : core.StockSid) : ''
		const [state, myCertificate, theirCertificate, balances, myTerms, theirTerms, myTrading, theirTrading, contract, offer, close] =
			await Promise.all([
				this.state(),
				this.certificateOf(mySid),
				theirSid ? this.certificateOf(theirSid) : undefined,
				this.balances(),
				this.termsOf(mySid, code),
				theirSid ? this.termsOf(theirSid, code) : undefined,
				this.tradingOf(mySid, code),
				theirSid ? this.tradingOf(theirSid, code) : undefined,
				this.contractView(),
				this.offerView(),
				this.closeView(),
			])
		return {
			ref: this.ref,
			role: this.role,
			state,
			denomination: code,
			denominationDivisor: divisor,
			me: identity(mySid, myCertificate),
			counterparty: identity(theirSid, theirCertificate),
			balances,
			terms: { mine: myTerms, theirs: theirTerms },
			trading: { mine: myTrading, theirs: theirTrading },
			...contract,
			...offer,
			...close,
			...this.reachView(),
			createdAt: core?.CreatedAt ?? '',
		}
	}

	/** Whether the counterparty's side answers, and what of this party's is still on its way to it. */
	private reachView(): Pick<TallyView, 'reach' | 'travelling'> {
		const reach = this.store.reach()
		const travelling = this.travelling()
		return {
			...(reach ? { reach } : {}),
			...(travelling.length ? { travelling } : {}),
		}
	}

	private travelling(): TravellingAct[] {
		const acts: TravellingAct[] = []
		for (const { write, status, since } of this.store.followedWrites()) {
			const kind = TRAVELLING_KINDS[write.table]
			if (!kind || !TRAVELLING.includes(status.state)) continue
			acts.push({
				kind,
				state: status.state,
				...(since ? { since } : {}),
				...(status.stalled ? { stalled: true as const } : {}),
			})
		}
		return acts.sort((a, b) => (a.since ?? '').localeCompare(b.since ?? ''))
	}

	async document(cid: string): Promise<StoredDocument | undefined> {
		const row = await this.one<{ Json: string }>('select Json from App.Document where Cid = ?', [cid])
		return row ? { cid, json: row.Json } : undefined
	}

	private async contractView(): Promise<Pick<TallyView, 'contract'>> {
		const row = await this.one<{ Number: number; ContractCid: string }>(
			'select Number, ContractCid from App.TallyContract order by Number desc limit 1',
		)
		if (!row) return {}
		return {
			contract: { cid: row.ContractCid, revision: row.Number, agreedOn: (await this.core())?.CreatedAt ?? '' },
		}
	}

	private async offerView(): Promise<Pick<TallyView, 'offer'>> {
		if (await this.one('select Number from App.TallyContract limit 1')) return {}
		const proposal = await this.one<{ Proposer: Side; ContractCid: string }>(
			'select Proposer, ContractCid from App.TallyContractProposal',
		)
		if (!proposal) return {}
		return { offer: { contractCid: proposal.ContractCid, by: proposal.Proposer === this.side ? 'me' : 'them' } }
	}

	private async closeView(): Promise<
		Pick<TallyView, 'closeRequestedBy' | 'closeDelivery' | 'closeMayFail' | 'closeStalled'>
	> {
		const rows = await this.store.query<{ Requester: Side }>('select Requester from App.CloseRequest')
		if (rows.length === 0) return {}
		const mine = this.deliveryOf(closeKey(this.side))
		const marks = {
			...(mine.delivery ? { closeDelivery: mine.delivery } : {}),
			...(mine.mayFail ? { closeMayFail: true as const } : {}),
			...(mine.stalled ? { closeStalled: true as const } : {}),
		}
		if (rows.length > 1) return { closeRequestedBy: 'both', ...marks }
		return { closeRequestedBy: rows[0].Requester === this.side ? 'me' : 'them', ...marks }
	}

	/** Where one of this party's acts stands on its way to the counterparty, by its `actKey`. */
	private deliveryOf(key: string): { delivery?: Delivery; mayFail?: true; stalled?: true } {
		const status = this.store.writeStatus(key)
		return {
			...(status ? { delivery: status.state } : {}),
			...(status?.mayFail ? { mayFail: true as const } : {}),
			...(status?.stalled ? { stalled: true as const } : {}),
		}
	}

	private async termsOf(sid: string, denomination: string): Promise<CreditTerms | undefined> {
		const filed = await this.store.query<{
			Revision: number
			CreditLimit: number
			CallDays: number
			EffectiveDate: string
		}>(
			`select Revision, CreditLimit, CallDays, EffectiveDate from App.CreditTerms
			 where Sid = ? order by Revision desc`,
			[sid],
		)
		if (filed.length === 0) return undefined
		const inForce = await this.one<{ CreditLimit: number }>(
			'select CreditLimit from App.CurrentCreditLimit where Sid = ?',
			[sid],
		)
		// The newest revision is not necessarily the one governing: a restrictive change owes
		// notice, and until that passes an earlier revision is still what binds.
		const effective =
			filed.find(r => r.CreditLimit === inForce?.CreditLimit) ?? filed[filed.length - 1]
		const latest = filed[0]
		const shape = (r: (typeof filed)[number]): Omit<CreditTerms, 'pending'> => ({
			revision: r.Revision,
			limit: amount(r.CreditLimit, denomination),
			callDays: r.CallDays,
			effectiveFrom: r.EffectiveDate,
		})
		return {
			...shape(effective),
			...(latest.Revision !== effective.Revision ? { pending: shape(latest) } : {}),
		}
	}

	private async tradingOf(sid: string, denomination: string): Promise<TradingPolicy | undefined> {
		const row = await this.one<{
			Revision: number
			Target: number
			Bound: number
			Reward: number
			Clutch: number
			Agents: string
		}>(
			`select Revision, Target, Bound, Reward, Clutch, Agents from App.TradingVariable
			 where Sid = ? order by Revision desc limit 1`,
			[sid],
		)
		if (!row) return undefined
		return {
			revision: row.Revision,
			target: amount(row.Target, denomination),
			bound: amount(row.Bound, denomination),
			reward: row.Reward,
			clutch: row.Clutch,
			agents: JSON.parse(row.Agents) as string[],
		}
	}

	async setTradingPolicy(change: TradingPolicyChange): Promise<Result<TradingPolicy>> {
		return this.guarded(async core => {
			const { signer } = this.act(change)
			const { code } = await this.denomination()
			// Each revision is a complete statement, so anything the caller left out keeps the
			// value it already has -- a party raising its bound should not silently zero its
			// reward. Nothing published yet means the all-zero defaults.
			const standing = await this.tradingOf(this.env.sid, code)
			const next: TradingPolicy = {
				revision: (standing?.revision ?? 0) + 1,
				target: change.target ?? standing?.target ?? amount(0, code),
				bound: change.bound ?? standing?.bound ?? amount(0, code),
				reward: change.reward ?? standing?.reward ?? 0,
				clutch: change.clutch ?? standing?.clutch ?? 0,
				agents: JSON.parse(agentsText(change.agents ?? standing?.agents ?? [])) as string[],
			}
			await this.store.apply([
				publishTradingVariables({
					sid: this.env.sid,
					tallyCid: core.Cid,
					revision: next.revision,
					target: next.target.units,
					bound: next.bound.units,
					reward: next.reward,
					clutch: next.clutch,
					agents: next.agents,
					signer,
				}),
			])
			return next
		})
	}

	async balances(): Promise<Balances> {
		const { code } = await this.denomination()
		const mySid = this.env.sid
		const settled = await this.one<{ Balance: number }>(
			'select Balance from App.PerspectiveBalance where Sid = ?',
			[mySid],
		)
		const projected = await this.one<{ Balance: number }>(
			'select Balance from App.ReservedPerspectiveBalance where Sid = ?',
			[mySid],
		)
		const asked = await this.store.query<{ Requester: Side; Units: number }>(
			'select Requester, Units from App.OpenInvoice',
		)
		const sum = (which: Side) =>
			asked.filter(r => r.Requester === which).reduce((n, r) => n + r.Units, 0)

		const settledUnits = (settled?.Balance ?? 0) + 0
		const projectedUnits = (projected?.Balance ?? 0) + 0
		return {
			settled: amount(settledUnits, code),
			undelivered: amount(this.undeliveredUnits() + 0, code),
			projected: amount(projectedUnits, code),
			requested: {
				toMe: amount(sum(this.side), code),
				byMe: amount(sum(this.side === 'S' ? 'F' : 'S'), code),
			},
			capacity: await this.capacity(settledUnits, projectedUnits, code),
		}
	}

	/**
	 * What is left before a credit limit stops the next act, in each direction.
	 *
	 * Both gates are consulted -- the settled balance and the projected one -- and the tighter
	 * wins, because the engine checks both. It is an **optimistic** bound while the projection
	 * nets opposite-direction pledges (`feat-schema-directional-reserve`).
	 */
	private async capacity(settled: number, projected: number, code: string): Promise<Balances['capacity']> {
		const core = await this.core()
		if (!core) return { canReceive: amount(0, code), canSend: amount(0, code) }
		const theirSid = core.StockSid === this.env.sid ? core.FoilSid : core.StockSid
		const limit = async (sid: string) =>
			(await this.one<{ CreditLimit: number }>(
				'select CreditLimit from App.CurrentCreditLimit where Sid = ?',
				[sid],
			))?.CreditLimit ?? 0
		const mine = await limit(this.env.sid)
		const theirs = await limit(theirSid)
		const room = (headroom: number) => Math.max(0, headroom)
		return {
			// My own limit caps how far I may be owed; theirs caps how far I may owe.
			canReceive: amount(room(Math.min(mine - settled, mine - projected)), code),
			canSend: amount(room(Math.min(theirs + settled, theirs + projected)), code),
		}
	}

	async history(query?: HistoryQuery): Promise<Entry[]> {
		const { code } = await this.denomination()
		// `Date >= ?`, a predicate on the bare column: dates are `YYYY-MM-DD` by their `IsISODate` check,
		// so text order is date order, and only a predicate on the bare column can use the
		// `LedgerByDate` index. A function of the column cannot.
		const rows = await this.store.query<LedgerRow>(
			`select ${LEDGER_COLUMNS} from App.Ledger
			 ${query?.since ? 'where Date >= ?' : ''}
			 order by Date desc, At desc, Id desc ${query?.limit ? 'limit ?' : ''}`,
			[...(query?.since ? [query.since] : []), ...(query?.limit ? [query.limit] : [])],
		)
		// The ledger stores no running balance (it is a set; `SettledBalance` is its sum), so the
		// balance after each entry is walked back from today's: the newest entry leaves the tally at
		// the current balance, and each older one at that less the entries after it. The window is
		// always the newest entries (`since` and `limit` both trim from the old end), so the walk
		// starts right whatever the filter.
		let after = await this.settledStockBalance()
		return rows.map(r => {
			const entry = this.entryFrom(r, after, code)
			after -= chitDelta(r.Issuer, r.Units)
			return entry
		})
	}

	/**
	 * Of the settled balance, what this party's own chits moved that the counterparty does not hold
	 * yet, from this party's side: each followed chit still on its way. Not an `unconfirmed` one:
	 * nothing will say whether it arrived, and it may well have.
	 */
	private undeliveredUnits(): number {
		let units = 0
		for (const { write, status } of this.store.followedWrites()) {
			if (write.table !== 'Ledger' || !TRAVELLING.includes(status.state)) continue
			// This party's own chit lowers its own balance by what it gives.
			units -= Number(write.row.Units)
		}
		return units
	}

	async unrecorded(): Promise<UnrecordedAct[]> {
		const { code } = await this.denomination()
		const acts: UnrecordedAct[] = []
		for (const { write, status } of this.store.followedWrites()) {
			if (status.state !== 'not-recorded') continue
			const act = unrecordedAct(write, status.reason ?? 'refused', code)
			if (act) acts.push(act)
		}
		return acts
	}

	acknowledge(actId: string): void {
		this.store.acknowledge(actId)
	}

	/** The settled balance, stock-perspective (`SettledBalance`). */
	private async settledStockBalance(): Promise<number> {
		return (await this.one<{ Balance: number }>('select Balance from App.SettledBalance'))?.Balance ?? 0
	}

	/** One ledger row, from this party's side, given the stock-perspective balance just after it. */
	private entryFrom(r: LedgerRow, stockBalanceAfter: number, code: string): Entry {
		const mine = this.side === 'S' ? 'F' : 'S' // the issuer whose chit raises MY balance
		const sign = this.role === 'stock' ? 1 : -1
		// Only this party's own direct chits travel from here; the counterparty's arrived.
		const mineToSend = r.Issuer === this.side && r.Kind !== 'lift'
		const datedAhead = !mineToSend && r.Kind !== 'lift' && r.At !== null && aheadOf(r.At, this.instant())
		return {
			...(mineToSend ? this.deliveryOf(r.Id) : {}),
			...(r.At ? { madeAt: r.At } : {}),
			...(datedAhead ? { datedAhead: true as const } : {}),
			id: r.Id,
			at: r.Date,
			amount: amount(r.Units, code),
			direction: r.Issuer === mine ? 'in' : 'out',
			balanceAfter: amount(stockBalanceAfter * sign + 0, code),
			origin: r.Kind === 'lift' ? 'lift' : 'payment',
			...(r.InvoiceId ? { requestId: r.InvoiceId } : {}),
			...(r.Reference ? { reference: r.Reference } : {}),
			...(r.Memo ? { memo: r.Memo } : {}),
		}
	}

	async requests(): Promise<PaymentRequest[]> {
		const { code } = await this.denomination()
		const rows = await this.store.query<{
			Id: string
			Requester: Side
			Units: number
			Date: string
			ExpiryDate: string | null
			State: PaymentRequest['state']
		}>('select Id, Requester, Units, Date, ExpiryDate, State from App.InvoiceState')
		return rows.map(r => {
			const mine = r.Requester === this.side
			return {
				id: r.Id,
				from: mine ? 'me' : 'counterparty',
				amount: amount(r.Units, code),
				requestedOn: r.Date,
				...(r.ExpiryDate ? { expiresOn: r.ExpiryDate } : {}),
				state: r.State,
				// This party's act on it: the request it made, or its decline of theirs.
				...this.deliveryOf(mine ? r.Id : declineKey(r.Id)),
			}
		})
	}

	async keys(): Promise<KeyRecord[]> {
		const added = await this.store.query<{ PublicKey: string; Revision: number }>(
			'select PublicKey, Revision from App.PartyKey where Sid = ? order by Revision',
			[this.env.sid],
		)
		const adopted = await this.store.query<{ PublicKey: string }>(
			'select PublicKey from App.PartyKeyAdoption where Sid = ?',
			[this.env.sid],
		)
		const revoked = new Set(
			(
				await this.store.query<{ PublicKey: string }>(
					'select PublicKey from App.PartyKeyRevocation where Sid = ?',
					[this.env.sid],
				)
			).map(r => r.PublicKey),
		)
		return [
			...added.map(k => ({
				publicKey: k.PublicKey,
				revision: k.Revision,
				origin: 'added' as const,
				revoked: revoked.has(k.PublicKey),
			})),
			...adopted.map(k => ({
				publicKey: k.PublicKey,
				revision: 0,
				origin: 'adopted' as const,
				revoked: revoked.has(k.PublicKey),
			})),
		]
	}

	/* ── acting ──────────────────────────────────────────────────────────── */

	async establish(options?: ActOptions): Promise<Result<void>> {
		if (this.role !== 'stock') {
			return no(locally('not-authorized', 'only the stock party names the tally'))
		}
		if (await this.core()) {
			return no(locally('already-exists', 'this tally is already established'))
		}
		const stock = await this.one<{ Sid: string }>('select Sid from App.Stock')
		const foil = await this.one<{ Sid: string }>('select Sid from App.Foil')
		if (!stock || !foil) {
			return no(locally('not-found', 'the counterparty has not taken their seat yet'))
		}
		const { signer, on } = this.act(options)
		return attempt(async () => {
			await this.store.apply(
				createTally({
					stockSid: stock.Sid,
					foilSid: foil.Sid,
					protocolVersion: PROTOCOL,
					createdAt: on,
					signer,
				}),
			)
		})
	}

	async offerCredit(offer: CreditOffer): Promise<Result<CreditTerms>> {
		return this.guarded(async core => {
			const { signer, on } = this.act(offer)
			const prior = await this.one<{ Revision: number }>(
				'select max(Revision) as Revision from App.CreditTerms where Sid = ?',
				[this.env.sid],
			)
			const revision = (prior?.Revision ?? 0) + 1
			await this.store.apply([
				publishCreditTerms({
					sid: this.env.sid,
					tallyCid: core.Cid,
					revision,
					creditLimit: offer.limit.units,
					callDays: offer.callDays,
					date: on,
					effectiveDate: offer.effectiveFrom ?? on,
					signer,
				}),
			])
			return {
				revision,
				limit: offer.limit,
				callDays: offer.callDays,
				effectiveFrom: offer.effectiveFrom ?? on,
			}
		})
	}

	async offerContract(offer: ContractOffer): Promise<Result<void>> {
		return this.guarded(async core => {
			const { signer } = this.act(offer)
			const revisions = await this.termsRevisions(core)
			if (!revisions) throw new MissingTerms()
			await this.store.apply([
				...offer.documents.map(storeDocument),
				proposeContract({
					tallyCid: core.Cid,
					sequenceNumber: 1,
					contractCid: offer.contractCid,
					proposer: this.side,
					...revisions,
					...(offer.denomination ? { denomination: offer.denomination } : {}),
					...(offer.denominationDivisor !== undefined
						? { denominationDivisor: offer.denominationDivisor }
						: {}),
					signer,
				}),
			])
		})
	}

	async acceptContract(options?: ActOptions): Promise<Result<void>> {
		return this.guarded(async core => {
			const proposal = await this.one<{
				SequenceNumber: number
				ContractCid: string
				Proposer: Side
				StockCreditTermsRevision: number
				FoilCreditTermsRevision: number
				Denomination: string
				DenominationDivisor: number
				SignerKey: string
				ContractSignature: string
			}>('select * from App.TallyContractProposal')
			if (!proposal) throw new NoProposal()
			const { signer } = this.act(options)
			await this.store.apply([
				signContract({
					tallyCid: core.Cid,
					number: proposal.SequenceNumber,
					contractCid: proposal.ContractCid,
					stockCreditTermsRevision: proposal.StockCreditTermsRevision,
					foilCreditTermsRevision: proposal.FoilCreditTermsRevision,
					denomination: proposal.Denomination,
					denominationDivisor: proposal.DenominationDivisor,
					proposer: proposal.Proposer,
					proposerSignerKey: proposal.SignerKey,
					proposerSignature: proposal.ContractSignature,
					accepter: signer,
				}),
			])
		})
	}

	private async termsRevisions(
		core: Core,
	): Promise<{ stockCreditTermsRevision: number; foilCreditTermsRevision: number } | undefined> {
		const latest = async (sid: string) =>
			(
				await this.one<{ Revision: number }>(
					'select max(Revision) as Revision from App.CreditTerms where Sid = ?',
					[sid],
				)
			)?.Revision
		const stock = await latest(core.StockSid)
		const foil = await latest(core.FoilSid)
		if (stock === undefined || stock === null || foil === undefined || foil === null) return undefined
		return { stockCreditTermsRevision: stock, foilCreditTermsRevision: foil }
	}

	/**
	 * Give value -- once, however many times it is attempted.
	 *
	 * A payment is one event with one `id`, minted when the caller first asks and held across
	 * every attempt ("Client-Generated Keys and Retrying a Write", Sereus's schema guide). That
	 * matters because a write can fail without settling whether it landed: a commit can be
	 * accepted while its reply is lost. So:
	 *
	 * - **Read before writing.** If a chit with this id is already stored, the earlier attempt
	 *   landed; report it, write nothing. The id is the ledger's primary key, so this is a
	 *   guarantee rather than a courtesy -- a lookup that wrongly came back empty leads to an
	 *   insert the key refuses, never to a second payment.
	 *
	 * Nothing else can refuse the write for being concurrent: the ledger is a set, keyed by fresh
	 * ids, with no running number or balance two parties could both claim at once.
	 */
	async pay(payment: Payment): Promise<Result<Entry>> {
		return this.guarded(async core => {
			const { signer, on, at, id } = this.act(payment)
			const { code } = await this.denomination()
			for (;;) {
				const stored = await this.one<LedgerRow>(`select ${LEDGER_COLUMNS} from App.Ledger where Id = ?`, [id])
				if (stored) {
					if (!sameChit(stored, this.side, payment)) throw new EventIdReused(id)
					return this.entryFrom(stored, await this.settledStockBalance(), code)
				}
				try {
					return await this.writeChit(core, payment, { id, on, at }, signer, code)
				} catch (error) {
					// It landed after all -- ours, from an attempt whose reply went missing. Loop, and
					// the read above returns it.
					if (uniqueViolation(error)?.table === 'Ledger') continue
					throw error
				}
			}
		})
	}

	/** One attempt at a chit: sign it under the contract in force, and write it. */
	private async writeChit(
		core: Core,
		payment: Payment,
		{ id, on, at }: { id: string; on: IsoDate; at: string },
		signer: KeyPairText,
		code: string,
	): Promise<Entry> {
		const contract = await this.one<{ Number: number }>(
			'select Number from App.TallyContract order by Number desc limit 1',
		)
		if (!contract) throw new NotOpen()
		const before = await this.settledStockBalance()
		const row = issueChit({
			tallyCid: core.Cid,
			contractNumber: contract.Number,
			id,
			issuer: this.side,
			issuerSid: this.env.sid,
			units: payment.amount.units,
			date: on,
			at,
			...(payment.answers ? { invoiceId: payment.answers } : {}),
			...(payment.reference ? { reference: payment.reference } : {}),
			...(payment.memo ? { memo: payment.memo } : {}),
			signer,
		})
		await this.store.apply([row])
		return this.entryFrom(row.row as unknown as LedgerRow, before + chitDelta(this.side, payment.amount.units), code)
	}

	/**
	 * Ask to be paid -- once, however many times it is attempted. The same discipline as `pay`:
	 * the request's id is its idempotency key (it is the `Invoice` primary key), so a retry
	 * reads before it writes and reports a request that already landed instead of refusing it.
	 */
	async requestPayment(draft: PaymentRequestDraft): Promise<Result<PaymentRequest>> {
		return this.guarded(async core => {
			const { signer, on, id } = this.act(draft)
			for (;;) {
				const stored = await this.one<InvoiceRow>(
					'select Requester, Units, ExpiryDate, Reference, Memo from App.Invoice where Id = ?',
					[id],
				)
				if (stored) {
					if (!sameRequest(stored, this.side, draft)) throw new EventIdReused(id)
					const request = (await this.requests()).find(r => r.id === id)
					if (request) return request
				}
				try {
					await this.store.apply([
						requestPayment({
							tallyCid: core.Cid,
							id,
							requester: this.side,
							units: draft.amount.units,
							date: on,
							...(draft.expiresOn ? { expiryDate: draft.expiresOn } : {}),
							...(draft.reference ? { reference: draft.reference } : {}),
							...(draft.memo ? { memo: draft.memo } : {}),
							signer,
						}),
					])
				} catch (error) {
					// Stored after all, by an attempt whose reply went missing: loop and read it back.
					const collided = uniqueViolation(error)
					if (collided?.table === 'Invoice' && collided.key === 'PK') continue
					throw error
				}
				return {
					id,
					from: 'me' as const,
					amount: draft.amount,
					requestedOn: on,
					...(draft.expiresOn ? { expiresOn: draft.expiresOn } : {}),
					state: 'open' as const,
				}
			}
		})
	}

	async declinePayment(requestId: string, options?: ActOptions): Promise<Result<void>> {
		return this.guarded(async core => {
			const { signer } = this.act(options)
			await this.store.apply([
				declineInvoice({
					tallyCid: core.Cid,
					invoiceId: requestId,
					declinedBy: this.side,
					signer,
				}),
			])
		})
	}

	async publishCertificate(certificate: unknown, options?: ActOptions): Promise<Result<void>> {
		return this.guarded(async () => {
			const { signer } = this.act(options)
			const prior = await this.one<{ Revision: number }>(
				'select max(Revision) as Revision from App.PartyCertificate where PartySid = ?',
				[this.env.sid],
			)
			await this.store.apply([
				certificateRow(this.env.sid, (prior?.Revision ?? 0) + 1, certificate, signer),
			])
		})
	}

	private async certificateOf(sid: string): Promise<unknown> {
		const row = await this.one<{ Certificate: string }>(
			'select Certificate from App.PartyCertificate where PartySid = ? order by Revision desc limit 1',
			[sid],
		)
		if (!row) return undefined
		try {
			return JSON.parse(row.Certificate) as unknown
		} catch {
			// A counterparty may publish anything; unparseable payload is still what they said.
			return row.Certificate
		}
	}

	async addKey(addition: KeyAddition): Promise<Result<KeyRecord>> {
		return this.guarded(async () => {
			const { signer } = this.act(addition)
			const prior = await this.one<{ Revision: number }>(
				'select max(Revision) as Revision from App.PartyKey where Sid = ?',
				[this.env.sid],
			)
			const revision = (prior?.Revision ?? 0) + 1
			await this.store.apply([
				addKeyRow({
					sid: this.env.sid,
					key: asPair(addition.key),
					by: signer,
					revision,
				}),
			])
			return { publicKey: addition.key.publicKey, revision, origin: 'added' as const, revoked: false }
		})
	}

	async revokeKey(revocation: KeyRevocation): Promise<Result<void>> {
		return this.guarded(async () => {
			const { signer } = this.act(revocation)
			await this.store.apply([
				revokeKeyRow({ sid: this.env.sid, publicKey: revocation.publicKey, by: signer }),
			])
		})
	}

	async claimKey(key: LocalSigner): Promise<KeyClaim> {
		return {
			publicKey: key.publicKey,
			selfSignature: signText(asPair(key), adoptionClaim(this.env.sid, key.publicKey)),
		}
	}

	async adoptCounterpartyKey(claim: KeyClaim, options?: ActOptions): Promise<Result<void>> {
		return this.guarded(async core => {
			const { signer } = this.act(options)
			const theirSid = core.StockSid === this.env.sid ? core.FoilSid : core.StockSid
			await this.store.apply([
				adoptKey({
					sid: theirSid,
					publicKey: claim.publicKey,
					selfSignature: claim.selfSignature,
					counterparty: signer,
				}),
			])
		})
	}

	async requestClose(options?: ActOptions): Promise<Result<void>> {
		return this.guarded(async core => {
			const { signer, on } = this.act(options)
			await this.store.apply([
				closeRow({ tallyCid: core.Cid, requester: this.side, date: on, signer }),
			])
		})
	}

	readonly lifts: LiftSurface = {
		pending: async (): Promise<PendingLiftView[]> => {
			const { code } = await this.denomination()
			const rows = await this.store.query<{
				LiftId: string
				Issuer: Side
				Units: number
				Date: string
				Expiry: string
			}>('select LiftId, Issuer, Units, Date, Expiry from App.OpenPendingLift')
			const raises = this.side === 'S' ? 'F' : 'S'
			return rows.map(r => ({
				liftId: r.LiftId,
				amount: amount(r.Units, code),
				direction: r.Issuer === raises ? 'in' : 'out',
				pledgedOn: r.Date,
				expiresOn: r.Expiry,
			}))
		},
		capacity: async (): Promise<LiftCapacity> => {
			const { code } = await this.denomination()
			const core = await this.core()
			const empty = (): LiftDirection => ({
				free: amount(0, code),
				rewarded: amount(0, code),
				reward: 0,
				clutch: 0,
			})
			if (!core) return { toMe: empty(), fromMe: empty() }
			const rows = await this.store.query<{
				ReceiverSid: string
				FreeUnits: number
				RewardedUnits: number
				Reward: number
				Clutch: number
			}>('select ReceiverSid, FreeUnits, RewardedUnits, Reward, Clutch from App.LiftLading')
			const of = (receiver: string): LiftDirection => {
				const row = rows.find(r => r.ReceiverSid === receiver)
				if (!row) return empty()
				return {
					free: amount(row.FreeUnits, code),
					rewarded: amount(row.RewardedUnits, code),
					reward: row.Reward,
					clutch: row.Clutch,
				}
			}
			const theirSid = core.StockSid === this.env.sid ? core.FoilSid : core.StockSid
			return { toMe: of(this.env.sid), fromMe: of(theirSid) }
		},
		propose: async (): Promise<Result<never>> =>
			no(locally('unsupported', 'proposing a lift needs feat-lift-referee-commit')),
	}

	watch(listener: (change: Change) => void): Unsubscribe {
		const stopTables = this.store.subscribe(tables => {
			const at = this.now()
			for (const kind of kindsOf(tables)) {
				listener({ tally: this.ref, kind, at })
			}
		})
		// One of this party's writes moved toward the counterparty, reached it, or was refused.
		const stopDelivery = this.store.onDelivery(() => listener({ tally: this.ref, kind: 'delivery', at: this.now() }))
		return () => {
			stopTables()
			stopDelivery()
		}
	}

	async close(): Promise<void> {
		await this.store.close()
	}

	/** Every act after formation needs the tally's id; this is where that precondition lives. */
	private async guarded<T>(act: (core: Core) => Promise<T>): Promise<Result<T>> {
		let core: Core
		try {
			core = await this.requireCore()
		} catch (error) {
			if (error instanceof NotEstablished) {
				return no(locally('not-found', 'this tally has not been established yet'))
			}
			throw error
		}
		try {
			return await attempt(() => act(core))
		} catch (error) {
			if (error instanceof MissingTerms) {
				return no(locally('not-found', 'both parties must publish credit terms before an offer'))
			}
			if (error instanceof NoProposal) {
				return no(locally('not-found', 'there is no standing offer to accept'))
			}
			if (error instanceof NotOpen) {
				return no(locally('not-found', 'the tally has no agreed contract yet'))
			}
			if (error instanceof EventIdReused) {
				return no(
					locally(
						'already-exists',
						`${error.id} already names something different -- an edited payment or request is a new event and needs a new id`,
					),
				)
			}
			throw error
		}
	}
}

/**
 * Which tables a consumer would care about, and what to call it when they change.
 *
 * A table with no entry produces no event, which is the right default: `Ledger` moving is
 * news, and a table nobody reads through the API is not. One commit can touch several -- a
 * payment answering a request is `balance` and nothing else, but formation's seating rows are
 * `contract`.
 */
const CHANGE_KINDS: Record<string, ChangeKind> = {
	Ledger: 'balance',
	Invoice: 'request',
	InvoiceDecline: 'request',
	CreditTerms: 'terms',
	TradingVariable: 'terms',
	Stock: 'contract',
	Foil: 'contract',
	TallyCore: 'contract',
	TallyContractProposal: 'contract',
	TallyContract: 'contract',
	PartyKey: 'keys',
	PartyKeyRevocation: 'keys',
	PartyKeyAdoption: 'keys',
	PartyCertificate: 'keys',
	CloseRequest: 'close',
	PendingLift: 'lift',
	LiftVoid: 'lift',
}

/** Distinct kinds, in a stable order, for the tables one commit touched. */
function kindsOf(tables: readonly string[]): ChangeKind[] {
	const kinds = new Set<ChangeKind>()
	for (const table of tables) {
		const kind = CHANGE_KINDS[table]
		if (kind) kinds.add(kind)
	}
	return [...kinds]
}

/** A certificate row, with the payload serialized the one way the engine writes it. */
function certificateRow(
	sid: string,
	revision: number,
	certificate: unknown,
	signer: KeyPairText,
): RowWrite {
	return publishCertificate({ sid, revision, certificate: JSON.stringify(certificate), signer })
}

const identity = (sid: string, certificate: unknown): PartyIdentity => ({
	sid,
	...(certificate === undefined ? {} : { certificate }),
})

/** The ledger columns an `Entry` is built from, in the one order both readers use. */
const LEDGER_COLUMNS = 'Id, Issuer, Units, Date, At, Kind, InvoiceId, Reference, Memo'

interface LedgerRow {
	Id: string
	Issuer: Side
	Units: number
	Date: string
	At: string | null
	Kind: string
	InvoiceId: string | null
	Reference: string
	Memo: string
}

/**
 * Whether a stored chit is the payment being attempted. The fields compared are the ones the
 * issuer signs; the date is deliberately not among them, because a retry the next morning is
 * still the same payment.
 */
function sameChit(stored: LedgerRow, side: Side, payment: Payment): boolean {
	return (
		stored.Kind === 'direct' &&
		stored.Issuer === side &&
		stored.Units === payment.amount.units &&
		(stored.InvoiceId ?? undefined) === payment.answers &&
		(stored.Reference || undefined) === payment.reference &&
		(stored.Memo || undefined) === payment.memo
	)
}

interface InvoiceRow {
	Requester: Side
	Units: number
	ExpiryDate: string | null
	Reference: string
	Memo: string
}

/** Whether a stored request is the one being attempted -- the requester's signed fields. */
function sameRequest(stored: InvoiceRow, side: Side, draft: PaymentRequestDraft): boolean {
	return (
		stored.Requester === side &&
		stored.Units === draft.amount.units &&
		(stored.ExpiryDate ?? undefined) === draft.expiresOn &&
		(stored.Reference || undefined) === draft.reference &&
		(stored.Memo || undefined) === draft.memo
	)
}

/** A refused write, as the act it was. Undefined for a row no act of this party's makes alone. */
function unrecordedAct(write: RowWrite, reason: string, code: string): UnrecordedAct | undefined {
	const row = write.row
	// Named as the store follows it, so `acknowledge(id)` finds it.
	const id = actKey(write) ?? ''
	const memo = typeof row.Memo === 'string' && row.Memo ? { memo: row.Memo } : {}
	switch (write.table) {
		case 'Ledger':
			return { id, kind: 'payment', amount: amount(Number(row.Units), code), ...memo, reason }
		case 'Invoice':
			return { id, kind: 'request', amount: amount(Number(row.Units), code), ...memo, reason }
		case 'InvoiceDecline':
			return { id, kind: 'decline', reason }
		case 'CloseRequest':
			return { id, kind: 'close', reason }
		default:
			return undefined
	}
}

/**
 * How far ahead of this party's clock an entry may be dated before its issuer's clock is not
 * credible. Generous: phones' clocks drift, and a minute here is no evidence of anything.
 */
const DATED_AHEAD_MS = 10 * 60_000

/** Whether an issuer's asserted instant is ahead of `now` by more than clock skew explains. */
function aheadOf(madeAt: string, now: string): boolean {
	return Date.parse(madeAt) - Date.parse(now) > DATED_AHEAD_MS
}

class EventIdReused extends Error {
	constructor(readonly id: string) {
		super(`event id reused: ${id}`)
	}
}

class NotEstablished extends Error {}
class MissingTerms extends Error {}
class NoProposal extends Error {}
class NotOpen extends Error {}

/* ── the engine ──────────────────────────────────────────────────────────── */

/**
 * How long a shared read may answer for a tally that has raised no change since (`SharedReadStore`):
 * the bound on a change no notification reported. Watches carry every change the scenarios make,
 * and each read of a strand may cost a round trip to the partner (optimystic#56), so this matches
 * the cadre store's backstop poll rather than undercutting it.
 */
const SHARED_READ_MS = 600_000

/** What each followed table's act is, to a reader. */
const TRAVELLING_KINDS: Partial<Record<string, TravellingAct['kind']>> = {
	Ledger: 'entry',
	Invoice: 'request',
	InvoiceDecline: 'decline',
	CloseRequest: 'close',
}

class TaleusEngine implements Taleus {
	readonly identity: { sid: string }
	/** Each engine-level listener, with its per-tally subscriptions keyed by tally id. */
	private readonly listeners = new Map<(change: Change) => void, Map<string, Unsubscribe>>()
	/** One store per tally, however many times it is opened, so its reads are shared. */
	private readonly stores = new Map<string, Promise<SharedReadStore>>()

	constructor(private readonly env: Environment) {
		this.identity = { sid: env.sid }
	}

	private now(): string {
		return this.env.now ? this.env.now() : new Date().toISOString().slice(0, 10)
	}

	private async roleOn(store: TallyStore): Promise<Role> {
		const core = (await store.query<Core>('select StockSid, FoilSid from App.TallyCore'))[0]
		if (core) return core.StockSid === this.env.sid ? 'stock' : 'foil'
		const stock = (await store.query<{ Sid: string }>('select Sid from App.Stock'))[0]
		return stock?.Sid === this.env.sid ? 'stock' : 'foil'
	}

	/** The tally's shared store, opening it from the provider the first time it is asked for. */
	private storeOf(ref: TallyRef): Promise<SharedReadStore> {
		let store = this.stores.get(ref.id)
		if (!store) {
			store = this.env.store.open(ref).then(opened => this.share(opened))
			this.stores.set(ref.id, store)
			store.catch(() => this.stores.delete(ref.id))
		}
		return store
	}

	/**
	 * Keep a store the provider has just made (`create`, `join`) as the tally's shared one -- unless
	 * one is open for it already (the tally was announced readable while it was being made, and a
	 * watch opened it): that one stays, so nothing watching it is left on a store nobody closes,
	 * and the spare is closed.
	 */
	private async adopt(ref: TallyRef, store: TallyStore): Promise<SharedReadStore> {
		const existing = this.stores.get(ref.id)
		if (existing) {
			const kept = await existing.catch(() => undefined)
			if (kept) {
				await store.close()
				return kept
			}
		}
		const shared = this.share(store)
		this.stores.set(ref.id, Promise.resolve(shared))
		return shared
	}

	private share(store: TallyStore): SharedReadStore {
		return new SharedReadStore(new DeliveryWatch(store), SHARED_READ_MS)
	}

	async open(ref: TallyRef): Promise<Tally> {
		const store = await this.storeOf(ref)
		return new TallyEngine(ref, await this.roleOn(store), store, {
			...this.env,
			signer: this.env.signer,
			sid: this.env.sid,
		})
	}

	async condition(ref: TallyRef): Promise<TallyCondition> {
		return (await this.env.store.condition?.(ref)) ?? { kind: 'readable' }
	}

	async tallies(): Promise<TallySummary[]> {
		const summaries: TallySummary[] = []
		for (const ref of await this.env.store.list()) {
			const tally = await this.open(ref)
			const view = await tally.read()
			summaries.push({
				ref,
				role: view.role,
				state: view.state,
				counterparty: view.counterparty,
				settled: view.balances.settled,
				projected: view.balances.projected,
			})
		}
		return summaries
	}

	async invite(request: InviteRequest): Promise<Result<PendingInvitation>> {
		const created = await this.env.store.create({ denomination: request.denomination })
		const { ref } = created
		const store = await this.adopt(ref, created.store)
		await this.attach(ref)
		const invitation = newKeyPair()
		const on = request.on ?? this.now()
		const seat = request.as === 'stock' ? seatStock : seatFoil
		const signer = asPair(request.signer ?? this.env.signer)
		const result = await attempt(async () => {
			await store.apply([
				...seat({ sid: this.env.sid, genesis: signer, invitation }),
				// Seating and certifying are one act: the certificate's signature resolves against
				// a key registered in the same transaction, which only works because Quereus
				// defers a subquery CHECK to COMMIT.
				...(request.certificate === undefined
					? []
					: [certificateRow(this.env.sid, 1, request.certificate, signer)]),
			])
		})
		if (!result.ok) return no(result.refusal)
		const ticket = encodeTicket(ref, other(request.as), invitation)
		return ok({ ticket, ref, invitedAs: other(request.as), createdAt: on })
	}

	async accept(ticket: InvitationTicket, request?: AcceptRequest): Promise<Result<Tally>> {
		const decoded = decodeTicket(ticket)
		if (!decoded) return no(locally('not-found', 'that invitation cannot be read'))
		const joined = await this.env.store.join(ticket)
		const { ref } = joined
		const store = await this.adopt(ref, joined.store)
		await this.attach(ref)
		const seat = decoded.role === 'stock' ? seatStock : seatFoil
		const signer = asPair(request?.signer ?? this.env.signer)
		const result = await attempt(async () => {
			await store.apply([
				...seat({ sid: this.env.sid, genesis: signer, invitation: decoded.invitation }),
				...(request?.certificate === undefined
					? []
					: [certificateRow(this.env.sid, 1, request.certificate, signer)]),
			])
		})
		if (!result.ok) return no(result.refusal)
		return ok(
			new TallyEngine(ref, decoded.role, store, {
				...this.env,
				signer: this.env.signer,
				sid: this.env.sid,
			}),
		)
	}

	/**
	 * Every tally at once -- including tallies this engine makes after the call. A listener
	 * subscribed only to the tallies that existed when it asked would miss exactly the moment an
	 * inviter most needs to hear about: the invitee taking their seat on a tally invited since.
	 */
	watch(listener: (change: Change) => void): Unsubscribe {
		const subscriptions = new Map<string, Unsubscribe>()
		this.listeners.set(listener, subscriptions)
		let live = true
		// A tally readable only after the listing -- every tally, after a restart -- is watched then,
		// and announced: whatever was due on it meanwhile was announced to nobody.
		const stopReadable = this.env.store.onReadable?.(ref => {
			if (live && !subscriptions.has(ref.id)) void this.watchReadable(listener, subscriptions, ref)
		})
		void this.env.store.list().then(
			refs => {
				for (const ref of refs) {
					if (live) void this.subscribeLogged(listener, subscriptions, ref)
				}
			},
			error => console.warn('taleus-core: listing tallies to watch failed:', error),
		)
		return () => {
			live = false
			stopReadable?.()
			this.listeners.delete(listener)
			for (const stop of subscriptions.values()) stop()
			subscriptions.clear()
		}
	}

	/** Attach every live listener to a tally this engine has just made, before its first write. */
	private async attach(ref: TallyRef): Promise<void> {
		for (const [listener, subscriptions] of this.listeners) {
			await this.subscribe(listener, subscriptions, ref)
		}
	}

	/** Watch a tally that has just become readable, then say so. */
	private async watchReadable(
		listener: (change: Change) => void,
		subscriptions: Map<string, Unsubscribe>,
		ref: TallyRef,
	): Promise<void> {
		await this.subscribeLogged(listener, subscriptions, ref)
		if (subscriptions.has(ref.id)) listener({ tally: ref, kind: 'readable', at: this.now() })
	}

	/** `subscribe`, where one tally that cannot be opened is reported and never stops the rest. */
	private async subscribeLogged(
		listener: (change: Change) => void,
		subscriptions: Map<string, Unsubscribe>,
		ref: TallyRef,
	): Promise<void> {
		try {
			await this.subscribe(listener, subscriptions, ref)
		} catch (error) {
			console.warn(`taleus-core: watching tally ${ref.id} failed:`, error)
		}
	}

	private async subscribe(
		listener: (change: Change) => void,
		subscriptions: Map<string, Unsubscribe>,
		ref: TallyRef,
	): Promise<void> {
		if (subscriptions.has(ref.id)) return
		const tally = await this.open(ref)
		const stop = tally.watch(listener)
		// The listener may have been stopped while the tally was opening; a subscription added
		// after that would hear changes nobody is listening for any more.
		if (this.listeners.get(listener) !== subscriptions || subscriptions.has(ref.id)) {
			stop()
			return
		}
		subscriptions.set(ref.id, stop)
	}

	async close(): Promise<void> {
		for (const subscriptions of this.listeners.values()) {
			for (const stop of subscriptions.values()) stop()
		}
		this.listeners.clear()
		const stores = [...this.stores.values()]
		this.stores.clear()
		for (const store of await Promise.allSettled(stores)) {
			if (store.status === 'fulfilled') await store.value.close()
		}
		// Quiesce the provider before the host stops the node: in-flight attaches drive disk I/O
		// that must not outlive the stop, or a folder removed after it can crash on a live write.
		await this.env.store.stop?.()
	}
}

/* ── tickets ─────────────────────────────────────────────────────────────── */

interface DecodedTicket {
	/** The seat the holder takes. */
	role: Role
	invitation: { publicKey: string; secretKey: Uint8Array }
}

/**
 * What travels out of band. The secret half of the invitation key is in here, which is the
 * whole point: holding this ticket is what entitles someone to the open seat.
 */
function encodeTicket(
	ref: TallyRef,
	role: Role,
	invitation: { publicKey: string; secretKey: Uint8Array },
): InvitationTicket {
	// Base64url, like every key in the stack: a ticket is often handed over as a QR code, where
	// every character costs.
	const body = JSON.stringify({ role, key: invitation.publicKey, secret: toText(invitation.secretKey) })
	return { ref, encoded: `taleus:invite:${body}` }
}

function decodeTicket(ticket: InvitationTicket): DecodedTicket | undefined {
	if (!ticket.encoded.startsWith('taleus:invite:')) return undefined
	try {
		const body = JSON.parse(ticket.encoded.slice('taleus:invite:'.length)) as Record<string, string>
		return {
			role: body.role as Role,
			invitation: { publicKey: body.key, secretKey: fromText(body.secret) },
		}
	} catch {
		return undefined
	}
}

/* ── construction ────────────────────────────────────────────────────────── */

export async function openTaleus(env: Environment): Promise<Taleus> {
	return new TaleusEngine(env)
}

/* Local helpers kept out of the public surface. */

function randomBytes(n: number): Uint8Array {
	const out = new Uint8Array(n)
	for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256)
	return out
}

function newKeyPair(): { publicKey: string; secretKey: Uint8Array } {
	// Deliberately the same generator the rest of the core uses.
	return newInvitation()
}
