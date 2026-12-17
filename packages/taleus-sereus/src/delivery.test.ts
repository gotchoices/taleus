import { deliveryOf, keptFrom, type CommitDurability, type Kept, type QueueStatus } from './delivery.js'

const TX = 'tx-1'

/** A `queued` status as the queue reports it. */
function queued(inDoubt: boolean, outlook?: 'assured' | 'exposed'): QueueStatus {
	return {
		kind: 'queued',
		transactionId: TX,
		seq: 1,
		tables: ['Entry'],
		queuedAt: 0,
		attempts: inDoubt ? 1 : 0,
		inDoubt,
		waitingFor: undefined,
		persisted: true,
		lane: 'serializable',
		...(outlook ? { outlook: { kind: outlook } } : {}),
	} as QueueStatus
}

const submitting = { kind: 'submitting', transactionId: TX, attempt: 1 } as QueueStatus
const partly = { kind: 'partially-committed', transactionId: TX, committedTables: ['Entry'], pendingTables: [], cause: new Error('x') } as QueueStatus
const held = { heldElsewhere: true, followed: true } as CommitDurability
const here = { heldElsewhere: false, followed: true } as CommitDurability

/** What the party is shown through a run of statuses, keeping what each says as the store does. */
function walk(statuses: QueueStatus[], durability?: CommitDurability): string[] {
	let kept: Kept = {}
	return statuses.map(status => {
		kept = keptFrom(status, kept)
		const delivery = deliveryOf(status, durability, kept)
		return delivery ? `${delivery.state}${delivery.mayFail ? ' may-fail' : ''}` : 'none'
	})
}

test('attempts that do not reach them leave it waiting, never swinging to sending and back', () => {
	// What the S21 showed with the S7 stopped, and while the S7 started: an attempt every ~10 s.
	expect(walk([queued(false), submitting, queued(false), submitting, queued(false)])).toEqual(
		['waiting', 'waiting', 'waiting', 'waiting', 'waiting'],
	)
})

test('once an attempt may have landed, it is sending through later attempts too', () => {
	expect(walk([queued(false), submitting, queued(true), submitting, queued(true)])).toEqual(
		['waiting', 'waiting', 'sending', 'sending', 'sending'],
	)
	expect(walk([submitting, partly, submitting])).toEqual(['waiting', 'sending', 'sending'])
})

test('may not go through holds across the statuses that do not say', () => {
	expect(walk([queued(false, 'exposed'), submitting, queued(false, 'assured'), submitting])).toEqual(
		['waiting may-fail', 'waiting may-fail', 'waiting', 'waiting'],
	)
})

test('committed, the commit report says who holds it', () => {
	expect(deliveryOf(undefined, held, {})?.state).toBe('delivered')
	expect(deliveryOf(undefined, here, {})?.state).toBe('here-only')
	expect(deliveryOf(undefined, { heldElsewhere: false, followed: false } as CommitDurability, {})?.state).toBe('unconfirmed')
})
