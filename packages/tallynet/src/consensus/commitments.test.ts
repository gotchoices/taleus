import { canonicalEdgeLeaf, linksRoot, votersRoot, type EdgeLeafTerms, type LinkLeaf } from './commitments.js'

/** `setCommit` decodes a leaf's salt as base64url bytes, so fixtures need real base64url text (as a voter key or a minted salt would be), not arbitrary words. */
function base64url(seed: string): string {
	return Buffer.from(seed).toString('base64url')
}

function terms(overrides: Partial<EdgeLeafTerms> = {}): EdgeLeafTerms {
	return { issuer: 'S', units: '100', date: '2026-01-01', expiry: '2026-02-01', ...overrides }
}

function link(nonce: string, overrides: Partial<LinkLeaf> = {}): LinkLeaf {
	return { nonce, terms: terms(), salt: base64url(`salt-${nonce}`), ...overrides }
}

describe('canonicalEdgeLeaf', () => {
	it('joins issuer|units|date|expiry', () => {
		expect(canonicalEdgeLeaf(terms())).toBe('S|100|2026-01-01|2026-02-01')
	})

	it('reflects the issuer side', () => {
		expect(canonicalEdgeLeaf(terms({ issuer: 'F' }))).toBe('F|100|2026-01-01|2026-02-01')
	})
})

describe('votersRoot', () => {
	const alice = base64url('alice')
	const bob = base64url('bob')
	const carol = base64url('carol')
	const mallory = base64url('mallory')

	it('is order-independent', () => {
		const forward = votersRoot([alice, bob, carol])
		const reversed = votersRoot([carol, bob, alice])
		expect(forward).toBe(reversed)
	})

	it('is well-defined for the empty set', () => {
		expect(() => votersRoot([])).not.toThrow()
		expect(typeof votersRoot([])).toBe('string')
	})

	it('changes when a voter key changes', () => {
		const a = votersRoot([alice, bob])
		const b = votersRoot([alice, mallory])
		expect(a).not.toBe(b)
	})

	it('returns a non-empty base64url string', () => {
		const root = votersRoot([alice, bob])
		expect(root.length).toBeGreaterThan(0)
		expect(root).toMatch(/^[A-Za-z0-9_-]+$/)
	})
})

describe('linksRoot', () => {
	it('is order-independent', () => {
		const a = link('nonce1')
		const b = link('nonce2', { terms: terms({ units: '200' }) })
		const forward = linksRoot([a, b])
		const reversed = linksRoot([b, a])
		expect(forward).toBe(reversed)
	})

	it('is well-defined for the empty set', () => {
		expect(() => linksRoot([])).not.toThrow()
		expect(typeof linksRoot([])).toBe('string')
	})

	it('changes when a term changes', () => {
		const a = linksRoot([link('nonce1')])
		const b = linksRoot([link('nonce1', { terms: terms({ units: '101' }) })])
		expect(a).not.toBe(b)
	})

	it('changes when the salt changes', () => {
		const a = linksRoot([link('nonce1', { salt: base64url('salt-A') })])
		const b = linksRoot([link('nonce1', { salt: base64url('salt-B') })])
		expect(a).not.toBe(b)
	})

	it('returns a non-empty base64url string', () => {
		const root = linksRoot([link('nonce1')])
		expect(root.length).toBeGreaterThan(0)
		expect(root).toMatch(/^[A-Za-z0-9_-]+$/)
	})
})
