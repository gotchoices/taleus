/**
 * The party, and the invitations that make tallies: who this party is, and how a tally begins.
 */
import type { InvitationTicket } from 'taleus-core'
import { agreementOf, agreementToDecide, documentLink, offerableAgreements, publisherDomainOf } from '../contracts/index.js'
import type { Ask, ImportedAgreement, InvitationsModel, Invitation, OpenInvitation } from '../invitations.js'
import type { Party, PartyModel } from '../party.js'
import type { Result } from '../types.js'
import { decodeEnvelope, encodeEnvelope, type Envelope } from './envelope.js'
import type { IntendedTerms, Session } from './session.js'
import { failed, ok, refused, unsupported } from './translate.js'
import { describeThrown } from '../thrown.js'
import { invitationWrite } from './records.js'

const DAY = 86_400_000

/**
 * What an invitee is asked to disclose before taking up an invitation: a name, which is how the
 * inviter will see them. Which further fields an inviter may ask for, per invitation, is
 * `feat-disclosure-selection`.
 */
const ASKS: Ask[] = [{ field: 'name', required: true }]

export function partyModel(session: Session): PartyModel {
	const party = (): Party | null =>
		session.identity
			? {
					sid: session.identity.sid,
					displayName: session.local.displayName,
					displayUnit: '',
					disclosed: session.local.disclosed,
					devices: [],
				}
			: null
	return {
		async readParty() {
			return ok(party())
		},
		async createIdentity() {
			if (!session.identity) await session.createIdentity()
			return ok(party() as Party)
		},
		async setDisplayName(name) {
			session.local.displayName = name
			session.keep({ kind: 'profile', key: 'name', value: name })
			// The name is what a counterparty sees, so every tally hears about it.
			for (const { tally } of await session.views()) {
				await tally.publishCertificate(session.certificate())
			}
			return ok(party() as Party)
		},
	}
}

export function invitationsModel(session: Session): InvitationsModel {
	async function stateOf(made: { tallyId: string; envelope: { expires: string }; withdrawn?: boolean }): Promise<Invitation['state']> {
		if (made.withdrawn) return 'withdrawn'
		const tally = await session.tally(made.tallyId)
		if (tally && (await tally.read()).counterparty.sid !== '') return 'taken-up'
		return Date.parse(made.envelope.expires) < session.now().getTime() ? 'expired' : 'outstanding'
	}

	return {
		async listInvitations(): Promise<Result<Invitation[]>> {
			const out: Invitation[] = []
			for (const made of session.local.madeInvitations) {
				out.push({
					token: made.token,
					...(made.note ? { note: made.note } : {}),
					state: await stateOf(made),
					unit: made.envelope.unit,
					creditLimit: made.envelope.creditLimit,
					noticeDays: made.envelope.noticeDays,
					agreementId: made.envelope.agreementId,
					created: made.created,
					expires: made.envelope.expires,
				})
			}
			return ok(out)
		},

		async listAgreements() {
			return ok(await offerableAgreements(session.agreements))
		},

		async importAgreement(link) {
			const target = documentLink(link)
			if (!target) return failed<ImportedAgreement>('invalid', 'that is not a link to a published document')
			const gathered = await session.library.gather(target.cid, undefined, [target.domain])
			if (gathered.missing.length > 0) {
				return failed<ImportedAgreement>('agreement-unreadable', `the agreement cannot be read in full from ${target.domain}`)
			}
			// Found and kept, nothing more: whether to trust it is the party's decision (story 08).
			return ok({ ...(await agreementOf(session.agreements, target.cid, undefined, [target.domain])), source: target.domain })
		},

		async createInvitation(draft) {
			const engine = session.engine
			if (!engine || !session.identity) return failed('no-identity', 'create an identity before inviting anyone')
			// Nobody can be asked to agree to text that cannot be read in full -- not even the inviter.
			if ((await session.library.gather(draft.agreementId)).missing.length > 0) {
				return failed('agreement-unreadable', `the agreement ${draft.agreementId} cannot be read in full`)
			}
			const agreementSource = publisherDomainOf(await agreementOf(session.agreements, draft.agreementId))
			const invited = await engine.invite({ as: 'stock', denomination: draft.unit.denom, certificate: session.certificate() })
			if (!invited.ok) return refused(invited.refusal)
			const created = session.now()
			const envelope = {
				v: 1 as const,
				ticket: {
					ref: invited.value.ticket.ref.id,
					...(invited.value.ticket.ref.address ? { address: invited.value.ticket.ref.address } : {}),
					encoded: invited.value.ticket.encoded,
				},
				inviter: { sid: session.identity.sid, disclosed: session.certificate() },
				unit: draft.unit,
				creditLimit: draft.creditLimit,
				noticeDays: draft.noticeDays,
				agreementId: draft.agreementId,
				...(agreementSource ? { agreementSource } : {}),
				expires: new Date(created.getTime() + draft.goodForDays * DAY).toISOString(),
				...(draft.note ? { note: draft.note } : {}),
			}
			const tallyId = invited.value.ref.id
			const token = encodeEnvelope(envelope)
			const made = { token, tallyId, envelope, created: created.toISOString(), ...(draft.note ? { note: draft.note } : {}) }
			session.local.madeInvitations.push(made)
			session.keep(invitationWrite(made))
			session.local.intended[tallyId] = {
				creditLimit: draft.creditLimit,
				noticeDays: draft.noticeDays,
				propose: { agreementId: draft.agreementId },
			}
			session.local.units[tallyId] = draft.unit
			session.changed()
			const listed = (await this.listInvitations()) as { ok: true; value: Invitation[] }
			return ok(listed.value.find(i => i.token === token) as Invitation)
		},

		async readInvitation(token): Promise<Result<OpenInvitation>> {
			const envelope = decodeEnvelope(token)
			if (!envelope) return failed('not-found', 'that is not a Taleus invitation')
			const answered = session.local.answeredInvitations[token]
			const expired = Date.parse(envelope.expires) < session.now().getTime()
			return ok({
				token,
				state: answered === 'accepted' ? 'taken-up' : expired ? 'expired' : 'outstanding',
				inviter: { sid: envelope.inviter.sid, disclosed: envelope.inviter.disclosed },
				unit: envelope.unit,
				theirCreditLimit: envelope.creditLimit,
				theirNoticeDays: envelope.noticeDays,
				agreement: await agreementToDecide(session.agreements, envelope.agreementId, undefined, hintOf(envelope)),
				expires: envelope.expires,
				asks: ASKS,
			})
		},

		async respondToInvitation(token, answer, response) {
			const envelope = decodeEnvelope(token)
			if (!envelope) return failed('not-found', 'that is not a Taleus invitation')
			if (answer === 'refuse') {
				// Refusing an invitation sends nothing: the invitee never joined, so there is no
				// tally to record it on, and the inviter sees it lapse.
				session.local.answeredInvitations[token] = 'refused'
				session.changed()
				return ok('refused' as const)
			}
			const engine = session.engine
			if (!engine) return failed('no-identity', 'create an identity before accepting an invitation')
			if (!response) return failed('terms', 'accepting needs the credit you will extend in return')
			// Story 02 path E: nobody should be bound by text they cannot read.
			if ((await session.library.gather(envelope.agreementId, undefined, hintOf(envelope))).missing.length > 0) {
				return failed('agreement-unreadable', 'the agreement this invitation names cannot be read in full')
			}
			Object.assign(session.local.disclosed, response.disclose)
			const terms = { creditLimit: response.creditLimit, noticeDays: response.noticeDays }
			try {
				const accepted = await acceptInvitation(session, token, envelope, terms)
				// The agent takes the protocol steps that follow. Not from inside a step: the agent
				// calls `acceptInvitation` too (`finishPendingAccepts`), and would wait on itself.
				if (accepted.ok) await session.advance()
				return accepted
			} catch (error) {
				if (joinPending(error)) {
					// The request stands and the party keeps asking; the agent finishes the acceptance
					// once the tally arrives (`finishPendingAccepts`).
					session.local.pendingAccepts[token] = terms
					session.local.answeredInvitations[token] = 'waiting'
					session.changed()
					return ok('waiting' as const)
				}
				// Joining the strand failed -- the inviter's side unreachable. A network failure, not
				// a refusal: the person can retry.
				console.warn('taleus-model: joining the invitation\'s strand failed:', error)
				return failed('unreachable', describeThrown(error), true)
			}
		},

		answerTo(token) {
			return session.local.answeredInvitations[token]
		},
	}
}

