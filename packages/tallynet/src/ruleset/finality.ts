/**
 * The forward-looking layer over the convergence core (`evaluator.ts`): what facts could still
 * legally be signed now (`signableNow`), whether each tally value is safe to act on yet and, if only a
 * double signature could change it, whose (`tallyFinalityDetail`), what one member could usefully sign
 * and what it would change (`affordances`), the payee's declared ship test (`shipReady`), whether the
 * lift has ended (`everyTallyAgreed`), and whether it can still reach a decided, shippable outcome
 * without a person (`canFinishByItself`).
 *
 * All of it derives from one primitive — the **signable-facts frontier**: for every fact kind the
 * rule set knows, every binding instance and every candidate signer, would some licence accept the
 * signature over the facts held? The frontier is deliberately `expects`-free (a signer's own clock
 * and risk are not the record's business — `docs/lift-rules.md` § Licences), so a clock-gated step
 * reads *possible* the moment its `requires` holds: finality never leans on "the deadline hasn't
 * passed".
 *
 * Finality is a bounded breadth-first search over fact-set extensions, not a one-step test: an
 * outranking fact may need enabling signings first (a convene before an abandon; a byzantine double
 * vote before the reverse it licenses). A change reached only through a byzantine or
 * double-signature-licensed step is graded `final-unless-double`; one reached by ordinary honest
 * signings is `provisional`; a value set by an `agreed` rank rule is `final` outright (a later
 * proof alarms, it does not move the value — `docs/lift-rules.md` § Conflicts and alarms).
 */

import type { RuleSet } from './model.js'
import { consensusFace, type SignatureType } from '../consensus/types.js'
import { factId, isUnbound, mergeFacts, type FactSet, type KeyClass, type SignedFact } from './facts.js'
import {
	authorisations,
	conflictPairs,
	evalConditionBool,
	licenceKey,
	liftOutcome,
	matchesFace,
	parseFace,
	provenDoubleSigners,
	tallyValue,
	type Authorisation,
	type EffectiveValue,
	type LiftContext,
} from './evaluator.js'
import { restsOnDoubleSignature } from './canonicalize.js'
import { expectsNotRuledOut, readFromSigner } from './readers.js'

/* ── the public surface ───────────────────────────────────────────────────────────────── */

/**
 * A fact a licence would authorise right now. Enumerated by walking the rule set's fact kinds and
 * licences: for each kind + each candidate signer (and each tally/arc/slot binding it applies to),
 * is some licence's `requires` already satisfied over the current set, and has the signer not
 * already signed it or a fact conflicting with it? `expects` is NOT consulted (it is the signer's
 * own clock / risk, which the evaluator cannot and must not judge — a frontier entry means "the
 * record permits it", not "the signer will do it now").
 */
export interface Signable {
	kind: string
	signer: string
	/** The weakest key class some authorising licence accepts (`routine` when any does). */
	key: KeyClass
	/** `true` only when EVERY authorising licence marks the step a person's choice. */
	human: boolean
	binding?: { tally?: string; arc?: string[]; slot?: number }
	/** The {@link factId} of the predecessor a chained kind would extend (needed to realise the hypothetical). */
	extends?: string
}

/** Whether a not-yet-present fact could still change a tally's effective value. */
export type Finality =
	| 'final' //                 no signable fact outranks the current value; safe to act on
	| 'final-unless-double' //   only a double-signature-backed path could change it
	| 'provisional' //           an ordinary signable fact (or honest sequence) could still outrank it

/** One tally whose effective value a hypothetical signing changes, and how. */
export interface TallyEffect {
	tally: string
	from: EffectiveValue
	to: EffectiveValue
}

/** A member's signable, annotated with what signing it would change (empty when nothing). */
export interface Affordance extends Signable {
	effect: readonly TallyEffect[]
}

/* ── the frontier (the shared primitive) ──────────────────────────────────────────────── */

