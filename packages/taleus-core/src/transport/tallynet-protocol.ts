/**
 * The `/tallynet/1.0.0` transport: a lightweight libp2p request/response
 * channel between the two cadres of a tally that carries TallyNet's messages
 * (see docs/architecture.md § Transport and § Identity and address mapping).
 *
 * TallyNet is a meta-protocol — it owns the discovery search and commit-consensus
 * state machines but delegates *communications* to host callbacks. This module
 * implements those two callbacks over libp2p and nothing above them:
 *
 *   - `queryPeer(request, linkId)` — discovery request/response.
 *   - `updatePeer(record, to)`     — commit/consensus push.
 *
 * plus the inbound handler that dispatches received frames up to the agent's
 * registered responder/participant. It does NOT implement discovery or commit
 * logic (those are the engine adapters in later slices) — only the message pipe,
 * frame correlation, and the identity/address resolution beneath them.
 *
 * ── TallyNet binding ─────────────────────────────────────────────────────────
 * The typed port the frames carry is the REAL `tallynet` package: `QueryRequest`,
 * `QueryResponse`, `TrxRecord` and `Address` are imported from `tallynet`, and the
 * two comms callbacks match tallynet's own `QueryPeerFunc` / `UpdatePeerFunc`
 * byte-for-byte, so an engine adapter can hand `transport.queryPeer` straight to a
 * `DiscoveryNode` and `transport.updatePeer` to a `ConsensusNode`. Every message's
 * substantive content still rides in an opaque `body` the transport frames verbatim
 * and never interprets — faithful to TallyNet's design, where terms (`TTerms`) and
 * the transaction payload (`TPayload`) are host values TallyNet never inspects. The
 * transport is generic over both; the wire envelope is Taleus-owned and unchanged.
 */

import { makeNonce } from 'tallynet'
import type {
	Address,
	QueryPeerFunc,
	QueryRequest,
	QueryResponse,
	TrxRecord,
	UpdatePeerFunc,
} from 'tallynet'
import {
	type CommsStream,
	type DialAddr,
	type InboundConnection,
	type TransportNode,
	readFrame,
	withTimeout,
	writeFrame,
} from './comms.js'

/** libp2p protocol id for the cadre-to-cadre TallyNet channel. */
export const TALLYNET_PROTOCOL = '/tallynet/1.0.0'

/** Default cap on a single TallyNet frame; discovery/commit messages are small. */
const DEFAULT_MAX_FRAME_BYTES = 256 * 1024
/** Default time to wait for a response before abandoning a dial (ms). */
const DEFAULT_DIAL_TIMEOUT_MS = 10_000
/** Default time the receiver waits for an inbound frame before aborting the read (ms). */
const DEFAULT_READ_TIMEOUT_MS = 10_000
/** Default cap on concurrent inbound streams (mirrors Sereus seed's maxConcurrentSeeds). */
const DEFAULT_MAX_CONCURRENT = 100

/* ── Inbound dispatch seam (registered by the engine adapters) ─────────────── */

/**
 * Answer an inbound discovery query for an edge the agent owns. Registered by the
 * discovery adapter (its `DiscoveryNode.query`). `linkId` has already been resolved
 * from the on-wire nonce via the private map, and the sender has already been
 * verified as this edge's counterparty. Shaped to match `DiscoveryNode.query`.
 */
export type QueryResponder<TTerms, TPayload> =
	(request: QueryRequest<TTerms, TPayload>, linkId: string) => Promise<QueryResponse<TTerms, TPayload>>

/**
 * Ingest an inbound commit/consensus record. Registered by the consensus adapter.
 * `fromPeerId` is the verified sending cadre peer; the adapter bridges it to
 * tallynet's `TrxParticipant.update(record, from?: Address)` in its own slice.
 */
export type RecordParticipant<TTerms, TPayload> =
	(record: TrxRecord<TTerms, TPayload>, fromPeerId: string) => Promise<void>

