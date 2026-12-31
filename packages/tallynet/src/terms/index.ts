/**
 * `tallynet/terms`: standard lift terms (amounts in a unit), conversion at a party's own rate, MyCHIPs
 * fees, and the out-and-back hooks over them, for a tally-network host to use as they stand. TallyNet's
 * search and settlement keep terms opaque; nothing else in TallyNet depends on this module.
 */
export { convertBoundary, type ConversionBoundary, type RateQuote } from './convert.js'
export { grossUp, intakeAt, takeIn, type Intake, type Standing } from './fees.js'
export { amountsOnReturn, amountsSet, canConvert, carried, offerIn, offerOut, offerToPayee, payeeIntake, type Charges } from './route.js'
export { LIFT_INTENT, sameUnit, type LiftTerms, type Quote, type Unit } from './terms.js'
