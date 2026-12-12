/**
 * Lift rule sets (`docs/lift-rules.md`): the typed model, canonical DAG-CBOR encoding, the content
 * hash (CID) that is a rule set's only name, and the checker that decides whether a proposer's
 * parameter values are legal for a rule set (range checks plus the exact-rational constraint
 * evaluator).
 */

export * from './expr.js'
export * from './model.js'
export { canonicalize, canonicalizeExpr, validateStructure } from './canonicalize.js'
export { encodeRuleSet, decodeRuleSet, cidOf } from './encode.js'
export { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
export { validateValues, type ParameterValues, type Violation } from './values.js'
