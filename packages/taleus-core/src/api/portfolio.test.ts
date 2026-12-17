import { Database } from '@quereus/quereus'

import { readSchema } from '../store/schema-node.js'
import { applySchema, registerCrypto } from '../store/strand.js'
import { openMemoryPortfolio, Portfolio, PORTFOLIO_ID, PORTFOLIO_SCHEMA_VERSION } from './portfolio.js'

const BODY = readSchema('portfolio')

/** A clock that moves a second per reading, so each write is later than the one before. */
function ticking(start = Date.parse('2026-12-16T12:00:00Z')): () => Date {
	let at = start
	return () => new Date((at += 1000))
}

test('a record set reads back, and a removed one is gone', async () => {
	const portfolio = await openMemoryPortfolio(BODY, 'phone', ticking())
	await portfolio.set('setting', 'displayUnit', '"USD"')
	await portfolio.set('publisher', 'example.org', '2026-12-16')
	expect(await portfolio.records()).toEqual(
		expect.arrayContaining([
			{ kind: 'setting', key: 'displayUnit', value: '"USD"' },
			{ kind: 'publisher', key: 'example.org', value: '2026-12-16' },
		]),
	)
	await portfolio.set('publisher', 'example.org', null)
	expect(await portfolio.records()).toEqual([{ kind: 'setting', key: 'displayUnit', value: '"USD"' }])
})

test('two machines each keep their own row, and the one set latest is current', async () => {
	const clock = ticking()
	// One database stands for the party's replicated tables; each machine writes as itself.
	const database = new Database()
	await registerCrypto(database)
	await applySchema(database, PORTFOLIO_ID, BODY)
	const phone = new Portfolio({ database, machine: 'phone', now: clock })
	const node = new Portfolio({ database, machine: 'node', now: clock })
	await phone.set('setting', 'displayUnit', '"USD"')
	await node.set('setting', 'displayUnit', '"CHIP"')
	expect(await phone.records()).toEqual([{ kind: 'setting', key: 'displayUnit', value: '"CHIP"' }])
	// The phone removing it is later still: removed, though the node's row remains.
	await phone.set('setting', 'displayUnit', null)
	expect(await node.records()).toEqual([])
})

test('the schema declares the version the extension is opened at', () => {
	expect(BODY).toContain(`with tags ("sereus.extensionSchemaVersion" = ${PORTFOLIO_SCHEMA_VERSION})`)
})

test('the schema declares no views, which an extension store does not keep across a restart', () => {
	const code = BODY.split('\n').map(line => line.replace(/--.*$/, '')).join('\n')
	expect(code).not.toMatch(/^\s*view\s/im)
})
