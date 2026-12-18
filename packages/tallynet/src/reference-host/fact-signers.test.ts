import { DEFAULT_CONSENSUS_METHOD, chitProofAuthentic, proofFactSelfAuthentic, type KeyClass, type KeyResolver, type LiftRef, type Logger } from 'tallynet'
import { SeededRandom } from 'tallynet/testing'
import { nodeFactSigner, personFactSigner } from './fact-signers.js'
import { LiftKeyVault } from './key-vault.js'
import { PersonKeyring } from './person-keyring.js'
import { ed25519Verifier } from './verifier.js'

// Pins the chit-proof encoding (guide § 5) the signers must produce: a routine fact omits `signerKey`
// and checks against the member's topology key; a high fact carries its high key, which the person's
// tally partner finds in the person's key set. The node's signer never signs high.

const noLog: Logger = () => undefined
const keyring = new PersonKeyring(new SeededRandom(8))
const vault = new LiftKeyVault(new SeededRandom(7), (memberKey) => keyring.mintFor(memberKey))
const member = vault.mint('session-1')
const verifier = ed25519Verifier(noLog)
const liftRef: LiftRef = {
	transactionCode: 'tx-1',
	sessionCode: 'session-1',
	topology: { members: [{ address: { key: member.routine }, types: ['P', 'V'] }], links: {} },
	method: DEFAULT_CONSENSUS_METHOD,
	ruleSet: 'bafyRuleSet',
	ruleSetValues: {},
	linksRoot: '',
}
const releaseFact = (key: KeyClass) => ({ kind: 'release', signer: member.routine, key, tally: 'nonce-1' })
// As a tally partner resolves: a routine key is the topology key; a high one is the claimed key iff it is
// in the person's key set (the keyring stands in for the keys registered on the tally).
const resolveKey: KeyResolver = (signer, keyClass, claimedKey) =>
	keyClass === 'routine' ? signer : claimedKey !== undefined && keyring.publicKeys().has(claimedKey) ? claimedKey : undefined

describe('reference-host fact signers', () => {
	it('signs a routine fact without signerKey, authentic against the topology key', async () => {
		const pf = await nodeFactSigner(vault, noLog).sign(liftRef, releaseFact('routine'), 'routine')
		expect(pf).toBeDefined()
		expect(pf).not.toHaveProperty('signerKey')
		expect(await chitProofAuthentic(verifier, liftRef, { chit: pf!, proof: [] }, resolveKey)).toEqual({ authentic: true })
	})

	it('signs a high fact only through the person signer, carrying the high key', async () => {
		expect(await nodeFactSigner(vault, noLog).sign(liftRef, releaseFact('high'), 'high')).toBeUndefined()
		const pf = await personFactSigner(vault, keyring, noLog).sign(liftRef, releaseFact('high'), 'high')
		expect(pf?.signerKey).toBe(member.high)
		expect(await chitProofAuthentic(verifier, liftRef, { chit: pf!, proof: [] }, resolveKey)).toEqual({ authentic: true })
		expect(await proofFactSelfAuthentic(verifier, liftRef, pf!)).toEqual({ authentic: true })
	})
})