/** One enumerated frontier move: the realised fact plus the gradings finality reads. */
interface Move {
	fact: SignedFact
	human: boolean
	/** The candidate conflicts with a fact its signer already holds — a byzantine signing. */
	byz: boolean
	/** Every authorising licence's `requires` rests on a double signature (rule 18's walker). */
	doubleLicensed: boolean
	/** The authorisations that let it in (the member projection reads their `expects`). */
	auths: readonly Authorisation[]
}

/**
 * The fact faces to enumerate: every `facts` entry key plus every licence key. The union matters —
 * the catalog convention declares base kinds bare in `facts` (`'reverse'`) while the licence names
 * the bound face (`'reverse(e)'`); only the licence key reveals the tally-bound form. Map-form
 * `facts` entries contribute their `extends` declaration.
 */
function declaredFaces(rs: RuleSet): ReadonlyMap<string, string | undefined> {
	const faces = new Map<string, string | undefined>()
	for (const entry of rs.facts) {
		if (typeof entry === 'string') {
			if (!faces.has(entry)) {
				faces.set(entry, undefined)
			}
		} else {
			for (const [name, extras] of Object.entries(entry)) {
				faces.set(name, extras.extends)
			}
		}
	}
	for (const name of Object.keys(rs.licences ?? {})) {
		if (!faces.has(name)) {
			faces.set(name, undefined)
		}
	}
	return faces
}

/** The binding instances one face enumerates over the context (without signer / kind). */
function bindingInstances(ctx: LiftContext, kind: string, binding: 'none' | 'tally' | 'arc' | 'slot', extendsDecl: string | undefined): Partial<SignedFact>[] {
	switch (binding) {
		case 'none':
			return [{}]
		case 'tally':
			return ctx.tallies.map((t) => ({ tally: t.id }))
		case 'slot': {
			const out: Partial<SignedFact>[] = []
			if (extendsDecl === undefined) {
				for (let s = 0; s < ctx.participants.length; s++) {
					out.push({ slot: s })
				}
				return out
			}
			// A chained kind: slot 0 starts a chain; slot s extends an existing slot-(s−1) fact.
			out.push({ slot: 0 })
			for (let s = 1; s < ctx.participants.length; s++) {
				const predecessors = new Set(ctx.facts.filter((f) => f.kind === kind && f.slot === s - 1).map(factId))
				for (const prev of predecessors) {
					out.push({ slot: s, extends: prev })
				}
			}
			return out
		}
		case 'arc': {
			const seen = new Set<string>()
			const out: Partial<SignedFact>[] = []
			const add = (arc: readonly string[]): void => {
				const json = JSON.stringify(arc)
				if (!seen.has(json)) {
					seen.add(json)
					out.push({ arc: [...arc] })
				}
			}
			for (let a = 0; a < ctx.participants.length; a++) {
				for (let b = a + 1; b < ctx.participants.length; b++) {
					add(ctx.participants.slice(a, b + 1))
				}
			}
			for (const f of ctx.facts) {
				if (f.arc !== undefined) {
					add(f.arc)
				}
			}
			return out
		}
	}
}

/**
 * Would the candidate conflict with a fact its signer already holds? Mirrors the evaluator's
 * double-signer scan: both directions over every conflict pair; when BOTH faces are tally-bound,
 * the existing fact must bind the candidate's own tally to conflict.
 */
function conflictsWithOwn(ctx: LiftContext, cand: SignedFact): boolean {
	for (const [n1, n2] of conflictPairs(ctx.ruleSet)) {
		for (const [a, b] of [
			[n1, n2],
			[n2, n1],
		]) {
			const faceA = parseFace(a)
			const faceB = parseFace(b)
			if (!matchesFace(cand, faceA)) {
				continue
			}
			const bothTally = faceA.binding === 'tally' && faceB.binding === 'tally'
			if (ctx.facts.some((f) => f.signer === cand.signer && matchesFace(f, faceB) && (!bothTally || f.tally === cand.tally))) {
				return true
			}
		}
	}
	return false
}

