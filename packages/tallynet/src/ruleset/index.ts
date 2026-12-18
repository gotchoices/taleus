/**
 * Lift rule sets (`docs/lift-rules.md`): the typed model, canonical DAG-CBOR encoding, the content
 * hash (CID) that is a rule set's only name, the checker that decides whether a proposer's
 * parameter values are legal for a rule set (range checks plus the exact-rational constraint
 * evaluator), and the display-only short name derived from that CID.
 */

export * from './expr.js'
export * from './model.js'
export { canonicalize, canonicalizeExpr, validateStructure, validateRuleSet, type RuleSetViolation } from './canonicalize.js'
export { encodeRuleSet, decodeRuleSet, cidOf } from './encode.js'
export { chipnetRuleSet, leadingCandidateRuleSet } from './examples.js'
export {
	catalogFixtures,
	correctedMajorityRuleSet,
	commitWinsRuleSet,
	voidWinsRuleSet,
	payeeDecidesRuleSet,
	localLiftL0RuleSet,
	localLiftL0SeekFirstRuleSet,
	repairableReleaseRuleSet,
	localLiftL1RuleSet,
	localLiftL2aRuleSet,
	localLiftL2bRuleSet,
	partitionUnwindRuleSet,
	twoWayUnwindRuleSet,
	payerReleaseRequestRuleSet,
	twoSignedReversalRuleSet,
	silenceRuleSet,
	recoveryEquivAnyRuleSet,
	recoveryEquivSubmajorityRuleSet,
	recoveryVoidSetRuleSet,
	payeeTimekeeperRefereeRuleSet,
	sealWithReleaseRuleSet,
	escalationLadderRuleSet,
	closedStepRuleSet,
	sequentialSigningRuleSet,
	secessionRuleSet,
	humanStallRuleSet,
} from './catalog.js'
export { validateValues, signedParameterValues, type ParameterValues, type Violation } from './values.js'
export { type ConstraintRoute } from './eval.js'
export { shortName, shortNameOf, matchShortName, type ShortNameMatch } from './short-name.js'
export { rational, ratCompare, ratAdd, ratSub, ratMul, ratDiv, ratCeil, isInteger, type Rational } from './rational.js'
export { factId, mergeFacts, canonicalFactJson, type FactSet, type KeyClass, type SignedFact } from './facts.js'
export { VOUCH_KIND, confirmationOf, countedFacts, wellPlacedStatement } from './confirmation.js'
export {
	chitProofAuthentic,
	chitProofSufficient,
	chitVerdict,
	proofFactPreimage,
	proofFactSelfAuthentic,
	type KeyResolver,
	type LiftRef,
	type ProofFact,
	type ChitProof,
	type AuthenticResult,
	type ChitLiftContext,
	type ChitReason,
	type ChitVerdict,
} from './chit-proof.js'
export {
	liftOutcome,
	liftOutcomeDetail,
	tallyValue,
	licenceValid,
	authorisations,
	alarms,
	validateWellFormed,
	type Alarm,
	type Authorisation,
	type EffectiveValue,
	type LiftContext,
	type TallyRef,
} from './evaluator.js'
export {
	signableNow,
	tallyFinality,
	tallyFinalityDetail,
	affordances,
	shipReady,
	canFinishByItself,
	type Affordance,
	type CanFinish,
	type Finality,
	type FinalityDetail,
	type Signable,
	type TallyEffect,
} from './finality.js'
export {
	liftStatus,
	attentionState,
	attentionEvents,
	toSignedFact,
	type LiftPhase,
	type ShipState,
	type Disposition,
	type TallyPosition,
	type LiftMember,
	type LiftAction,
	type LiftStatus,
	type AttentionReason,
	type AttentionState,
	type AttentionEvent,
} from './status.js'
export { catalogResolver, type RuleSetResolver } from './resolver.js'
export {
	defaultAcceptancePolicy,
	type AcceptancePolicy,
	type AcceptanceResult,
	type ReviewsSource,
	type DefaultAcceptanceConfig,
} from './accept.js'
