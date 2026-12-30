import { newKey, type KeyPairText } from '../store/identity.js'
import type { RowWrite } from '../store/strand.js'
import { Tally, newInvitation, newParty, type Party } from '../store/test-harness.js'
import { issueChit, type Chit } from './chits.js'
import { requestClose } from './close.js'
import { storeDocument, type DocumentRow } from './documents.js'
import { createTally, seatFoil, seatStock, tallyCid } from './formation.js'
import { declineInvoice, requestPayment, type InvoiceRequest } from './invoices.js'
import { conditionalChit, keyAgent, recordLift } from './lifts.js'
import { proposeContract, publishCreditTerms, signContract, type Side } from './negotiation.js'
import { publishTradingVariables } from './trading.js'

/**
 * An open tally between two parties, ready to trade on -- the setup every ledger-level suite
 * needs before it can say anything interesting.
 *
 * Jan is stock and lets Sam owe him 50000. Sam is foil and lets Jan owe nothing. That
 * asymmetry is deliberate: it is the ordinary shape of a credit relationship (a supplier
 * extends credit to a customer, not the reverse), and it makes the credit gate visible in
 * tests that are nominally about something else. Pass `samGrants` when a test needs Jan able
 * to issue.
 *
 * Excluded from the build (`tsconfig.build.json`), like `src/store/test-harness.ts`.
 */

export const TODAY = '2026-03-02'
export const PROTOCOL = 'taleus/1'
/** A Stroc document standing in for a tally contract: canonical DAG-JSON and its true CID. */
export const CONTRACT_DOCUMENT: DocumentRow = {
	cid: 'baguqeeraxb5azc4wbx5uvyaka7ip54fohmbltmwgo7hmbzkskfkmssbxxqga',
	json: '{"author":"test.invalid","language":"en","stroc":"1.0","text":"A contract for tests: it binds nobody.","title":"Test Tally Contract"}',
}
export const CONTRACT = CONTRACT_DOCUMENT.cid

export interface TradingTally {
	jan: Party
	sam: Party
	tally: Tally
	cid: string
	/**
	 * A chit from whichever side is giving. Sam (foil), paying Jan, by default. `seq` only names it
	 * (`chit:<seq>`): the ledger is a set, so nothing about a chit depends on what came before it.
	 */
	chit: (over: Partial<Chit> & Pick<Chit, 'units'> & { seq: number }) => ReturnType<typeof issueChit>
	/** An invoice from whichever side is asking to be paid. Jan (stock) by default. */
	invoice: (
		over: Partial<InvoiceRequest> & Pick<InvoiceRequest, 'id' | 'units'>,
	) => ReturnType<typeof requestPayment>
	/** A decline by whichever side is refusing. Sam, the payer of Jan's invoices, by default. */
	decline: (invoiceId: string, declinedBy?: Side) => ReturnType<typeof declineInvoice>
	/** A close request from whichever side is winding down. Jan by default. */
	close: (requester?: Side, date?: string) => ReturnType<typeof requestClose>
	/** Each party's one agent: the cadron key its trading variables authorize for lifts. */
	agents: { jan: KeyPairText; sam: KeyPairText }
	/** Each party names its agent in its trading variables (revision 1). */
	/**
	 * Each party's trading variables naming its agent, the same limits for both (default 0): `target`
	 * and `bound`, what each takes in through lifts free and at all; `reward` and `clutch`, its rates (ppm).
	 */
	authorizeAgents: (limits?: { target?: number; bound?: number; reward?: number; clutch?: number }) => RowWrite[]
	/**
	 * A lift recorded on the tally and the issuer's conditional chit for it, signed by the issuer's
	 * agent (or `agent`, to try another key). Jan (stock) by default.
	 */
	conditional: (over: { liftId: string; units: number; issuer?: Side; agent?: KeyPairText }) => Promise<RowWrite[]>
}