/* ── Host ports (satisfied in production by a Sereus CadreNode) ────────────── */

/** A resolved dial target: the counterparty cadre's peer id plus its dialable addresses. */
export interface DialTarget {
	/** Counterparty cadre peer id (also the membership-gate identity). */
	peerId: string
	/**
	 * Dialable addresses, signaling/relay-first (as `CadreNode.resolvePeerAddrs`
	 * orders them) so a NAT'd/relay-only peer is reachable via its `/p2p-circuit`
	 * address. Empty when the counterparty is unreachable.
	 */
	addrs: DialAddr[]
	/**
	 * The tally strand shared with this target, if known — the push-wake key for
	 * the commit window. Absent for pure comms/relay resolutions.
	 */
	strandHint?: string
}

/** Result of a push-wake attempt. */
export interface PushWakeResult {
	accepted: boolean
	reason?: string
}

/**
 * Everything the transport needs from its host cadre, injected so the transport
 * is testable without a live node. In production every method is backed by a
 * `@serfab/cadre-core` `CadreNode`:
 *
 *   - `node`            → the cadre's libp2p node (`handle`/`dialProtocol`).
 *   - `resolveEdge`     → `linkId` → tally membership → counterparty → `resolvePeerAddrs`.
 *   - `resolveAddress`  → TallyNet `Address` → cadre → `resolvePeerAddrs`.
 *   - `isCounterparty`  → tally membership check on an inbound sender.
 *   - `pushWake`        → `CadreNode.pushWake` (`/sereus/strand-wake` + `DeviceToken`).
 *
 * `Address` is tallynet's key-only member identity (no `cuid`): a party is exactly
 * whoever holds the private key registered at a link.
 */
export interface TallyNetTransportHost {
	node: TransportNode
	/** Resolve a tally edge to its counterparty cadre dial target. Discovery path. */
	resolveEdge(linkId: string): Promise<DialTarget>
	/** Resolve a TallyNet member `Address` to a cadre dial target. Commit path. */
	resolveAddress(address: Address): Promise<DialTarget>
	/**
	 * Membership gate: is `remotePeerId` the counterparty cadre of the tally
	 * `linkId`? Rejecting inbound frames from a non-counterparty. `Address` from a
	 * frame is never trusted on its own.
	 */
	isCounterparty(remotePeerId: string, linkId: string): Promise<boolean>
	/**
	 * Commit-window push-wake: bring a hibernating participant's phone up so it can
	 * receive/forward the commit record. Only the `updatePeer` (commit) path calls
	 * this; discovery is opportunistic-while-awake and never push-wakes.
	 */
	pushWake?(peerId: string, strandId: string, reason?: string): Promise<PushWakeResult>
}

/** Tuning knobs; each falls back to a conservative default. */
export interface TallyNetTransportOptions {
	maxFrameBytes?: number
	dialTimeoutMs?: number
	readTimeoutMs?: number
	maxConcurrent?: number
	/** Optional structured logger; caught errors are reported here rather than swallowed. */
	log?: (message: string, ...args: unknown[]) => void
}

/* ── Wire envelope (Taleus-owned; TallyNet body is opaque) ──────────────────── */

type FrameKind = 'query-request' | 'query-response' | 'trx-record' | 'trx-ack' | 'error'

/**
 * The on-wire frame. Only a per-session `nonce` (never a raw `linkId` or tally
 * id) identifies the tally, preserving the graph-privacy property: a peer can
 * recognize a tally it already knows but learns nothing about ones it doesn't.
 * `body` carries the opaque TallyNet message.
 */
interface TallyNetFrame {
	kind: FrameKind
	/** Anonymized tally id: base64url(sha256(sessionCode ‖ linkId)). The only tally reference on the wire. */
	nonce?: string
	sessionCode?: string
	transactionCode?: string
	/** Opaque TallyNet message (QueryRequest / QueryResponse / TrxRecord). */
	body?: unknown
	/** Ack/error signalling. */
	ok?: boolean
	reason?: string
}

