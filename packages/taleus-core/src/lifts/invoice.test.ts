import { newKey } from '../store/identity.js'
import { keyAgent } from '../tally/lifts.js'
import { answerReadyToPay, decodeInvoice, encodeInvoice, invoiceRecordValue, invoiceSignatureHolds, mintInvoiceId, signInvoice, type IssuedInvoice } from './invoice.js'

const CAFE = '/dns4/cafe-node.example/tcp/4001/p2p/12D3KooWExample'
const FIVE_CHIP = { units: 5000, denom: 'CHIP', divisor: 1000 }

describe('an invoice code', () => {
	it('carries as little as a node to reach and a token, and reads back as it was', () => {
		const token = mintInvoiceId()
		const text = encodeInvoice({ token, reach: [CAFE] })
		expect(text.startsWith('taleus:invoice:')).toBe(true)
		expect(decodeInvoice(text)).toEqual({ token, reach: [CAFE] })
	})

	it('or everything a payer needs to search on its own', () => {
		const code = { id: mintInvoiceId(), amount: FIVE_CHIP, memo: 'two coffees', hints: [{ party: 'hub', knowsTarget: true }], reach: [CAFE] }
		expect(decodeInvoice(encodeInvoice(code))).toEqual(code)
	})

	it('refuses text that is not one, and one with no way to find the payee', () => {
		expect(() => decodeInvoice('https://example.com/pay')).toThrow('not a Taleus invoice')
		expect(() => decodeInvoice(encodeInvoice({ memo: 'nothing to go on' }))).toThrow('must carry an ID')
		expect(() => decodeInvoice(encodeInvoice({ token: 't' }))).toThrow('must carry an ID')
	})

	it('signed with a public ID, holds only as signed', async () => {
		const key = newKey()
		const signed = await signInvoice({ amount: FIVE_CHIP, memo: 'rent' }, keyAgent(key))
		expect(signed.id).toBe(key.publicKey)
		expect(invoiceSignatureHolds(decodeInvoice(encodeInvoice(signed)))).toBe(true)
		expect(invoiceSignatureHolds({ ...signed, amount: { ...FIVE_CHIP, units: 50_000 } })).toBe(false)
		expect(invoiceSignatureHolds({ ...signed, sig: undefined })).toBe(false)
		// A minted ID has nothing to check against.
		expect(invoiceSignatureHolds({ id: mintInvoiceId() })).toBe(true)
	})
})

describe('a node answering a payer ready to pay', () => {
	const issued: IssuedInvoice = {
		token: 'tok-1',
		details: { id: 'id-1', amount: FIVE_CHIP, memo: 'two coffees', until: '2026-03-31' },
		memberKey: 'member-key',
		tallies: ['tally-1'],
	}
	const records = [invoiceRecordValue(issued)]

	it('answers with the invoice’s details', () => {
		expect(answerReadyToPay(records, { token: 'tok-1' }, '2026-03-02')).toEqual({ details: issued.details })
	})

	it('refuses one it does not know, and one past its last day', () => {
		expect(answerReadyToPay(records, { token: 'other' }, '2026-03-02')).toEqual({ refused: 'unknown' })
		expect(answerReadyToPay(records, { token: 'tok-1' }, '2026-04-01')).toEqual({ refused: 'expired' })
	})
})
