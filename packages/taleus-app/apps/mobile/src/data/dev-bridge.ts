/**
 * Development-only hooks for driving the app from a script (`scripts/dev-drive.mjs`), after
 * sereus-chat's `diagnostics/dev-bridge.ts`.
 *
 * Driving two phones through their screens measured the harness as much as the app: keyboards
 * autocorrected names, a warning toast covered buttons, and a tap that never landed looked like
 * a slow join. These call the same model the screens call, reached over Metro's inspector
 * (`Runtime.evaluate`), with no UI in between.
 *
 * Hermes's inspector does not await promises, so an async call is started with
 * `__taleusDev.start(id, method, ...args)` and its outcome collected with `__taleusDev.take(id)`:
 * `undefined` while pending, then `{ ok, value }` or `{ ok: false, error }`.
 *
 * Installed only in a development build.
 */
import type { TaleusModel } from 'taleus-model'
import type { PriceDraft } from 'taleus-model/rates'
import { getGeneration } from './generation'
import { describeThrown } from 'taleus-model'
import { takeStatements } from './statement-log'

const USD = { denom: 'iso4217:USD', divisor: 100 }
const usd = (units: number) => ({ units, ...USD })

type Outcome = { ok: true; value: unknown } | { ok: false; error: string }

/** Unwrap a model `Result`, so a refusal arrives as an error the script can print. */
function value<T>(result: { ok: true; value: T } | { ok: false; error: { kind: string; message: string } }): T {
	if (!result.ok) throw new Error(`${result.error.kind}: ${result.error.message}`)
	return result.value
}

/** A raw read of a strand's database, for looking under the model (`sql`). */
export type StrandQuery = (strandId: string, sql: string) => Promise<unknown[]>
/** Remove one of this party's strands for good, as its founder or as a joiner (`leaveStrand`). */
export type StrandLeave = (strandId: string) => Promise<string>

function methods(model: TaleusModel, diagnostics: () => unknown, query: StrandQuery, leave: StrandLeave) {
	return {
		/** Where this phone stands: its node and relay, its party. */
		async status() {
			return { node: diagnostics(), party: value(await model.party.readParty()) }
		},
		/** First run: an identity, under `name`. */
		async onboard(name: string) {
			if (!value(await model.party.readParty())) value(await model.party.createIdentity())
			value(await model.party.setDisplayName(name))
			return value(await model.party.readParty())
		},
		/**
		 * A USD invitation under the first agreement the party can offer (`agreementId` picks
		 * another); returns its token, the thing a link carries.
		 */
		async invite(creditLimitUnits = 50000, agreementId?: string) {
			const agreement = agreementId ?? value(await model.invitations.listAgreements())[0]?.id
			if (!agreement) throw new Error('no agreement can be offered: no source lists one')
			const made = value(
				await model.invitations.createInvitation({
					unit: USD,
					creditLimit: usd(creditLimitUnits),
					noticeDays: 14,
					agreementId: agreement,
					goodForDays: 7,
				}),
			)
			return made.token
		},
		/** The agreements this party can offer, from its document sources. */
		async agreements() {
			return value(await model.invitations.listAgreements())
		},
		/** Bring in an agreement from a link to a published document (what a contract's QR code carries). */
		async import(link: string) {
			return value(await model.invitations.importAgreement(link))
		},
		/** An agreement composed for reading. */
		async agreement(agreementId: string) {
			return value(await model.tally.readAgreement(agreementId))
		},
		/** Take up an invitation as `name`, extending `creditLimitUnits` in return. */
		async accept(token: string, name: string, creditLimitUnits = 20000) {
			return value(
				await model.invitations.respondToInvitation(token, 'accept', {
					disclose: { name },
					creditLimit: usd(creditLimitUnits),
					noticeDays: 14,
				}),
			)
		},
		/** How many times every screen has been told to re-read (`generation.ts`). */
		async generation() {
			return getGeneration()
		},
		/** Ask to close a tally (not reversible). */
		async close(tallyId: string) {
			return value(await model.tally.requestClose(tallyId))
		},
		/** What paying `units` would do, before signing it. */
		async preview(tallyId: string, units: number) {
			return value(await model.entries.previewEntry(tallyId, usd(units)))
		},
		/** Accept the terms offered on a tally. */
		async answerOffer(tallyId: string) {
			return value(await model.offers.respondToOffer(tallyId, 'accept'))
		},
		/** A raw read of one tally's strand database, bypassing the model and its shared reads. */
		async sql(strandId: string, text: string) {
			return query(strandId, text)
		},
		/** Remove a strand this node cannot use (say, one formed under an old schema), for good. */
		async leaveStrand(strandId: string) {
			return leave(strandId)
		},
		async tallies() {
			return value(await model.tallies.listTallies())
		},
		/** The store's statements since the last reset, with how long each waited and ran. */
		statements(reset = true) {
			return Promise.resolve(takeStatements(reset))
		},
		/** What TallyHistory reads, one call each, so a script can time a screen's load. */
		async readTally(tallyId: string) {
			return value(await model.tally.readTally(tallyId))
		},
		async entries(tallyId: string) {
			return value(await model.entries.listEntries(tallyId))
		},
		async requests(tallyId: string) {
			return value(await model.requests.listRequests(tallyId))
		},
		/** The party's prices, each with whether its owner signature holds. */
		async rates() {
			return value(await model.rates.readRates())
		},
		/** Set the price for giving up `give` for `receive` (signed by an owner key where this device holds one). */
		async setPrice(draft: PriceDraft) {
			return value(await model.rates.setPrice(draft))
		},
		async clearPrice(give: string, receive: string) {
			return value(await model.rates.clearPrice(give, receive))
		},
		/** Record value given on a tally. */
		async pay(tallyId: string, units: number, memo: string) {
			return value(await model.entries.recordEntry(tallyId, { actId: `act:${Date.now()}`, amount: usd(units), memo }))
		},
	}
}

export function installDevBridge(model: TaleusModel, diagnostics: () => unknown, query: StrandQuery, leave: StrandLeave): void {
	if (!__DEV__) return
	const calls = methods(model, diagnostics, query, leave)
	const results = new Map<string, Outcome>()
	const bridge = {
		...calls,
		start(id: string, method: keyof typeof calls, ...args: unknown[]): true {
			const call = calls[method] as (...a: unknown[]) => Promise<unknown>
			call(...args).then(
				v => results.set(id, { ok: true, value: v }),
				(e: unknown) => results.set(id, { ok: false, error: describeThrown(e) }),
			)
			return true
		},
		take(id: string): Outcome | undefined {
			const outcome = results.get(id)
			if (outcome) results.delete(id)
			return outcome
		},
	}
	;(globalThis as { __taleusDev?: typeof bridge }).__taleusDev = bridge
}
