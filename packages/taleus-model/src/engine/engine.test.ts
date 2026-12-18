import type { CadreMachine, CadrePort } from '../devices.js'
import type { Result } from '../types.js'
import { MemoryFabric, openMemoryPortfolio, type InvitationTicket, type StoreProvider, type TallyCondition, type TallyRef } from 'taleus-core'
import tallySchema from 'taleus-core/schema-text/draft1'
import portfolioSchema from 'taleus-core/schema-text/portfolio'

import { createEngineModel, createLocalWorld, type DurableText } from './index.js'
import { offline, testContract } from '../testing/index.js'

const CONTRACT = await testContract()

const USD = { denom: 'iso4217:USD', divisor: 100 }
const usd = (units: number) => ({ units, ...USD })
const NOW = () => new Date('2026-09-07T12:00:00Z')
const CHIP = { denom: 'CHIP', divisor: 1000 }

function must<T>(result: Result<T>): T {
	if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`)
	return result.value
}

/** A tally Jan offered and Sam took up, Sam letting Jan owe up to `samExtends` (in cents). */
async function openTally(samExtends = 0) {
	const world = await createLocalWorld({ now: NOW, documents: CONTRACT.cache, fetch: offline })
	const me = world.me.model
	expect(must(await me.party.readParty())).toBeNull()
	must(await me.party.createIdentity())
	must(await me.party.setDisplayName('Jan'))

	const invitation = must(
		await me.invitations.createInvitation({
			unit: USD,
			creditLimit: usd(50000),
			noticeDays: 21,
			agreementId: CONTRACT.cid,
			goodForDays: 7,
		}),
	)
	expect(invitation.state).toBe('outstanding')

	// The simulated counterparty reads what was offered, then takes it up.
	const them = world.counterparty.model
	const read = must(await them.invitations.readInvitation(invitation.token))
	expect(read.theirCreditLimit).toEqual(usd(50000))
	expect(read.inviter.disclosed).toEqual({ name: 'Jan' })
	// The invitee is asked for a name: it is how the inviter will see them.
	expect(read.asks).toEqual([{ field: 'name', required: true }])
	must(await them.invitations.respondToInvitation(invitation.token, 'accept', { disclose: {}, creditLimit: usd(samExtends), noticeDays: 21 }))
	await world.settled()
	return { world, me, them, token: invitation.token }
}

describe('a tally made through the model, with a simulated counterparty', () => {
	it('forms, gets offered, and opens without anyone touching a protocol step', async () => {
		const { me } = await openTally()
		const [tally] = must(await me.tallies.listTallies())
		expect(tally).toMatchObject({
			counterparty: { name: 'Sam (simulated)' },
			unit: USD,
			state: 'Open',
			waitingOn: 'nobody',
			balance: { units: 0, perspective: 'level' },
		})
		// Taken up, it has a counterparty to name and is no longer listed as an invitation.
		expect(tally.invitation).toBeUndefined()
		const invitations = must(await me.invitations.listInvitations())
		expect(invitations[0].state).toBe('taken-up')
	})

	it('lists an invitation nobody has taken up by its note and when it was made', async () => {
		const world = await createLocalWorld({ now: NOW, documents: CONTRACT.cache, fetch: offline })
		const me = world.me.model
		must(await me.party.createIdentity())
		must(await me.party.setDisplayName('Jan'))
		must(await me.invitations.createInvitation({
			unit: USD,
			creditLimit: usd(50000),
			noticeDays: 30,
			agreementId: CONTRACT.cid,
			goodForDays: 7,
			note: 'Sam, the bike',
		}))
		const [tally] = must(await me.tallies.listTallies())
		expect(tally.state).toBe('Forming')
		expect(tally.invitation).toEqual({ note: 'Sam, the bike' })
		expect(tally.lastActivity).toBe(NOW().toISOString())
	})

	it('shows each side the credit it extends, in the tally’s own unit', async () => {
		const { me } = await openTally()
		const [{ id }] = must(await me.tallies.listTallies())
		const detail = must(await me.tally.readTally(id))
		expect(detail.terms.mine.creditLimit).toEqual(usd(50000))
		expect(detail.terms.theirs.creditLimit).toEqual(usd(0))
		expect(detail.agreement.title).toBe(CONTRACT.title)
	})

	it('moves value both ways and reads it from each side', async () => {
		const { world, me, them } = await openTally()
		const [{ id }] = must(await me.tallies.listTallies())
		must(await them.entries.recordEntry(id, { actId: 'act:1', amount: usd(1800), memo: 'March hours' }))
		await world.settled()

		const mine = must(await me.tallies.listTallies())[0]
		expect(mine.balance).toEqual({ ...usd(1800), perspective: 'owed-to-me' })
		const theirs = must(await them.tallies.listTallies())[0]
		expect(theirs.balance).toEqual({ ...usd(1800), perspective: 'owed-by-me' })

		const [entry] = must(await me.entries.listEntries(id))
		expect(entry).toMatchObject({ issuer: 'them', amount: usd(1800), memo: 'March hours' })
	})

	it('estimates the position in the display unit at the party’s prices, and shows how', async () => {
		const { world, me, them } = await openTally()
		const [{ id }] = must(await me.tallies.listTallies())
		must(await them.entries.recordEntry(id, { actId: 'act:1', amount: usd(1800) }))
		await world.settled()
		must(await me.settings.writeSettings({ displayUnit: CHIP.denom }))
		// Nothing prices dollars in CHIP yet: no figure, rather than a guess.
		expect(must(await me.position.readPosition()).estimate).toBeNull()

		// $1.46 to take in one CHIP: $18.00 is about 12.329 CHIP.
		must(await me.rates.setPrice({ give: USD, receive: CHIP, giveUnits: 146, receiveUnits: 1000, expires: '2026-09-14T00:00:00Z' }))
		const { perUnit, estimate } = must(await me.position.readPosition())
		expect(perUnit).toEqual([expect.objectContaining({ denom: USD.denom, owedToMe: usd(1800), owedByMe: usd(0) })])
		expect(estimate).toMatchObject({ unit: CHIP.denom, divisor: 1000, owedToMe: { units: 12329 }, owedByMe: { units: 0 }, covers: [USD.denom] })
		expect(estimate?.converted).toEqual([expect.objectContaining({ unit: USD, prices: [expect.objectContaining({ give: USD, receive: CHIP })] })])
	})

	it('says who owes the party, what it could spend, and how it got there', async () => {
		const { world, me, them } = await openTally()
		const [{ id }] = must(await me.tallies.listTallies())
		must(await them.entries.recordEntry(id, { actId: 'act:1', amount: usd(1800) }))
		await world.settled()
		const { perUnit, spendingPower } = must(await me.position.readPosition())
		expect(perUnit).toEqual([
			expect.objectContaining({
				owedToMeBy: [{ counterparty: 'Sam (simulated)', owed: usd(1800) }],
				pledged: usd(0),
				undelivered: usd(0),
			}),
		])
		// Sam extends Jan no credit: all Jan could spend with Sam is what Sam owes.
		expect(spendingPower).toEqual([
			{ heldByOthers: expect.objectContaining(usd(1800)), creditExtendedToMe: expect.objectContaining(usd(0)) },
		])
		// A second entry the same day: the month ends on the newer.
		must(await them.entries.recordEntry(id, { actId: 'act:2', amount: usd(200) }))
		await world.settled()
		const history = must(await me.position.readHistory())
		expect(history.unread).toBe(0)
		const [dollars] = history.perUnit
		expect(dollars?.months).toHaveLength(12)
		expect(dollars?.months.at(-1)).toEqual({ month: NOW().toISOString().slice(0, 7), owedToMe: usd(2000), owedByMe: usd(0) })
		expect(dollars?.months.at(-2)?.owedToMe).toEqual(usd(0))
	})

	it('keeps credit extended apart from what is owed, in what the party could spend', async () => {
		const { world, me, them } = await openTally(30000)
		const [{ id }] = must(await me.tallies.listTallies())
		must(await them.entries.recordEntry(id, { actId: 'act:1', amount: usd(1800) }))
		await world.settled()
		// Jan could send $318.00 to Sam: $18.00 Sam owes, and $300.00 of Sam's willingness.
		expect(must(await me.position.readPosition()).spendingPower).toEqual([
			{ heldByOthers: expect.objectContaining(usd(1800)), creditExtendedToMe: expect.objectContaining(usd(30000)) },
		])
		must(await me.entries.recordEntry(id, { actId: 'act:2', amount: usd(5000) }))
		await world.settled()
		// Jan now owes $32.00 of it: nothing held, $268.00 of credit left.
		expect(must(await me.position.readPosition()).spendingPower).toEqual([
			{ heldByOthers: expect.objectContaining(usd(0)), creditExtendedToMe: expect.objectContaining(usd(26800)) },
		])
	})

	it('puts a request on the attention list of the party asked, and takes it off when paid', async () => {
		const { world, me, them } = await openTally()
		const [{ id }] = must(await me.tallies.listTallies())
		must(await them.entries.recordEntry(id, { actId: 'act:1', amount: usd(1800) }))
		const asked = must(await them.requests.createRequest(id, { amount: usd(500), memo: 'refund' }))
		await world.settled()

		const attention = must(await me.attention.listAttention())
		expect(attention).toEqual([
			expect.objectContaining({ kind: 'request', waitingOn: 'me', requestId: asked.id, route: 'RequestView' }),
		])
		expect(must(await me.tallies.listTallies())[0]).toMatchObject({ waitingOn: 'me', waitingReason: 'request' })

		must(await me.entries.recordEntry(id, { actId: 'act:2', amount: usd(500), answers: [asked.id] }))
		await world.settled()
		expect(must(await me.attention.listAttention())).toEqual([])
		expect(must(await me.requests.readRequest(asked.id)).state).toBe('answered')
		expect(must(await me.tallies.listTallies())[0].balance).toEqual({ ...usd(1300), perspective: 'owed-to-me' })
	})

	it('can have the counterparty take up an invitation by itself', async () => {
		const world = await createLocalWorld({ now: NOW, takeUpInvitations: true, documents: CONTRACT.cache, fetch: offline })
		const me = world.me.model
		must(await me.party.createIdentity())
		must(await me.invitations.createInvitation({ unit: USD, creditLimit: usd(20000), noticeDays: 14, agreementId: CONTRACT.cid, goodForDays: 7 }))
		await world.settled()
		// This party proposed the contract with the invitation; the simulated one accepts it.
		const [tally] = must(await me.tallies.listTallies())
		const detail = must(await me.tally.readTally(tally.id))
		expect(detail.state).toBe('Open')
		expect(detail.terms.theirs.creditLimit).toEqual(usd(20000))
	})

	it('says plainly what the engine does not do yet', async () => {
		const { me } = await openTally()
		const [{ id }] = must(await me.tallies.listTallies())
		const countered = await me.offers.respondToOffer(id, 'counter')
		expect(countered.ok ? undefined : countered.error.kind).toBe('unsupported')
		expect(countered.ok ? '' : countered.error.message).toMatch(/not supported/)
	})
})

describe('devices over the party’s cadre', () => {
	const HOME: CadreMachine = { id: 'peer-home', thisDevice: false, name: 'Home', alwaysOn: true, lastSeenAt: null, reachable: true }
	const OLD_PHONE: CadreMachine = {
		id: 'peer-old',
		thisDevice: false,
		name: null,
		alwaysOn: false,
		lastSeenAt: Date.parse('2026-08-01T00:00:00Z'),
		reachable: false,
	}

	/** A cadre held in memory: this phone, plus the machines given. */
	function fakeCadre(others: CadreMachine[]): CadrePort & { machinesNow: CadreMachine[] } {
		const cadre = {
			machinesNow: [{ id: 'peer-me', thisDevice: true, name: null, alwaysOn: null, lastSeenAt: null, reachable: true }, ...others],
			machines: async () => ({ ok: true as const, value: cadre.machinesNow }),
			plan: async (id: string) => ({
				ok: true as const,
				value: {
					refusal: id === 'peer-me' ? ('this-device' as const) : null,
					invitations: 1,
					tallies: { now: 1, later: 0, partner: 1 },
				},
			}),
			rename: async (id: string, name: string) => {
				cadre.machinesNow = cadre.machinesNow.map(m => (m.id === id ? { ...m, name } : m))
				return { ok: true as const, value: undefined }
			},
			remove: async (id: string) => {
				cadre.machinesNow = cadre.machinesNow.filter(m => m.id !== id)
				return { ok: true as const, value: undefined }
			},
			// A code names the node `node-<code>`; claiming it adds that node, which has not said yet
			// whether it stays on.
			inspect: async (code: string) => ({ ok: true as const, value: { id: `node-${code}`, reach: 'anywhere' as const, ownerFingerprint: null } }),
			claim: async (code: string) => {
				cadre.machinesNow = [...cadre.machinesNow, { id: `node-${code}`, thisDevice: false, name: null, alwaysOn: null, lastSeenAt: null, reachable: true }]
				return { ok: true as const, value: undefined }
			},
			ownerHere: async () => ({ ok: true as const, value: true }),
			exportOwnerKey: async () => ({ ok: true as const, value: '' }),
			recoveryKeys: async () => ({ ok: true as const, value: [] }),
			createRecoveryKey: async () => ({ ok: true as const, value: '' }),
			withdrawRecoveryKey: async () => ({ ok: true as const, value: undefined }),
		}
		return cadre
	}

	async function engineOver(cadre: CadrePort) {
		const fabric = new MemoryFabric(tallySchema)
		return (await createEngineModel({ store: fabric.provider('me'), now: NOW, cadre, documents: CONTRACT.cache(), fetch: offline })).model
	}

	it('a machine that has not said what it is is not called a phone; a node this device claimed is a node', async () => {
		const unsaid: CadreMachine = { id: 'peer-new', thisDevice: false, name: null, alwaysOn: null, lastSeenAt: null, reachable: true }
		const model = await engineOver(fakeCadre([unsaid]))
		expect(must(await model.devices.listDevices()).find(d => d.id === 'peer-new')).toMatchObject({ kind: 'unknown', alwaysOn: false })
		// Claimed by its code here, before it publishes that it stays on.
		const listed = must(await model.devices.claimNode('abc'))
		expect(listed.find(d => d.id === 'node-abc')).toMatchObject({ kind: 'node', alwaysOn: true })
	})

	it('lists every machine, this phone first under the name it was given', async () => {
		const devices = must(await (await engineOver(fakeCadre([HOME, OLD_PHONE]))).devices.listDevices())
		expect(devices).toEqual([
			expect.objectContaining({ id: 'peer-me', name: 'This device', thisDevice: true }),
			expect.objectContaining({ id: 'peer-home', name: 'Home', kind: 'node', alwaysOn: true, contributes: ['durability', 'availability'], reachable: true }),
			expect.objectContaining({ id: 'peer-old', name: '', kind: 'phone', alwaysOn: false, lastActive: '2026-08-01T00:00:00.000Z', reachable: false }),
		])
	})

	it('names this phone on the device, and another machine through the cadre', async () => {
		const cadre = fakeCadre([HOME])
		const model = await engineOver(cadre)
		must(await model.devices.renameDevice('peer-me', 'Pixel'))
		const devices = must(await model.devices.renameDevice('peer-home', 'Basement'))
		expect(devices.map(d => d.name)).toEqual(['Pixel', 'Basement'])
		expect(cadre.machinesNow.find(m => m.id === 'peer-me')?.name).toBeNull()
	})

	it('retires a machine that is not answering, and refuses the last one', async () => {
		const model = await engineOver(fakeCadre([OLD_PHONE]))
		expect(must(await model.devices.retireDevice('peer-old')).map(d => d.id)).toEqual(['peer-me'])
		const last = await model.devices.retireDevice('peer-me')
		expect(last.ok ? undefined : last.error.kind).toBe('last-device')
	})

	it('says what retiring would change, and refuses the last device before asking the cadre', async () => {
		const model = await engineOver(fakeCadre([HOME]))
		expect(must(await model.devices.planRetire('peer-home'))).toEqual({
			refusal: null,
			invitations: 1,
			tallies: { now: 1, later: 0, partner: 1 },
		})
		expect(must(await model.devices.planRetire('peer-me')).refusal).toBe('this-device')
		const alone = await engineOver(fakeCadre([]))
		expect(must(await alone.devices.planRetire('peer-me')).refusal).toBe('last-device')
	})

	it('passes a refusal from the cadre through as it came', async () => {
		const cadre = fakeCadre([HOME])
		cadre.remove = async () => ({ ok: false as const, error: { kind: 'removal-refused', message: 'not an owner', retryable: false } })
		const refused = await (await engineOver(cadre)).devices.retireDevice('peer-home')
		expect(refused.ok ? undefined : refused.error.kind).toBe('removal-refused')
	})
})

/** A host's durable slot, in memory: what a test needs to stand in for a phone's storage. */
function memorySlot(): DurableText & { text?: string } {
	const slot: DurableText & { text?: string } = {
		load: async () => slot.text,
		save: async text => {
			slot.text = text
		},
	}
	return slot
}

describe('an acceptance the inviter has not answered yet', () => {
	it('answers waiting, then finishes on its own once the tally arrives', async () => {
		const fabric = new MemoryFabric(tallySchema)
		const jan = await createEngineModel({ store: fabric.provider('jan'), now: NOW, documents: CONTRACT.cache(), fetch: offline })
		must(await jan.model.party.createIdentity())
		must(await jan.model.party.setDisplayName('Jan'))
		const invitation = must(
			await jan.model.invitations.createInvitation({
				unit: USD,
				creditLimit: usd(50000),
				noticeDays: 21,
				agreementId: CONTRACT.cid,
				goodForDays: 7,
			}),
		)

		// Sam's first join outlasts the store's patience; the request stands, and the store says so.
		const late = lateJoin(fabric.provider('sam'))
		const sam = await createEngineModel({ store: late.provider, now: NOW, documents: CONTRACT.cache(), fetch: offline })
		must(await sam.model.party.createIdentity())
		const answer = must(
			await sam.model.invitations.respondToInvitation(invitation.token, 'accept', { disclose: { name: 'Sam' }, creditLimit: usd(0), noticeDays: 21 }),
		)
		expect(answer).toBe('waiting')
		expect(sam.model.invitations.answerTo(invitation.token)).toBe('waiting')

		// Jan's side answers: the tally arrives at Sam's node, and the agent takes the seat.
		await late.answered()
		for (let i = 0; i < 100 && sam.model.invitations.answerTo(invitation.token) !== 'accepted'; i++) {
			await new Promise(resolve => setTimeout(resolve, 10))
		}
		await sam.settled()
		await jan.settled()
		expect(sam.model.invitations.answerTo(invitation.token)).toBe('accepted')
		const [tally] = must(await sam.model.tallies.listTallies())
		expect(tally.counterparty.name).toBe('Jan')
		await sam.stop()
		await jan.stop()
	})
})

describe('a session kept across restarts', () => {
	it('comes back as the same party: its records from the portfolio, its device choices from the slot', async () => {
		const fabric = new MemoryFabric(tallySchema)
		const storage = { state: memorySlot(), identity: memorySlot() }
		// The party's portfolio outlives the session, as the extension on its cadre does.
		const records = await openMemoryPortfolio(portfolioSchema, 'phone', NOW)
		const first = await createEngineModel({ store: fabric.provider('me'), now: NOW, storage, records, documents: CONTRACT.cache(), fetch: offline })
		const party = must(await first.model.party.createIdentity())
		must(await first.model.party.setDisplayName('Jan'))
		const invitation = must(
			await first.model.invitations.createInvitation({
				unit: USD,
				creditLimit: usd(50000),
				noticeDays: 21,
				agreementId: CONTRACT.cid,
				goodForDays: 7,
				note: 'bike',
			}),
		)
		must(await first.model.rates.setPrice({ give: USD, receive: CHIP, giveUnits: 146, receiveUnits: 1000, expires: '2026-09-14T00:00:00Z' }))
		must(await first.model.devices.renameDevice('this-device', 'Pixel'))
		await first.stop()
		expect(storage.identity.text).toEqual(expect.any(String))
		// The slot keeps the device's own state, and none of the party's records.
		expect(storage.state.text).toContain('Pixel')
		expect(storage.state.text).not.toContain('Jan')
		expect(storage.state.text).not.toContain('bike')

		const second = await createEngineModel({ store: fabric.provider('me'), now: NOW, storage, records, documents: CONTRACT.cache(), fetch: offline })
		expect(must(await second.model.party.readParty())).toMatchObject({ sid: party.sid, displayName: 'Jan' })
		expect(must(await second.model.invitations.listInvitations())).toEqual([
			expect.objectContaining({ token: invitation.token, note: 'bike', state: 'outstanding' }),
		])
		// Kept with the party's records; nothing in memory can sign it, so it converts nothing.
		expect(must(await second.model.rates.readRates()).prices).toEqual([
			expect.objectContaining({ give: USD, receive: CHIP, giveUnits: 146, receiveUnits: 1000, signed: false }),
		])
		expect(must(await second.model.devices.listDevices())[0].name).toBe('Pixel')
	})

	it('signs a price where an owner key can, and reads it back signed only while the signature holds', async () => {
		const fabric = new MemoryFabric(tallySchema)
		const portfolio = await openMemoryPortfolio(portfolioSchema, 'phone', NOW)
		let holds = true
		// An owner key here: it signs, and its signatures hold until the test says they do not.
		const records = Object.assign(portfolio, {
			sign: async () => ({ ownerKey: 'owner', signature: 'sig' }),
			verify: async () => holds,
		})
		const engine = await createEngineModel({ store: fabric.provider('me'), now: NOW, records, recordsRefreshMs: 0, documents: CONTRACT.cache(), fetch: offline })
		const page = must(await engine.model.rates.setPrice({ give: CHIP, receive: USD, giveUnits: 1000, receiveUnits: 158, expires: '2026-09-14T00:00:00Z' }))
		expect(page.prices).toEqual([expect.objectContaining({ give: CHIP, signed: true })])
		holds = false
		expect(must(await engine.model.rates.readRates()).prices).toEqual([expect.objectContaining({ give: CHIP, signed: false })])
		expect((await engine.model.rates.setPrice({ give: CHIP, receive: CHIP, giveUnits: 1, receiveUnits: 1, expires: '2026-09-14T00:00:00Z' })).ok).toBe(false)
		await engine.stop()
	})

	it("sees what the party's other machine set, once it reads the records again", async () => {
		const fabric = new MemoryFabric(tallySchema)
		const phone = await openMemoryPortfolio(portfolioSchema, 'phone', NOW)
		const engine = await createEngineModel({ store: fabric.provider('me'), now: NOW, records: phone, recordsRefreshMs: 0, documents: CONTRACT.cache(), fetch: offline })
		must(await engine.model.party.createIdentity())
		must(await engine.model.publishers.trustPublisher('example.org'))
		await engine.model.records.refresh()
		// Another machine of the party trusts a second publisher, later: here once read again.
		await phone.set('publisher', 'other.example', '2026-09-08')
		expect(must(await engine.model.publishers.listTrusted()).map(p => p.domain)).not.toContain('other.example')
		await engine.model.records.refresh()
		expect(must(await engine.model.publishers.listTrusted()).map(p => p.domain)).toEqual(expect.arrayContaining(['example.org', 'other.example']))
		await engine.stop()
	})

	it('lists a tally it cannot read as last read, says why at once, and forgets only one gone', async () => {
		const fabric = new MemoryFabric(tallySchema)
		const storage = { state: memorySlot(), identity: memorySlot() }
		const first = await createEngineModel({ store: fabric.provider('me'), now: NOW, storage, documents: CONTRACT.cache(), fetch: offline })
		must(await first.model.party.createIdentity())
		must(
			await first.model.invitations.createInvitation({
				unit: USD,
				creditLimit: usd(50000),
				noticeDays: 21,
				agreementId: CONTRACT.cid,
				goodForDays: 7,
				note: 'bike',
			}),
		)
		const [listed] = must(await first.model.tallies.listTallies())
		await first.stop()

		const restart = async (condition: TallyCondition) =>
			await createEngineModel({ store: unreadable(fabric.provider('me'), condition), now: NOW, storage, documents: CONTRACT.cache(), fetch: offline })

		const syncing = await restart({ kind: 'syncing' })
		expect(must(await syncing.model.tallies.listTallies())).toEqual([expect.objectContaining({ id: listed.id, unreadable: 'syncing' })])
		expect((await syncing.model.tallies.forgetTally(listed.id)).ok).toBe(false)
		await syncing.stop()

		const old = await restart({ kind: 'outdated' })
		const outdated = await old.model.tally.readTally(listed.id)
		expect(outdated.ok ? undefined : outdated.error).toMatchObject({ kind: 'tally-outdated', retryable: false })
		expect(must(await old.model.tallies.listTallies())).toEqual([expect.objectContaining({ id: listed.id, unreadable: 'outdated' })])
		await old.stop()

		// Made by an earlier version and waiting for the other side to agree its update: said at
		// once, as nothing on this side will open it, and kept.
		const waiting = await restart({ kind: 'needs-partner' })
		const needs = await waiting.model.tally.readTally(listed.id)
		expect(needs.ok ? undefined : needs.error).toMatchObject({ kind: 'tally-needs-partner', retryable: false })
		expect(must(await waiting.model.tallies.listTallies())).toEqual([expect.objectContaining({ id: listed.id, unreadable: 'needs-partner' })])
		expect((await waiting.model.tallies.forgetTally(listed.id)).ok).toBe(false)
		// Still held in its unit, so a price can name it.
		expect(must(await waiting.model.rates.readRates()).held).toEqual([expect.objectContaining({ denom: USD.denom })])
		await waiting.stop()

		const broken = await restart({ kind: 'failed', reason: 'launch refused' })
		const failing = await broken.model.tally.readTally(listed.id)
		expect(failing.ok ? undefined : failing.error).toMatchObject({ kind: 'tally-failed', retryable: true })
		await broken.stop()

		const gone = await restart({ kind: 'missing' })
		const missing = await gone.model.tally.readTally(listed.id)
		expect(missing.ok ? undefined : missing.error).toMatchObject({ kind: 'tally-missing', retryable: false })
		must(await gone.model.tallies.forgetTally(listed.id))
		expect(must(await gone.model.tallies.listTallies())).toEqual([])
		await gone.stop()
	})

	it('refuses to start over a kept identity it cannot read, rather than minting another', async () => {
		const storage = { state: memorySlot(), identity: memorySlot() }
		storage.identity.text = '{"v":2}'
		await expect(createEngineModel({ store: new MemoryFabric(tallySchema).provider('me'), storage })).rejects.toThrow(/kept identity/)
	})
})

/** `provider`, holding no tally it can read, and saying `condition` of every tally. */
function unreadable(provider: StoreProvider, condition: TallyCondition): StoreProvider {
	return {
		list: async () => [],
		open: ref => provider.open(ref),
		create: request => provider.create(request),
		join: ticket => provider.join(ticket),
		condition: async () => condition,
	}
}

/**
 * `provider`, whose first `join` the inviter's side has not answered: it fails as the cadre store
 * does (`JoinPendingError`). `answered` completes the join the way the node does once the inviter
 * answers, and announces the tally readable; a later `join` finds it joined, as the cadre store's
 * does.
 */
function lateJoin(provider: StoreProvider): { provider: StoreProvider; answered: () => Promise<void> } {
	let joined: Awaited<ReturnType<StoreProvider['join']>> | undefined
	let announce: ((ref: TallyRef) => void) | undefined
	let asked: InvitationTicket | undefined
	return {
		provider: {
			list: async () => (joined ? [{ id: joined.ref.id }] : []),
			open: ref => provider.open(ref),
			create: request => provider.create(request),
			join: async ticket => {
				asked = ticket
				if (!joined) throw Object.assign(new Error('the inviter has not answered'), { name: 'JoinPendingError' })
				return joined
			},
			condition: async () => (joined ? { kind: 'readable' } : { kind: 'starting' }),
			onReadable: listener => {
				announce = listener
				return () => (announce = undefined)
			},
		},
		answered: async () => {
			if (!asked) throw new Error('nothing asked to join')
			joined = await provider.join(asked)
			announce?.({ id: joined.ref.id })
		},
	}
}