export async function trading({
	janGrants = 50000,
	samGrants = 0,
	parties = {},
	agentKeys = {},
	unit,
}: {
	janGrants?: number
	samGrants?: number
	/** Parties already made elsewhere, for one party on several tallies. */
	parties?: { jan?: Party; sam?: Party }
	/** Their agents, likewise: one cadron key across the party's tallies. */
	agentKeys?: { jan?: KeyPairText; sam?: KeyPairText }
	/** The tally's unit of account; CHIP at divisor 1 when omitted. */
	unit?: { denomination: string; divisor: number }
} = {}): Promise<TradingTally> {
	const denominated = unit ? { denomination: unit.denomination, denominationDivisor: unit.divisor } : {}
	const jan = parties.jan ?? newParty('jan')
	const sam = parties.sam ?? newParty('sam')
	const invitation = newInvitation()
	const tally = await Tally.open([jan, sam])
	await tally.propose(seatStock({ sid: jan.sid, genesis: jan.keys[0], invitation }))
	await tally.propose(seatFoil({ sid: sam.sid, genesis: sam.keys[0], invitation }))
	const identity = {
		stockSid: jan.sid,
		foilSid: sam.sid,
		protocolVersion: PROTOCOL,
		createdAt: TODAY,
	}
	await tally.propose(createTally({ ...identity, signer: jan.keys[0] }))
	await tally.propose([storeDocument(CONTRACT_DOCUMENT)])
	const cid = tallyCid(identity)

	for (const [sid, signer, creditLimit] of [
		[jan.sid, jan.keys[0], janGrants],
		[sam.sid, sam.keys[0], samGrants],
	] as const) {
		await tally.propose([
			publishCreditTerms({
				sid,
				tallyCid: cid,
				revision: 1,
				creditLimit,
				callDays: 21,
				date: TODAY,
				effectiveDate: TODAY,
				signer,
			}),
		])
	}
	// Jan proposes; Sam accepts by relaying Jan's contract signature and adding his own. Neither
	// party ever holds the other's key -- see `signContract`.
	const offer = proposeContract({
		tallyCid: cid,
		sequenceNumber: 1,
		contractCid: CONTRACT,
		proposer: 'S',
		stockCreditTermsRevision: 1,
		foilCreditTermsRevision: 1,
		signer: jan.keys[0],
		...denominated,
	})
	await tally.propose([offer])
	await tally.propose([
		signContract({
			tallyCid: cid,
			number: 1,
			contractCid: CONTRACT,
			stockCreditTermsRevision: 1,
			foilCreditTermsRevision: 1,
			proposer: 'S',
			...denominated,
			proposerSignerKey: jan.keys[0].publicKey,
			proposerSignature: offer.row.ContractSignature as string,
			accepter: sam.keys[0],
		}),
	])

	const sideParty = (side: Side) => (side === 'F' ? sam : jan)
	const agents = { jan: agentKeys.jan ?? newKey(), sam: agentKeys.sam ?? newKey() }
	const sideAgent = (side: Side) => (side === 'F' ? agents.sam : agents.jan)

	return {
		jan,
		sam,
		tally,
		cid,
		chit: ({ seq, ...over }) => {
			const issuer = over.issuer ?? 'F'
			const party = sideParty(issuer)
			return issueChit({
				tallyCid: cid,
				contractNumber: 1,
				id: `chit:${seq}`,
				date: TODAY,
				// On the chit's own day, `seq` milliseconds past noon: chits in a test order by seq.
				at: `${over.date ?? TODAY}T12:00:00.${String(seq).padStart(3, '0')}Z`,
				signer: party.keys[0],
				issuerSid: party.sid,
				issuer,
				...over,
			})
		},
		invoice: over => {
			const requester = over.requester ?? 'S'
			return requestPayment({
				tallyCid: cid,
				requester,
				date: TODAY,
				signer: sideParty(requester).keys[0],
				...over,
			})
		},
		decline: (invoiceId, declinedBy = 'F') =>
			declineInvoice({ tallyCid: cid, invoiceId, declinedBy, signer: sideParty(declinedBy).keys[0] }),
		close: (requester = 'S', date = TODAY) =>
			requestClose({ tallyCid: cid, requester, date, signer: sideParty(requester).keys[0] }),
		agents,
		authorizeAgents: ({ target = 0, bound = 0, reward = 0, clutch = 0 } = {}) =>
			(['S', 'F'] as const).map(side =>
				publishTradingVariables({
					sid: sideParty(side).sid,
					tallyCid: cid,
					revision: 1,
					target,
					bound,
					reward,
					clutch,
					agents: [sideAgent(side).publicKey],
					signer: sideParty(side).keys[0],
				}),
			),
		conditional: async ({ liftId, units, issuer = 'S', agent }) => [
			recordLift({ transactionCode: liftId, ruleSet: 'rule-set-cid', core: 'core' }),
			await conditionalChit({
				tallyCid: cid,
				liftId,
				liftKey: newKey().publicKey,
				issuer,
				units,
				date: TODAY,
				expiry: '2026-04-01',
				agent: keyAgent(agent ?? sideAgent(issuer)),
			}),
		],
	}
}

/** The stock-perspective settled balance both parties should agree on: the sum of the ledger. */
export const balanceOf = (tally: Tally, party: Party) =>
	tally.seesOne<{ Balance: number }>(party, 'select Balance from App.SettledBalance')
