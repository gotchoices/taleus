/**
 * Lift rule sets (`docs/lift-rules.md`): the typed model, canonical DAG-CBOR encoding, and the
 * content hash (CID) that is a rule set's only name. Encoding and naming only — parameter-values
 * validation and the condition evaluator are the follow-on tickets.
 */

export * from './expr.js'
export * from './model.js'
export { canonicalize, canonicalizeExpr, validateStructure } from './canonicalize.js'
export { encodeRuleSet, decodeRuleSet, cidOf } from './encode.js'
export { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
