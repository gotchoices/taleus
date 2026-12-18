// jsdom's test environment doesn't provide TextEncoder/TextDecoder (jsdom itself expects the host to supply
// them). `tallynet`'s dag-cbor encoding calls `new TextEncoder()` at module load, so any jsdom-environment test
// importing it needs these polyfilled from Node's `util` module. No-op under the default 'node' environment,
// where they're already global.
import { TextDecoder, TextEncoder } from 'node:util'

if (typeof globalThis.TextEncoder === 'undefined') {
	globalThis.TextEncoder = TextEncoder as unknown as typeof globalThis.TextEncoder
}
if (typeof globalThis.TextDecoder === 'undefined') {
	globalThis.TextDecoder = TextDecoder as unknown as typeof globalThis.TextDecoder
}