/**
 * The `/tallynet/1.0.0` transport. Construct it, `registerResponder` /
 * `registerParticipant` (the engine adapters), `registerEdge` the agent's own
 * tally edges for each session, then `start()` to accept inbound frames. The
 * two TallyNet comms callbacks are exposed as bound methods `queryPeer` /
 * `updatePeer`, matching tallynet's own `QueryPeerFunc` / `UpdatePeerFunc`.
 *
 * Generic over `TTerms` (a host's per-intent link terms) and `TPayload` (a host
 * value carried end to end), exactly as tallynet's discovery/consensus engines
 * are — the transport never inspects either; it frames them as opaque bodies.
 */
export class TallyNetTransport<TTerms, TPayload> {
	private readonly host: TallyNetTransportHost
	private readonly maxFrameBytes: number
	private readonly dialTimeoutMs: number
	private readonly readTimeoutMs: number
	private readonly maxConcurrent: number
	private readonly log: (message: string, ...args: unknown[]) => void

	/**
	 * Private nonce → real `linkId` map: only the owning agent maps a salted-hash
	 * nonce back to a real tally, and it never leaves this object.
	 */
	private readonly nonceToLinkMap = new Map<string, string>()

	private responder: QueryResponder<TTerms, TPayload> | null = null
	private participant: RecordParticipant<TTerms, TPayload> | null = null
	private started = false
	private activeStreams = 0

	constructor(host: TallyNetTransportHost, options: TallyNetTransportOptions = {}) {
		this.host = host
		this.maxFrameBytes = options.maxFrameBytes ?? DEFAULT_MAX_FRAME_BYTES
		this.dialTimeoutMs = options.dialTimeoutMs ?? DEFAULT_DIAL_TIMEOUT_MS
		this.readTimeoutMs = options.readTimeoutMs ?? DEFAULT_READ_TIMEOUT_MS
		this.maxConcurrent = options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT
		this.log = options.log ?? ((): void => {})
	}

	/** Number of in-flight inbound streams (bounded by `maxConcurrent`). */
	get activeCount(): number {
		return this.activeStreams
	}

	/** Register the discovery responder. Called once by the discovery adapter. */
	registerResponder(responder: QueryResponder<TTerms, TPayload>): void {
		this.responder = responder
	}

	/** Register the commit/consensus participant. Called once by the consensus adapter. */
	registerParticipant(participant: RecordParticipant<TTerms, TPayload>): void {
		this.participant = participant
	}

	/**
	 * Bind one of the agent's own tally edges to a session so an inbound frame
	 * naming its nonce resolves back to the real `linkId`. Returns the nonce (also
	 * what `queryPeer` puts on the wire for this edge). Idempotent per (session,
	 * edge).
	 */
	registerEdge(sessionCode: string, linkId: string): string {
		const nonce = makeNonce(sessionCode, linkId)
		this.nonceToLinkMap.set(nonce, linkId)
		return nonce
	}

	/** Drop a session's edge nonce once a lift completes, so the map does not grow unbounded. */
	forgetEdge(sessionCode: string, linkId: string): void {
		this.nonceToLinkMap.delete(makeNonce(sessionCode, linkId))
	}

	/** Register the inbound protocol handler on the cadre node. */
	async start(): Promise<void> {
		if (this.started) {
			return
		}
		// `runOnLimitedConnection: true` is REQUIRED for the relay path: a NAT'd
		// counterparty is reached over a circuit-relay connection, which libp2p
		// marks "limited". Without this the receiver would refuse the inbound
		// stream on exactly the connection a phone↔phone tally depends on.
		await this.host.node.handle(
			TALLYNET_PROTOCOL,
			(stream: CommsStream, connection: InboundConnection) =>
				this.handleInbound(stream, connection.remotePeer.toString()),
			{ runOnLimitedConnection: true },
		)
		this.started = true
	}

