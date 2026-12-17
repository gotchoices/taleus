import type { FactDelivery } from 'tallynet'
import { VirtualClock } from 'tallynet/testing'
import { InProcessTransport, type InboundHost } from './transport.js'

// Pins the landing rule: a push is delivered to whoever holds the recipient key when it LANDS, so a host
// unregistered in flight (a crash) never ingests it, and one registered in its place (a restart) does.

const delivery = { liftRef: { transactionCode: 'lift-1' }, facts: [] } as unknown as FactDelivery
const to = { key: 'member-b' }

function inbound(nodeId: string, received: string[]): InboundHost {
	return {
		nodeId,
		holds: (memberKey) => memberKey === to.key,
		receive: (landed) => {
			received.push(`${nodeId}:${landed.liftRef.transactionCode}`)
			return Promise.resolve()
		},
		serve: () => Promise.resolve(undefined),
	}
}

test('a push lands on the host holding the key at arrival, or is recorded lost', async () => {
	const clock = new VirtualClock()
	const transport = new InProcessTransport(clock, { defaultLatencyMs: 10 })
	const ports = transport.portsFor({ nodeId: 'a', selfIn: () => Promise.resolve(undefined) })
	const received: string[] = []

	transport.register(inbound('b', received))
	await ports.updateFacts(delivery, to)
	transport.unregister('b')
	await clock.runUntilIdle()
	expect(received).toEqual([])
	expect(transport.lost).toEqual([{ transactionCode: 'lift-1', memberKey: 'member-b', toNodeId: 'b', at: 10 }])

	transport.register(inbound('b', received))
	await ports.updateFacts(delivery, to)
	transport.unregister('b')
	transport.register(inbound('b-restarted', received))
	await clock.runUntilIdle()
	expect(received).toEqual(['b-restarted:lift-1'])
})
