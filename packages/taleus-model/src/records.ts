/** records: the party's own records, as kept across the party's machines (`docs/architecture.md` § Portfolio). */

/**
 * Whether the party's records -- their name and disclosures, settings that follow them, rates,
 * whom they trust, what they set aside, the invitations they made -- are still on their way to the
 * party's other machines. Each change is saved on this device at once, and reaches the others when
 * they can be reached.
 */
export interface RecordsModel {
	/** True while a change made here has yet to reach the party's other machines. */
	saving(): boolean
	/** Told when {@link saving} changes; returns the way to stop being told. */
	onSaving(listener: () => void): () => void
	/** Read the records again now, for changes made on the party's other machines. */
	refresh(): Promise<void>
}
