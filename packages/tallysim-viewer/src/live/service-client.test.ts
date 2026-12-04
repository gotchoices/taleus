/**
 * @jest-environment jsdom
 *
 * The reconnect loop ({@link createServiceClient}): an unexpected drop retries the connection every
 * `RECONNECT_INTERVAL_MS`, indefinitely, until the service reappears — 9.62's fix for a dev tool that used to
 * give up after one attempt and needed a page reload to notice the service had come back. A fake `WebSocket`
 * stands in for the real transport so the test drives open/close synchronously under fake timers; it never
 * touches a real socket.
 */

import { jest } from '@jest/globals'
import { createServiceClient, type ServiceClient } from './service-client.js'

/** A controllable fake `WebSocket`: the test fires its handlers directly instead of a real connection. */
class FakeWebSocket {
	static instances: FakeWebSocket[] = []
	onopen: ((event: Event) => void) | undefined
	onclose: ((event: Event) => void) | undefined
	onerror: ((event: Event) => void) | undefined
	onmessage: ((event: MessageEvent) => void) | undefined

	constructor(readonly url: string) {
		FakeWebSocket.instances.push(this)
	}

	send(_data: string): void {
		// Not exercised by this suite.
	}

	close(): void {
		this.onclose?.(new Event('close'))
	}
}

describe('createServiceClient reconnect loop', () => {
	beforeEach(() => {
		FakeWebSocket.instances = []
		jest.useFakeTimers()
		;(globalThis as unknown as { WebSocket: unknown }).WebSocket = FakeWebSocket
	})

	afterEach(() => {
		jest.useRealTimers()
	})

	it('retries every few seconds while the service is down, then connects once it appears (no reload)', () => {
		const states: string[] = []
		const client: ServiceClient = createServiceClient({ onState: (state) => states.push(state) }, 'ws://localhost:8787')

		client.connect()
		expect(FakeWebSocket.instances).toHaveLength(1)
		expect(client.state).toBe('connecting')

		// The service is down: three unexpected drops in a row, each scheduling exactly one retry 3s later.
		for (let i = 0; i < 3; i++) {
			const socket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
			socket.onclose?.(new Event('close'))
			expect(client.state).toBe('disconnected')
			jest.advanceTimersByTime(3000)
		}
		expect(FakeWebSocket.instances).toHaveLength(4) // the original attempt + 3 retries

		// The service is up now: the latest retry's socket opens successfully — connected, with no page reload
		// and no new client needed, just the same reconnect loop noticing the service came back.
		const upSocket = FakeWebSocket.instances[FakeWebSocket.instances.length - 1]
		upSocket.onopen?.(new Event('open'))
		expect(client.state).toBe('connected')
		expect(states.at(-1)).toBe('connected')

		// Connected now: letting the retry interval elapse again fires no further reconnect.
		jest.advanceTimersByTime(10_000)
		expect(FakeWebSocket.instances).toHaveLength(4)
	})

	it('does not schedule a reconnect after a manual close', () => {
		const client = createServiceClient({}, 'ws://localhost:8787')
		client.connect()
		FakeWebSocket.instances[0].onopen?.(new Event('open'))
		expect(client.state).toBe('connected')

		client.close()
		expect(client.state).toBe('disconnected')

		jest.advanceTimersByTime(10_000)
		expect(FakeWebSocket.instances).toHaveLength(1) // no reconnect attempt followed the manual close
	})
})
