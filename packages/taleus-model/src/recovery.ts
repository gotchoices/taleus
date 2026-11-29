/** recovery: shapes shared by every implementation of the model (story 12). */
import type { RecoveryKey } from './devices.js'
import type { Result } from './types.js'
export type { RecoveryKey } from './devices.js'

/** What protects the party today, and what they hold against losing it. */
export interface Recovery {
	/** This device holds an owner key, so it can add and remove cadrons and issue recovery keys. */
	ownerHere: boolean
	/** How many cadrons the party has, this one included. */
	cadrons: number
	/** A cadron other than this one stays on, so a recovery key has somewhere to rejoin through. */
	alwaysOnElsewhere: boolean
	keys: RecoveryKey[]
}

/** What a screen can read and do about recovery. Both the mock and the engine implement it. */
export interface RecoveryModel {
	readRecovery(): Promise<Result<Recovery>>
	/** The owner key as export text, locked with a passphrase: useless without it. */
	exportOwnerKey(passphrase: string): Promise<Result<string>>
	/** A new recovery key, shown once as text; whoever holds it can become an owner. */
	createRecoveryKey(label: string): Promise<Result<{ text: string; recovery: Recovery }>>
	withdrawRecoveryKey(id: string): Promise<Result<Recovery>>
}
