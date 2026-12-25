/**
 * A lift's core and facts as the tally stores them: TallyNet's canonical encoding (DAG-CBOR), in the
 * schema's text form. TallyNet compares a later delivery's core with the stored one byte for byte, so
 * nothing here may lose or reorder anything: the canonical encoder writes, the matching decoder reads.
 */
import { decode } from '@ipld/dag-cbor'
import { canonicalEncode, factId, type LiftRef, type ProofFact } from 'tallynet'
import { fromText, toText } from '../crypto/digest.js'

type Encodable = Parameters<typeof canonicalEncode>[0]

export function encodeLift(liftRef: LiftRef): string {
	return toText(canonicalEncode(liftRef as unknown as Encodable))
}

export function decodeLift(text: string): LiftRef {
	return decode(fromText(text)) as LiftRef
}

export function encodeFact(fact: ProofFact): string {
	return toText(canonicalEncode(fact as unknown as Encodable))
}

export function decodeFact(text: string): ProofFact {
	return decode(fromText(text)) as ProofFact
}

/** A fact's row key on the tally: its identity and key class, as TallyNet tells two facts apart. */
export function factKeyOf(fact: ProofFact): string {
	return `${factId(fact.fact)}|${fact.fact.key}`
}

/** Any value TallyNet carries (a delivery, say), the same way. */
export function encodeValue(value: unknown): string {
	return toText(canonicalEncode(value as Encodable))
}

export function decodeValue(text: string): unknown {
	return decode(fromText(text))
}