/**
 * Every fact some licence would accept right now, each realised as a signable move. The byzantine
 * tier — a candidate conflicting with the signer's own prior fact — is excluded from the honest
 * frontier and included (marked `byz`) only when asked for: an honest engine never signs it, but
 * finality must still ask what a byzantine signer could set in motion.
 *
 * Candidates present in the set under EITHER key class are excluded by {@link factId} alone: no
 * evaluation reads `key` after the licence check, so re-signing a held statement under the other
 * key changes nothing.
 */
function frontierMoves(ctx: LiftContext, includeByzantine: boolean): Move[] {
	const present = new Set(ctx.facts.map(factId))
	const signers = [...new Set([...ctx.participants, ...(ctx.referees ?? [])])]
	const moves: Move[] = []
	for (const [name, extendsDecl] of declaredFaces(ctx.ruleSet)) {
		const face = parseFace(name)
		for (const binding of bindingInstances(ctx, face.kind, face.binding, extendsDecl)) {
			for (const signer of signers) {
				// Probe with the high key: a high signature passes both licence key classes.
				const probe: SignedFact = { kind: face.kind, signer, key: 'high', ...binding }
				if (present.has(factId(probe))) {
					continue
				}
				let auths
				try {
					auths = authorisations(ctx, probe)
				} catch {
					continue // an unevaluable licence can never be shown to authorise
				}
				if (auths.length === 0) {
					continue
				}
				const byz = conflictsWithOwn(ctx, probe)
				if (byz && !includeByzantine) {
					continue
				}
				const key: KeyClass = auths.some((a) => a.key === 'routine') ? 'routine' : 'high'
				const human = auths.every((a) => a.human)
				const doubleLicensed = auths.every((a) => a.licence?.requires !== undefined && restsOnDoubleSignature(a.licence.requires))
				moves.push({ fact: { ...probe, key }, human, byz, doubleLicensed, auths })
			}
		}
	}
	// Deterministic order (convergence: a function of the fact set, not enumeration order).
	moves.sort((a, b) => {
		const ja = factId(a.fact)
		const jb = factId(b.fact)
		return ja < jb ? -1 : ja > jb ? 1 : 0
	})
	return moves
}

function toSignable(m: Move): Signable {
	const { fact } = m
	const hasBinding = fact.tally !== undefined || fact.arc !== undefined || fact.slot !== undefined
	return {
		kind: fact.kind,
		signer: fact.signer,
		key: fact.key,
		human: m.human,
		...(hasBinding && {
			binding: {
				...(fact.tally !== undefined && { tally: fact.tally }),
				...(fact.arc !== undefined && { arc: fact.arc }),
				...(fact.slot !== undefined && { slot: fact.slot }),
			},
		}),
		...(fact.extends !== undefined && { extends: fact.extends }),
	}
}

/** Every fact a licence would authorise right now, honestly (no self-conflicting signings). */
export function signableNow(ctx: LiftContext): readonly Signable[] {
	return frontierMoves(ctx, false).map(toSignable)
}

/* ── finality: the bounded search over extensions ─────────────────────────────────────── */

// NOTE: a value whose cheapest outranking coalition needs ≥ 4 signings reads too final at this
// depth — and, under a no-`ship` design, its payee's `ship` too `safe`; raise it if a catalog design
// ever needs a longer honest path (the ladder's longest is 3: convene, then both partners' abandon(e)).
const DEPTH = 3

/**
 * Bounds each searched state space (and the can-finish walk's length). Overflow answers the weakest
 * claim each search can honestly make: finality reads `provisional`; can-finish reads `'unknown'`,
 * never `false` — a `false` raises the `stalled` alarm, and a lift merely too large to search is not
 * stuck.
 */
const STATE_CAP = 4000

/** Does rank rule `ruleIndex` exist and carry `agreed: true` (a value no later fact moves)? */
function isAgreedRule(rs: RuleSet, ruleIndex: number): boolean {
	const rule = rs.rank[ruleIndex]
	return rule !== undefined && 'if' in rule && rule.agreed === true
}

