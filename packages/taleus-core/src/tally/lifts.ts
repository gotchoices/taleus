import { digest, signText, type KeyPairText } from '../store/index.js'
import type { RowWrite } from '../store/strand.js'

/**
 * A lift's rows on one tally (docs/architecture.md § What a lift records on a tally).
 *
 * Every step of a lift is a fact recorded on a tally the party holds. These build the rows; the
 * schema checks their shape and who may move value, and the lift's algorithm, in each party's
 * engine, judges whether the lift committed.
 */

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
	agent: KeyPairText
}

/** "I set this much aside for you, made good if the lift commits": signed by an agent of the issuer. */
export function conditionalChit(chit: ConditionalChit): RowWrite {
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
			Signature: signText(
				chit.agent,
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
	agent: KeyPairText
}

/**
 * The conditional chit made good, with the recorder's validity claim: the lift committed, proved by
 * `proof`. Issuer, units and date must be the conditional chit's own.
 */
export function liftChit(outcome: LiftOutcome & { id: string; contractNumber: number; issuer: 'S' | 'F'; units: number; date: string }): RowWrite {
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
			Signature: signText(
				outcome.agent,
				digest(outcome.tallyCid, 'lift-chit', outcome.liftId, outcome.issuer, outcome.units, outcome.date, proof),
			),
		},
	}
}

/** The conditional chit released, with the recorder's claim: the lift did not commit on this tally. */
export function liftRelease(outcome: LiftOutcome): RowWrite {
	const proof = JSON.stringify(outcome.proof)
	return {
		table: 'LiftVoid',
		row: {
			LiftId: outcome.liftId,
			Proof: proof,
			SignerKey: outcome.agent.publicKey,
			Signature: signText(outcome.agent, digest(outcome.tallyCid, 'lift-release', outcome.liftId, proof)),
		},
	}
}

export interface RouteQueryRow {
	tallyCid: string
	/** The search (its session code). */
	sessionCode: string
	/** The side asking its partner to search onward. */
	asker: 'S' | 'F'
	/** TallyNet's route query, in its canonical encoding. */
	query: string
	/** The asker's own time, signed: what its partner judges the query's age by. */
	at: string
	/** One of the asker's current agents. */
	agent: KeyPairText
}

/** "I am looking for a route to this target": a route query, one per search per side. */
export function routeQuery(query: RouteQueryRow): RowWrite {
	return {
		table: 'LiftQuery',
		row: {
			SessionCode: query.sessionCode,
			Asker: query.asker,
			Query: query.query,
			At: query.at,
			SignerKey: query.agent.publicKey,
			Signature: signText(query.agent, digest(query.tallyCid, 'lift-query', query.sessionCode, query.asker, query.query, query.at)),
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
	agent: KeyPairText
}

/** "Through me there is a route": an answer appended beside the other side's query. */
export function routeAnswer(answer: RouteAnswerRow): RowWrite {
	return {
		table: 'LiftAnswer',
		row: {
			SessionCode: answer.sessionCode,
			Answerer: answer.answerer,
			Number: answer.number,
			Answer: answer.answer,
			At: answer.at,
			SignerKey: answer.agent.publicKey,
			Signature: signText(
				answer.agent,
				digest(answer.tallyCid, 'lift-answer', answer.sessionCode, answer.answerer, answer.number, answer.answer, answer.at),
			),
		},
	}
}

export interface AnswerableTargetRow {
	tallyCid: string
	/** The target key its holder handed a payer. */
	target: string
	/** The side holding the target; its partner may answer for it. */
	holder: 'S' | 'F'
	/** When a minted target stops standing; none for a static one. */
	until?: string
	agent: KeyPairText
}

/** "You may answer for this target": lets the holder's partner, and only it, answer a query for it. */
export function answerableTarget(target: AnswerableTargetRow): RowWrite {
	return {
		table: 'AnswerableTarget',
		row: {
			Target: target.target,
			Holder: target.holder,
			Until: target.until ?? null,
			SignerKey: target.agent.publicKey,
			Signature: signText(target.agent, digest(target.tallyCid, 'answerable-target', target.target, target.holder, target.until ?? '')),
		},
	}
}
