/** The mock's records are on this device alone: nothing is ever on its way elsewhere. */
export function saving(): boolean {
	return false
}

export function onSaving(_listener: () => void): () => void {
	return () => undefined
}

export async function refresh(): Promise<void> {}
