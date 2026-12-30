/**
 * An invoice for a payment by lift (docs/architecture.md § Route search): what a payee hands a payer,
 * as a QR or a link. The payee chooses how much it carries. At the least, a node that answers for the
 * invoice and the invoice's token there: the payer reaches that node and says it is ready to pay, and
 * the node answers with the rest (`InvoiceDetails`). At the most, everything a payer needs to search
 * on its own: the ID to search for, the amount, hints, and every node that answers for the payee,
 * each a place a search can start from. The message between payer and payee is outside the tallies.
 *
 * Issuing an invoice records the payee's ID as an answerable target on each tally it chooses to be
 * paid on, under the key its machine will be paid under (`AnswerableTarget.MemberKey`), and keeps the
 * invoice in the payee's portfolio, so whichever of its machines a payer reaches can answer.
 */
import { decode } from '@ipld/dag-cbor'
import { canonicalEncode, type RouteHint } from 'tallynet'
import { fromText, toText } from '../crypto/digest.js'
import { verify } from '../crypto/index.js'
import { answerableTarget, type AgentSigner } from '../tally/lifts.js'
import type { RowWrite } from '../store/strand.js'
import type { LiftLinkTerms } from './hold.js'
import type { LiftTally } from './tally.js'

/** The scheme an encoded invoice code begins with. */
export const INVOICE_SCHEME = 'taleus:invoice:'

/** The kind of portfolio record an issued invoice is kept as, by token. */
export const INVOICE_RECORD = 'invoice'

/** How much is owed, in what unit. */
export type InvoiceAmount = LiftLinkTerms

/** What an invoice code carries: as much as its payee chose. */
export interface InvoiceCode {
	/** The invoice, as the nodes that answer for it know it. */
	readonly token?: string
	/** Multiaddresses of nodes that answer for the payee (its phone, its cadrons), in the order to try them. */
	readonly reach?: readonly string[]
	/** The ID to search for: the payee's public one, or one minted for this invoice and known to its partners. */
	readonly id?: string
	/** Whether `id` is the payee's public key, which signs the code. */
	readonly publicId?: boolean
	readonly amount?: InvoiceAmount
	/** What it is for. */
	readonly memo?: string
	readonly hints?: readonly RouteHint[]
	/** With a public ID: its signature over the rest. */
	readonly sig?: string
}

/** What a node that answers for an invoice tells a payer ready to pay it: enough to search from the payer's end. */
export interface InvoiceDetails {
	readonly id: string
	readonly amount?: InvoiceAmount
	readonly memo?: string
	readonly hints?: readonly RouteHint[]
	/** Other nodes that answer for the payee: other places a search can start from. */
	readonly reach?: readonly string[]
	/** The lift algorithms (rule set CIDs) the payee accepts. */
	readonly ruleSets?: readonly string[]
	/** After this day (`YYYY-MM-DD`) the invoice is not paid. */
	readonly until?: string
}

/** A payer's message to a node that answers for an invoice: it is ready to pay it. */
export interface ReadyToPay {
	readonly token: string
}

/** The node's answer: the details, or why not. */
export type ReadyToPayAnswer = { readonly details: InvoiceDetails } | { readonly refused: 'unknown' | 'expired' }

/** An invoice as its payee keeps it, in its portfolio. */
export interface IssuedInvoice {
	readonly token: string
	readonly details: InvoiceDetails
	/** The key the payee is paid under for it: one its machine made, keeps and signs lifts with. */
	readonly memberKey: string
	/** The tallies (ids) it chose to be paid on. */
	readonly tallies: readonly string[]
}

/** A code as text, for a QR or a link. */
export function encodeInvoice(code: InvoiceCode): string {
	return INVOICE_SCHEME + toText(canonicalEncode(code as unknown as Parameters<typeof canonicalEncode>[0]))
}

/** A code read back from text: refused where it is not one, or carries no way to find the payee. */
export function decodeInvoice(text: string): InvoiceCode {
	if (!text.startsWith(INVOICE_SCHEME)) throw new Error('not a Taleus invoice')
	const code = invoiceCodeOf(decode(fromText(text.slice(INVOICE_SCHEME.length))))
	if (!code.id && !(code.token && code.reach?.length)) throw new Error('an invoice must carry an ID, or a token and a node to reach')
	return code
}