	/** Unregister the handler. */
	async stop(): Promise<void> {
		if (!this.started) {
			return
		}
		await this.host.node.unhandle(TALLYNET_PROTOCOL)
		this.started = false
	}

	/**
	 * The session code a discovery request runs under. TallyNet carries it nested,
	 * not top-level: on an `entrance` (first visit) it lives on the query, on a
	 * `reentrance` (continue deeper) on the ticket. Exactly one is present (the
	 * `QueryRequest` invariant); a request with neither is malformed.
	 */
	private sessionCodeOf(request: QueryRequest<TTerms, TPayload>): string {
		const sessionCode = request.entrance?.query.sessionCode ?? request.reentrance?.sessionCode
		if (sessionCode === undefined) {
			throw new Error('tallynet query: request carries neither an entrance nor a reentrance session code')
		}
		return sessionCode
	}

	/**
	 * TallyNet `QueryPeerFunc`: resolve `linkId` to the counterparty cadre, dial
	 * `/tallynet/1.0.0`, send one `QueryRequest` frame, await one
	 * `QueryResponse`. Bounded by `dialTimeoutMs` and rejects promptly on an
	 * unreachable/sleeping edge — so TallyNet's per-query time budget simply skips
	 * that edge and folds any late response into the next phase. It does NOT retry
	 * beyond trying each resolved address once.
	 */
	queryPeer: QueryPeerFunc<TTerms, TPayload> = async (
		request: QueryRequest<TTerms, TPayload>,
		linkId: string,
	): Promise<QueryResponse<TTerms, TPayload>> => {
		const target = await this.host.resolveEdge(linkId)
		const sessionCode = this.sessionCodeOf(request)
		const nonce = makeNonce(sessionCode, linkId)
		const frame: TallyNetFrame = {
			kind: 'query-request',
			nonce,
			sessionCode,
			body: request,
		}
		const response = await this.roundTrip(target.addrs, frame, 'tallynet query')
		if (response.kind === 'error' || response.body === undefined) {
			throw new Error(`tallynet query rejected: ${response.reason ?? 'no response body'}`)
		}
		return response.body as QueryResponse<TTerms, TPayload>
	}

	/**
	 * TallyNet `UpdatePeerFunc`: push a `TrxRecord` to a member `to`, addressed by
	 * its cadre. (Arg order is `(record, to)`, matching tallynet's
	 * `TrxParticipant.updatePeer`.) This is the commit path, so a hibernating
	 * phone-only participant is push-woken (Sereus `/sereus/strand-wake` +
	 * `DeviceToken`) and the dial retried once.
	 *
	 * NOTE: Push-wake can fail (token stale, phone off). On failure this throws
	 * rather than hanging, so the consensus adapter degrades the commit to a
	 * referee timeout-void instead of stalling the whole route. That contract is
	 * owned jointly with the consensus adapter.
	 */
	updatePeer: UpdatePeerFunc<TTerms, TPayload> = async (
		record: TrxRecord<TTerms, TPayload>,
		to: Address,
	): Promise<void> => {
		const target = await this.host.resolveAddress(to)
		const frame: TallyNetFrame = {
			kind: 'trx-record',
			sessionCode: record.sessionCode,
			transactionCode: record.transactionCode,
			body: record,
		}
		try {
			await this.pushRecord(target.addrs, frame)
			return
		} catch (dialErr) {
			// NOTE: this catch fires on ANY push failure, including an application-level
			// ack rejection (participant threw), not only an unreachable dial — so the
			// push-wake retry below can re-deliver a record the participant already saw.
			// The registered RecordParticipant (the consensus adapter) must therefore
			// be idempotent (correlate by transactionCode) and not double-apply.
			this.log('updatePeer initial dial failed for %s: %o', target.peerId, dialErr)
			const woke = await this.tryPushWake(target)
			if (!woke) {
				throw dialErr instanceof Error ? dialErr : new Error(String(dialErr))
			}
			// Re-resolve: a just-woken phone may have published a fresh address.
			const rewoken = await this.host.resolveAddress(to)
			await this.pushRecord(rewoken.addrs, frame)
		}
	}

