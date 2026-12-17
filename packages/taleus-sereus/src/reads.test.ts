import { MisuseError, type Database } from '@quereus/quereus'

import { databaseClosed, readThroughRelease } from './reads.js'

/** A stand-in database: only its identity matters here. */
const database = (name: string) => ({ name }) as unknown as Database

test('a read whose database closed under it waits for the strand, then runs on its new database', async () => {
	const old = database('before the wake')
	const fresh = database('after the wake')
	let now = old
	let woken = 0
	const read = async (db: Database) => {
		if (db === old) throw new MisuseError('Database is closed')
		return 'rows'
	}
	const wake = async () => {
		woken++
		now = fresh
	}
	await expect(readThroughRelease(wake, async () => now, read)).resolves.toBe('rows')
	expect(woken).toBe(1)
})

test("a read's own failure is not run again", async () => {
	let calls = 0
	const read = async () => {
		calls++
		throw new Error('no such table')
	}
	await expect(readThroughRelease(async () => undefined, async () => database('db'), read)).rejects.toThrow('no such table')
	expect(calls).toBe(1)
})

test('a closed database is recognised through the errors that wrap it', () => {
	expect(databaseClosed(new Error('read failed', { cause: new MisuseError('Database is closed') }))).toBe(true)
	expect(databaseClosed(new MisuseError('Something else'))).toBe(false)
})
