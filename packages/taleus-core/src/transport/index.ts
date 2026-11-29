// The TallyNet message types (`Address`, `QueryRequest`, `QueryResponse`, `TrxRecord`) and the comms
// callback shapes (`QueryPeerFunc`, `UpdatePeerFunc`) are tallynet's own — import them from `tallynet`,
// not through here. This barrel exposes only the transport-owned surface.
export {
	TALLYNET_PROTOCOL,
	TallyNetTransport,
	type TallyNetTransportHost,
	type TallyNetTransportOptions,
	type DialTarget,
	type PushWakeResult,
	type QueryResponder,
	type RecordParticipant,
} from './tallynet-protocol.js'
export {
	writeFrame,
	readFrame,
	decodeLengthPrefixedFrame,
	readStreamToEnd,
	withTimeout,
	type CommsStream,
	type DialAddr,
	type DialOptions,
	type HandleOptions,
	type InboundConnection,
	type StreamHandler,
	type TransportNode,
} from './comms.js'