/**
 * Take the seat an invitation offers, and keep what this party chose for the tally. Throws when
 * joining the strand fails; a refusal is a result. Runs no agent step itself (see the callers).
 */
async function acceptInvitation(
	session: Session,
	token: string,
	envelope: Envelope,
	terms: IntendedTerms,
): Promise<Result<'accepted'>> {
	const engine = session.engine
	if (!engine) return failed('no-identity', 'create an identity before accepting an invitation')
	const accepted = await engine.accept(ticketOf(envelope), { certificate: session.certificate() })
	if (!accepted.ok) return refused(accepted.refusal)
	const tallyId = accepted.value.ref.id
	session.remember(tallyId, accepted.value)
	session.local.intended[tallyId] = terms
	session.local.units[tallyId] = envelope.unit
	session.local.answeredInvitations[token] = 'accepted'
	delete session.local.pendingAccepts[token]
	session.changed()
	return ok('accepted' as const)
}

/**
 * The agent's part: finish each acceptance whose join had not been answered, once its tally is
 * readable here. Left for a later run while it is not, or when finishing fails for a reason that
 * may pass; dropped, and logged, on a refusal.
 */
export async function finishPendingAccepts(session: Session): Promise<void> {
	for (const [token, terms] of Object.entries(session.local.pendingAccepts)) {
		const envelope = decodeEnvelope(token)
		if (!envelope || !session.engine) continue
		if ((await session.engine.condition({ id: envelope.ticket.ref })).kind !== 'readable') continue
		try {
			const result = await acceptInvitation(session, token, envelope, terms)
			if (!result.ok) {
				console.warn(`taleus-model: finishing the acceptance of ${envelope.ticket.ref} was refused: ${result.error.message}`)
				delete session.local.pendingAccepts[token]
				session.changed()
			}
		} catch (error) {
			console.warn(`taleus-model: finishing the acceptance of ${envelope.ticket.ref} failed; trying again later:`, describeThrown(error))
		}
	}
}

function ticketOf(envelope: Envelope): InvitationTicket {
	return {
		ref: { id: envelope.ticket.ref, ...(envelope.ticket.address ? { address: envelope.ticket.address } : {}) },
		encoded: envelope.ticket.encoded,
	}
}

/** The store's word that the inviter's side has not answered the join yet (taleus-sereus `JoinPendingError`). */
function joinPending(error: unknown): boolean {
	return error instanceof Error && error.name === 'JoinPendingError'
}

/** Standing invitations need one invitation many can take up, which Sereus does not offer yet. */
export const standingUnsupported = <T>(): Result<T> =>
	unsupported('A standing invitation', 'feat-standing-invitation, feat-multi-use-tally-invitation')

/** Where the inviter's agreement can be fetched before the invitee holds the tally that carries it. */
function hintOf(envelope: Envelope): string[] {
	return envelope.agreementSource ? [envelope.agreementSource] : []
}
