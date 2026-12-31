/**
 * The cadre store provider's quiesce, in isolation from a real node. The provider attaches every
 * strand the node offers through a fire-and-forget promise whose disk-writing phase (`node.addStrand`)
 * nothing used to await; `stop` now waits for those launches to settle and removes the node listeners,
 * so the host can stop the node and remove its folder with nothing writing it.
 *
 * A stub node lets the test hold an attach in flight by hand -- no 9 s formation, no timing -- and
 * assert that `stop` neither resolves early nor starts fresh attaches after it.
 */
import type { SAppConfig, StrandInstance, StrandRow } from '@serfab/cadre-core'

import { cadreStoreProvider, type StrandNode } from './store.js'
import { taleusSApp } from './sapp.js'

const SAPP: SAppConfig = taleusSApp()

/** Let microtasks and a zero-delay timer run, so a `stop` that should still be pending has its chance. */
const settle = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))

function strandRow(id: string): StrandRow {
	return { Id: id, MemberPrivateKey: null, Type: 'c', FounderOwnerKey: null, FounderPeerId: null }
}

/**
 * A `StrandInstance` the provider will accept as already writable: only `database` is read on the
 * attach path (`attachWhenWritable` returns the instance when it is truthy, skipping the sync wait),
 * so a placeholder stands in for one this unit test never queries.
 */
function writableInstance(id: string): StrandInstance {
	return { strandId: id, database: {} } as unknown as StrandInstance
}

/** A promise the test settles by hand, with its resolver and rejecter. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: unknown) => void } {
	let resolve!: (value: T) => void
	let reject!: (error: unknown) => void
	const promise = new Promise<T>((res, rej) => {
		resolve = res
		reject = rej
	})
	return { promise, resolve, reject }
}

/**
 * A stand-in for the app's running node, holding only what the provider's attach path touches: the
 * strands it offers, the event listeners it registers, and an `addStrand` the test resolves by hand.
 */
class StubNode {
	/** One entry per `addStrand` call, each with the deferred the test releases to let it settle. */
	readonly addStrandCalls: { deferred: ReturnType<typeof deferred<StrandInstance>> }[] = []
	private readonly discovered = new Map<string, StrandRow>()
	private readonly listeners = new Map<string, Set<(data: never) => void>>()

	constructor(offeredIds: readonly string[]) {
		for (const id of offeredIds) this.discovered.set(id, strandRow(id))
	}

	getDiscoveredStrands(): Map<string, StrandRow> {
		return this.discovered
	}

	getStrands(): Map<string, StrandInstance> {
		return new Map()
	}

	getSAppConfig(): undefined {
		return undefined
	}

	getControlDatabase(): null {
		return null
	}

	addStrand(): Promise<StrandInstance> {
		const entry = { deferred: deferred<StrandInstance>() }
		this.addStrandCalls.push(entry)
		return entry.deferred.promise
	}

	whenStrandWritable(): Promise<StrandInstance> {
		return Promise.reject(new Error('whenStrandWritable should not be reached: addStrand resolves writable here'))
	}

	on(event: string, handler: (data: never) => void): void {
		const set = this.listeners.get(event) ?? new Set<(data: never) => void>()
		set.add(handler)
		this.listeners.set(event, set)
	}

	off(event: string, handler: (data: never) => void): void {
		this.listeners.get(event)?.delete(handler)
	}

	/** How many handlers are registered for an event: 0 after `stop` removes the provider's. */
	listenerCount(event: string): number {
		return this.listeners.get(event)?.size ?? 0
	}

	emit<T>(event: string, data: T): void {
		for (const handler of [...(this.listeners.get(event) ?? [])]) (handler as (data: T) => void)(data)
	}
}

function providerOver(stub: StubNode) {
	return cadreStoreProvider({ node: stub as unknown as StrandNode, sApp: SAPP })
}

describe('the cadre store provider quiesces on stop', () => {
	it('stop does not resolve while an attach is in flight, and resolves once it settles', async () => {
		const stub = new StubNode(['tally-1'])
		const provider = providerOver(stub)

		// The constructor drained the one offered strand: its attach called addStrand, now unresolved.
		expect(stub.addStrandCalls).toHaveLength(1)

		let resolved = false
		const stopping = provider.stop!().then(() => {
			resolved = true
		})

		// While addStrand has not settled, its block I/O is in flight, so stop must keep waiting.
		await settle()
		expect(resolved).toBe(false)

		// Releasing the attach lets stop finish.
		stub.addStrandCalls[0].deferred.resolve(writableInstance('tally-1'))
		await stopping
		expect(resolved).toBe(true)
	})

	it('awaits every in-flight attach, not just the first', async () => {
		const stub = new StubNode(['tally-a', 'tally-b'])
		const provider = providerOver(stub)
		expect(stub.addStrandCalls).toHaveLength(2)

		let resolved = false
		const stopping = provider.stop!().then(() => {
			resolved = true
		})

		stub.addStrandCalls[0].deferred.resolve(writableInstance('tally-a'))
		await settle()
		// One of the two attaches is still in flight: stop must not resolve yet.
		expect(resolved).toBe(false)

		stub.addStrandCalls[1].deferred.resolve(writableInstance('tally-b'))
		await stopping
		expect(resolved).toBe(true)
	})

	it('removes the node listeners, so a strand discovered after stop starts no attach', async () => {
		const stub = new StubNode([])
		const provider = providerOver(stub)
		expect(stub.addStrandCalls).toHaveLength(0)
		expect(stub.listenerCount('strand:discovered')).toBe(1)

		await provider.stop!()
		expect(stub.listenerCount('strand:discovered')).toBe(0)

		stub.emit('strand:discovered', { strandId: 'tally-late', strand: strandRow('tally-late') })
		await settle()
		expect(stub.addStrandCalls).toHaveLength(0)
	})

	it('does not reject when an in-flight attach fails', async () => {
		const stub = new StubNode(['tally-x'])
		const provider = providerOver(stub)

		const stopping = provider.stop!()
		stub.addStrandCalls[0].deferred.reject(new Error('attach failed'))
		await expect(stopping).resolves.toBeUndefined()
	})
})
