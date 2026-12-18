/**
 * The `Verifier` port over the crypto plugin TallyNet already depends on. The plugin is synchronous,
 * which matters under `VirtualClock`: a timer callback must settle within microtasks, and a Web Crypto
 * (`crypto.subtle`) verifier would cross a real macrotask.
 */
import { verify } from '@optimystic/quereus-plugin-crypto'
import type { Logger, Verifier } from 'tallynet'

export function ed25519Verifier(log: Logger): Verifier {
	return {
		verify(publicKey, digest, signature) {
			try {
				return verify(digest, signature, publicKey, 'ed25519', 'bytes', 'bytes', 'bytes')
			} catch (error) {
				// The port reads a malformed key or signature as a failed check, never a throw (guide § 3).
				log('ed25519 verify threw; treated as a failed check', error)
				return false
			}
		},
	}
}
