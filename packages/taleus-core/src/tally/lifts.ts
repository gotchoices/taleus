import { fromText, toText } from '../crypto/digest.js'
import { sign } from '../crypto/index.js'
import { digest } from '../store/functions.js'
import type { KeyPairText } from '../store/identity.js'
import type { RowWrite } from '../store/strand.js'

/**
 * A lift's rows on one tally (docs/architecture.md § What a lift records on a tally).
 *
 * Every step of a lift is a fact recorded on a tally the party holds. These build the rows; the
 * schema checks their shape and who may move value, and the lift's algorithm, in each party's
 * engine, judges whether the lift committed.
 */

/**
 * Whoever signs a lift row for a party: one of its agents, a cadron's identity key. Asynchronous,
 * because where a lift step runs in a sandbox the key stays on the machine and signs on request.
 */
export interface AgentSigner {
	readonly publicKey: string
	/** The signature over `message` (a digest's raw bytes, as the schema checks it). */
	sign(message: Uint8Array): Promise<Uint8Array>
}

/** An agent whose key pair is in hand. */
export function keyAgent(key: KeyPairText): AgentSigner {
	return { publicKey: key.publicKey, sign: message => Promise.resolve(sign(key.secretKey, message)) }
}

/** The agent's signature over a digest, in the schema's text form. */
async function signedBy(agent: AgentSigner, digestText: string): Promise<string> {
	return toText(await agent.sign(fromText(digestText)))
}

/** The lift's immutable core, recorded once on each tally it touches. */
export function recordLift(lift: { transactionCode: string; ruleSet: string; core: string }): RowWrite {
	return { table: 'Lift', row: { TransactionCode: lift.transactionCode, RuleSet: lift.ruleSet, Core: lift.core } }
}

/** One signed step of the lift, keyed by its identity and key class (`factId|keyClass`). */
export function recordLiftFact(fact: { transactionCode: string; factKey: string; fact: string }): RowWrite {
	return { table: 'LiftFact', row: { TransactionCode: fact.transactionCode, FactKey: fact.factKey, Fact: fact.fact } }
}

export interface ConditionalChit {
	tallyCid: string
	/** The lift (its transaction code); one conditional chit per lift per tally. */
	liftId: string
	/** The issuer's per-lift key in that lift. */
	liftKey: string
	/** The side setting value aside. */
	issuer: 'S' | 'F'
	units: number
	date: string
	expiry: string
	/** One of the issuer's current agents (its trading variables name it). */
	agent: AgentSigner
}

/** "I set this much aside for you, made good if the lift commits": signed by an agent of the issuer. */
export async function conditionalChit(chit: ConditionalChit): Promise<RowWrite> {
	return {
		table: 'PendingLift',
		row: {
			LiftId: chit.liftId,
			LiftKey: chit.liftKey,
			Issuer: chit.issuer,
			Units: chit.units,
			Date: chit.date,
			Expiry: chit.expiry,
			SignerKey: chit.agent.publicKey,
			Signature: await signedBy(chit.agent,
				digest(chit.tallyCid, chit.liftId, chit.liftKey, chit.issuer, chit.units, chit.date, chit.expiry),
			),
		},
	}
}

export interface LiftOutcome {
	tallyCid: string
	liftId: string
	/** The keys (`factId|keyClass`) of the lift facts on this tally that prove the outcome. */
	proof: readonly string[]
	/** The recorder: an agent of either party. */
	agent: AgentSigner
}

/**
 * The conditional chit made good, with the recorder's validity claim: the lift committed, proved by
 * `proof`. Issuer, units and date must be the conditional chit's own.
 */
export async function liftChit(outcome: LiftOutcome & { id: string; contractNumber: number; issuer: 'S' | 'F'; units: number; date: string }): Promise<RowWrite> {
	const proof = JSON.stringify(outcome.proof)
	return {
		table: 'Ledger',
		row: {
			Id: outcome.id,
			ContractNumber: outcome.contractNumber,
			Issuer: outcome.issuer,
			Units: outcome.units,
			Date: outcome.date,
			// A lift chit carries no reference or memo of its own; its lift is LiftId.
			Reference: '{}',
			Memo: '',
			Kind: 'lift',
			LiftId: outcome.liftId,
			Proof: proof,
			SignerKey: outcome.agent.publicKey,
			Signature: await signedBy(outcome.agent,
				digest(outcome.tallyCid, 'lift-chit', outcome.liftId, outcome.issuer, outcome.units, outcome.date, proof),
			),
		},
	}
}