/**
 * Has the lift ended? True when it has at least one tally and every tally's current reading comes
 * from an `agreed` rank rule: no later fact can move any value (`docs/lift-rules.md` § Finality — a
 * later proof alarms instead), whatever the outcome, `null` included (the escalation ladder's
 * majority `abandon`, where the payee never voted).
 */
export function everyTallyAgreed(ctx: LiftContext): boolean {
	return ctx.tallies.length > 0 && ctx.tallies.every((t) => isAgreedRule(ctx.ruleSet, tallyValue(ctx, t.id).ruleIndex))
}

/** A visited-set key: the facts' identities (both key classes count as one statement). */
function stateKey(facts: FactSet): string {
	return facts
		.map((f) => `${factId(f)}|${f.key}`)
		.sort()
		.join('\n')
}

/** A tally's finality plus, for `final-unless-double`, whose double signature every undo needs. */
export interface FinalityDetail {
	finality: Finality
	/**
	 * Members who sign a NEW double signature (a proven double signer at the path's end, not at the root) on
	 * every value-changing path the search found, sorted. Empty unless `finality` is `final-unless-double`;
	 * empty then too when some changing path needs no new double signature at all.
	 */
	undoNeeds: readonly string[]
}

const FINAL: FinalityDetail = { finality: 'final', undoNeeds: [] }
const PROVISIONAL: FinalityDetail = { finality: 'provisional', undoNeeds: [] }

/** Whether a not-yet-present fact could still change tally `e`'s effective value — {@link tallyFinalityDetail}'s grade. */
export function tallyFinality(ctx: LiftContext, e: string): Finality {
	return tallyFinalityDetail(ctx, e).finality
}

/**
 * Whether a not-yet-present fact (or short sequence of them) could still change tally `e`'s
 * effective value — see the module doc for the method — and, when only double-signature-backed paths
 * could, which members every one of those paths needs to double-sign anew (`undoNeeds`). An `agreed`
 * rank rule holding now short-circuits to `final` (a later double-signature proof alarms instead of
 * moving the value).
 *
 * A member already a proven double signer at the root is never in `undoNeeds`: the remedy its proof
 * licenses is open now and needs nobody's future misbehaviour.
 */
export function tallyFinalityDetail(ctx: LiftContext, e: string): FinalityDetail {
	const base = tallyValue(ctx, e)
	if (isAgreedRule(ctx.ruleSet, base.ruleIndex)) {
		return FINAL
	}
	const root = mergeFacts(ctx.facts, [])
	const rootDoubles = provenDoubleSigners({ ...ctx, facts: root })
	const visited = new Set<string>([stateKey(root)])
	let undoNeeds: ReadonlySet<string> | undefined // undefined until the first double-backed change
	let frontier: { facts: FactSet; tainted: boolean }[] = [{ facts: root, tainted: false }]
	for (let depth = 0; depth < DEPTH; depth++) {
		const next: typeof frontier = []
		for (const state of frontier) {
			for (const move of frontierMoves({ ...ctx, facts: state.facts }, true)) {
				const childFacts = mergeFacts(state.facts, [move.fact])
				const key = stateKey(childFacts)
				if (visited.has(key)) {
					continue
				}
				visited.add(key)
				if (visited.size > STATE_CAP) {
					return PROVISIONAL // truncated: the weakest claim is the only safe one
				}
				// NOTE: ANY `reverse` signing taints the path — faithful to rule 18, where reverse is
				// the double-signature remedy (`restsOnDoubleSignature` also classes a `present(reverse…)`
				// landing as double-backed). The partition-unwind family (catalog.ts) re-licenses reverse
				// on a neighbour's tally state with no double signature, so its honest unwind grades
				// `final-unless-double` rather than `provisional`. If a design ever needs an honest reverse
				// to read `provisional`, revisit this clause AND the `landsOnDouble` test below together.
				// (Its `undoNeeds` reads empty — no new double signer on the path — so ship stays not-yet.)
				const tainted = state.tainted || move.byz || move.doubleLicensed || move.fact.kind === 'reverse'
				const after = tallyValue({ ...ctx, facts: childFacts }, e)
				if (after.effect !== base.effect) {
					const landed = ctx.ruleSet.rank[after.ruleIndex]
					const landsOnDouble = landed !== undefined && 'if' in landed && restsOnDoubleSignature(landed.if)
					if (!tainted && !landsOnDouble) {
						return PROVISIONAL
					}
					undoNeeds = narrowUndoNeeds(undoNeeds, { ...ctx, facts: childFacts }, rootDoubles)
					continue // a double-backed change: grade it, don't explore past it
				}
				next.push({ facts: childFacts, tainted })
			}
		}
		frontier = next
	}
	return undoNeeds === undefined ? FINAL : { finality: 'final-unless-double', undoNeeds: [...undoNeeds].sort() }
}

