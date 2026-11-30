/**
 * Node codes arriving from outside the app (story 14 step 5): a node waiting to be claimed shows a
 * `sereus-join:` code as a QR code or link, and the phone's camera, or a tapped link, opens it here.
 *
 * The code waits in cadre-client's inbox until the Cadre screen is ready to show what it says for
 * approval: a cold-start link arrives before any screen, and before the party exists at all. It
 * carries the node's claim secret, so it is held in memory only, never logged, and dropped once taken.
 */
import { nodeCodeInbox } from '@serfab/cadre-client'

/** The one inbox for the app's lifetime. */
export const nodeCodes = nodeCodeInbox()

/** What the inbox needs of React Native's `Linking`. */
export interface LinkSource {
	getInitialURL(): Promise<string | null | undefined>
	addEventListener(type: 'url', handler: (event: { url: string }) => void): { remove(): void }
}

/** Offer every opened link to the inbox, the one that started the app included; it keeps only node codes. */
export function listenForNodeCodes(links: LinkSource): () => void {
	void links.getInitialURL().then(
		url => nodeCodes.offer(url),
		(error: unknown) => console.warn('node codes: the opening link could not be read:', error),
	)
	const subscription = links.addEventListener('url', ({ url }) => nodeCodes.offer(url))
	return () => subscription.remove()
}
