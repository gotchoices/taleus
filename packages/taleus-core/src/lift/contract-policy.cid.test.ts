/**
 * CID-parity guard for the pinned default lift contract. Recomputes the CID of the committed
 * `contracts/Lift_Contract.yaml` the exact way `stroc cid` does — `documentCid(lintYaml(text).value)`
 * (see `@stroc/cli` `cid`) — and asserts it still equals {@link DEFAULT_LIFT_CONTRACT_CID}, which the
 * reference policy accepts.
 *
 * `documentCid` hashes only the bytes it is handed, so the top-level CID depends on the literal clause
 * CIDs embedded in `Lift_Contract.yaml`'s `sections[].source`, NOT on the current contents of the
 * clause files. So a second check enforces include integrity: each clause file's recomputed CID must
 * equal the CID `Lift_Contract.yaml` embeds for it. Together the two checks make the transitive claim
 * real — edit `Lift_Contract.yaml` and the first fails; edit `Lift_Settlement.yaml` or
 * `Lift_Equivocation.yaml` (with or without a relink) and the second fails — so a drift fails loudly
 * instead of the node silently rejecting every lift that names the moved contract, or the published
 * contract carrying a stale include.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { documentCid } from '@stroc/core'
import { lintYaml } from '@stroc/yaml'

import { DEFAULT_LIFT_CONTRACT_CID, defaultLiftContractPolicy } from './contract-policy.js'

// src/lift → up four is the repo root, then contracts/.
const contractsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..', 'contracts')

function parseDocument(file: string): Record<string, unknown> {
	const text = readFileSync(resolve(contractsDir, file), 'utf8')
	const lint = lintYaml(text)
	if (!lint.valid || lint.value === undefined) {
		throw new Error(`${file} is not a valid Stroc document (run: ./draft.sh lint ${file})`)
	}
	return lint.value as Record<string, unknown>
}

async function documentCidOf(file: string): Promise<string> {
	const { cid } = await documentCid(parseDocument(file))
	if (!cid) {
		throw new Error(`${file} produced no CID`)
	}
	return cid.toString()
}

/** The `{id, source}` entries of a contract's `sections`, with `source` stringified to its CID. */
function includedSections(file: string): { id: string; cid: string }[] {
	const sections = parseDocument(file).sections
	if (!Array.isArray(sections)) {
		throw new Error(`${file} has no sections to check`)
	}
	const entries = sections as Record<string, unknown>[]
	return entries.map(section => ({ id: String(section.id), cid: String(section.source) }))
}

describe('default lift contract CID parity', () => {
	test('the committed Lift_Contract.yaml computes to the pinned CID, which the policy accepts', async () => {
		const cid = await documentCidOf('Lift_Contract.yaml')
		expect(cid).toBe(DEFAULT_LIFT_CONTRACT_CID)
		expect(defaultLiftContractPolicy().accepts(cid)).toBe(true)
	})

	test('each clause Lift_Contract.yaml includes recomputes to the CID it embeds (include integrity)', async () => {
		const clauseFile: Record<string, string> = {
			settlement: 'Lift_Settlement.yaml',
			equivocation: 'Lift_Equivocation.yaml',
		}
		const sections = includedSections('Lift_Contract.yaml')
		// Guard against a renamed/added/removed section id silently skipping a clause.
		expect(sections.map(s => s.id).sort()).toEqual(Object.keys(clauseFile).sort())
		for (const { id, cid } of sections) {
			const file = clauseFile[id]
			expect(file).toBeDefined()
			expect(await documentCidOf(file)).toBe(cid)
		}
	})
})