/**
 * Fold one double-backed change into the running intersection of who every undo needs: the members
 * the path's end state (`end`) newly convicts. Intersection, not union — a path needing two members'
 * double signatures is still closed by either one staying honest. Once empty it stays empty, so the
 * scan is skipped.
 */
function narrowUndoNeeds(needs: ReadonlySet<string> | undefined, end: LiftContext, rootDoubles: ReadonlySet<string>): ReadonlySet<string> {
	if (needs !== undefined && needs.size === 0) {
		return needs
	}
	const fresh = [...provenDoubleSigners(end)].filter((m) => !rootDoubles.has(m) && (needs === undefined || needs.has(m)))
	return new Set(fresh)
}

/* ── affordances, ship, can-finish ────────────────────────────────────────────────────── */

/**
 * One member's honest signables that can still matter, each annotated with what signing it would
 * change — recomputed by diffing {@link tallyValue} per tally over the hypothetical set the fact
 * creates. An entry whose addition changes nothing keeps an empty `effect` (a `seal` completing the
 * ship signal, one partner's `abandon(e)` towards a pair).
 *
 * The member's slice of the frontier, narrowed to what this signer could usefully sign
 * ({@link worthOffering}; once every tally reads an `agreed` value, no human step either). The
 * frontier itself stays the validator's view — finality and can-finish keep asking what ANY signer
 * could set in motion, which includes every move dropped here.
 */
export function affordances(ctx: LiftContext, member: string): readonly Affordance[] {
	const base = new Map(ctx.tallies.map((t) => [t.id, tallyValue(ctx, t.id)]))
	const nothingToRescue = everyTallyAgreed(ctx)
	return frontierMoves(ctx, false)
		.filter((m) => m.fact.signer === member && worthOffering(ctx, m) && !(nothingToRescue && m.human))
		.map((m) => {
			const hyp = { ...ctx, facts: mergeFacts(ctx.facts, [m.fact]) }
			const effect: TallyEffect[] = []
			for (const t of ctx.tallies) {
				const from = base.get(t.id)?.effect as EffectiveValue
				const to = tallyValue(hyp, t.id).effect
				if (to !== from) {
					effect.push({ tally: t.id, from, to })
				}
			}
			return { ...toSignable(m), effect }
		})
}

/**
 * Whether a frontier move is worth offering to its own signer: not a default face a bound licence
 * shadows, readable from this signer (by some condition, or by apps when no condition reads its kind
 * at all), not the opposite face of a consensus signature
 * the signer already gave, and not ruled out by the signer's own `expects`.
 */
function worthOffering(ctx: LiftContext, m: Move): boolean {
	return (
		!shadowedDefaultFace(ctx.ruleSet, m.fact) &&
		readFromSigner(ctx, m.fact.kind, m.fact.signer) &&
		!contradictsOwnSignature(ctx, m.fact) &&
		expectsNotRuledOut(ctx, m.fact, m.auths)
	)
}

