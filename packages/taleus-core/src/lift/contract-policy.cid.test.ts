/**
 * CID-parity guard for the pinned default lift contract. Recomputes the CID of the committed
 * `contracts/Lift_Contract.yaml` the exact way `stroc cid` does — `documentCid(lintYaml(text).value)`
 * (see `@stroc/cli` `cid`) — and asserts it still equals {@link DEFAULT_LIFT_CONTRACT_CID}, which the
 * reference policy accepts. An edit to the document or either clause it includes moves the CID
 * (content addressing is transitive), so this test fails loudly instead of the node silently rejecting
 * every lift that names the moved contract.
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { documentCid } from '@stroc/core'
import { lintYaml } from '@stroc/yaml'

import { DEFAULT_LIFT_CONTRACT_CID, defaultLiftContractPolicy } from './contract-policy.js'

// src/lift → up four is the repo root, then contracts/.
const contractsDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..', 'contracts')

async function documentCidOf(file: string): Promise<string> {
	const text = readFileSync(resolve(contractsDir, file), 'utf8')
	const lint = lintYaml(text)
	if (!lint.valid || lint.value === undefined) {
		throw new Error(`${file} is not a valid Stroc document (run: ./draft.sh lint ${file})`)
	}
	const { cid } = await documentCid(lint.value)
	if (!cid) {
		throw new Error(`${file} produced no CID`)
	}
	return cid.toString()
}

describe('default lift contract CID parity', () => {
	test('the committed Lift_Contract.yaml computes to the pinned CID, which the policy accepts', async () => {
		const cid = await documentCidOf('Lift_Contract.yaml')
		expect(cid).toBe(DEFAULT_LIFT_CONTRACT_CID)
		expect(defaultLiftContractPolicy().accepts(cid)).toBe(true)
	})
})
