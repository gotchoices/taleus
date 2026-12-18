/**
 * The party's portfolio on its cadre: the Sereus control-database extension `taleus`
 * (`docs/architecture.md` § Portfolio; sereus `docs/cadre/extensions.md`), whose tables reach exactly
 * the party's own machines.
 *
 * Opened as soon as the store is made, after every start: installed first if the party has not
 * (any owner machine may, and installing twice is an open). The first open on a machine, and an
 * install, are refused while this machine reaches none of the party's others and the party has
 * some (`alone`): two machines creating the tables apart would fork them. That is waited out, not
 * failed: the open is tried again when one of the party's machines is reached. Reads and writes
 * wait for the open; a write is then saved here and reaches the party's other machines when they
 * can be reached, which {@link CadrePortfolio.saving} reports.
 */
import { buildExtensionApprovalMessage, type CadreNode, type ExtensionDefinition, type ExtensionHandle } from '@serfab/cadre-core'
import {
	approvalSignatureHolds,
	PORTFOLIO_ID,
	PORTFOLIO_SCHEMA_VERSION,
	Portfolio,
	portfolioDeclaration,
	type PartyRecord,
	type PriceApproval,
	type PartyRecordStore,
	type RecordKind,
	type Unsubscribe,
} from 'taleus-core'
import portfolioSchema from 'taleus-core/schema-text/portfolio'

/** How long to wait between attempts at an open that failed for a reason other than being alone. */
const RETRY_MS = 10_000
/** How often to look again for one of the party's machines, besides `control:connected`. */
const ALONE_POLL_MS = 5_000

/** The extension as Sereus installs and opens it. */
export function portfolioExtension(body: string = portfolioSchema): ExtensionDefinition {
	return { id: PORTFOLIO_ID, schemaVersion: PORTFOLIO_SCHEMA_VERSION, schema: portfolioDeclaration(body) }
}

/** The party's records, in the portfolio extension on this node. */
export function cadrePortfolio(node: CadreNode, body?: string): CadrePortfolio {
	return new CadrePortfolio(node, portfolioExtension(body))
}

export class CadrePortfolio implements PartyRecordStore {
	private readonly opened: Promise<{ handle: ExtensionHandle; portfolio: Portfolio }>
	private handle: ExtensionHandle | undefined
	private readonly listeners = new Set<() => void>()
	private wasSaving = false

	constructor(
		private readonly node: CadreNode,
		private readonly definition: ExtensionDefinition,
	) {
		this.opened = this.open()
	}

	async records(): Promise<PartyRecord[]> {
		return (await this.opened).portfolio.records()
	}

	async set(kind: RecordKind, key: string, value: string | null): Promise<void> {
		await (await this.opened).portfolio.set(kind, key, value)
	}

	saving(): boolean {
		return (this.handle?.offline.queueState().depth ?? 0) > 0
	}

	onSaving(listener: () => void): Unsubscribe {
		this.listeners.add(listener)
		return () => this.listeners.delete(listener)
	}

	/** An owner approval through the extension (`ExtensionHandle.signOwner`); throws where this node holds no owner key. */
	async sign(action: string, fields: readonly string[]): Promise<PriceApproval> {
		const { handle } = await this.opened
		const approval = await handle.signOwner(action, fields)
		return { ownerKey: approval.ownerKey, signature: approval.signature }
	}

	/** Whether `approval` is the signature of one of the party's current owner keys over this extension's message. */
	async verify(action: string, fields: readonly string[], approval: PriceApproval): Promise<boolean> {
		const { handle } = await this.opened
		if (!(await handle.ownerKeys()).has(approval.ownerKey)) return false
		return approvalSignatureHolds(approval, buildExtensionApprovalMessage(this.definition.id, action, this.node.partyId, fields))
	}

	/** Resolves once the extension is open on this node: for a host that wants to wait for it. */
	async ready(): Promise<void> {
		await this.opened
	}

	private async open(): Promise<{ handle: ExtensionHandle; portfolio: Portfolio }> {
		let toldWaiting = false
		for (;;) {
			try {
				const handle = await this.openOrInstall()
				if (!handle) {
					// Not installed as far as this machine knows, and it holds no owner key to install
					// with: an owner machine's install reaches it with the party's control database.
					if (!toldWaiting) console.warn('taleus-sereus: the portfolio waits for an owner machine of the party to install it')
					toldWaiting = true
					await pause(RETRY_MS)
					continue
				}
				this.handle = handle
				handle.offline.onQueueState(() => this.reportSaving())
				const machine = this.node.peerId?.toString()
				if (!machine) throw new Error('the node has no peer id to write the portfolio as')
				return { handle, portfolio: new Portfolio({ database: handle.database, machine }) }
			} catch (error) {
				if (refusedAlone(error)) {
					console.warn('taleus-sereus: the portfolio waits for one of the party\'s other machines to be reachable')
					await this.siblingReachable()
				} else {
					console.warn('taleus-sereus: opening the portfolio failed; trying again shortly:', describe(error))
					await pause(RETRY_MS)
				}
			}
		}
	}

	/** The open extension, installed first by an owner machine; nothing while only an owner could install it. */
	private async openOrInstall(): Promise<ExtensionHandle | undefined> {
		try {
			return await this.node.openExtension(this.definition)
		} catch (error) {
			if (!(error instanceof Error) || error.name !== 'ExtensionNotInstalledError') throw error
			if (!this.node.getOwnerSigner()) return undefined
			return await this.node.installExtension(this.definition)
		}
	}

	/** Resolves when one of the party's machines is reachable: on `control:connected`, or found by looking. */
	private siblingReachable(): Promise<void> {
		return new Promise(resolve => {
			const done = () => {
				clearInterval(poll)
				this.node.off('control:connected', done)
				resolve()
			}
			const poll = setInterval(() => {
				if (this.node.hasReachableControlSibling()) done()
			}, ALONE_POLL_MS)
			this.node.on('control:connected', done)
		})
	}

	private reportSaving(): void {
		const now = this.saving()
		if (now === this.wasSaving) return
		this.wasSaving = now
		for (const listener of [...this.listeners]) listener()
	}
}

/** An install or first open refused because this machine reaches none of the party's others. */
function refusedAlone(error: unknown): boolean {
	return error instanceof Error && (error as Error & { code?: unknown }).code === 'alone'
}

/** An error's message, with the DDL a refused schema apply would have run when it says. */
function describe(error: unknown): string {
	if (!(error instanceof Error)) return String(error)
	const pending = (error as Error & { pendingDdl?: unknown }).pendingDdl
	return Array.isArray(pending) && pending.length > 0 ? `${error.message} Pending: ${pending.join('; ')}` : error.message
}

function pause(ms: number): Promise<void> {
	return new Promise(resolve => setTimeout(resolve, ms))
}