// NOTE: accepted tradeoff — validators still accept a bare face licensed only by the implicit
//   any-signer default (`reverse` beside a `reverse(e)` licence); no rank rule reads it, so it is
//   inert, and the member projection hides it rather than changing licence semantics (which would
//   rewrite rule-17-style text in docs/rule-language.md and every catalog CID). Revisit if a design
//   ever needs a default face and a licensed sibling face of one kind both offered.
// NOTE: this filter takes "no rule reads the bare face" on trust (true of every catalog fixture:
//   the only bare sym of a shadowed kind is `link` inside `chain(link)`, a slot read). If a rule set
//   ever reads a bare `sym(kind)` while licensing only `kind(e)`, record each read's face shape in
//   `readers.ts` and let `readFromSigner` decide instead of this kind-level guess.
/** A face with no licence entry of its own while the rule set licenses another face of the same kind. */
function shadowedDefaultFace(rs: RuleSet, fact: SignedFact): boolean {
	const licences = rs.licences ?? {}
	return licences[licenceKey(fact)] === undefined && Object.keys(licences).some((k) => parseFace(k).kind === fact.kind)
}

const OPPOSITE_FACE: Record<SignatureType, SignatureType> = { P: 'NP', NP: 'P', C: 'NC', NC: 'C' }

/**
 * Is `fact` the opposite face (`P`↔`NP`, `C`↔`NC`) of a consensus signature its signer already gave?
 * Only the vote pair is a declared conflict (rule 17), so `conflictsWithOwn` lets a `refuse` after the
 * signer's own `promise` through; an honest signer never signs both faces of one signature.
 */
function contradictsOwnSignature(ctx: LiftContext, fact: SignedFact): boolean {
	const face = consensusFace(fact.kind)
	if (face === null || !isUnbound(fact)) {
		return false
	}
	const opposite = OPPOSITE_FACE[face]
	return ctx.facts.some((f) => f.signer === fact.signer && isUnbound(f) && consensusFace(f.kind) === opposite)
}

/**
 * The `ship` condition evaluated for a member's view — the payee's "safe to ship" test (advice
 * only; no rank rule, never validator-checked). `null` when the rule set declares no `ship`; the
 * caller's fallback then reads the payee's incoming tally safe once its `moves` is final or only the
 * payee's own new double signature could undo it ({@link tallyFinalityDetail}). Clock terms
 * (`after`/`before`) read false engine-side — the engine has no validated clock; no catalog `ship` uses
 * them.
 */
export function shipReady(ctx: LiftContext, member: string): boolean | null {
	if (ctx.ruleSet.ship === undefined) {
		return null
	}
	return evalConditionBool(ctx, ctx.ruleSet.ship, { self: member })
}

/**
 * A state rests when it has finished: the deciders decided AND the declared ship signal (if any)
 * holds — or the lift has ended ({@link everyTallyAgreed}), outcome or not.
 */
function rests(ctx: LiftContext): boolean {
	return (
		(liftOutcome(ctx) !== null && (ctx.ruleSet.ship === undefined || evalConditionBool(ctx, ctx.ruleSet.ship))) ||
		everyTallyAgreed(ctx)
	)
}

/**
 * {@link canFinishByItself}'s answer. `'unknown'` means the bounded search ran out of room before
 * deciding — not an alarm: only a definite `false` says the lift needs a person.
 */
export type CanFinish = boolean | 'unknown'

/**
 * Can the lift still reach a decided, shippable outcome without a person — or has it ended, every
 * tally reading an agreed value ({@link everyTallyAgreed})? `true` when the current
 * set already rests, or some sequence of honest NON-human signings (steps an engine signs on its
 * own) reaches a resting state. `false` when the only way forward is a `human: true` step (or
 * nothing) — the lift then belongs on people's attention lists. `'unknown'` when the bounded search
 * overflowed {@link STATE_CAP} without deciding either way.
 *
 * Two methods, cheapest first: one deterministic honest machine path
 * ({@link honestMachinePathRests}), which settles almost every healthy lift in a handful of steps;
 * then, only when that path dead-ends, the bounded breadth-first search ({@link machineSearch}).
 *
 * "Rests" deliberately folds the declared `ship` signal into "finished": a sealed design whose
 * outcome is decided but whose seal set can no longer complete by machine (a conflict blocks the
 * last seal) has NOT finished by itself — the ship signal the parties declared is out of the
 * machines' reach.
 */