/** A code signed with the payee's public key, which is its ID. */
export async function signInvoice(code: InvoiceCode, signer: AgentSigner): Promise<InvoiceCode> {
	const signed: InvoiceCode = { ...withoutSig(code), id: signer.publicKey, publicId: true }
	return { ...signed, sig: toText(await signer.sign(canonicalEncode(signed as unknown as Parameters<typeof canonicalEncode>[0]))) }
}

/**
 * Whether a code's signature holds: one with a public ID must be signed by it. A code with a minted ID,
 * or none, has nothing to check against; a payer takes it as scanned.
 */
export function invoiceSignatureHolds(code: InvoiceCode): boolean {
	if (!code.publicId) return true
	if (!code.id || !code.sig) return false
	try {
		return verify(fromText(code.id), canonicalEncode(withoutSig(code) as unknown as Parameters<typeof canonicalEncode>[0]), fromText(code.sig))
	} catch {
		return false
	}
}

/** Mint an invoice token, or an ID that names the payee for one invoice only. */
export function mintInvoiceId(): string {
	return toText(globalThis.crypto.getRandomValues(new Uint8Array(16)))
}

/**
 * The rows that make an invoice payable on the tallies the payee chose: its ID as an answerable target
 * on each, under its member key, until the invoice's last day.
 */
export async function invoiceRows(
	invoice: IssuedInvoice,
	tallies: readonly LiftTally[],
	agentOn: (tally: LiftTally) => AgentSigner,
	at: string,
): Promise<{ tally: LiftTally; rows: RowWrite[] }[]> {
	const chosen = tallies.filter(tally => invoice.tallies.includes(tally.id))
	return Promise.all(
		chosen.map(async tally => ({
			tally,
			rows: [
				await answerableTarget({
					tallyCid: tally.id,
					target: invoice.details.id,
					holder: tally.side,
					memberKey: invoice.memberKey,
					at,
					agent: agentOn(tally),
					...(invoice.details.until ? { until: invoice.details.until } : {}),
				}),
			],
		})),
	)
}

/** An issued invoice as its portfolio record's value. */
export function invoiceRecordValue(invoice: IssuedInvoice): string {
	return JSON.stringify(invoice)
}

/** A node's answer to a payer ready to pay the invoice `token`, from the payee's issued invoices (its portfolio records' values). */
export function answerReadyToPay(issued: readonly string[], request: ReadyToPay, today: string): ReadyToPayAnswer {
	const invoice = issued.map(value => JSON.parse(value) as IssuedInvoice).find(candidate => candidate.token === request.token)
	if (!invoice) return { refused: 'unknown' }
	if (invoice.details.until !== undefined && invoice.details.until < today) return { refused: 'expired' }
	return { details: invoice.details }
}

function withoutSig(code: InvoiceCode): InvoiceCode {
	const { sig: _sig, ...rest } = code
	return rest
}

/** The fields of a decoded code, each of the type it must be; anything else is refused. */
function invoiceCodeOf(value: unknown): InvoiceCode {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('an invoice is a record')
	const v = value as Record<string, unknown>
	const text = (name: string) => {
		if (v[name] !== undefined && typeof v[name] !== 'string') throw new Error(`an invoice's ${name} must be text`)
	}
	for (const name of ['token', 'id', 'memo', 'sig']) text(name)
	if (v.publicId !== undefined && typeof v.publicId !== 'boolean') throw new Error("an invoice's publicId must be true or false")
	if (v.reach !== undefined && !(Array.isArray(v.reach) && v.reach.every(address => typeof address === 'string'))) {
		throw new Error("an invoice's reach must be addresses")
	}
	if (v.amount !== undefined) {
		const amount = v.amount as Partial<InvoiceAmount>
		if (!Number.isInteger(amount.units) || typeof amount.denom !== 'string' || !Number.isInteger(amount.divisor)) {
			throw new Error("an invoice's amount must be whole units in a unit")
		}
	}
	if (v.hints !== undefined && !(Array.isArray(v.hints) && v.hints.every(hint => typeof (hint as RouteHint).party === 'string'))) {
		throw new Error("an invoice's hints must each name a party")
	}
	return v
}