/** The conditional chit released, with the recorder's claim: the lift did not commit on this tally. */
export async function liftRelease(outcome: LiftOutcome): Promise<RowWrite> {
	const proof = JSON.stringify(outcome.proof)
	return {
		table: 'LiftVoid',
		row: {
			LiftId: outcome.liftId,
			Proof: proof,
			SignerKey: outcome.agent.publicKey,
			Signature: await signedBy(outcome.agent, digest(outcome.tallyCid, 'lift-release', outcome.liftId, proof)),
		},
	}
}

export interface RouteQueryRow {
	tallyCid: string
	/** The search (its session code). */
	sessionCode: string
	/** The side asking its partner to search onward. */
	asker: 'S' | 'F'
	/** A reverse query: from the payee's end, toward the searcher. */
	reverse?: boolean
	/** TallyNet's route query, in its canonical encoding. */
	query: string
	/** The asker's own time, signed: what its partner judges the query's age by. */
	at: string
	/** One of the asker's current agents. */
	agent: AgentSigner
}

/** "I am looking for a route to this target": a route query, one per search per side. */
export async function routeQuery(query: RouteQueryRow): Promise<RowWrite> {
	return {
		table: 'LiftQuery',
		row: {
			SessionCode: query.sessionCode,
			Asker: query.asker,
			Reverse: query.reverse ? 1 : 0,
			Query: query.query,
			At: query.at,
			SignerKey: query.agent.publicKey,
			Signature: await signedBy(query.agent, digest(query.tallyCid, 'lift-query', query.sessionCode, query.asker, query.reverse ? 1 : 0, query.query, query.at)),
		},
	}
}

export interface RouteAnswerRow {
	tallyCid: string
	sessionCode: string
	/** The side answering the other side's query. */
	answerer: 'S' | 'F'
	/** The answerer's answers to this query, numbered from 1. */
	number: number
	/** TallyNet plans, in canonical encoding; an empty list when it found none. */
	answer: string
	at: string
	agent: AgentSigner
}

/** "Through me there is a route": an answer appended beside the other side's query. */
export async function routeAnswer(answer: RouteAnswerRow): Promise<RowWrite> {
	return {
		table: 'LiftAnswer',
		row: {
			SessionCode: answer.sessionCode,
			Answerer: answer.answerer,
			Number: answer.number,
			Answer: answer.answer,
			At: answer.at,
			SignerKey: answer.agent.publicKey,
			Signature: await signedBy(answer.agent,
				digest(answer.tallyCid, 'lift-answer', answer.sessionCode, answer.answerer, answer.number, answer.answer, answer.at),
			),
		},
	}
}

export interface AnswerableTargetRow {
	tallyCid: string
	/** The ID its holder handed payers (public, or minted for an invoice). */
	target: string
	/** The side holding the target; its partner may answer for it. */
	holder: 'S' | 'F'
	/** The key the holder is paid under in a lift for this ID: one its machine made and signs with. */
	memberKey: string
	/** When a minted ID stops standing; none for a public one. */
	until?: string
	/** When it was recorded (ISO); the latest row for an ID governs. */
	at: string
	agent: AgentSigner
}

/** "You may answer for this ID": lets the holder's partner, and only it, answer a query for it, under the holder's member key. */
export async function answerableTarget(target: AnswerableTargetRow): Promise<RowWrite> {
	return {
		table: 'AnswerableTarget',
		row: {
			Target: target.target,
			Holder: target.holder,
			MemberKey: target.memberKey,
			Until: target.until ?? null,
			At: target.at,
			SignerKey: target.agent.publicKey,
			Signature: await signedBy(target.agent, digest(target.tallyCid, 'answerable-target', target.target, target.holder, target.memberKey, target.until ?? '', target.at)),
		},
	}
}