	/** Attempt the commit-window push-wake. Returns true only if a waker exists and accepted. */
	private async tryPushWake(target: DialTarget): Promise<boolean> {
		if (!this.host.pushWake || target.strandHint === undefined) {
			return false
		}
		try {
			const result = await this.host.pushWake(target.peerId, target.strandHint, 'lift-commit')
			return result.accepted
		} catch (err) {
			this.log('push-wake failed for %s: %o', target.peerId, err)
			return false
		}
	}

	/** Dial each candidate address in turn, sending the frame and reading one response frame. */
	private async roundTrip(addrs: DialAddr[], frame: TallyNetFrame, label: string): Promise<TallyNetFrame> {
		if (addrs.length === 0) {
			throw new Error(`${label}: no dialable address for target`)
		}
		let lastError: Error | null = null
		for (const addr of addrs) {
			// One controller per attempt: on timeout, `onTimeout` aborts it, which
			// aborts the in-flight dialProtocol (via the signal) and the live stream —
			// so neither the connect nor the unbounded response-read leaks.
			const controller = new AbortController()
			try {
				return await withTimeout(
					this.dialTimeoutMs,
					`${label} dial ${addr.toString()}`,
					() => this.sendAndRead(addr, frame, controller.signal),
					() => controller.abort(),
				)
			} catch (err) {
				lastError = err instanceof Error ? err : new Error(String(err))
				this.log('%s dial to %s failed: %o', label, addr.toString(), err)
			}
		}
		throw lastError ?? new Error(`${label} dial failed`)
	}

	/** Open one stream, send `frame`, half-close, and read the single response frame. */
	private async sendAndRead(addr: DialAddr, frame: TallyNetFrame, signal: AbortSignal): Promise<TallyNetFrame> {
		const stream = await this.host.node.dialProtocol(addr, TALLYNET_PROTOCOL, {
			runOnLimitedConnection: true,
			signal,
		})
		const abortErr = new Error('tallynet dial aborted by timeout')
		const onAbort = (): void => stream.abort(abortErr)
		if (signal.aborted) {
			onAbort()
			throw abortErr
		}
		signal.addEventListener('abort', onAbort, { once: true })
		try {
			writeFrame(stream, frame)
			// Half-close the write end (EOF) while the read end stays open for the response.
			await stream.close()
			return await readFrame<TallyNetFrame>(stream, {
				maxBytes: this.maxFrameBytes,
				timeoutMs: this.dialTimeoutMs,
				label: 'tallynet response',
			})
		} finally {
			signal.removeEventListener('abort', onAbort)
		}
	}

	/** Push a record frame and consume the ack (one round trip, ack ignored beyond delivery). */
	private async pushRecord(addrs: DialAddr[], frame: TallyNetFrame): Promise<void> {
		const ack = await this.roundTrip(addrs, frame, 'tallynet record')
		if (ack.kind === 'error' || ack.ok === false) {
			throw new Error(`tallynet record rejected: ${ack.reason ?? 'not acked'}`)
		}
	}

	/**
	 * Inbound handler: read one frame, dispatch it up to the registered
	 * responder/participant, write the reply. Reentrant — many concurrent lifts
	 * and discovery sessions share this protocol, correlated by the frame's
	 * `nonce`/`sessionCode`/`transactionCode`. Bounded by `maxConcurrent` so a
	 * peer cannot pin unbounded streams open.
	 */
	private async handleInbound(stream: CommsStream, remotePeerId: string): Promise<void> {
		if (this.activeStreams >= this.maxConcurrent) {
			this.log('rejecting inbound from %s: %d streams at cap %d', remotePeerId, this.activeStreams, this.maxConcurrent)
			await this.replyAndClose(stream, { kind: 'error', reason: 'too many concurrent streams' })
			return
		}
		this.activeStreams++
		try {
			const frame = await readFrame<TallyNetFrame>(stream, {
				maxBytes: this.maxFrameBytes,
				timeoutMs: this.readTimeoutMs,
				label: 'tallynet inbound',
			})
			const reply = await this.dispatch(frame, remotePeerId)
			writeFrame(stream, reply)
		} catch (err) {
			this.log('error handling inbound from %s: %o', remotePeerId, err)
			try {
				writeFrame(stream, { kind: 'error', reason: err instanceof Error ? err.message : 'unknown error' })
			} catch {
				// Ignore send failures on the error path.
			}
		} finally {
			this.activeStreams--
			try {
				await stream.close()
			} catch {
				// Ignore close failures.
			}
		}
	}