export function canFinishByItself(ctx: LiftContext): CanFinish {
	const root = mergeFacts(ctx.facts, [])
	if (rests({ ...ctx, facts: root })) {
		return true
	}
	if (honestMachinePathRests(ctx, root)) {
		return true
	}
	return machineSearch(ctx, root)
}

/**
 * The cheap sufficient test: from `root`, repeatedly sign the first (in the frontier's sorted order)
 * honest non-human move and report whether the set comes to rest. Every step is honest when taken —
 * the frontier re-excludes candidates conflicting with the signer's own facts after each merge — so a
 * resting endpoint is a real witness and `true` is sound. The path is usually longer than the search's
 * depth cap (it signs every irrelevant `refuse` / `vote.*` along the way); that cap bounds the
 * search's cost, not what "can finish" means, so an honest path of any length is a correct `true`.
 * `false` says only that THIS path dead-ended, never that the lift is stuck.
 */
function honestMachinePathRests(ctx: LiftContext, root: FactSet): boolean {
	let facts = root
	// Each step adds a fact not yet present and the frontier is finite, so the walk ends on its own;
	// the bound turns any future break of that into a fall-through to the search, not a hang.
	for (let step = 0; step < STATE_CAP; step++) {
		const move = frontierMoves({ ...ctx, facts }, false).find((m) => !m.human)
		if (move === undefined) {
			return false
		}
		facts = mergeFacts(facts, [move.fact])
		if (rests({ ...ctx, facts })) {
			return true
		}
	}
	return false
}

/**
 * The exhaustive answer: a breadth-first search over honest non-human extensions of `root` to depth
 * `participants + 3`. `'unknown'` on overflowing {@link STATE_CAP}.
 */
function machineSearch(ctx: LiftContext, root: FactSet): CanFinish {
	// NOTE: a genuinely stuck lift pays this whole search on every read — up to STATE_CAP states,
	//   measured ≈ 0.2 s at three escalation-ladder parties and ≈ 0.8–1.4 s at four. If hosts read
	//   status per hop on stuck lifts at scale, add a cheap sound negative test or cache by fact set.
	//   From five ladder parties a stuck lift overflows (≈ 1.2 s) and reads 'unknown', so `stalled`
	//   goes unraised there (harmless under the ladder: until a majority abandons every member holds a
	//   human step, and after it the lift has ended and rests at the root, with no search); if a design
	//   needs `stalled` on large stuck lifts, that same negative test is the fix. (The status read-out
	//   hides inert faces only in the member projection, `affordances`; this search still walks every
	//   face any signer could sign, so its branching is unchanged by that filter.)
	const depthCap = ctx.participants.length + 3
	const visited = new Set<string>([stateKey(root)])
	let frontier: FactSet[] = [root]
	for (let depth = 0; depth < depthCap && frontier.length > 0; depth++) {
		const next: FactSet[] = []
		for (const facts of frontier) {
			for (const move of frontierMoves({ ...ctx, facts }, false)) {
				if (move.human) {
					continue
				}
				const childFacts = mergeFacts(facts, [move.fact])
				const key = stateKey(childFacts)
				if (visited.has(key)) {
					continue
				}
				visited.add(key)
				if (visited.size > STATE_CAP) {
					return 'unknown' // truncated: neither shown to finish nor shown stuck
				}
				if (rests({ ...ctx, facts: childFacts })) {
					return true
				}
				next.push(childFacts)
			}
		}
		frontier = next
	}
	return false
}
