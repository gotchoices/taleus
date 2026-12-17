/**
 * A read that outlives its strand's database. A strand's database is closed and a new one built
 * when the strand hibernates and wakes (sereus `docs/strands/hibernation.md`, "What hibernating
 * releases and what a wake rebuilds"), and a phone hibernates every strand whenever the app leaves
 * the foreground, which a trip to the camera or a link opening the app is enough for. A read caught
 * by that fails as Quereus says a closed database fails: `MisuseError('Database is closed')`, which
 * closing also aborts a running statement with. Reads change nothing, so such a read waits for the
 * strand to be up again (a wake runs after a hibernate already under way, then rebuilds) and runs
 * once more on its database; any other failure is the read's own and stands.
 */
import { MisuseError, type Database } from '@quereus/quereus'

export async function readThroughRelease<T>(
	/** Bring the strand up, after any hibernate under way. */
	wake: () => Promise<void>,
	/** The strand's database. */
	acquire: () => Promise<Database>,
	read: (db: Database) => Promise<T>,
): Promise<T> {
	try {
		return await read(await acquire())
	} catch (error) {
		if (!databaseClosed(error)) throw error
		await wake()
		return await read(await acquire())
	}
}

/** Whether an error, or one it was caused by, is a closed database's. */
export function databaseClosed(error: unknown): boolean {
	for (let at: unknown = error, depth = 0; at && depth < 8; at = (at as { cause?: unknown }).cause, depth++) {
		if (at instanceof MisuseError && at.message === CLOSED) return true
	}
	return false
}

/** What Quereus says of a statement on, or interrupted by, a closed database. */
const CLOSED = 'Database is closed'
