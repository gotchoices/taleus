import { confirmationOf, countedFacts } from './confirmation.js'
import type { TallyRef } from './evaluator.js'
import { factId, type SignedFact } from './facts.js'

// Route Q → P → M ← R: P and R are M's tally partners, Q is not.
const tallies: TallyRef[] = [
	{ id: 'n0', giver: 'P', receiver: 'M', position: 0 },
	{ id: 'n1', giver: 'Q', receiver: 'P', position: 1 },
	{ id: 'n2', giver: 'M', receiver: 'R', position: 2 },
]
const abandon: SignedFact = { kind: 'abandon', signer: 'M', key: 'high' }
const promise: SignedFact = { kind: 'promise', signer: 'M', key: 'routine' }

describe('countedFacts — partner confirmation is the one admission rule for person-signed facts', () => {
	it('a raw high fact never counts; routine facts pass through', () => {
		expect(countedFacts([abandon, promise], tallies)).toEqual([promise])
	})

	it("the payer's own `confirm` (a vocabulary fact) is not a partner confirmation and counts", () => {
		const payerConfirm: SignedFact = { kind: 'confirm', signer: 'P', key: 'routine' }
		expect(countedFacts([payerConfirm, promise], tallies)).toEqual(expect.arrayContaining([payerConfirm, promise]))
	})

	it('a well-placed confirmation counts its statement, never itself', () => {
		expect(countedFacts([confirmationOf('P', 'n0', abandon)], tallies)).toEqual([abandon])
	})

	it.each([
		['names a tally the partner and member do not share', confirmationOf('P', 'n1', abandon)],
		['comes from a non-neighbour', confirmationOf('Q', 'n0', abandon)],
		['is a self-confirmation', confirmationOf('M', 'n0', abandon)],
		['confirms a routine statement', confirmationOf('P', 'n0', promise)],
		['confirms a statement with an (unsigned) nested confirmation', confirmationOf('P', 'n0', { ...abandon, confirms: promise })],
	])('a confirmation that %s is inert', (_case, confirmation) => {
		expect(countedFacts([confirmation], tallies)).toEqual([])
	})

	it('two partners confirming one statement count it once', () => {
		const both = [confirmationOf('P', 'n0', abandon), confirmationOf('R', 'n2', abandon)]
		expect(countedFacts(both, tallies)).toEqual([abandon])
	})

	it('a relay adding an unsigned name inside a confirmation splits neither its identity nor the counted statement', () => {
		const signed = confirmationOf('P', 'n0', abandon)
		const relayed: SignedFact = { ...signed, confirms: { ...signed.confirms!, names: 'Mallory' } }
		expect(factId(relayed)).toBe(factId(signed))
		expect(countedFacts([relayed], tallies)).toEqual([abandon])
	})
})