	/** Route a decoded inbound frame to the right seam and produce the reply frame. */
	private async dispatch(frame: TallyNetFrame, remotePeerId: string): Promise<TallyNetFrame> {
		switch (frame.kind) {
			case 'query-request':
				return this.dispatchQuery(frame, remotePeerId)
			case 'trx-record':
				return this.dispatchRecord(frame, remotePeerId)
			default:
				return { kind: 'error', reason: `unexpected frame kind: ${frame.kind}` }
		}
	}

	/** Handle an inbound discovery query: nonce → edge, membership-gate, responder. */
	private async dispatchQuery(frame: TallyNetFrame, remotePeerId: string): Promise<TallyNetFrame> {
		if (frame.nonce === undefined || frame.body === undefined) {
			return { kind: 'error', reason: 'query missing nonce or body' }
		}
		const linkId = this.nonceToLinkMap.get(frame.nonce)
		if (linkId === undefined) {
			// Privacy: a nonce we cannot map is an unknown edge, not an error to leak.
			return { kind: 'query-response', nonce: frame.nonce, sessionCode: frame.sessionCode, ok: false, reason: 'unknown edge' }
		}
		if (!(await this.host.isCounterparty(remotePeerId, linkId))) {
			return { kind: 'error', reason: 'sender is not the edge counterparty' }
		}
		if (!this.responder) {
			return { kind: 'error', reason: 'no responder registered' }
		}
		const response = await this.responder(frame.body as QueryRequest<TTerms, TPayload>, linkId)
		return { kind: 'query-response', nonce: frame.nonce, sessionCode: frame.sessionCode, body: response }
	}

	/** Handle an inbound commit/consensus record: membership-gate (if the edge is known), participant. */
	private async dispatchRecord(frame: TallyNetFrame, remotePeerId: string): Promise<TallyNetFrame> {
		if (frame.body === undefined) {
			return { kind: 'error', reason: 'record missing body' }
		}
		// If the record names a nonce we own, gate the sender as that edge's
		// counterparty. Records that fan out over a `C`-intent relay hop may name a
		// nonce we do not map; those are dispatched for the participant to correlate
		// by sessionCode/transactionCode, never trusting the frame's own Address.
		if (frame.nonce !== undefined) {
			const linkId = this.nonceToLinkMap.get(frame.nonce)
			if (linkId !== undefined && !(await this.host.isCounterparty(remotePeerId, linkId))) {
				return { kind: 'error', reason: 'sender is not the edge counterparty' }
			}
		}
		if (!this.participant) {
			return { kind: 'error', reason: 'no participant registered' }
		}
		await this.participant(frame.body as TrxRecord<TTerms, TPayload>, remotePeerId)
		return { kind: 'trx-ack', ok: true, transactionCode: frame.transactionCode, sessionCode: frame.sessionCode }
	}

	/** Best-effort write-then-close for reject paths that never dispatch. */
	private async replyAndClose(stream: CommsStream, frame: TallyNetFrame): Promise<void> {
		try {
			writeFrame(stream, frame)
		} catch {
			// Ignore send failures on the reject path.
		}
		try {
			await stream.close()
		} catch {
			// Ignore close failures.
		}
	}
}
